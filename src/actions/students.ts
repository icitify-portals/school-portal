"use strict";
"use server";

import { db } from "@/db/db";
import { users, students, programmes, userRoles, roles, courses, enrollments, quizAttempts, quizResponses, quizQuestions, lessonNotes, quizzes, staffProfiles, departments, systemAuditLogs, academicSessions, admissionApplicationsV2 } from "@/db/schema";
import { eq, inArray, notInArray, sql, or, like, and, desc, isNull, aliasedTable } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { auth } from "@/auth";
import { generateMatricNumber } from "@/actions/matriculation";
import { hasPermission, hasRole } from "@/lib/rbac";
import { isStudentMatricLocked, getLockedMatricStudentIds } from "@/lib/matric-visibility";
import { extractBiodataFields } from "@/lib/applicant-names";
import { inArrayChunked } from "@/lib/db-helpers";

function buildStudyModeCondition(modes: string[]) {
    const cleaned = modes.map((m) => m.trim().toLowerCase()).filter(Boolean);
    if (cleaned.length === 0) return undefined;

    const modeClauses: any[] = [];
    for (const lower of cleaned) {
        if (lower.includes("elearning") || lower.includes("e-learning") || lower.includes("e_learning")) {
            modeClauses.push(
                sql`LOWER(${students.studyMode}) IN ('elearning', 'e-learning', 'e_learning')`
            );
        } else if (lower.includes("part") || lower.includes("dpp")) {
            modeClauses.push(
                or(
                    sql`LOWER(${students.studyMode}) IN ('part-time', 'part_time', 'dpp')`,
                    like(students.matricNumber, 'DPP/%')
                )
            );
        } else if (lower.includes("full")) {
            modeClauses.push(
                and(
                    or(
                        sql`LOWER(${students.studyMode}) IN ('full-time', 'full_time')`,
                        isNull(students.studyMode)
                    ),
                    sql`(${students.matricNumber} IS NULL OR ${students.matricNumber} NOT LIKE 'DPP/%')`
                )
            );
        }
    }

    if (modeClauses.length === 1) return modeClauses[0];
    if (modeClauses.length > 1) return or(...modeClauses);
    return undefined;
}

export async function getStudents(options: { search?: string, page?: number, pageSize?: number, level?: number | string, sessionId?: string, semester?: string, departmentId?: number, programmeId?: number, studyMode?: string, status?: string, graduationYear?: number | string, graduationYears?: string[] } = {}) {
    try {
        const allowed = await hasPermission("students.view") || 
            await hasPermission("students.manage") || 
            await hasPermission("admin.students.manage") || 
            await hasRole(["admin", "superadmin", "icitify_dev", "registrar", "admission_officer", "record_officer", "ict_manager", "bursar", "bursary", "accountant"]);
        if (!allowed) {
            // Check if user is HOD/Dean or has relevant roles as fallback
            const session = await auth();
            const userRole = (session?.user as any)?.role?.toLowerCase() || "";
            if (!["hod", "dean"].includes(userRole)) {
                return { success: true, data: [], totalCount: 0 };
            }
        }

        const { search = "", page = 1, pageSize = 10, level, sessionId, semester } = options;
        const offset = (page - 1) * pageSize;
        const searchPattern = `%${search}%`;

        // Enforce role-based department and faculty scopes
        const session = await auth();
        const userRole = (session?.user as any)?.role?.toLowerCase() || "";
        const actorId = session?.user?.id ? parseInt(session.user.id) : null;

        let scopeCondition: any = undefined;

        if (userRole === "hod" && actorId) {
            const [profile] = await db.select({ departmentId: staffProfiles.departmentId })
                .from(staffProfiles)
                .where(eq(staffProfiles.userId, actorId))
                .limit(1);
            const hodDeptId = profile?.departmentId;
            if (!hodDeptId) {
                return { success: true, data: [], totalCount: 0 };
            }
            scopeCondition = eq(students.deptId, hodDeptId);
        } else if (userRole === "dean" && actorId) {
            const [profile] = await db.select({ facultyId: departments.facultyId })
                .from(staffProfiles)
                .leftJoin(departments, eq(staffProfiles.departmentId, departments.id))
                .where(eq(staffProfiles.userId, actorId))
                .limit(1);
            const deanFacultyId = profile?.facultyId;
            if (!deanFacultyId) {
                return { success: true, data: [], totalCount: 0 };
            }
            const depts = await db.select({ id: departments.id })
                .from(departments)
                .where(eq(departments.facultyId, deanFacultyId));
            const deanDeptIds = depts.map(d => d.id);
            if (deanDeptIds.length === 0) {
                return { success: true, data: [], totalCount: 0 };
            }
            scopeCondition = inArray(students.deptId, deanDeptIds);
        }

        let levelCondition: any = undefined;
        const activeOnlyUnlessExplicit = (!options.status || options.status === "all" || options.status === "active" || options.status === "applicant" || options.status === "unlocked")
            ? eq(students.status, 'active')
            : sql`(${students.status} NOT IN ('nd_graduant', 'nd_graduated', 'hnd_graduant', 'hnd_graduated') OR ${students.status} IS NULL)`;

        if (typeof level === 'string') {
            switch(level) {
                case "ND 1":
                    levelCondition = and(
                        eq(students.currentLevel, 1), 
                        or(eq(students.programmeType, 'ND'), eq(programmes.programmeType, 'ND')),
                        eq(students.status, 'active')
                    );
                    break;
                case "ND 2":
                    levelCondition = and(
                        eq(students.currentLevel, 2), 
                        or(eq(students.programmeType, 'ND'), eq(programmes.programmeType, 'ND')),
                        eq(students.status, 'active')
                    );
                    break;
                case "ND_GRADUANT":
                case "ND_GRADUATED":
                case "ND Graduant":
                case "ND Graduated":
                    levelCondition = or(eq(students.status, 'nd_graduant'), eq(students.status, 'nd_graduated'));
                    break;
                case "HND 1":
                    levelCondition = and(
                        eq(students.currentLevel, 1), 
                        or(eq(students.programmeType, 'HND'), eq(programmes.programmeType, 'HND')),
                        eq(students.status, 'active')
                    );
                    break;
                case "HND 2":
                    levelCondition = and(
                        eq(students.currentLevel, 2), 
                        or(eq(students.programmeType, 'HND'), eq(programmes.programmeType, 'HND')),
                        eq(students.status, 'active')
                    );
                    break;
                case "ND 2 & HND 2":
                case "ND 2, HND 2":
                case "LEVEL_2":
                    levelCondition = and(
                        eq(students.currentLevel, 2),
                        or(
                            eq(students.programmeType, 'ND'),
                            eq(students.programmeType, 'HND'),
                            eq(programmes.programmeType, 'ND'),
                            eq(programmes.programmeType, 'HND')
                        ),
                        eq(students.status, 'active')
                    );
                    break;
                case "ND 1 & HND 1":
                case "ND 1, HND 1":
                case "LEVEL_1":
                    levelCondition = and(
                        eq(students.currentLevel, 1),
                        or(
                            eq(students.programmeType, 'ND'),
                            eq(students.programmeType, 'HND'),
                            eq(programmes.programmeType, 'ND'),
                            eq(programmes.programmeType, 'HND')
                        ),
                        eq(students.status, 'active')
                    );
                    break;
                case "HND_GRADUANT":
                case "HND_GRADUATED":
                case "HND Graduant":
                case "HND Graduated":
                    levelCondition = or(eq(students.status, 'hnd_graduant'), eq(students.status, 'hnd_graduated'));
                    break;
                default:
                    if (!isNaN(Number(level))) {
                        levelCondition = eq(students.currentLevel, Number(level));
                    }
            }
        } else if (level !== undefined && level !== null) {
            levelCondition = eq(students.currentLevel, level);
        }

        const departmentCondition = options.departmentId ? eq(students.deptId, options.departmentId) : undefined;
        const programmeCondition = options.programmeId ? eq(students.programmeId, options.programmeId) : undefined;
        const studyModeCondition = options.studyMode ? buildStudyModeCondition([options.studyMode]) : undefined;

        // Status filter. A graduant *level* already encodes a status, so when one
        // of those levels is selected we skip this to avoid an impossible
        // ACTIVE + graduant combination.
        const levelImpliesGraduantStatus = level === "ND_GRADUANT" || level === "ND_GRADUATED"
            || level === "ND Graduant" || level === "ND Graduated"
            || level === "HND_GRADUANT" || level === "HND_GRADUATED"
            || level === "HND Graduant" || level === "HND Graduated";

        let statusCondition: any = undefined;
        if (!levelImpliesGraduantStatus && options.status && options.status !== "all") {
            if (options.status === "graduant") {
                statusCondition = sql`${students.status} IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated')`;
            } else if (options.status === "inactive") {
                statusCondition = sql`${students.status} IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated','suspended','withdrawn','rusticated')`;
            } else if (options.status === "nd_graduant") {
                statusCondition = sql`${students.status} IN ('nd_graduant', 'nd_graduated')`;
            } else if (options.status === "hnd_graduant") {
                statusCondition = sql`${students.status} IN ('hnd_graduant', 'hnd_graduated')`;
            } else if (options.status === "applicant") {
                const lockedSet = await getLockedMatricStudentIds();
                const lockedArr = Array.from(lockedSet);
                statusCondition = lockedArr.length > 0
                    ? inArray(students.id, lockedArr)
                    : sql`1 = 0`;
            } else if (options.status === "unlocked") {
                const lockedSet = await getLockedMatricStudentIds();
                const lockedArr = Array.from(lockedSet);
                statusCondition = lockedArr.length > 0
                    ? and(eq(students.status, 'active'), notInArray(students.id, lockedArr))
                    : eq(students.status, 'active');
            } else {
                statusCondition = sql`${students.status} = ${options.status}`;
            }
        }

        const multiGradYears = Array.isArray(options.graduationYears) ? options.graduationYears.filter(Boolean) : [];
        let graduationYearCondition: any = undefined;
        if (multiGradYears.length > 0) {
            const yrClauses: any[] = [];
            for (const gy of multiGradYears) {
                if (gy === "unassigned") {
                    yrClauses.push(isNull(students.graduatedAt));
                } else if (!isNaN(Number(gy))) {
                    yrClauses.push(sql`YEAR(${students.graduatedAt}) = ${Number(gy)}`);
                }
            }
            if (yrClauses.length > 0) {
                graduationYearCondition = and(
                    yrClauses.length === 1 ? yrClauses[0] : or(...yrClauses),
                    sql`${students.status} IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated')`
                );
            }
        } else if (options.graduationYear === "unassigned") {
            graduationYearCondition = and(
                isNull(students.graduatedAt),
                sql`${students.status} IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated')`
            );
        } else if (options.graduationYear && !isNaN(Number(options.graduationYear))) {
            graduationYearCondition = and(
                sql`YEAR(${students.graduatedAt}) = ${Number(options.graduationYear)}`,
                sql`${students.status} IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated')`
            );
        }

        // Session filter. "unassigned" buckets students with no current session,
        // which is the single largest cohort in the legacy data.
        let sessionCondition: any = undefined;
        if (sessionId === "unassigned") {
            sessionCondition = and(
                isNull(students.currentSessionId),
                isNull(students.admissionSessionId)
            );
        } else if (sessionId && !isNaN(Number(sessionId))) {
            const sid = Number(sessionId);
            // Match students whose current session is this session, admission session is this session, OR who have an enrollment in this session
            const hasEnrollmentsQuery = db.select({ studentId: enrollments.studentId })
                .from(enrollments)
                .where(eq(enrollments.sessionId, sid));
            
            sessionCondition = or(
                eq(students.currentSessionId, sid),
                eq(students.admissionSessionId, sid),
                inArray(students.id, hasEnrollmentsQuery)
            );
        }

        const semesterCondition = semester && !isNaN(Number(semester))
            ? eq(students.currentSemester, Number(semester))
            : undefined;

        const countConditions = [
            // Soft-deleted students must not appear in the admin directory,
            // otherwise records removed via the incomplete-admissions review
            // would keep showing up here.
            isNull(students.deletedAt),
            levelCondition,
            departmentCondition,
            programmeCondition,
            studyModeCondition,
            statusCondition,
            graduationYearCondition,
            sessionCondition,
            semesterCondition,
            search ? or(
                like(users.name, searchPattern),
                like(users.email, searchPattern),
                like(users.phone, searchPattern),
                like(students.matricNumber, searchPattern),
                like(students.firstName, searchPattern),
                like(students.lastName, searchPattern),
                like(programmes.name, searchPattern)
            ) : undefined,
            scopeCondition
        ].filter(Boolean);

        const countWhere = countConditions.length > 0 ? and(...countConditions) : undefined;

        // 1. Get total count
        const [countRes] = await db.select({ count: sql<number>`count(*)` })
            .from(students)
            .leftJoin(users, eq(students.userId, users.id))
            .leftJoin(programmes, eq(students.programmeId, programmes.id))
            .where(countWhere);
        const totalCount = countRes?.count || 0;

        // 2. Fetch paginated data. academic_sessions is joined twice (current +
        // admission), so the second join needs an alias to be addressable.
        const admissionSession = aliasedTable(academicSessions, "admission_session");

        const studentRows = await db.select({
            student: students,
            user: users,
            programme: programmes,
            currentSession: {
                id: academicSessions.id,
                name: academicSessions.name,
                status: academicSessions.status,
                isCurrent: academicSessions.isCurrent
            },
            admissionSession: {
                id: admissionSession.id,
                name: admissionSession.name
            }
        })
            .from(students)
            .leftJoin(users, eq(students.userId, users.id))
            .leftJoin(programmes, eq(students.programmeId, programmes.id))
            .leftJoin(academicSessions, eq(students.currentSessionId, academicSessions.id))
            .leftJoin(admissionSession, eq(students.admissionSessionId, admissionSession.id))
            .where(countWhere)
            .orderBy(desc(students.id))
            .limit(pageSize)
            .offset(offset);

        return {
            success: true,
            data: studentRows.map(r => ({
                ...r.student,
                user: r.user,
                programme: r.programme,
                currentSession: r.currentSession?.id ? r.currentSession : null,
                admissionSession: r.admissionSession?.id ? r.admissionSession : null
            })),
            totalCount
        };
    } catch (error) {
        console.error("Failed to fetch students:", error);
        return { success: false, error: "Failed to fetch students", data: [], totalCount: 0 };
    }
}

function escapeCsv(val: any): string {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
}

export async function exportStudentsAction(options: { 
    search?: string; 
    level?: number | string; 
    levels?: string[];
    sessionId?: string; 
    semester?: string; 
    departmentId?: number; 
    departmentIds?: number[];
    programmeId?: number; 
    programmeIds?: number[];
    studyModes?: string[];
    status?: string; 
    graduationYear?: number | string; 
    graduationYears?: string[];
    financialStatus?: "all" | "locked" | "clear";
} = {}) {
    try {
        const allowed = await hasPermission("students.view") || 
            await hasPermission("students.manage") || 
            await hasPermission("admin.students.manage") || 
            await hasRole(["admin", "superadmin", "icitify_dev", "registrar", "admission_officer", "record_officer", "ict_manager", "bursar", "bursary", "accountant", "hod", "dean"]);
        if (!allowed) {
            return { success: false, error: "Access denied." };
        }

        const { search = "", level, sessionId, semester } = options;
        const searchPattern = `%${search}%`;

        // Enforce role-based department and faculty scopes
        const session = await auth();
        const userRole = (session?.user as any)?.role?.toLowerCase() || "";
        const actorId = session?.user?.id ? parseInt(session.user.id) : null;

        let scopeCondition: any = undefined;

        if (userRole === "hod" && actorId) {
            const [profile] = await db.select({ departmentId: staffProfiles.departmentId })
                .from(staffProfiles)
                .where(eq(staffProfiles.userId, actorId))
                .limit(1);
            const hodDeptId = profile?.departmentId;
            if (!hodDeptId) {
                return { success: true, csvData: "", filename: "empty.csv", count: 0 };
            }
            scopeCondition = eq(students.deptId, hodDeptId);
        } else if (userRole === "dean" && actorId) {
            const [profile] = await db.select({ facultyId: departments.facultyId })
                .from(staffProfiles)
                .leftJoin(departments, eq(staffProfiles.departmentId, departments.id))
                .where(eq(staffProfiles.userId, actorId))
                .limit(1);
            const deanFacultyId = profile?.facultyId;
            if (!deanFacultyId) {
                return { success: true, csvData: "", filename: "empty.csv", count: 0 };
            }
            const depts = await db.select({ id: departments.id })
                .from(departments)
                .where(eq(departments.facultyId, deanFacultyId));
            const deanDeptIds = depts.map(d => d.id);
            if (deanDeptIds.length === 0) {
                return { success: true, csvData: "", filename: "empty.csv", count: 0 };
            }
            scopeCondition = inArray(students.deptId, deanDeptIds);
        }

        let levelCondition: any = undefined;
        const activeOnlyUnlessExplicit = (!options.status || options.status === "all" || options.status === "active" || options.status === "applicant" || options.status === "unlocked")
            ? eq(students.status, 'active')
            : sql`(${students.status} NOT IN ('nd_graduant', 'nd_graduated', 'hnd_graduant', 'hnd_graduated') OR ${students.status} IS NULL)`;

        const buildSingleLevelClause = (lvl: string) => {
            switch (lvl) {
                case "ND 1":
                    return and(
                        eq(students.currentLevel, 1),
                        or(eq(students.programmeType, 'ND'), eq(programmes.programmeType, 'ND')),
                        eq(students.status, 'active')
                    );
                case "ND 2":
                    return and(
                        eq(students.currentLevel, 2),
                        or(eq(students.programmeType, 'ND'), eq(programmes.programmeType, 'ND')),
                        eq(students.status, 'active')
                    );
                case "ND_GRADUANT":
                case "ND_GRADUATED":
                case "ND Graduant":
                case "ND Graduated":
                    return or(eq(students.status, 'nd_graduant'), eq(students.status, 'nd_graduated'));
                case "HND 1":
                    return and(
                        eq(students.currentLevel, 1),
                        or(eq(students.programmeType, 'HND'), eq(programmes.programmeType, 'HND')),
                        eq(students.status, 'active')
                    );
                case "HND 2":
                    return and(
                        eq(students.currentLevel, 2),
                        or(eq(students.programmeType, 'HND'), eq(programmes.programmeType, 'HND')),
                        eq(students.status, 'active')
                    );
                case "ND 2 & HND 2":
                case "ND 2, HND 2":
                case "LEVEL_2":
                    return and(
                        eq(students.currentLevel, 2),
                        or(
                            eq(students.programmeType, 'ND'),
                            eq(students.programmeType, 'HND'),
                            eq(programmes.programmeType, 'ND'),
                            eq(programmes.programmeType, 'HND')
                        ),
                        eq(students.status, 'active')
                    );
                case "ND 1 & HND 1":
                case "ND 1, HND 1":
                case "LEVEL_1":
                    return and(
                        eq(students.currentLevel, 1),
                        or(
                            eq(students.programmeType, 'ND'),
                            eq(students.programmeType, 'HND'),
                            eq(programmes.programmeType, 'ND'),
                            eq(programmes.programmeType, 'HND')
                        ),
                        eq(students.status, 'active')
                    );
                case "HND_GRADUANT":
                case "HND_GRADUATED":
                case "HND Graduant":
                case "HND Graduated":
                    return or(eq(students.status, 'hnd_graduant'), eq(students.status, 'hnd_graduated'));
                default:
                    if (!isNaN(Number(lvl))) {
                        return eq(students.currentLevel, Number(lvl));
                    }
                    return undefined;
            }
        };

        const multiLevels = Array.isArray(options.levels) ? options.levels.filter(Boolean) : [];
        if (multiLevels.length > 0) {
            const clauses = multiLevels.map(buildSingleLevelClause).filter(Boolean);
            if (clauses.length === 1) levelCondition = clauses[0];
            else if (clauses.length > 1) levelCondition = or(...clauses);
        } else if (typeof level === 'string') {
            levelCondition = buildSingleLevelClause(level);
        } else if (level !== undefined && level !== null) {
            levelCondition = eq(students.currentLevel, level);
        }

        const multiDeptIds = Array.isArray(options.departmentIds) ? options.departmentIds.map(Number).filter(n => !isNaN(n) && n > 0) : [];
        const departmentCondition = multiDeptIds.length > 0
            ? inArray(students.deptId, multiDeptIds)
            : options.departmentId
                ? eq(students.deptId, options.departmentId)
                : undefined;

        const multiProgIds = Array.isArray(options.programmeIds) ? options.programmeIds.map(Number).filter(n => !isNaN(n) && n > 0) : [];
        const programmeCondition = multiProgIds.length > 0
            ? inArray(students.programmeId, multiProgIds)
            : options.programmeId
                ? eq(students.programmeId, options.programmeId)
                : undefined;

        const multiStudyModes = Array.isArray(options.studyModes) ? options.studyModes.filter(Boolean) : [];
        const studyModeCondition = buildStudyModeCondition(multiStudyModes);

        const financialCondition = options.financialStatus === "locked"
            ? eq(students.isFinanciallyLocked, true)
            : options.financialStatus === "clear"
                ? eq(students.isFinanciallyLocked, false)
                : undefined;

        const levelImpliesGraduantStatus = multiLevels.length > 0
            || level === "ND_GRADUANT" || level === "ND_GRADUATED"
            || level === "ND Graduant" || level === "ND Graduated"
            || level === "HND_GRADUANT" || level === "HND_GRADUATED"
            || level === "HND Graduant" || level === "HND Graduated";

        let statusCondition: any = undefined;
        if (!levelImpliesGraduantStatus && options.status && options.status !== "all") {
            if (options.status === "graduant") {
                statusCondition = sql`${students.status} IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated')`;
            } else if (options.status === "inactive") {
                statusCondition = sql`${students.status} IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated','suspended','withdrawn','rusticated')`;
            } else if (options.status === "nd_graduant") {
                statusCondition = sql`${students.status} IN ('nd_graduant', 'nd_graduated')`;
            } else if (options.status === "hnd_graduant") {
                statusCondition = sql`${students.status} IN ('hnd_graduant', 'hnd_graduated')`;
            } else if (options.status === "applicant") {
                const lockedSet = await getLockedMatricStudentIds();
                const lockedArr = Array.from(lockedSet);
                statusCondition = lockedArr.length > 0
                    ? inArray(students.id, lockedArr)
                    : sql`1 = 0`;
            } else if (options.status === "unlocked") {
                const lockedSet = await getLockedMatricStudentIds();
                const lockedArr = Array.from(lockedSet);
                statusCondition = lockedArr.length > 0
                    ? and(eq(students.status, 'active'), notInArray(students.id, lockedArr))
                    : eq(students.status, 'active');
            } else {
                statusCondition = sql`${students.status} = ${options.status}`;
            }
        }

        const multiGradYears = Array.isArray(options.graduationYears) ? options.graduationYears.filter(Boolean) : [];
        let graduationYearCondition: any = undefined;
        if (multiGradYears.length > 0) {
            const yrClauses: any[] = [];
            for (const gy of multiGradYears) {
                if (gy === "unassigned") {
                    yrClauses.push(isNull(students.graduatedAt));
                } else if (!isNaN(Number(gy))) {
                    yrClauses.push(sql`YEAR(${students.graduatedAt}) = ${Number(gy)}`);
                }
            }
            if (yrClauses.length > 0) {
                graduationYearCondition = and(
                    yrClauses.length === 1 ? yrClauses[0] : or(...yrClauses),
                    sql`${students.status} IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated')`
                );
            }
        } else if (options.graduationYear === "unassigned") {
            graduationYearCondition = and(
                isNull(students.graduatedAt),
                sql`${students.status} IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated')`
            );
        } else if (options.graduationYear && !isNaN(Number(options.graduationYear))) {
            graduationYearCondition = and(
                sql`YEAR(${students.graduatedAt}) = ${Number(options.graduationYear)}`,
                sql`${students.status} IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated')`
            );
        }

        let sessionCondition: any = undefined;
        if (sessionId === "unassigned") {
            sessionCondition = and(
                isNull(students.currentSessionId),
                isNull(students.admissionSessionId)
            );
        } else if (sessionId && !isNaN(Number(sessionId))) {
            const sid = Number(sessionId);
            const hasEnrollmentsQuery = db.select({ studentId: enrollments.studentId })
                .from(enrollments)
                .where(eq(enrollments.sessionId, sid));
            
            sessionCondition = or(
                eq(students.currentSessionId, sid),
                eq(students.admissionSessionId, sid),
                inArray(students.id, hasEnrollmentsQuery)
            );
        }

        const semesterCondition = semester && !isNaN(Number(semester))
            ? eq(students.currentSemester, Number(semester))
            : undefined;

        const countConditions = [
            isNull(students.deletedAt),
            levelCondition,
            departmentCondition,
            programmeCondition,
            studyModeCondition,
            financialCondition,
            statusCondition,
            graduationYearCondition,
            sessionCondition,
            semesterCondition,
            search ? or(
                like(users.name, searchPattern),
                like(users.email, searchPattern),
                like(users.phone, searchPattern),
                like(students.matricNumber, searchPattern),
                like(students.firstName, searchPattern),
                like(students.lastName, searchPattern),
                like(programmes.name, searchPattern)
            ) : undefined,
            scopeCondition
        ].filter(Boolean);

        const countWhere = countConditions.length > 0 ? and(...countConditions) : undefined;

        const admissionSession = aliasedTable(academicSessions, "admission_session");

        const studentRows = await db.select({
            student: students,
            user: users,
            programme: programmes,
            department: departments,
            currentSession: {
                id: academicSessions.id,
                name: academicSessions.name,
            },
            admissionSession: {
                id: admissionSession.id,
                name: admissionSession.name
            }
        })
            .from(students)
            .leftJoin(users, eq(students.userId, users.id))
            .leftJoin(programmes, eq(students.programmeId, programmes.id))
            .leftJoin(departments, eq(students.deptId, departments.id))
            .leftJoin(academicSessions, eq(students.currentSessionId, academicSessions.id))
            .leftJoin(admissionSession, eq(students.admissionSessionId, admissionSession.id))
            .where(countWhere)
            .orderBy(departments.name, students.programmeType, students.currentLevel, students.matricNumber);

        // Fetch linked admission applications in chunks for biodata fallback
        const studentIds = studentRows.map(r => r.student.id).filter(Boolean);
        const appByStudentId = new Map<number, any>();
        if (studentIds.length > 0) {
            const apps = await db.select({
                id: admissionApplicationsV2.id,
                studentId: admissionApplicationsV2.studentId,
                applicantId: admissionApplicationsV2.applicantId,
                formNumber: admissionApplicationsV2.formNumber,
                applicationNumber: admissionApplicationsV2.applicationNumber,
                nin: admissionApplicationsV2.nin,
                jambRegNumber: admissionApplicationsV2.jambRegNumber,
                data: admissionApplicationsV2.data,
            })
            .from(admissionApplicationsV2)
            .where(inArrayChunked(admissionApplicationsV2.studentId, studentIds));
            for (const a of apps) {
                if (a.studentId) appByStudentId.set(a.studentId, a);
            }
        }

        const lockedStudentIds = studentIds.length > 0
            ? await getLockedMatricStudentIds(studentIds)
            : new Set<number>();

        const headers = [
            "S/N",
            "Matriculation Number",
            "Surname",
            "First Name",
            "Middle Name",
            "Gender",
            "Date of Birth",
            "State of Origin",
            "LGA",
            "NIN",
            "Phone Number",
            "Email",
            "JAMB No",
            "Level",
            "Study Mode",
            "Programme",
            "Department",
            "Academic Session",
            "Matric Visibility",
            "Application Number",
            "Status",
            "Graduation Year",
            "Payment Locked",
            "Financial Locked"
        ];

        const records = studentRows.map((r, index) => {
            const s = r.student;
            const u = r.user;
            const p = r.programme;
            const d = r.department;
            const app = appByStudentId.get(s.id) || null;
            let formData: any = {};
            if (app?.data) {
                try { formData = typeof app.data === 'string' ? JSON.parse(app.data) : app.data; } catch {}
            }

            const bio = extractBiodataFields({
                formData,
                student: s,
                user: u,
                application: app,
            });

            const levelLabel = s.status === 'nd_graduant' || s.status === 'nd_graduated'
                ? 'ND Graduant'
                : s.status === 'hnd_graduant' || s.status === 'hnd_graduated'
                    ? 'HND Graduant'
                    : s.currentLevel
                        ? `${s.programmeType || p?.programmeType || ""} ${s.currentLevel}`.trim()
                        : (s.programmeType || p?.programmeType || "");

            const academicSessionName = r.currentSession?.name
                || r.admissionSession?.name
                || (s.admissionYear ? `${s.admissionYear}/${s.admissionYear + 1}` : "2026/2027");

            const isLocked = lockedStudentIds.has(s.id);
            const matricVisibility = s.matricNumber
                ? (isLocked ? "Hidden from Student (NELFUND Ready)" : "Unlocked (Fees Paid)")
                : "Not Assigned";

            const rawStudyMode = String(s.studyMode || "").toLowerCase();
            const studyModeLabel = (rawStudyMode === "elearning" || rawStudyMode === "e-learning")
                ? "E-Learning"
                : (rawStudyMode === "part-time" || rawStudyMode === "part_time" || rawStudyMode === "dpp" || String(s.matricNumber || "").startsWith("DPP/"))
                    ? "Part-Time"
                    : "Full-Time";

            return {
                'S/N': index + 1,
                'Matriculation Number': s.matricNumber || formData.matricNumber || "",
                'Surname': bio.surname,
                'First Name': bio.firstName,
                'Middle Name': bio.middleName,
                'Gender': bio.gender,
                'Date of Birth': bio.dob,
                'State of Origin': bio.stateOfOrigin,
                'LGA': bio.lga,
                'NIN': bio.nin,
                'Phone Number': bio.phone,
                'Email': bio.email,
                'JAMB No': bio.jambNumber,
                'Level': levelLabel,
                'Study Mode': studyModeLabel,
                'Programme': p?.name || "",
                'Department': d?.name || "",
                'Academic Session': academicSessionName,
                'Matric Visibility': matricVisibility,
                'Application Number': s.admissionNumber || app?.formNumber || app?.applicationNumber || "",
                'Status': s.status || "",
                'Graduation Year': s.graduatedAt ? String(new Date(s.graduatedAt).getFullYear()) : "",
                'Payment Locked': s.isPaymentLocked ? "Yes" : "No",
                'Financial Locked': s.isFinanciallyLocked ? "Yes" : "No"
            };
        });

        const rows = records.map(rec => headers.map(h => escapeCsv((rec as any)[h])).join(","));
        const csvData = "\uFEFF" + [headers.map(escapeCsv).join(","), ...rows].join("\r\n");

        let tag = "students";
        if (options.sessionId && !isNaN(Number(options.sessionId))) {
            const [sess] = await db.select({ name: academicSessions.name }).from(academicSessions).where(eq(academicSessions.id, Number(options.sessionId))).limit(1);
            if (sess?.name) tag += `_${sess.name.replace(/[\/\\]/g, "_")}`;
        }
        if (options.programmeId && !isNaN(Number(options.programmeId))) {
            const [prog] = await db.select({ code: programmes.code, name: programmes.name }).from(programmes).where(eq(programmes.id, Number(options.programmeId))).limit(1);
            if (prog?.code || prog?.name) tag += `_${(prog.code || prog.name).replace(/[\/\s]/g, "_")}`;
        }
        if (multiLevels.length > 0) {
            tag += `_${multiLevels.map(l => l.replace(/[\/\s]/g, "")).join("_")}`;
        } else if (options.level) {
            tag += `_${String(options.level).replace(/[\/\s]/g, "_")}`;
        }
        if (multiStudyModes.length > 0) {
            tag += `_${multiStudyModes.join("_")}`;
        }
        if (options.status && options.status !== "all" && multiLevels.length === 0) {
            tag += `_${String(options.status).replace(/[\/\s]/g, "_")}`;
        }
        if (multiGradYears.length > 0) {
            tag += `_grad_${multiGradYears.join("_")}`;
        } else if (options.graduationYear) {
            tag += `_grad_${String(options.graduationYear).replace(/[\/\s]/g, "_")}`;
        }

        const filename = `${tag}_export_${new Date().toISOString().split('T')[0]}.csv`;

        return {
            success: true,
            csvData,
            records,
            filename,
            count: studentRows.length
        };
    } catch (error: any) {
        console.error("Failed to export students:", error);
        return { success: false, error: error.message || "Failed to export students", csvData: "", records: [], filename: "", count: 0 };
    }
}

/**
 * Session options for the admin student filter.
 *
 * Deliberately does NOT de-duplicate by name: the legacy data contains two
 * distinct sessions both named "2025/2026" (ids 3 and 41) and two named
 * "2023/2024" (ids 1 and 38). Collapsing them would filter students into the
 * wrong bucket, so every id is returned and labelled.
 */
export async function getStudentSessionOptions() {
    try {
        const allowed = await hasPermission("students.view") || 
            await hasPermission("students.manage") || 
            await hasPermission("admin.students.manage") || 
            await hasRole(["admin", "superadmin", "icitify_dev", "registrar", "admission_officer", "record_officer", "ict_manager", "bursar", "bursary", "accountant"]);
        if (!allowed) return { success: false, error: "Access denied", sessions: [], unassignedCount: 0, graduationYears: [] };

        // Counts are intentionally restricted to ACTIVE students: graduants and
        // other non-active statuses are excluded from the per-session tally so
        // it matches the active-student count. Graduants are reached instead via
        // the Status filter + graduation year.
        const [rows] = await db.execute(sql`
            SELECT s.id,
                   s.name,
                   COALESCE(s.status, '')  AS status,
                   s.is_current,
                   s.start_date,
                   (
                       SELECT COUNT(DISTINCT id)
                       FROM students
                       WHERE (current_session_id = s.id 
                              OR admission_session_id = s.id
                              OR id IN (SELECT student_id FROM enrollments WHERE session_id = s.id))
                         AND deleted_at IS NULL
                   ) AS student_count
            FROM academic_sessions s
            ORDER BY s.is_current DESC, s.id DESC
        `) as unknown as [Array<Record<string, any>>];

        const [unassigned] = await db.execute(sql`
            SELECT COUNT(*) AS c FROM students
            WHERE current_session_id IS NULL AND admission_session_id IS NULL AND deleted_at IS NULL
        `) as unknown as [Array<Record<string, any>>];

        // Distinct graduation years available among graduants (for the filter).
        const [yearRows] = await db.execute(sql`
            SELECT DISTINCT YEAR(graduated_at) AS y
            FROM students
            WHERE graduated_at IS NOT NULL AND deleted_at IS NULL
              AND status IN ('nd_graduant','hnd_graduant','nd_graduated','hnd_graduated')
            ORDER BY y DESC
        `) as unknown as [Array<Record<string, any>>];

        // Status counts for quick filter tabs
        const [rawStatusCounts] = await db.execute(sql`
            SELECT status, COUNT(*) AS c
            FROM students
            WHERE deleted_at IS NULL
            GROUP BY status
        `) as unknown as [Array<Record<string, any>>];

        const lockedMatricSet = await getLockedMatricStudentIds();
        const programmesList = await db.select({
            id: programmes.id,
            name: programmes.name,
            deptId: programmes.deptId,
            programmeType: programmes.programmeType
        }).from(programmes);

        const statusCountsMap: Record<string, number> = {
            all: 0,
            active: 0,
            inactive: 0,
            applicant: lockedMatricSet.size,
            nd_graduant: 0,
            hnd_graduant: 0,
            suspended: 0,
            pending_review: 0
        };
        for (const row of rawStatusCounts) {
            const st = String(row.status || '').toLowerCase();
            const cnt = Number(row.c || 0);
            statusCountsMap.all += cnt;
            if (st === 'active') statusCountsMap.active += cnt;
            else if (st === 'nd_graduant' || st === 'nd_graduated') {
                statusCountsMap.nd_graduant += cnt;
                statusCountsMap.inactive += cnt;
            }
            else if (st === 'hnd_graduant' || st === 'hnd_graduated') {
                statusCountsMap.hnd_graduant += cnt;
                statusCountsMap.inactive += cnt;
            }
            else if (st === 'suspended') {
                statusCountsMap.suspended += cnt;
                statusCountsMap.inactive += cnt;
            }
            else if (st === 'withdrawn' || st === 'rusticated') {
                statusCountsMap.inactive += cnt;
            }
            else if (st === 'pending_review') statusCountsMap.pending_review += cnt;
        }

        return {
            success: true,
            sessions: rows.map((r) => ({
                id: Number(r.id),
                name: String(r.name),
                status: r.status || null,
                isCurrent: Boolean(r.is_current),
                startDate: r.start_date ? new Date(r.start_date).toISOString() : null,
                studentCount: Number(r.student_count || 0)
            })),
            programmes: programmesList,
            unassignedCount: Number(unassigned[0]?.c || 0),
            graduationYears: yearRows.map((r) => Number(r.y)).filter((y) => !isNaN(y)),
            statusCounts: statusCountsMap
        };
    } catch (error) {
        console.error("Failed to fetch student session options:", error);
            return { success: false, error: "Failed to fetch sessions", sessions: [], unassignedCount: 0, graduationYears: [] };
    }
}

export async function approveStudent(userId: number, inputMatricNumber?: string) {
    try {
        const allowed = await hasPermission("students.manage") || 
                        await hasPermission("admin.students.manage") || 
                        await hasRole("admin") || 
                        await hasRole("superadmin") || 
                        await hasRole("registrar") || 
                        await hasRole("record_officer");
        if (!allowed) {
            return { success: false, error: "Unauthorized: Insufficient permissions to approve students" };
        }

        const session = await auth();
        const actorId = session?.user?.id ? parseInt(session.user.id) : null;

        const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
        if (!user) return { success: false, error: "User not found" };

        const [studentRecord] = await db.select().from(students).where(eq(students.userId, userId)).limit(1);

        let finalMatricNumber = inputMatricNumber?.trim();
        
        if (!finalMatricNumber && studentRecord) {
            // Fetch department and faculty if possible to generate the best number
            let deptId = undefined;
            let facultyId = undefined;
            if (studentRecord.programmeId) {
                const [prog] = await db.select().from(programmes).where(eq(programmes.id, studentRecord.programmeId)).limit(1);
                if (prog) {
                    // @ts-expect-error - TS2339: Auto-suppressed for build
                    deptId = prog.departmentId || undefined;
                    if (deptId) {
                        const [dept] = await db.select({ facultyId: sql<number>`faculty_id` }).from(sql`departments`).where(eq(sql`id`, deptId)).limit(1);
                        facultyId = dept?.facultyId;
                    }
                }
            }

            const genRes = await generateMatricNumber({
                year: studentRecord.admissionYear || new Date().getFullYear(),
                deptId: deptId,
                facultyId: facultyId,
                studyMode: studentRecord.studyMode || undefined,
                programmeType: studentRecord.programmeType || undefined
            });
            if (genRes.success && genRes.matricNumber) {
                finalMatricNumber = genRes.matricNumber;
            }
        }

        const finalMatricToSave = finalMatricNumber || `PENDING-${userId}`;
        const barcode = `${user.name} | ${finalMatricToSave}`;

        await db.update(students)
            .set({ matricNumber: finalMatricToSave, barcode })
            .where(eq(students.userId, userId));

        if (actorId) {
            await db.insert(systemAuditLogs).values({
                actorId,
                action: 'APPROVE_STUDENT',
                targetId: userId.toString(),
                details: JSON.stringify({ matricNumber: finalMatricToSave, timestamp: new Date() }),
                status: 'success'
            });
        }

        revalidatePath("/admin/students");
        return { success: true };
    } catch (error) {
        console.error("Failed to approve student:", error);
        return { success: false, error: "Failed to approve student" };
    }
}

export async function bulkImportStudents(data: any[]) {
    try {
        const allowed = await hasPermission("students.manage") || 
                        await hasPermission("admin.students.manage") || 
                        await hasRole("admin") || 
                        await hasRole("superadmin") || 
                        await hasRole("registrar") || 
                        await hasRole("record_officer");
        if (!allowed) {
            return { success: false, error: "Unauthorized: Insufficient permissions to import students" };
        }

        const session = await auth();
        const actorId = session?.user?.id ? parseInt(session.user.id) : null;
        const passwordHash = await bcrypt.hash("welcome123", 10);

        // 1. Get the 'student' role ID
        const studentRole = await db.select().from(roles).where(eq(roles.name, "student")).limit(1);
        const roleId = studentRole[0]?.id;

        await db.transaction(async (tx) => {
            for (const row of data) {
                const { name, email, matricNumber, level, programmeId } = row;
                if (!email || !name) continue;

                // Check if user exists
                const existingUser = await tx.select().from(users).where(eq(users.email, email)).limit(1);
                if (existingUser.length > 0) continue;

                // Create User
                const [newUser] = await tx.insert(users).values({
                    name,
                    email,
                    password: passwordHash,
                    role: 'student',
                    requiresPasswordChange: true, // SECURITY FIX M-3a: Force password change on first login
                });

                // Assign granular role if it exists
                if (roleId) {
                    await tx.insert(userRoles).values({
                        userId: newUser.insertId,
                        roleId: roleId
                    });
                }

                // Determine final level based on Mode of Entry
                const rawMode = (row.modeOfEntry || row.studyMode || '').toString().trim().toLowerCase();
                const entryMode = rawMode.includes('part') ? 'Part Time' : 'Full Time';
                const parsedLevel = parseInt(level);
                let finalLevel = isNaN(parsedLevel) ? 1 : parsedLevel;
                if (entryMode === 'DE' && finalLevel === 1) {
                    finalLevel = 2;
                }

                // Parse Admission Year
                const parsedYear = parseInt(row.admissionYear);
                const finalYear = isNaN(parsedYear) ? new Date().getFullYear() : parsedYear;

                let studyMode = 'full-time';
                if (row.studyMode) {
                    const sm = row.studyMode.toLowerCase();
                    if (sm.includes('part')) studyMode = 'part-time';
                    else if (sm.includes('e-learning') || sm.includes('elearning')) studyMode = 'elearning';
                }

                // Create Student Profile
                const barcode = `${name} | ${matricNumber || 'PENDING'}`;
                await tx.insert(students).values({
                    userId: newUser.insertId,
                    matricNumber: matricNumber || null,
                    currentLevel: finalLevel,
                    modeOfEntry: entryMode,
                    studyMode: studyMode as any,
                    admissionYear: finalYear,
                    programmeId: parseInt(programmeId) || null,
                    barcode: barcode
                });
            }
        });

        if (actorId) {
            await db.insert(systemAuditLogs).values({
                actorId,
                action: 'BULK_IMPORT_STUDENTS',
                targetId: 'SYSTEM',
                details: JSON.stringify({ count: data.length, timestamp: new Date() }),
                status: 'success'
            });
        }

        revalidatePath("/admin/students");
        return { success: true, message: `Successfully processed ${data.length} records.` };
    } catch (error) {
        console.error("Bulk Import Error:", error);
        return { success: false, error: "Failed to process bulk import. Ensure email and matric numbers are unique." };
    }
}

export async function getStudentByUserId(userId: number) {
    try {
        const studentRows = await db.select({
            student: students,
            userName: users.name,
        }).from(students)
          .leftJoin(users, eq(students.userId, users.id))
          .where(and(eq(students.userId, userId), isNull(students.deletedAt)))
          .orderBy(
              sql`CASE WHEN ${students.status} = 'active' THEN 0 ELSE 1 END`,
              sql`CASE WHEN ${students.programmeType} = 'HND' THEN 0 ELSE 1 END`,
              desc(students.id)
          )
          .limit(1);

        if (!studentRows.length) return null;
        const row = studentRows[0];
        const student = row.student;
        if ((!student.firstName || !student.lastName) && row.userName) {
            const parts = row.userName.trim().split(/\s+/).filter(Boolean);
            if (!student.firstName) student.firstName = parts[0] || '';
            if (!student.lastName) student.lastName = parts.slice(1).join(' ') || parts[0] || '';
        }

        const session = await auth();
        const callerRole = ((session?.user as any)?.role || '').toLowerCase();
        if (!callerRole || ['student', 'applicant', 'fresher'].includes(callerRole)) {
            const locked = await isStudentMatricLocked({ studentId: student.id, userId });
            if (locked) {
                student.matricNumber = null;
                (student as any).matricLocked = true;
            }
        }

        return student;
    } catch (error) {
        console.error("Failed to fetch student profile:", error);
        return null;
    }
}
export async function getStudentById(id: number) {
    try {
        const [student] = await db.select().from(students).where(eq(students.id, id));
        if (!student) return null;

        const [user] = await db.select().from(users).where(eq(users.id, student.userId!));
        const [programme] = await db.select().from(programmes).where(eq(programmes.id, student.programmeId!));

        return {
            ...student,
            user,
            programme
        };
    } catch (error) {
        console.error("Failed to fetch student by ID:", error);
        return null;
    }
}

export async function getStudentProfile() {
    try {
        const session = await auth();
        if (!session?.user?.id) return null;

        const userId = parseInt(session.user.id);

        const currentSessionTable = aliasedTable(academicSessions, "current_session");
        const admissionSessionTable = aliasedTable(academicSessions, "admission_session");

        let studentRows = await db.select({
            student: students,
            user: users,
            programme: programmes,
            department: departments,
            currentSession: currentSessionTable,
            admissionSession: admissionSessionTable,
        })
            .from(students)
            .leftJoin(users, eq(students.userId, users.id))
            .leftJoin(programmes, eq(students.programmeId, programmes.id))
            .leftJoin(departments, eq(students.deptId, departments.id))
            .leftJoin(currentSessionTable, eq(students.currentSessionId, currentSessionTable.id))
            .leftJoin(admissionSessionTable, eq(students.admissionSessionId, admissionSessionTable.id))
            .where(and(eq(students.userId, userId), isNull(students.deletedAt), sql`${students.matricNumber} IS NOT NULL`))
            .orderBy(
                sql`CASE WHEN ${students.status} = 'active' THEN 0 ELSE 1 END`,
                sql`CASE WHEN ${students.programmeType} = 'HND' THEN 0 ELSE 1 END`,
                desc(students.id)
            )
            .limit(1);

        // Recovery lookup: If user has no active matriculated student row (or only has an old nd_graduant row while an active HND row exists),
        // locate their canonical active student record instead of fabricating a blank ND 1 row.
        if (studentRows.length === 0 || (studentRows[0].student.status === 'nd_graduant' && studentRows[0].student.programmeType === 'ND')) {
            const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
            if (user && (user.role === 'student' || user.role === 'fresher' || user.role === 'applicant')) {
                const cleanEmail = (user.email || '').toLowerCase().replace(/^retired\.\d+\./, '');
                const emailLocalStripped = (cleanEmail.endsWith('@student.fss.edu.ng') || cleanEmail.endsWith('@fssibadan.edu.ng'))
                    ? cleanEmail.split('@')[0].replace(/[^a-z0-9]/gi, '').toUpperCase()
                    : '';
                const cleanPhone = (user.phone || '').trim();
                const nameTokens = (user.name || '').trim().split(/\s+/).filter(w => w.length >= 3);

                const recoveryConditions: any[] = [];
                if (emailLocalStripped.length >= 6) {
                    recoveryConditions.push(sql`REPLACE(REPLACE(UPPER(${students.matricNumber}), '/', ''), '_', '') = ${emailLocalStripped}`);
                }
                if (user.schoolPortalId) {
                    const normPortalId = user.schoolPortalId.trim().toUpperCase();
                    recoveryConditions.push(eq(students.matricNumber, normPortalId));
                }
                if (cleanPhone.length >= 10 && nameTokens.length >= 1) {
                    const anyTokenMatch = or(...nameTokens.map(t =>
                        sql`CONCAT_WS(' ', COALESCE(${students.firstName}, ''), COALESCE(${students.lastName}, ''), COALESCE(${students.otherNames}, ''), COALESCE(${users.name}, '')) LIKE ${`%${t}%`}`
                    ));
                    recoveryConditions.push(and(eq(users.phone, cleanPhone), anyTokenMatch, eq(students.programmeType, 'HND'), eq(students.status, 'active')));
                }
                if (nameTokens.length >= 2) {
                    const tokenMatches = nameTokens.map(t =>
                        sql`CONCAT_WS(' ', COALESCE(${students.firstName}, ''), COALESCE(${students.lastName}, ''), COALESCE(${students.otherNames}, ''), COALESCE(${users.name}, '')) LIKE ${`%${t}%`}`
                    );
                    recoveryConditions.push(and(...tokenMatches, eq(students.programmeType, 'HND'), eq(students.status, 'active')));
                }

                if (recoveryConditions.length > 0) {
                    const recoveredRows = await db.select({
                        student: students,
                        user: users,
                        programme: programmes,
                        department: departments,
                        currentSession: currentSessionTable,
                        admissionSession: admissionSessionTable,
                    })
                        .from(students)
                        .leftJoin(users, eq(students.userId, users.id))
                        .leftJoin(programmes, eq(students.programmeId, programmes.id))
                        .leftJoin(departments, eq(students.deptId, departments.id))
                        .leftJoin(currentSessionTable, eq(students.currentSessionId, currentSessionTable.id))
                        .leftJoin(admissionSessionTable, eq(students.admissionSessionId, admissionSessionTable.id))
                        .where(and(
                            isNull(students.deletedAt),
                            sql`${students.matricNumber} IS NOT NULL`,
                            sql`${students.matricNumber} NOT LIKE '%.retired.%'`,
                            or(...recoveryConditions)
                        ))
                        .orderBy(
                            sql`CASE WHEN ${students.status} = 'active' THEN 0 ELSE 1 END`,
                            sql`CASE WHEN ${students.programmeType} = 'HND' THEN 0 ELSE 1 END`,
                            desc(students.id)
                        )
                        .limit(1);

                    if (recoveredRows.length > 0) {
                        studentRows = recoveredRows;
                    }
                }
            }
        }

        // Fallback if student genuinely has an unmatriculated fresher row (e.g. brand new admission before matric assignment)
        if (studentRows.length === 0) {
            studentRows = await db.select({
                student: students,
                user: users,
                programme: programmes,
                department: departments,
                currentSession: currentSessionTable,
                admissionSession: admissionSessionTable,
            })
                .from(students)
                .leftJoin(users, eq(students.userId, users.id))
                .leftJoin(programmes, eq(students.programmeId, programmes.id))
                .leftJoin(departments, eq(students.deptId, departments.id))
                .leftJoin(currentSessionTable, eq(students.currentSessionId, currentSessionTable.id))
                .leftJoin(admissionSessionTable, eq(students.admissionSessionId, admissionSessionTable.id))
                .where(and(eq(students.userId, userId), isNull(students.deletedAt)))
                .orderBy(desc(students.id))
                .limit(1);
        }

        if (studentRows.length === 0) return null;

        const row = studentRows[0];
        const studentData = { ...row.student };
        const hasAssignedMatric = Boolean(studentData.matricNumber && String(studentData.matricNumber).trim().length > 0);
        const matricLocked = await isStudentMatricLocked({ studentId: studentData.id, userId });
        if (matricLocked) {
            studentData.matricNumber = null;
        }

        const effectiveUserId = studentData.userId || userId;
        const [latestApp] = await db.select()
            .from(admissionApplicationsV2)
            .where(eq(admissionApplicationsV2.applicantId, effectiveUserId))
            .orderBy(desc(admissionApplicationsV2.id))
            .limit(1);

        let formData: Record<string, any> = {};
        if (latestApp?.data) {
            try {
                formData = typeof latestApp.data === "string" ? JSON.parse(latestApp.data) : latestApp.data;
            } catch {
                formData = {};
            }
        }

        const rawBio = extractBiodataFields({
            formData,
            student: row.student,
            user: row.user,
            application: latestApp || null,
        });

        const normalizedGender = rawBio.gender?.toLowerCase() === "male" || rawBio.gender?.toLowerCase() === "female"
            ? rawBio.gender.toLowerCase()
            : "";

        const levelLabel = studentData.status === "nd_graduant" || studentData.status === "nd_graduated"
            ? "ND Graduant"
            : studentData.status === "hnd_graduant" || studentData.status === "hnd_graduated"
                ? "HND Graduant"
                : studentData.currentLevel
                    ? `${studentData.programmeType || row.programme?.programmeType || ""} ${studentData.currentLevel}`.trim()
                    : (studentData.programmeType || row.programme?.programmeType || "");

        const academicSessionName = row.currentSession?.name
            || row.admissionSession?.name
            || (studentData.admissionYear ? `${studentData.admissionYear}/${studentData.admissionYear + 1}` : "2026/2027");

        const matricVisibility = hasAssignedMatric
            ? (matricLocked ? "Hidden from Student (NELFUND Ready)" : "Unlocked (Fees Paid)")
            : "Not Assigned";

        const biodata = {
            matricNumber: matricLocked ? "" : (studentData.matricNumber || ""),
            surname: rawBio.surname || "",
            firstName: rawBio.firstName || "",
            middleName: rawBio.middleName || "",
            gender: normalizedGender,
            dob: rawBio.dob || "",
            stateOfOrigin: rawBio.stateOfOrigin || "",
            lga: rawBio.lga || "",
            nin: rawBio.nin || "",
            phone: rawBio.phone || "",
            email: rawBio.email || "",
            jambNumber: rawBio.jambNumber || "",
            level: levelLabel,
            programme: row.programme?.name || "",
            department: row.department?.name || "",
            academicSession: academicSessionName,
            matricVisibility,
        };

        const capturedFields = {
            surname: Boolean(biodata.surname.trim()),
            firstName: Boolean(biodata.firstName.trim()),
            middleName: Boolean(biodata.middleName.trim()),
            gender: biodata.gender === "male" || biodata.gender === "female",
            dob: Boolean(biodata.dob.trim()),
            stateOfOrigin: Boolean(biodata.stateOfOrigin.trim()),
            lga: Boolean(biodata.lga.trim()),
            nin: Boolean(biodata.nin.trim()),
            phone: Boolean(biodata.phone.trim()),
            email: Boolean(biodata.email.trim()),
            jambNumber: Boolean(biodata.jambNumber.trim()),
        };

        const enrollmentsWithCourses = await db.select({
            enrollment: enrollments,
            course: courses
        })
            .from(enrollments)
            .leftJoin(courses, eq(enrollments.courseId, courses.id))
            .where(eq(enrollments.studentId, studentData.id));

        return {
            ...studentData,
            matricLocked,
            user: row.user,
            programme: row.programme,
            department: row.department,
            academicSession: academicSessionName,
            matricVisibility,
            biodata,
            capturedFields,
            enrollments: enrollmentsWithCourses.map(e => ({
                ...e.enrollment,
                course: e.course
            }))
        };
    } catch (error) {
        console.error("Failed to fetch current student profile:", error);
        return null;
    }
}

export async function getPersonalizedRecommendations() {
    try {
        const session = await auth();
        if (!session?.user?.id) return { success: false, recommendations: [] };

        const userId = parseInt(session.user.id);
        const [student] = await db.select().from(students).where(eq(students.userId, userId)).limit(1);
        if (!student) return { success: false, recommendations: [] };

        const { getAIProvider } = await import("@/lib/ai-service");

        // 1. Fetch recent poor performances (Score < 50%)
        const poorAttempts = await db.select({
            attempt: quizAttempts,
            quiz: { title: quizzes.title, id: quizzes.id },
            course: courses
        })
            .from(quizAttempts)
            .innerJoin(quizzes, eq(quizAttempts.quizId, quizzes.id))
            .innerJoin(courses, eq(quizzes.courseId, courses.id))
            .where(and(eq(quizAttempts.studentId, student.id), sql`${quizAttempts.score} < 50`))
            .limit(5);

        // 2. Fetch recent lessons for those courses
        const weakCourseIds = [...new Set(poorAttempts.map(p => p.course.id))];
        let recommendedLessons: any[] = [];
        
        if (weakCourseIds.length > 0) {
            recommendedLessons = await db.select()
                .from(lessonNotes)
                .where(and(inArray(lessonNotes.courseId, weakCourseIds), eq(lessonNotes.isPublished, true)))
                .limit(3);
        } else {
            // Default: Most recent published lessons for enrolled courses
            const studentEnrollments = await db.select().from(enrollments).where(eq(enrollments.studentId, student.id));
            const enrolledIds = studentEnrollments.map(e => e.courseId).filter(id => id !== null) as number[];
            
            if (enrolledIds.length > 0) {
                recommendedLessons = await db.select()
                    .from(lessonNotes)
                    .where(and(inArray(lessonNotes.courseId, enrolledIds), eq(lessonNotes.isPublished, true)))
                    .limit(3);
            }
        }

        if (recommendedLessons.length === 0) return { success: true, recommendations: [] };

        // 3. Use AI to generate personalized coaching text
        const provider = getAIProvider(process.env.AI_PROVIDER || 'gemini');
        const lessonTitles = recommendedLessons.map(l => l.title).join(", ");
        
        const prompt = `
        The student is struggling with some topics in their recent quizzes.
        Recommended Lessons: ${lessonTitles}
        
        Generate a very short, encouraging coaching note (max 30 words) for the student dashboard.
        Include a tip on why these lessons will help them improve.
        `;

        const coachingNote = await provider.generateText(prompt);

        return {
            success: true,
            recommendations: recommendedLessons.map(l => ({
                id: l.id,
                title: l.title,
                courseId: l.courseId,
                type: 'lesson',
                reason: 'Topic Mastery'
            })),
            coachingNote
        };

    } catch (error) {
        console.error("Recommendations Error:", error);
        return { success: false, error: "Failed to load recommendations" };
    }
}

export async function togglePaymentLock(studentId: number, status: boolean) {
    try {
        const allowed = await hasPermission("admin.students.manage") ||
                        await hasPermission("finance.lock.manage") ||
                        await hasRole("admin") ||
                        await hasRole("superadmin") ||
                        await hasRole("bursar") ||
                        await hasRole("registrar") ||
                        await hasRole("record_officer") ||
                        await hasRole("icitify_dev");
        if (!allowed) {
            return { success: false, error: "Unauthorized: Insufficient permissions to modify payment lock" };
        }

        await db.update(students).set({ isPaymentLocked: status }).where(eq(students.id, studentId));
        revalidatePath("/admin/students");
        revalidatePath(`/admin/students/${studentId}`);
        revalidatePath("/admin/students");
        revalidatePath("/admin/students/placement");
        revalidatePath("/student");
        revalidatePath("/student/complete-profile");
        return { success: true, message: `Payment ${status ? 'locked' : 'unlocked'} successfully.` };
    } catch (error: any) {
        console.error("togglePaymentLock error:", error);
        return { success: false, error: error.message || "Failed to update payment lock status." };
    }
}

export async function bulkTogglePaymentLock(studentIds: number[], status: boolean) {
    try {
        const allowed = await hasPermission("admin.students.manage") ||
                        await hasPermission("finance.lock.manage") ||
                        await hasRole("admin") ||
                        await hasRole("superadmin") ||
                        await hasRole("bursar") ||
                        await hasRole("registrar") ||
                        await hasRole("record_officer") ||
                        await hasRole("icitify_dev");
        if (!allowed) {
            return { success: false, error: "Unauthorized: Insufficient permissions to modify payment lock" };
        }

        if (!studentIds || studentIds.length === 0) {
            return { success: false, error: "No students selected." };
        }

        await db.update(students)
            .set({ isPaymentLocked: status })
            .where(inArray(students.id, studentIds));

        revalidatePath("/admin/students");
        return { 
            success: true, 
            message: `Successfully ${status ? 'locked' : 'unlocked'} payment for ${studentIds.length} student(s).` 
        };
    } catch (error: any) {
        console.error("bulkTogglePaymentLock error:", error);
        return { success: false, error: error.message || "Failed to update payment lock status for selected students." };
    }
}

export async function toggleFinancialLock(studentId: number, status: boolean) {
    try {
        const allowed = await hasPermission("finance.lock.manage") ||
                        await hasPermission("admin.students.manage") ||
                        await hasRole("admin") ||
                        await hasRole("superadmin") ||
                        await hasRole("bursar") ||
                        await hasRole("registrar") ||
                        await hasRole("record_officer") ||
                        await hasRole("icitify_dev");
        if (!allowed) {
            return { success: false, error: "Unauthorized: Insufficient permissions to modify financial lock" };
        }

        await db.update(students).set({ isFinanciallyLocked: status }).where(eq(students.id, studentId));
        revalidatePath("/admin/students");
        revalidatePath(`/admin/students/${studentId}`);
        return { success: true };
    } catch (error) {
        console.error(error);
        return { success: false, error: "Failed to update financial lock status." };
    }
}

export async function updateStudentProfile(userId: number, data: any) {
    try {
        const allowed = await hasPermission("admin.students.manage") || await hasRole("admin") || await hasRole("superadmin") || await hasRole("record_officer");
        if (!allowed) {
            return { success: false, error: "Unauthorized: Insufficient permissions to modify student profiles" };
        }

        await db.update(students)
            .set(data)
            .where(eq(students.userId, userId));
            
        revalidatePath("/admin/students");
        return { success: true, message: "Student profile updated successfully." };
    } catch (error: any) {
        console.error("Update Student Profile Error:", error);
        return { success: false, error: error.message || "Failed to update student profile." };
    }
}

export async function updateAdminStudentProfile(studentId: number, updatePayload: any) {
    try {
        const allowed = await hasPermission("admin.students.manage") || await hasRole("admin") || await hasRole("superadmin") || await hasRole("admission_officer") || await hasRole("registrar") || await hasRole("record_officer");
        if (!allowed) return { success: false, error: "Unauthorized" };

        const [student] = await db.select().from(students).where(eq(students.id, studentId)).limit(1);
        if (!student) return { success: false, error: "Student not found" };

        // Normalize unique-column values: trim and treat empty strings as NULL so
        // partially-filled records don't collide on the UNIQUE indexes.
        const normValue = (v: any) => (typeof v === "string" ? v.trim() : v) || null;
        const newMatric = updatePayload.matricNumber !== undefined ? normValue(updatePayload.matricNumber) : student.matricNumber;
        const newJamb = updatePayload.jambNumber !== undefined ? normValue(updatePayload.jambNumber) : student.jambNumber;
        const newNin = updatePayload.nin !== undefined ? normValue(updatePayload.nin) : student.nin;

        // Unique existence checks (excluding the current student) so we return a
        // human-readable message instead of a raw duplicate-key SQL error.
        const dupChecks: { label: string; column: any; value: string | null }[] = [
            { label: "matric number", column: students.matricNumber, value: newMatric },
            { label: "JAMB number", column: students.jambNumber, value: newJamb },
        ];
        for (const check of dupChecks) {
            if (!check.value) continue;
            const [dup] = await db
                .select({ id: students.id })
                .from(students)
                .where(and(eq(check.column, check.value), sql`${students.id} != ${studentId}`))
                .limit(1);
            if (dup) {
                return { success: false, error: `Another student already has this ${check.label}: '${check.value}'.` };
            }
        }
        if (updatePayload.nin !== undefined && newNin && newNin !== student.nin) {
            const [dupNin] = await db
                .select({ id: students.id })
                .from(students)
                .where(and(eq(students.nin, newNin), sql`${students.id} != ${studentId}`))
                .limit(1);
            if (dupNin) {
                return { success: false, error: `Another student already has this NIN: '${newNin}'.` };
            }
        }

        const studentUpdates: any = {};
        if (updatePayload.firstName !== undefined) studentUpdates.firstName = updatePayload.firstName?.trim?.() || null;
        if (updatePayload.lastName !== undefined) studentUpdates.lastName = updatePayload.lastName?.trim?.() || null;
        if (updatePayload.otherNames !== undefined) studentUpdates.otherNames = updatePayload.otherNames?.trim?.() || null;
        if (updatePayload.jambNumber !== undefined) studentUpdates.jambNumber = newJamb;
        if (updatePayload.matricNumber !== undefined) studentUpdates.matricNumber = newMatric;
        if (updatePayload.nin !== undefined) studentUpdates.nin = newNin;
        if (updatePayload.dob !== undefined) studentUpdates.dob = normValue(updatePayload.dob);
        if (updatePayload.gender !== undefined) {
            const g = (updatePayload.gender || '').toString().toLowerCase().trim();
            studentUpdates.gender = ['male', 'female', 'other'].includes(g) ? g : null;
        }
        if (updatePayload.programmeId !== undefined) {
            const pid = updatePayload.programmeId ? Number(updatePayload.programmeId) : null;
            if (pid) {
                const [prog] = await db.select({ id: programmes.id, programmeType: programmes.programmeType, deptId: programmes.deptId }).from(programmes).where(eq(programmes.id, pid)).limit(1);
                if (!prog) return { success: false, error: `Programme ID ${pid} not found.` };
                studentUpdates.programmeType = prog.programmeType;
                if (prog.deptId) studentUpdates.deptId = prog.deptId;
            }
            studentUpdates.programmeId = pid;
        }
        if (updatePayload.programmeType !== undefined) {
            const pt = (updatePayload.programmeType || '').toString().trim().toUpperCase();
            if (['ND', 'HND'].includes(pt)) {
                studentUpdates.programmeType = pt;
                if (updatePayload.programmeId === undefined) {
                    const targetDept = studentUpdates.deptId || student.deptId;
                    if (targetDept) {
                        const [matchingProg] = await db.select({ id: programmes.id })
                            .from(programmes)
                            .where(and(eq(programmes.deptId, targetDept), eq(programmes.programmeType, pt as any)))
                            .limit(1);
                        if (matchingProg) {
                            studentUpdates.programmeId = matchingProg.id;
                        }
                    }
                }
            }
        }
        if (updatePayload.currentLevel !== undefined) {
            const lvl = updatePayload.currentLevel ? Number(updatePayload.currentLevel) : null;
            studentUpdates.currentLevel = lvl;
        }
        if (updatePayload.admissionYear !== undefined) {
            const year = updatePayload.admissionYear ? Number(updatePayload.admissionYear) : null;
            studentUpdates.admissionYear = year;
        }
        if (updatePayload.currentSessionId !== undefined) {
            const sid = updatePayload.currentSessionId ? Number(updatePayload.currentSessionId) : null;
            if (sid) {
                const [sess] = await db.select({ id: academicSessions.id }).from(academicSessions).where(eq(academicSessions.id, sid)).limit(1);
                if (!sess) return { success: false, error: `Current session ID ${sid} not found.` };
            }
            studentUpdates.currentSessionId = sid;
        }
        if (updatePayload.admissionSessionId !== undefined) {
            const sid = updatePayload.admissionSessionId ? Number(updatePayload.admissionSessionId) : null;
            if (sid) {
                const [sess] = await db.select({ id: academicSessions.id }).from(academicSessions).where(eq(academicSessions.id, sid)).limit(1);
                if (!sess) return { success: false, error: `Admission session ID ${sid} not found.` };
            }
            studentUpdates.admissionSessionId = sid;
        }
        if (updatePayload.status !== undefined) {
            const validStatuses = ['active', 'nd_graduant', 'hnd_graduant', 'nd_graduated', 'hnd_graduated', 'withdrawn', 'suspended', 'rusticated', 'pending_review'];
            const s = (updatePayload.status || '').toString().trim();
            studentUpdates.status = validStatuses.includes(s) ? s : null;
        }
        if (updatePayload.studyMode !== undefined) {
            const validModes = ['full-time', 'part-time', 'elearning'];
            const m = (updatePayload.studyMode || '').toString().trim();
            studentUpdates.studyMode = validModes.includes(m) ? m : null;
        }
        if (updatePayload.modeOfEntry !== undefined) {
            const rawMe = (updatePayload.modeOfEntry || '').toString().trim().toLowerCase();
            if (rawMe.includes('part')) {
                studentUpdates.modeOfEntry = 'Part Time';
            } else if (rawMe.includes('full') || rawMe === 'utme' || rawMe === 'jamb' || rawMe === 'direct') {
                studentUpdates.modeOfEntry = 'Full Time';
            } else if (rawMe) {
                studentUpdates.modeOfEntry = updatePayload.modeOfEntry.trim();
            }
        }
        if (updatePayload.isPaymentLocked !== undefined) {
            studentUpdates.isPaymentLocked = Boolean(updatePayload.isPaymentLocked);
        }
        if (updatePayload.isFinanciallyLocked !== undefined) {
            studentUpdates.isFinanciallyLocked = Boolean(updatePayload.isFinanciallyLocked);
        }

        if (Object.keys(studentUpdates).length > 0) {
            await db.update(students).set(studentUpdates).where(eq(students.id, studentId));
        }

        if (student.userId) {
            const [user] = await db.select().from(users).where(eq(users.id, student.userId)).limit(1);
            const userUpdates: any = {};
            let newFirstName = updatePayload.firstName !== undefined ? studentUpdates.firstName : (student.firstName || '');
            let newLastName = updatePayload.lastName !== undefined ? studentUpdates.lastName : (student.lastName || '');
            let newMiddleName = updatePayload.otherNames !== undefined ? studentUpdates.otherNames : (student.otherNames || '');

            if (updatePayload.firstName !== undefined || updatePayload.lastName !== undefined || updatePayload.otherNames !== undefined) {
                userUpdates.name = `${newFirstName || ''} ${newMiddleName || ''} ${newLastName || ''}`.replace(/\s+/g, ' ').trim();
                userUpdates.firstName = newFirstName || null;
                userUpdates.surname = newLastName || null;
                userUpdates.middleName = newMiddleName || null;
            }

            if (updatePayload.email !== undefined && user) {
                const newEmail = String(updatePayload.email).trim().toLowerCase();
                if (!newEmail) {
                    return { success: false, error: "Email cannot be empty." };
                }
                if (newEmail !== (user.email || '').trim().toLowerCase()) {
                    const [emailDup] = await db
                        .select({ id: users.id })
                        .from(users)
                        .where(and(eq(users.email, newEmail), isNull(users.deletedAt), sql`${users.id} != ${student.userId}`))
                        .limit(1);
                    if (emailDup) {
                        return { success: false, error: `Email '${newEmail}' is already used by another active account.` };
                    }
                }
                userUpdates.email = newEmail;
            }
            if (updatePayload.phone !== undefined) userUpdates.phone = String(updatePayload.phone).trim() || null;
            if (updatePayload.userStatus !== undefined) {
                const validUserStatuses = ['active', 'suspended', 'withdrawn', 'nd_graduant', 'hnd_graduant', 'nd_graduated', 'hnd_graduated', 'rusticated'];
                const us = (updatePayload.userStatus || '').toString().trim();
                userUpdates.status = validUserStatuses.includes(us) ? us : null;
            }

            if (Object.keys(userUpdates).length > 0) {
                await db.update(users).set(userUpdates).where(eq(users.id, student.userId));
            }
        }
        revalidatePath(`/admin/students/${studentId}`);
        return { success: true };
    } catch (error: any) {
        // Catch duplicate-key violations even if our pre-checks missed a race, and
        // surface a friendly message instead of a raw SQL error.
        const raw = String(error?.message || error?.code || '');
        if (/duplicate|ER_DUP_ENTRY/i.test(raw)) {
            const col = /for key '([^']+)'/.exec(raw)?.[1] || '';
            if (col.includes('users_email')) return { success: false, error: "That email is already used by another account." };
            if (col.includes('matric')) return { success: false, error: "That matric number is already used by another student." };
            if (col.includes('jamb')) return { success: false, error: "That JAMB number is already used by another student." };
            if (col.includes('nin')) return { success: false, error: "That NIN is already used by another student." };
            return { success: false, error: "That value is already in use by another record." };
        }
        console.error("Failed to update student data:", error);
        return { success: false, error: error.message || "Failed to update student data" };
    }
}

export async function bulkUpdateStudentPlacements(studentIds: number[], data: { currentLevel?: number, programmeType?: string, status?: string, currentSessionId?: number, admissionSessionId?: number, admissionYear?: string }) {
    try {
        const allowed = await hasPermission("admin.students.manage") || await hasRole("admin") || await hasRole("superadmin") || await hasRole("icitify_dev") || await hasRole("registrar") || await hasRole("record_officer");
        if (!allowed) {
            return { success: false, error: "Unauthorized: Insufficient permissions to modify student placements" };
        }

        if (!studentIds || studentIds.length === 0) {
            return { success: false, error: "No students selected" };
        }

        const updateData: any = {};
        if (data.currentLevel !== undefined && data.currentLevel !== null) {
            updateData.currentLevel = Number(data.currentLevel);
        }
        if (data.programmeType !== undefined) {
            const pt = (data.programmeType || '').toString().trim().toUpperCase();
            updateData.programmeType = ['ND', 'HND'].includes(pt) ? pt : null;
        }
        if (data.status) updateData.status = data.status;
        if (data.currentSessionId !== undefined) updateData.currentSessionId = data.currentSessionId ? Number(data.currentSessionId) : null;
        if (data.admissionSessionId !== undefined) updateData.admissionSessionId = data.admissionSessionId ? Number(data.admissionSessionId) : null;
        if (data.admissionYear) updateData.admissionYear = Number(data.admissionYear);

        if (Object.keys(updateData).length === 0) {
            return { success: false, error: "No update data provided" };
        }

        await db.update(students)
            .set(updateData)
            .where(inArray(students.id, studentIds));

        revalidatePath("/admin/students");
        // If programmeType was updated, sync programme_id to matching programme for that department
        if (updateData.programmeType) {
            const targetType = updateData.programmeType;
            const updatedStudents = await db.select({ id: students.id, deptId: students.deptId })
                .from(students)
                .where(inArray(students.id, studentIds));

            for (const stu of updatedStudents) {
                if (stu.deptId) {
                    const [prog] = await db.select({ id: programmes.id })
                        .from(programmes)
                        .where(and(eq(programmes.deptId, stu.deptId), eq(programmes.programmeType, targetType)))
                        .limit(1);
                    if (prog?.id) {
                        await db.update(students).set({ programmeId: prog.id }).where(eq(students.id, stu.id));
                    }
                }
            }
        }

        revalidatePath("/student");
        revalidatePath("/student/complete-profile");
        return { success: true, message: `Successfully updated placements for ${studentIds.length} student(s).` };
    } catch (error: any) {
        console.error("Bulk Update Placements Error:", error);
        return { success: false, error: error.message || "Failed to update student placements." };
    }
}

export async function deleteStudentAccount(
    studentId: number,
    options: { permanent?: boolean; reason?: string } = {}
) {
    try {
        const allowed = await hasPermission("admin.students.manage") ||
                        await hasRole("admin") ||
                        await hasRole("superadmin") ||
                        await hasRole("icitify_dev") ||
                        await hasRole("registrar") ||
                        await hasRole("record_officer");
        if (!allowed) {
            return { success: false, error: "Unauthorized: You do not have permission to delete student accounts." };
        }

        const [student] = await db.select().from(students).where(eq(students.id, studentId)).limit(1);
        if (!student) {
            return { success: false, error: "Student record not found." };
        }

        const now = new Date();
        const timestamp = Date.now();

        if (options.permanent) {
            try {
                const { 
                    studentBills, 
                    studentBillItems, 
                    studentLedger, 
                    enrollments, 
                    results, 
                    studentResults, 
                    studentTranscripts, 
                    semesterSummaries, 
                    walletTransactions, 
                    promotionLogs,
                    parentStudentMappings
                } = await import("@/db/schema");

                // 1. Delete student bill items
                const bills = await db.select({ id: studentBills.id }).from(studentBills).where(eq(studentBills.studentId, studentId));
                const billIds = bills.map(b => b.id);
                if (billIds.length > 0) {
                    await db.delete(studentBillItems).where(inArray(studentBillItems.billId, billIds));
                }
                // 2. Delete student bills and ledger
                await db.delete(studentBills).where(eq(studentBills.studentId, studentId));
                await db.delete(studentLedger).where(eq(studentLedger.studentId, studentId));

                // 3. Delete results and enrollments
                const studentEnrollments = await db.select({ id: enrollments.id }).from(enrollments).where(eq(enrollments.studentId, studentId));
                const enrollmentIds = studentEnrollments.map(e => e.id);
                if (enrollmentIds.length > 0) {
                    await db.delete(results).where(inArray(results.enrollmentId, enrollmentIds));
                }
                await db.delete(enrollments).where(eq(enrollments.studentId, studentId));

                // 4. Delete result marks, transcripts, wallet txs, logs
                await db.delete(studentResults).where(eq(studentResults.studentId, studentId));
                await db.delete(studentTranscripts).where(eq(studentTranscripts.studentId, studentId));
                await db.delete(semesterSummaries).where(eq(semesterSummaries.studentId, studentId));
                await db.delete(walletTransactions).where(eq(walletTransactions.studentId, studentId));
                await db.delete(promotionLogs).where(eq(promotionLogs.studentId, studentId));
                await db.delete(parentStudentMappings).where(eq(parentStudentMappings.studentId, studentId));

                // 5. Delete student record
                await db.delete(students).where(eq(students.id, studentId));

                // 6. Delete user account
                if (student.userId) {
                    await db.delete(users).where(and(eq(users.id, student.userId), eq(users.role, 'student')));
                }

                revalidatePath("/admin/students");
                return { success: true, message: `Student account permanently deleted.` };
            } catch (err: any) {
                console.error("Permanent deletion error:", err);
                return { success: false, error: `Failed to permanently delete student: ${err.message}` };
            }
        }

        // Soft delete: release email and matric so they can be re-used
        const releasedMatric = student.matricNumber && !student.matricNumber.includes(".deleted.")
            ? `${student.matricNumber}.deleted.${timestamp}`
            : student.matricNumber;

        const releasedAdm = student.admissionNumber && !student.admissionNumber.includes(".deleted.")
            ? `${student.admissionNumber}.deleted.${timestamp}`
            : student.admissionNumber;

        await db.update(students).set({
            deletedAt: now,
            matricNumber: releasedMatric,
            admissionNumber: releasedAdm,
            status: 'withdrawn'
        }).where(eq(students.id, studentId));

        if (student.userId) {
            const [u] = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, student.userId)).limit(1);
            if (u) {
                const releasedEmail = u.email && !u.email.includes(".deleted.")
                    ? `${u.email}.deleted.${timestamp}`
                    : u.email;
                await db.update(users).set({
                    deletedAt: now,
                    email: releasedEmail
                }).where(eq(users.id, student.userId));
            }
        }

        revalidatePath("/admin/students");
        return {
            success: true,
            message: `Account has been removed and email/matric has been released.`
        };
    } catch (error: any) {
        console.error("Delete Student Error:", error);
        return { success: false, error: error.message || "Failed to delete student account." };
    }
}

export async function bulkDeleteStudentAccounts(
    studentIds: number[],
    options: { permanent?: boolean } = {}
) {
    try {
        const allowed = await hasPermission("admin.students.manage") ||
                        await hasRole("admin") ||
                        await hasRole("superadmin") ||
                        await hasRole("icitify_dev") ||
                        await hasRole("registrar") ||
                        await hasRole("record_officer");
        if (!allowed) {
            return { success: false, error: "Unauthorized: Insufficient permissions to delete student accounts." };
        }

        if (!studentIds || studentIds.length === 0) {
            return { success: false, error: "No students selected." };
        }

        let successCount = 0;
        for (const id of studentIds) {
            const res = await deleteStudentAccount(id, options);
            if (res.success) successCount++;
        }

        revalidatePath("/admin/students");
        return {
            success: true,
            message: `Successfully removed ${successCount} of ${studentIds.length} selected student account(s).`
        };
    } catch (error: any) {
        console.error("Bulk Delete Student Error:", error);
        return { success: false, error: error.message || "Failed to remove selected student accounts." };
    }
}
