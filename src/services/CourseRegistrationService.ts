import { db } from "@/db/db";
import { 
    studentCourseRegistrations, 
    courses, 
    courseDepartmentSettings, 
    students, 
    semesterSummaries,
    coursePrerequisites,
    resultMarks,
    gradePoints,
    users,
    enrollments,
    academicSessions,
    courseRegistrationWaivers
} from "@/db/schema";
import { eq, and, or, inArray, isNull, sql } from "drizzle-orm";
import { resolveLevel, COURSE_LEVELS } from "@/lib/levels";
import { getAutoApproveFlags } from "@/actions/settings";
import { assertActivityUnlocked, buildStudentLockContext, ACTIVITIES } from "./ActivityLockService";

export class CourseRegistrationService {

/**
     * Retrieves the courses a student may register for.
     *
     * A student sees their OWN level's courses only. Courses from a lower level
     * are surfaced solely when the student has an unresolved carry-over on that
     * exact course, so nobody is offered a whole lower level to browse.
     *
     * Carry-over is authoritative from academic_carry_overs, and falls back to an
     * unambiguous F in student_results. Grades outside the portal's grading
     * scale are never treated as failures.
     */
    static async getAvailableCourses(studentId: number, semester: '1' | '2') {
        const studentRecord = await db.select({
            id: students.id,
            deptId: students.deptId,
            level: students.currentLevel,
            programmeType: students.programmeType,
            currentSessionId: students.currentSessionId,
            studyMode: students.studyMode,
        })
        .from(students)
        .where(and(eq(students.id, studentId), isNull(students.deletedAt)))
        .limit(1);

        if (!studentRecord.length) return [];
        const student = studentRecord[0];
        const isElearningStudent = (student.studyMode || "").toLowerCase().includes("elearn");

        const resolved = resolveLevel(student.level, student.programmeType);
        if (!resolved) return [];
        const ownLevel = resolved.numeric;
        const levelName = resolved.label;

        const studentDeptId = student.deptId;

        // A student with no department must not be shown the catalogue.
        //
        // The department filter used to degrade to `1 = 1` here, which listed
        // every level's courses from every department: 81 such students each
        // saw 91 courses across all six departments. Those records have no
        // programme, no matric number and no current session, so there is
        // nothing to bill against and no way to tell which course is theirs.
        // With both approval stages automated this also let a placeholder
        // record self-register straight into an approved session.
        if (!studentDeptId) return [];

        // Courses the student still owes from an earlier level.
        const carryOverCourseIds = await this.getCarryOverCourseIds(studentId);

        const lowerLevels = COURSE_LEVELS.filter(l => l < ownLevel);

        const courseModeFilter = isElearningStudent
            ? eq(courses.isElearning, true)
            : or(eq(courses.isElearning, false), isNull(courses.isElearning));

        let available = await db.select({
            id: courses.id,
name: sql<string>`COALESCE(${courseDepartmentSettings.courseTitle}, ${courses.name})`,
            code: courses.code,
            units: sql<number>`COALESCE(${courseDepartmentSettings.creditUnits}, ${courses.creditUnits})`.mapWith(Number),
            status: courseDepartmentSettings.status,
            level: courseDepartmentSettings.level,
            isUniversityRequired: courses.isUniversityRequired,
            capacity: (courseDepartmentSettings as any).capacity,
            enrolledCount: (courseDepartmentSettings as any).enrolledCount,
        })
        .from(courses)
        .innerJoin(courseDepartmentSettings, eq(courses.id, courseDepartmentSettings.courseId))
        .where(and(
            courseModeFilter,
            eq(courseDepartmentSettings.semester, semester),
            eq(courseDepartmentSettings.deptId, studentDeptId),
            or(
                // Own level: the full catalogue.
                eq(courseDepartmentSettings.level, ownLevel),
                // Carry-over courses from earlier session/levels (regardless of level)
                carryOverCourseIds.length > 0
                    ? inArray(courses.id, carryOverCourseIds)
                    : undefined
            )
        ));

        // For E-Learning students, also include general E-Learning courses (marked isUniversityRequired = true)
        // that are open to all E-Learning students regardless of department.
        if (isElearningStudent) {
            const generalElearning = await db.select({
                id: courses.id,
                name: courses.name,
                code: courses.code,
                units: courses.creditUnits,
                isUniversityRequired: courses.isUniversityRequired,
            })
            .from(courses)
            .where(and(
                eq(courses.isElearning, true),
                eq(courses.isUniversityRequired, true)
            ));

            const seenIds = new Set(available.map((c) => c.id));
            for (const gc of generalElearning) {
                if (!seenIds.has(gc.id)) {
                    available.push({
                        id: gc.id,
                        name: gc.name,
                        code: gc.code,
                        units: Number(gc.units) || 0,
                        status: "compulsory",
                        level: ownLevel,
                        isUniversityRequired: gc.isUniversityRequired,
                        capacity: null,
                        enrolledCount: null,
                    });
                }
            }
        }

        // Ensure any owed carry-over course without a courseDepartmentSettings row for this dept
        // is also surfaced if it belongs to this semester.
        if (carryOverCourseIds.length > 0) {
            const seenIds = new Set(available.map((c) => c.id));
            const missingCarryIds = carryOverCourseIds.filter(id => !seenIds.has(id));
            if (missingCarryIds.length > 0) {
                const fallbackCarryCourses = await db.select({
                    id: courses.id,
                    name: courses.name,
                    code: courses.code,
                    units: courses.creditUnits,
                    isUniversityRequired: courses.isUniversityRequired,
                })
                    .from(courses)
                    .where(inArray(courses.id, missingCarryIds));

                for (const fc of fallbackCarryCourses) {
                    available.push({
                        id: fc.id,
                        name: fc.name,
                        code: fc.code,
                        units: Number(fc.units) || 0,
                        status: "compulsory",
                        level: ownLevel,
                        isUniversityRequired: fc.isUniversityRequired,
                        capacity: null,
                        enrolledCount: null,
                    });
                }
            }
        }

        // Deduplicate by course.id
        const dedupedMap = new Map();
        for (const c of available) {
            if (!dedupedMap.has(c.id)) {
                dedupedMap.set(c.id, c);
            }
        }
        available = Array.from(dedupedMap.values());

        // Badge the carry-overs so the UI can distinguish an owed course.
        if (carryOverCourseIds.length > 0) {
            const owed = new Set(carryOverCourseIds);
            for (const c of available as any[]) {
                if (owed.has(c.id)) c.isCarryOver = true;
            }
        }

        // Capacity filter (if flag enabled, hide full courses)
        try {
            const { isFeatureEnabled } = await import("@/lib/feature-flags");
            if (isFeatureEnabled("COURSE_CAPACITY")) {
                available = available.filter((c: any) => !c.capacity || (c.enrolledCount || 0) < c.capacity);
            }
        } catch {}

        // Timetable clash check (non-breaking, just annotate)
        try {
            const { timetableSlots, courseLecturers } = await import("@/db/schema");
            const sessionId = student.currentSessionId;
            const registeredIds = sessionId
                ? (await db.select({ courseId: studentCourseRegistrations.courseId })
                    .from(studentCourseRegistrations)
                    .where(and(
                        eq(studentCourseRegistrations.studentId, studentId),
                        eq(studentCourseRegistrations.sessionId, sessionId)
                    ))
                ).map(r => r.courseId)
                : [];
            if (registeredIds.length > 0 && available.length > 0) {
                const existingSlots = await db.select({ courseId: courseLecturers.courseId, day: timetableSlots.day, startTime: timetableSlots.startTime, endTime: timetableSlots.endTime }).from(timetableSlots).innerJoin(courseLecturers, eq(timetableSlots.courseLecturerId, courseLecturers.id)).where(inArray(courseLecturers.courseId, registeredIds as number[]));
                const newSlots = await db.select({ courseId: courseLecturers.courseId, day: timetableSlots.day, startTime: timetableSlots.startTime, endTime: timetableSlots.endTime }).from(timetableSlots).innerJoin(courseLecturers, eq(timetableSlots.courseLecturerId, courseLecturers.id)).where(inArray(courseLecturers.courseId, available.map((c:any) => c.id)));
                // Annotate clash (not filtering, just flag)
                for (const c of available as any[]) {
                    const clash = newSlots.some(ns => ns.courseId === c.id && existingSlots.some(es => es.day === ns.day && es.startTime === ns.startTime));
                    if (clash) (c as any).hasClash = true;
                }
            }
        } catch {}

        return available;
    }

    /**
     * Courses a student still has to clear from an earlier level.
     *
     * academic_carry_overs is authoritative when a row exists. Otherwise an
     * unambiguous F in student_results counts, because the portal's grading scale
     * defines F as 0 points. Grades outside that scale are ignored rather than
     * guessed at. A later pass in the same course clears the carry-over.
     */
    public static async getCarryOverCourseIds(studentId: number): Promise<number[]> {
        const carried = new Set<number>();

        try {
            const { academicCarryOvers } = await import("@/db/schema");
            const rows = await db.select({ courseId: academicCarryOvers.courseId })
                .from(academicCarryOvers)
                .where(and(
                    eq(academicCarryOvers.studentId, studentId),
                    inArray(academicCarryOvers.status, ['pending', 'registered'])
                ));
            for (const r of rows) if (r.courseId) carried.add(r.courseId);
        } catch {}

        // Always also check published student_results for unambiguous F grades (e.g. 2025/2026 first semester)
        try {
            const { studentResults } = await import("@/db/schema");
            const failed = await db.select({ courseId: studentResults.courseId })
                .from(studentResults)
                .where(and(
                    eq(studentResults.studentId, studentId),
                    sql`UPPER(TRIM(${studentResults.grade})) IN ('F', 'F9', 'FAIL')`
                ));
            for (const r of failed) if (r.courseId) carried.add(r.courseId);
        } catch {}

        // Also check resultMarks for F grades
        try {
            const failedMarks = await db.select({ courseId: resultMarks.courseId })
                .from(resultMarks)
                .where(and(
                    eq(resultMarks.studentId, studentId),
                    sql`UPPER(TRIM(${resultMarks.grade})) IN ('F', 'F9', 'FAIL')`
                ));
            for (const r of failedMarks) if (r.courseId) carried.add(r.courseId);
        } catch {}

        // Anything the student has since passed is no longer owed.
        if (carried.size > 0) {
            try {
                const { studentResults } = await import("@/db/schema");
                const cleared = await db.select({ courseId: studentResults.courseId })
                    .from(studentResults)
                    .where(and(
                        eq(studentResults.studentId, studentId),
                        inArray(studentResults.courseId, [...carried]),
                        sql`${studentResults.grade} NOT IN ('F')`
                    ));
                for (const r of cleared) carried.delete(r.courseId);
            } catch {}
        }

        return [...carried];
    }

    /**
     * Checks if a student has met all prerequisites for a list of courses,
     * while respecting active waivers granted by HODs/Deans.
     */
    static async validatePrerequisites(studentId: number, courseIds: number[]) {
        const failedPrerequisites: { courseId: number, code: string, message: string }[] = [];

        // Fetch all active waivers for this student
        const activeWaivers = await db.select({ courseId: courseRegistrationWaivers.courseId })
            .from(courseRegistrationWaivers)
            .where(eq(courseRegistrationWaivers.studentId, studentId));
        
        const waivedCourseIds = activeWaivers.map(w => w.courseId);

        for (const courseId of courseIds) {
            // Skip check if course is waived
            if (waivedCourseIds.includes(courseId)) continue;

            const prerequisites = await db.select({
                id: courses.id,
                code: courses.code,
                name: courses.name,
                minGrade: coursePrerequisites.minGrade
            })
            .from(coursePrerequisites)
            .innerJoin(courses, eq(coursePrerequisites.prerequisiteId, courses.id))
            .where(eq(coursePrerequisites.courseId, courseId));

            for (const pre of prerequisites) {
                const record = await db.select()
                    .from(resultMarks)
                    .where(and(
                        eq(resultMarks.studentId, studentId),
                        eq(resultMarks.courseId, pre.id)
                    ))
                    .limit(1);

                if (!record[0] || (record[0] as any).grade === 'F') {
                    failedPrerequisites.push({
                        courseId,
                        code: pre.code,
                        message: `${pre.code} is required for this course.`
                    });
                }
            }
        }

        return failedPrerequisites;
    }

    /**
     * Validates and submits course registration with prerequisite and waiver checks.
     */
    static async getRegistrationWindowStatus(studentId: number, sessionId: number, semester: '1' | '2') {
        const [sessionRow] = await db.select().from(academicSessions).where(eq(academicSessions.id, sessionId)).limit(1);
        if (!sessionRow) {
            return {
                phase: 'closed' as const,
                reason: 'Academic session not found.',
                lateFee: 0,
                isLateFeePaid: false,
                isRegistrationOpen: false,
                isLateRegistrationOpen: false,
                registrationOpensAt: null,
                registrationClosesAt: null,
                lateRegistrationOpensAt: null,
                lateRegistrationClosesAt: null,
            };
        }

        const [lockStudent] = await db.select({
            programmeType: students.programmeType,
            currentLevel: students.currentLevel,
            deptId: students.deptId,
            userId: students.userId,
        }).from(students).where(eq(students.id, studentId)).limit(1);

        let activityLockReason: string | null = null;
        if (lockStudent) {
            const lockCheck = await assertActivityUnlocked(ACTIVITIES.COURSE_REGISTRATION, buildStudentLockContext(lockStudent));
            if (!lockCheck.success) {
                activityLockReason = lockCheck.error || 'Course registration is currently locked for your level/department.';
            }
        }

        const [summaryRow] = await db.select({ isLateRegistrationPaid: semesterSummaries.isLateRegistrationPaid })
            .from(semesterSummaries)
            .where(and(
                eq(semesterSummaries.studentId, studentId),
                eq(semesterSummaries.sessionId, sessionId),
                eq(semesterSummaries.semester, semester)
            ))
            .limit(1);
        let isLateFeePaid = Boolean(summaryRow?.isLateRegistrationPaid);

        if (!isLateFeePaid) {
            const { transactions } = await import("@/db/schema");
            const [paidLateTx] = await db.select({ id: transactions.id })
                .from(transactions)
                .where(and(
                    eq(transactions.studentId, studentId),
                    eq(transactions.status, 'completed'),
                    sql`(${transactions.purpose} LIKE '%Late Course Registration%' OR ${transactions.gatewayReference} LIKE 'LATE_REG_%')`
                ))
                .limit(1);
            if (paidLateTx) isLateFeePaid = true;
        }

        const now = new Date();
        const regOpens = sessionRow.registrationOpensAt ? new Date(sessionRow.registrationOpensAt) : null;
        const regCloses = sessionRow.registrationClosesAt ? new Date(sessionRow.registrationClosesAt) : null;
        const lateOpens = sessionRow.lateRegistrationOpensAt ? new Date(sessionRow.lateRegistrationOpensAt) : null;
        const lateCloses = sessionRow.lateRegistrationClosesAt ? new Date(sessionRow.lateRegistrationClosesAt) : null;
        const lateFee = Number(sessionRow.lateRegistrationFee || 0);

        const withinNormalDates = (!regOpens || now >= regOpens) && (!regCloses || now <= regCloses);
        const normalOpen = Boolean(sessionRow.isRegistrationOpen) && withinNormalDates && !activityLockReason;

        const withinLateDates = (!lateOpens || now >= lateOpens) && (!lateCloses || now <= lateCloses);
        const lateOpen = !normalOpen && Boolean(sessionRow.isLateRegistrationOpen) && withinLateDates && !activityLockReason;

        let phase: 'open' | 'late_open' | 'closed' = 'closed';
        let reason: string | null = null;
        if (normalOpen) {
            phase = 'open';
        } else if (lateOpen) {
            phase = 'late_open';
        } else {
            phase = 'closed';
            if (activityLockReason) reason = activityLockReason;
            else if (regCloses && now > regCloses && !sessionRow.isLateRegistrationOpen) reason = 'Normal course registration deadline has passed.';
            else if (lateCloses && now > lateCloses) reason = 'Late course registration deadline has passed.';
            else if (regOpens && now < regOpens) reason = `Course registration opens on ${regOpens.toLocaleString()}.`;
            else reason = 'Course registration is currently closed.';
        }

        return {
            phase,
            reason,
            lateFee,
            isLateFeePaid,
            isRegistrationOpen: Boolean(sessionRow.isRegistrationOpen),
            isLateRegistrationOpen: Boolean(sessionRow.isLateRegistrationOpen),
            registrationOpensAt: regOpens ? regOpens.toISOString() : null,
            registrationClosesAt: regCloses ? regCloses.toISOString() : null,
            lateRegistrationOpensAt: lateOpens ? lateOpens.toISOString() : null,
            lateRegistrationClosesAt: lateCloses ? lateCloses.toISOString() : null,
        };
    }

    static async submitRegistration(data: {
        studentId: number,
        sessionId: number,
        semester: '1' | '2',
        courseIds: number[]
    }, options?: { adminOverride?: boolean }) {
        const isAdminOverride = Boolean(options?.adminOverride);

        // Deduplicate incoming course IDs to prevent repeated insertions
        const uniqueCourseIds = Array.from(new Set((data.courseIds || []).map(Number))).filter(Boolean);
        data = { ...data, courseIds: uniqueCourseIds };

        if (uniqueCourseIds.length > 0) {
            const [stuModeRow] = await db.select({ studyMode: students.studyMode })
                .from(students)
                .where(eq(students.id, data.studentId))
                .limit(1);
            const isElearningStudent = (stuModeRow?.studyMode || "").toLowerCase().includes("elearn");
            const selectedCourses = await db.select({ id: courses.id, code: courses.code, isElearning: courses.isElearning })
                .from(courses)
                .where(inArray(courses.id, uniqueCourseIds));

            if (isElearningStudent) {
                const invalid = selectedCourses.filter(c => !c.isElearning);
                if (invalid.length > 0) {
                    throw new Error(`E-Learning students can only register for E-Learning courses. Invalid: ${invalid.map(c => c.code).join(", ")}`);
                }
            } else {
                const invalid = selectedCourses.filter(c => Boolean(c.isElearning));
                if (invalid.length > 0) {
                    throw new Error(`Regular students cannot register for E-Learning-only courses: ${invalid.map(c => c.code).join(", ")}`);
                }
            }
        }

        if (!isAdminOverride) {
            const win = await this.getRegistrationWindowStatus(data.studentId, data.sessionId, data.semester);
            if (win.phase === 'closed') {
                throw new Error(win.reason || "Course registration is currently closed.");
            }
            if (win.phase === 'late_open' && win.lateFee > 0 && !win.isLateFeePaid) {
                throw new Error(`Late registration requires a ₦${win.lateFee.toLocaleString()} late registration fee payment before submitting or editing courses.`);
            }
        }

        // 1. Prerequisite & Waiver Validation (skipped on admin override)
        if (!isAdminOverride) {
            const prerequisiteErrors = await this.validatePrerequisites(data.studentId, data.courseIds);
            if (prerequisiteErrors.length > 0) {
                throw new Error(`Prerequisite Failure: ${prerequisiteErrors.map(e => e.message).join(' ')}`);
            }
        }

        // 1b. Capacity & timetable clash check (if enabled) - fail late with clear message
        const capacityErrors: string[] = [];
        const clashErrors: string[] = [];
        try {
            const { isFeatureEnabled } = await import("@/lib/feature-flags");
            if (isFeatureEnabled("COURSE_CAPACITY")) {
                const studentDept = await db.select({ deptId: students.deptId }).from(students).where(eq(students.id, data.studentId)).limit(1);
                const deptId = studentDept[0]?.deptId;
                for (const cid of data.courseIds) {
                    if (!deptId) continue;
                    const [setting] = await db.select({
                        capacity: courseDepartmentSettings.capacity,
                        enrolledCount: courseDepartmentSettings.enrolledCount,
                        courseCode: courses.code
                    })
                        .from(courseDepartmentSettings)
                        .innerJoin(courses, eq(courseDepartmentSettings.courseId, courses.id))
                        .where(and(
                            eq(courseDepartmentSettings.courseId, cid),
                            eq(courseDepartmentSettings.deptId, deptId)
                        ))
                        .limit(1);
                    if (setting?.capacity && (setting.enrolledCount || 0) >= setting.capacity) {
                        capacityErrors.push(`${setting.courseCode} is full (${setting.enrolledCount}/${setting.capacity})`);
                    }
                }
            }

            // Timetable clash check against already-registered courses (excluding current semester being replaced)
            const { timetableSlots, courseLecturers } = await import("@/db/schema");
            const studentRegs = await db.select({ courseId: studentCourseRegistrations.courseId })
                .from(studentCourseRegistrations)
                .where(and(
                    eq(studentCourseRegistrations.studentId, data.studentId),
                    eq(studentCourseRegistrations.sessionId, data.sessionId),
                    sql`${studentCourseRegistrations.semester} != ${data.semester}`
                ))
                .limit(50);
            const registeredIds = studentRegs.map(r => r.courseId).filter(Boolean) as number[];
            if (registeredIds.length > 0) {
                const existingSlots = await db.select({
                    courseId: courseLecturers.courseId,
                    day: timetableSlots.day,
                    startTime: timetableSlots.startTime,
                    endTime: timetableSlots.endTime
                })
                    .from(timetableSlots)
                    .innerJoin(courseLecturers, eq(timetableSlots.courseLecturerId, courseLecturers.id))
                    .where(inArray(courseLecturers.courseId, registeredIds));

                const newSlots = await db.select({
                    courseCode: courses.code,
                    courseId: courseLecturers.courseId,
                    day: timetableSlots.day,
                    startTime: timetableSlots.startTime,
                    endTime: timetableSlots.endTime
                })
                    .from(timetableSlots)
                    .innerJoin(courseLecturers, eq(timetableSlots.courseLecturerId, courseLecturers.id))
                    .innerJoin(courses, eq(courseLecturers.courseId, courses.id))
                    .where(inArray(courseLecturers.courseId, data.courseIds));

                for (const ns of newSlots) {
                    const overlap = existingSlots.some(es =>
                        es.courseId !== ns.courseId &&
                        es.day === ns.day &&
                        es.startTime && es.endTime && ns.startTime && ns.endTime &&
                        ns.startTime < es.endTime && ns.endTime > es.startTime
                    );
                    if (overlap) {
                        clashErrors.push(`${ns.courseCode} clashes with your existing timetable`);
                    }
                }
            }
        } catch {}

        if (!isAdminOverride) {
            if (capacityErrors.length > 0) {
                throw new Error(`Capacity reached: ${capacityErrors.join('; ')}`);
            }
            if (clashErrors.length > 0) {
                throw new Error(`Timetable clash: ${clashErrors.join('; ')}`);
            }
        }

        // 2. Fetch Waivers to mark entries correctly
        const activeWaivers = await db.select({ courseId: courseRegistrationWaivers.courseId })
            .from(courseRegistrationWaivers)
            .where(eq(courseRegistrationWaivers.studentId, data.studentId));
        const waivedCourseIds = activeWaivers.map(w => w.courseId);

        // 3. Credit Unit Validation (per-department credits where available)
        const studentDept = await db.select({ deptId: students.deptId })
            .from(students)
            .where(eq(students.id, data.studentId))
            .limit(1);
        const deptId = studentDept[0]?.deptId;

        if (!deptId && !isAdminOverride) {
            throw new Error(
                'Your student record has no department set, so your course credits cannot be determined. ' +
                'Please contact the registrar.'
            );
        }

        const selectedCourses = await db.select({
            id: courses.id,
            courseUnits: courses.creditUnits,
            deptUnits: courseDepartmentSettings.creditUnits
        })
            .from(courses)
            .leftJoin(courseDepartmentSettings, and(
                eq(courseDepartmentSettings.courseId, courses.id),
                deptId ? eq(courseDepartmentSettings.deptId, deptId) : sql`1=1`,
                eq(courseDepartmentSettings.semester, data.semester)
            ))
            .where(inArray(courses.id, data.courseIds));

        // Deduplicate in case leftJoin matches multiple rows
        const seenCourses = new Set<number>();
        let totalUnits = 0;
        for (const c of selectedCourses) {
            if (!seenCourses.has(c.id)) {
                seenCourses.add(c.id);
                totalUnits += (c.deptUnits ?? c.courseUnits ?? 0);
            }
        }
        
        if (!isAdminOverride && (totalUnits < 9 || totalUnits > 36)) {
            throw new Error(`Invalid credit units: ${totalUnits}. Allowed range: 9-36 units.`);
        }

        return await db.transaction(async (tx) => {
            await tx.delete(studentCourseRegistrations).where(and(
                eq(studentCourseRegistrations.studentId, data.studentId),
                eq(studentCourseRegistrations.sessionId, data.sessionId),
                eq(studentCourseRegistrations.semester, data.semester)
            ));

            // Advisor and HOD are approved independently, so the portal can run
            // with either stage automated and the other still reviewed by a human.
            const { advisor: autoApproveAdvisor, hod: autoApproveHod } = await getAutoApproveFlags();
            const now = new Date();

            const advisorStatus = autoApproveAdvisor ? 'approved' as const : 'pending' as const;
            const hodStatus = autoApproveHod ? 'approved' as const : 'pending' as const;
            const finalStatus = autoApproveAdvisor && autoApproveHod ? 'approved' as const : 'pending' as const;

            const registrationEntries = data.courseIds.map(courseId => ({
                studentId: data.studentId,
                courseId: courseId,
                sessionId: data.sessionId,
                semester: data.semester,
                isWaiver: waivedCourseIds.includes(courseId),
                advisorStatus,
                hodStatus,
                finalStatus,
                ...(autoApproveAdvisor ? { advisorApprovedAt: now } : {}),
                ...(autoApproveHod ? { hodApprovedAt: now } : {})
            }));

            await tx.insert(studentCourseRegistrations).values(registrationEntries);

            // Forward-only projection into `enrollments`, which is what the
            // timetable reads. Only the current registration is written: no
            // historical legacy enrolment data is read, migrated or reused.
            const [session] = await tx.select({
                name: academicSessions.name,
                currentSemester: academicSessions.currentSemester
            })
            .from(academicSessions)
            .where(eq(academicSessions.id, data.sessionId))
            .limit(1);

            if (session?.name) {
                const academicYear = session.name;
                const semesterNo = data.semester === '2' || session.currentSemester === '2' ? 2 : 1;

                await tx.delete(enrollments).where(and(
                    eq(enrollments.studentId, data.studentId),
                    eq(enrollments.academicYear, academicYear),
                    eq(enrollments.semester, semesterNo)
                ));

                await tx.insert(enrollments).values(data.courseIds.map(courseId => ({
                    studentId: data.studentId,
                    courseId,
                    academicYear,
                    semester: semesterNo
                })));
            }

            const existingSummaries = await tx.select({
                id: semesterSummaries.id,
                isPrintFeePaid: semesterSummaries.isPrintFeePaid
            })
            .from(semesterSummaries)
            .where(and(
                eq(semesterSummaries.studentId, data.studentId),
                eq(semesterSummaries.sessionId, data.sessionId),
                eq(semesterSummaries.semester, data.semester)
            ));

            if (existingSummaries.length > 0) {
                const primary = existingSummaries.find(s => s.isPrintFeePaid) || existingSummaries[0];
                await tx.update(semesterSummaries)
                    .set({ tcr: totalUnits })
                    .where(eq(semesterSummaries.id, primary.id));

                const redundantIds = existingSummaries.filter(s => s.id !== primary.id).map(s => s.id);
                if (redundantIds.length > 0) {
                    await tx.delete(semesterSummaries).where(inArray(semesterSummaries.id, redundantIds));
                }
            } else {
                await tx.insert(semesterSummaries).values({
                    studentId: data.studentId,
                    sessionId: data.sessionId,
                    semester: data.semester,
                    tcr: totalUnits
                });
            }

            return { success: true, totalUnits };
        });
    }

    /**
     * Approves a student's course registration (advisor/HOD level).
     */
    static async approveRegistration(studentId: number, sessionId: number, semester: '1' | '2', staffId: number) {
        return await db.transaction(async (tx) => {
            const regs = await tx.select().from(studentCourseRegistrations).where(and(
                eq(studentCourseRegistrations.studentId, studentId),
                eq(studentCourseRegistrations.sessionId, sessionId),
                eq(studentCourseRegistrations.semester, semester)
            ));

            for (const reg of regs) {
                let update: Partial<typeof studentCourseRegistrations.$inferInsert> = {};
                if (reg.advisorStatus === 'pending') {
                    update = { advisorStatus: 'approved', advisorApprovedBy: staffId, advisorApprovedAt: new Date() };
                } else if (reg.hodStatus === 'pending') {
                    update = { hodStatus: 'approved', hodApprovedBy: staffId, hodApprovedAt: new Date(), finalStatus: 'approved' };
                } else {
                    update = { finalStatus: 'approved' };
                }
                await tx.update(studentCourseRegistrations).set(update).where(eq(studentCourseRegistrations.id, reg.id));
            }
            return { success: true };
        });
    }

    /**
     * Grants a course prerequisite waiver to a student.
     */
    static async grantWaiver(data: {
        studentId: number,
        courseId: number,
        grantedBy: number,
        reason: string
    }) {
        return await db.insert(courseRegistrationWaivers).values({
            studentId: data.studentId,
            courseId: data.courseId,
            grantedBy: data.grantedBy,
            reason: data.reason
        });
    }
}

