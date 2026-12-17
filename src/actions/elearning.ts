"use server";

import { db } from "@/db/db";
import {
  courses,
  courseDepartmentSettings,
  courseModules,
  courseLessons,
  students,
  users,
  departments,
  programmes,
  academicSessions,
  enrollments,
  studentCourseRegistrations,
  unifiedExams,
  unifiedExamQuestions,
  unifiedExamAssignments,
  unifiedExamAttempts,
  roles,
  userRoles,
  studentProgress,
} from "@/db/schema";
import { eq, and, or, like, isNull, inArray, desc, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { hasRole, hasPermission } from "@/lib/rbac";
import { auth } from "@/auth";
import bcrypt from "bcryptjs";
import { getStudentExams } from "./unified-exam";

async function ensureElearningManager() {
  const allowed =
    (await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"])) ||
    (await hasPermission("academic.courses.manage")) ||
    (await hasPermission("cbt.manage"));
  if (!allowed) {
    throw new Error("Unauthorized: Only Admin or ICT Manager can manage E-Learning.");
  }
}

export async function getElearningDashboardData() {
  try {
    await ensureElearningManager();

    const [
      elearningCourses,
      allDepts,
      allProgrammes,
      activeSessions,
      elearningStudentsRaw,
    ] = await Promise.all([
      db.select().from(courses).where(eq(courses.isElearning, true)).orderBy(desc(courses.id)),
      db.select({ id: departments.id, name: departments.name, code: departments.code }).from(departments).orderBy(departments.name),
      db.select({ id: programmes.id, name: programmes.name, departmentId: programmes.departmentId, programmeType: programmes.programmeType }).from(programmes).orderBy(programmes.name),
      db.select().from(academicSessions).where(eq(academicSessions.isCurrent, true)).limit(1),
      db
        .select({
          id: students.id,
          userId: students.userId,
          matricNumber: students.matricNumber,
          firstName: students.firstName,
          lastName: students.lastName,
          programmeType: students.programmeType,
          currentLevel: students.currentLevel,
          studyMode: students.studyMode,
          status: students.status,
          deptId: students.deptId,
          programmeId: students.programmeId,
          userName: users.name,
          email: users.email,
          deptName: departments.name,
        })
        .from(students)
        .innerJoin(users, eq(students.userId, users.id))
        .leftJoin(departments, eq(students.deptId, departments.id))
        .where(
          and(
            isNull(students.deletedAt),
            sql`LOWER(${students.studyMode}) IN ('elearning', 'e-learning', 'e_learning')`
          )
        )
        .orderBy(desc(students.id)),
    ]);

    const courseIds = elearningCourses.map((c) => c.id);
    const studentIds = elearningStudentsRaw.map((s) => s.id);

    // Fetch department settings, modules, lessons, enrollments, registrations, and CBTs for e-learning courses
    let deptSettingsRows: any[] = [];
    let modulesRows: any[] = [];
    let lessonsRows: any[] = [];
    let enrollmentsRows: any[] = [];
    let registrationsRows: any[] = [];
    let examsRows: any[] = [];

    if (courseIds.length > 0) {
      [deptSettingsRows, modulesRows, enrollmentsRows, registrationsRows, examsRows] = await Promise.all([
        db
          .select({
            courseId: courseDepartmentSettings.courseId,
            deptId: courseDepartmentSettings.deptId,
            deptName: departments.name,
            level: courseDepartmentSettings.level,
            semester: courseDepartmentSettings.semester,
            status: courseDepartmentSettings.status,
          })
          .from(courseDepartmentSettings)
          .leftJoin(departments, eq(courseDepartmentSettings.deptId, departments.id))
          .where(inArray(courseDepartmentSettings.courseId, courseIds)),
        db.select().from(courseModules).where(inArray(courseModules.courseId, courseIds)),
        db.select({ courseId: enrollments.courseId, studentId: enrollments.studentId }).from(enrollments).where(inArray(enrollments.courseId, courseIds)),
        db.select({ courseId: studentCourseRegistrations.courseId, studentId: studentCourseRegistrations.studentId }).from(studentCourseRegistrations).where(inArray(studentCourseRegistrations.courseId, courseIds)),
        db.select().from(unifiedExams).where(inArray(unifiedExams.courseId, courseIds)).orderBy(desc(unifiedExams.id)),
      ]);

      const moduleIds = modulesRows.map((m) => m.id);
      if (moduleIds.length > 0) {
        lessonsRows = await db
          .select({ id: courseLessons.id, moduleId: courseLessons.moduleId, contentType: courseLessons.contentType })
          .from(courseLessons)
          .where(inArray(courseLessons.moduleId, moduleIds));
      }
    }

    // Also include standalone CBTs assigned to any e-learning student
    const elearningUserIds = elearningStudentsRaw.map((s) => s.userId).filter(Boolean) as number[];
    let assignedExamIds: number[] = [];
    if (elearningUserIds.length > 0) {
      const assignedRows = await db
        .select({ examId: unifiedExamAssignments.examId })
        .from(unifiedExamAssignments)
        .where(inArray(unifiedExamAssignments.userId, elearningUserIds));
      assignedExamIds = Array.from(new Set(assignedRows.map((r) => r.examId)));
    }
    const existingExamIds = new Set(examsRows.map((e) => e.id));
    const missingAssignedExamIds = assignedExamIds.filter((id) => !existingExamIds.has(id));
    if (missingAssignedExamIds.length > 0) {
      const extraExams = await db
        .select()
        .from(unifiedExams)
        .where(inArray(unifiedExams.id, missingAssignedExamIds))
        .orderBy(desc(unifiedExams.id));
      examsRows = [...examsRows, ...extraExams];
    }

    // Question, assignment, and attempt counts for exams
    const allExamIds = examsRows.map((e) => e.id);
    const qCountMap = new Map<number, number>();
    const aCountMap = new Map<number, number>();
    const attCountMap = new Map<number, number>();

    if (allExamIds.length > 0) {
      const [qCounts, aCounts, attCounts] = await Promise.all([
        db
          .select({ examId: unifiedExamQuestions.examId, cnt: sql<number>`COUNT(*)` })
          .from(unifiedExamQuestions)
          .where(inArray(unifiedExamQuestions.examId, allExamIds))
          .groupBy(unifiedExamQuestions.examId),
        db
          .select({ examId: unifiedExamAssignments.examId, cnt: sql<number>`COUNT(*)` })
          .from(unifiedExamAssignments)
          .where(inArray(unifiedExamAssignments.examId, allExamIds))
          .groupBy(unifiedExamAssignments.examId),
        db
          .select({ examId: unifiedExamAttempts.examId, cnt: sql<number>`COUNT(*)` })
          .from(unifiedExamAttempts)
          .where(inArray(unifiedExamAttempts.examId, allExamIds))
          .groupBy(unifiedExamAttempts.examId),
      ]);
      for (const r of qCounts) qCountMap.set(r.examId, Number(r.cnt));
      for (const r of aCounts) aCountMap.set(r.examId, Number(r.cnt));
      for (const r of attCounts) attCountMap.set(r.examId, Number(r.cnt));
    }

    // Build course maps
    const moduleToCourse = new Map<number, number>();
    for (const m of modulesRows) moduleToCourse.set(m.id, m.courseId);

    const studentCourseCountMap = new Map<number, Set<number>>();
    for (const r of [...enrollmentsRows, ...registrationsRows]) {
      if (!r.studentId || !r.courseId) continue;
      if (!studentCourseCountMap.has(r.studentId)) studentCourseCountMap.set(r.studentId, new Set());
      studentCourseCountMap.get(r.studentId)!.add(r.courseId);
    }

    const enrichedCourses = elearningCourses.map((c) => {
      const cDepts = deptSettingsRows.filter((d) => d.courseId === c.id);
      const cModules = modulesRows.filter((m) => m.courseId === c.id);
      const cLessons = lessonsRows.filter((l) => moduleToCourse.get(l.moduleId) === c.id);
      const cStudents = new Set<number>();
      for (const r of enrollmentsRows) if (r.courseId === c.id && r.studentId) cStudents.add(r.studentId);
      for (const r of registrationsRows) if (r.courseId === c.id && r.studentId) cStudents.add(r.studentId);
      const cExams = examsRows.filter((e) => e.courseId === c.id);

      return {
        ...c,
        departmentSettings: cDepts,
        moduleCount: cModules.length,
        lessonCount: cLessons.length,
        enrolledCount: cStudents.size,
        cbtCount: cExams.length,
      };
    });

    const courseLookup = new Map(elearningCourses.map((c) => [c.id, c]));

    const enrichedExams = examsRows.map((e) => {
      const linkedCourse = e.courseId ? courseLookup.get(e.courseId) : null;
      return {
        ...e,
        courseCode: linkedCourse?.code || null,
        courseName: linkedCourse?.name || null,
        questionCount: qCountMap.get(e.id) || 0,
        assignedCount: aCountMap.get(e.id) || 0,
        attemptCount: attCountMap.get(e.id) || 0,
      };
    });

    const enrichedStudents = elearningStudentsRaw.map((s) => ({
      ...s,
      displayName: s.userName || `${s.firstName || ""} ${s.lastName || ""}`.trim() || "Unnamed Student",
      enrolledCoursesCount: studentCourseCountMap.get(s.id)?.size || 0,
      enrolledCourseIds: Array.from(studentCourseCountMap.get(s.id) || []),
    }));

    return {
      success: true,
      courses: enrichedCourses,
      students: enrichedStudents,
      exams: enrichedExams,
      departments: allDepts,
      programmes: allProgrammes,
      currentSession: activeSessions[0] || null,
    };
  } catch (error: any) {
    console.error("getElearningDashboardData error:", error);
    return { success: false, error: error.message || "Failed to load E-Learning data" };
  }
}

export async function createElearningCourse(data: {
  code: string;
  name: string;
  creditUnits: number;
  description?: string;
  deptId?: number | null;
  level?: number;
  semester?: "1" | "2";
  status?: "compulsory" | "required" | "elective";
  openToAllDepartments?: boolean;
}) {
  try {
    await ensureElearningManager();

    const code = data.code.trim().toUpperCase();
    const name = data.name.trim();
    if (!code || !name) {
      return { success: false, error: "Course code and title are required." };
    }

    const existing = await db
      .select({ id: courses.id })
      .from(courses)
      .where(eq(courses.code, code))
      .limit(1);
    if (existing.length > 0) {
      return {
        success: false,
        error: `Course code "${code}" already exists. Use a distinct E-Learning course code (e.g. EL-${code}).`,
      };
    }

    const [inserted] = await db.insert(courses).values({
      code,
      name,
      creditUnits: Number(data.creditUnits) || 2,
      description: data.description?.trim() || null,
      isElearning: true,
      isUniversityRequired: Boolean(data.openToAllDepartments),
      countsForCgpa: true,
      isPractical: false,
      isGroupSubject: false,
    });

    const courseId = Number((inserted as any).insertId);

    if (data.deptId) {
      await db.insert(courseDepartmentSettings).values({
        courseId,
        deptId: Number(data.deptId),
        semester: data.semester || "1",
        status: data.status || "compulsory",
        level: Number(data.level) || 100,
        creditUnits: Number(data.creditUnits) || 2,
        courseTitle: name,
      });
    }

    revalidatePath("/admin/elearning");
    revalidatePath("/admin/courses");
    return { success: true, courseId };
  } catch (error: any) {
    console.error("createElearningCourse error:", error);
    return { success: false, error: error.message || "Failed to create E-Learning course" };
  }
}

export async function deleteElearningCourse(courseId: number) {
  try {
    await ensureElearningManager();

    const [course] = await db
      .select({ id: courses.id, isElearning: courses.isElearning })
      .from(courses)
      .where(eq(courses.id, courseId))
      .limit(1);

    if (!course) return { success: false, error: "Course not found" };
    if (!course.isElearning) {
      return { success: false, error: "Only E-Learning courses can be deleted from the E-Learning Hub." };
    }

    await db.delete(courseDepartmentSettings).where(eq(courseDepartmentSettings.courseId, courseId));
    await db.delete(enrollments).where(eq(enrollments.courseId, courseId));
    await db.delete(studentCourseRegistrations).where(eq(studentCourseRegistrations.courseId, courseId));
    await db.delete(courses).where(eq(courses.id, courseId));

    revalidatePath("/admin/elearning");
    revalidatePath("/admin/courses");
    return { success: true };
  } catch (error: any) {
    console.error("deleteElearningCourse error:", error);
    return {
      success: false,
      error: "Cannot delete this course because it has active modules, CBT exams, or results attached.",
    };
  }
}

export async function createElearningStudent(data: {
  firstName: string;
  lastName: string;
  email: string;
  matricNumber: string;
  password: string;
  deptId: number;
  programmeId?: number | null;
  programmeType: "ND" | "HND";
  currentLevel: number;
  courseIds?: number[];
}) {
  try {
    await ensureElearningManager();

    const email = data.email.trim().toLowerCase();
    const matricNumber = data.matricNumber.trim().toUpperCase();
    const fullName = `${data.firstName.trim()} ${data.lastName.trim()}`.trim();

    if (!email || !matricNumber || !fullName || !data.password || !data.deptId) {
      return { success: false, error: "All required student fields must be provided." };
    }

    const existingUser = await db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.email, email), eq(users.matricNumber, matricNumber)))
      .limit(1);

    if (existingUser.length > 0) {
      return { success: false, error: "A user with this email or matric number already exists." };
    }

    const [currentSession] = await db
      .select()
      .from(academicSessions)
      .where(eq(academicSessions.isCurrent, true))
      .limit(1);

    const hashedPassword = await bcrypt.hash(data.password, 10);

    const [userRes] = await db.insert(users).values({
      name: fullName,
      email,
      password: hashedPassword,
      role: "student",
      matricNumber,
      isActive: true,
      emailVerified: new Date(),
    });
    const userId = Number((userRes as any).insertId);

    // Attach student role in user_roles if present
    try {
      const [studentRole] = await db.select({ id: roles.id }).from(roles).where(eq(roles.name, "student")).limit(1);
      if (studentRole) {
        await db.insert(userRoles).values({ userId, roleId: studentRole.id });
      }
    } catch {}

    const [studentRes] = await db.insert(students).values({
      userId,
      matricNumber,
      firstName: data.firstName.trim(),
      lastName: data.lastName.trim(),
      deptId: Number(data.deptId),
      programmeId: data.programmeId ? Number(data.programmeId) : null,
      programmeType: data.programmeType || "ND",
      currentLevel: Number(data.currentLevel) || 1,
      studyMode: "elearning",
      status: "active",
      currentSessionId: currentSession?.id || null,
    });
    const studentId = Number((studentRes as any).insertId);

    // Optionally enroll in selected E-Learning courses
    if (data.courseIds && data.courseIds.length > 0) {
      for (const cid of data.courseIds) {
        await enrollElearningStudentInCourse(studentId, cid);
      }
    }

    revalidatePath("/admin/elearning");
    revalidatePath("/admin/students");
    return { success: true, studentId, userId };
  } catch (error: any) {
    console.error("createElearningStudent error:", error);
    return { success: false, error: error.message || "Failed to create E-Learning student" };
  }
}

export async function searchRegularStudentsForElearning(query: string) {
  try {
    await ensureElearningManager();
    const q = query.trim();
    if (q.length < 2) return { success: true, data: [] };

    const pattern = `%${q}%`;
    const rows = await db
      .select({
        id: students.id,
        matricNumber: students.matricNumber,
        name: users.name,
        email: users.email,
        studyMode: students.studyMode,
        programmeType: students.programmeType,
        currentLevel: students.currentLevel,
        deptName: departments.name,
      })
      .from(students)
      .innerJoin(users, eq(students.userId, users.id))
      .leftJoin(departments, eq(students.deptId, departments.id))
      .where(
        and(
          isNull(students.deletedAt),
          sql`(LOWER(COALESCE(${students.studyMode}, 'full-time')) NOT IN ('elearning', 'e-learning', 'e_learning'))`,
          or(
            like(users.name, pattern),
            like(users.email, pattern),
            like(students.matricNumber, pattern)
          )
        )
      )
      .limit(15);

    return { success: true, data: rows };
  } catch (error: any) {
    return { success: false, data: [], error: error.message };
  }
}

export async function assignExistingStudentToElearning(studentId: number) {
  try {
    await ensureElearningManager();
    await db
      .update(students)
      .set({ studyMode: "elearning", status: "active" })
      .where(eq(students.id, studentId));

    revalidatePath("/admin/elearning");
    revalidatePath("/admin/students");
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function removeStudentFromElearning(studentId: number, targetMode: "full-time" | "part-time" = "full-time") {
  try {
    await ensureElearningManager();
    await db
      .update(students)
      .set({ studyMode: targetMode })
      .where(eq(students.id, studentId));

    revalidatePath("/admin/elearning");
    revalidatePath("/admin/students");
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function enrollElearningStudentInCourse(studentId: number, courseId: number) {
  try {
    await ensureElearningManager();

    const [course] = await db
      .select({ id: courses.id, isElearning: courses.isElearning })
      .from(courses)
      .where(eq(courses.id, courseId))
      .limit(1);
    if (!course || !course.isElearning) {
      return { success: false, error: "Selected course is not an E-Learning course." };
    }

    const [student] = await db
      .select({ id: students.id, studyMode: students.studyMode, currentSessionId: students.currentSessionId })
      .from(students)
      .where(eq(students.id, studentId))
      .limit(1);
    if (!student || !(student.studyMode || "").toLowerCase().includes("elearn")) {
      return { success: false, error: "Selected student is not in E-Learning study mode." };
    }

    const [currentSession] = await db
      .select()
      .from(academicSessions)
      .where(eq(academicSessions.isCurrent, true))
      .limit(1);

    const sessionId = student.currentSessionId || currentSession?.id;
    const academicYear = currentSession?.name || "2026/2027";
    const semesterStr = (currentSession?.currentSemester === "2" ? "2" : "1") as "1" | "2";
    const semesterNum = semesterStr === "2" ? 2 : 1;

    // 1. Ensure enrollments row
    const existingEnr = await db
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(and(eq(enrollments.studentId, studentId), eq(enrollments.courseId, courseId)))
      .limit(1);

    if (existingEnr.length === 0) {
      await db.insert(enrollments).values({
        studentId,
        courseId,
        academicYear,
        semester: semesterNum,
      });
    }

    // 2. Ensure approved student_course_registrations row so it shows up in student course list
    if (sessionId) {
      const existingReg = await db
        .select({ id: studentCourseRegistrations.id })
        .from(studentCourseRegistrations)
        .where(
          and(
            eq(studentCourseRegistrations.studentId, studentId),
            eq(studentCourseRegistrations.courseId, courseId),
            eq(studentCourseRegistrations.sessionId, sessionId)
          )
        )
        .limit(1);

      if (existingReg.length === 0) {
        await db.insert(studentCourseRegistrations).values({
          studentId,
          courseId,
          sessionId,
          semester: semesterStr,
          advisorStatus: "approved",
          hodStatus: "approved",
          finalStatus: "approved",
        });
      }
    }

    revalidatePath("/admin/elearning");
    revalidatePath("/student/elearning");
    return { success: true };
  } catch (error: any) {
    console.error("enrollElearningStudentInCourse error:", error);
    return { success: false, error: error.message || "Enrollment failed" };
  }
}

export async function bulkEnrollAllElearningStudentsInCourse(courseId: number) {
  try {
    await ensureElearningManager();

    const elearningStudents = await db
      .select({ id: students.id })
      .from(students)
      .where(
        and(
          isNull(students.deletedAt),
          sql`LOWER(${students.studyMode}) IN ('elearning', 'e-learning', 'e_learning')`
        )
      );

    let count = 0;
    for (const s of elearningStudents) {
      const res = await enrollElearningStudentInCourse(s.id, courseId);
      if (res.success) count++;
    }

    revalidatePath("/admin/elearning");
    return { success: true, count };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function createElearningCBT(data: {
  title: string;
  description?: string;
  courseId: number;
  durationMinutes: number;
  totalMarks: number;
  passingScore: number;
  showResultsInstantly?: boolean;
  assignAllElearningStudents?: boolean;
}) {
  try {
    await ensureElearningManager();

    const [course] = await db
      .select({ id: courses.id, isElearning: courses.isElearning })
      .from(courses)
      .where(eq(courses.id, data.courseId))
      .limit(1);

    if (!course || !course.isElearning) {
      return { success: false, error: "Please select an E-Learning course." };
    }

    const [inserted] = await db.insert(unifiedExams).values({
      title: data.title.trim(),
      description: data.description?.trim() || null,
      contextType: "course",
      courseId: data.courseId,
      durationMinutes: Number(data.durationMinutes) || 60,
      totalMarks: String(Number(data.totalMarks) || 100),
      passingScore: String(Number(data.passingScore) || 50),
      randomizeQuestions: true,
      randomizeOptions: false,
      requireAssignment: Boolean(data.assignAllElearningStudents),
      proctoringEnabled: false,
      maxAttempts: 1,
      showResultsInstantly: data.showResultsInstantly ?? true,
      isActive: true,
    });

    const examId = Number((inserted as any).insertId);

    if (data.assignAllElearningStudents) {
      const elearningUsers = await db
        .select({ userId: students.userId })
        .from(students)
        .where(
          and(
            isNull(students.deletedAt),
            sql`LOWER(${students.studyMode}) IN ('elearning', 'e-learning', 'e_learning')`
          )
        );
      for (const u of elearningUsers) {
        if (!u.userId) continue;
        await db.insert(unifiedExamAssignments).values({
          examId,
          userId: u.userId,
        });
      }
    }

    revalidatePath("/admin/elearning");
    revalidatePath("/admin/cbt");
    return { success: true, examId };
  } catch (error: any) {
    console.error("createElearningCBT error:", error);
    return { success: false, error: error.message || "Failed to create CBT exam" };
  }
}

export async function getStudentElearningPortalData() {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return { success: false, error: "Please sign in first." };
    }
    const userId = Number(session.user.id);

    const [student] = await db
      .select({
        id: students.id,
        matricNumber: students.matricNumber,
        studyMode: students.studyMode,
        programmeType: students.programmeType,
        currentLevel: students.currentLevel,
        deptName: departments.name,
      })
      .from(students)
      .leftJoin(departments, eq(students.deptId, departments.id))
      .where(and(eq(students.userId, userId), isNull(students.deletedAt)))
      .limit(1);

    if (!student) {
      return { success: false, error: "Student profile not found." };
    }

    const isElearning = (student.studyMode || "").toLowerCase().includes("elearn");

    const [enrRows, regRows, exams] = await Promise.all([
      db.select({ courseId: enrollments.courseId }).from(enrollments).where(eq(enrollments.studentId, student.id)),
      db.select({ courseId: studentCourseRegistrations.courseId }).from(studentCourseRegistrations).where(eq(studentCourseRegistrations.studentId, student.id)),
      getStudentExams(userId),
    ]);

    const courseIds = Array.from(
      new Set([...enrRows.map((r) => r.courseId), ...regRows.map((r) => r.courseId)].filter((id): id is number => Boolean(id)))
    );

    let myCourses: any[] = [];
    if (courseIds.length > 0) {
      const courseRows = await db
        .select()
        .from(courses)
        .where(
          isElearning
            ? and(inArray(courses.id, courseIds), eq(courses.isElearning, true))
            : inArray(courses.id, courseIds)
        );

      const validIds = courseRows.map((c) => c.id);
      let modRows: any[] = [];
      let lesRows: any[] = [];
      let progRows: any[] = [];

      if (validIds.length > 0) {
        [modRows, progRows] = await Promise.all([
          db.select().from(courseModules).where(inArray(courseModules.courseId, validIds)),
          db
            .select()
            .from(studentProgress)
            .where(and(eq(studentProgress.studentId, student.id), inArray(studentProgress.courseId, validIds))),
        ]);
        const modIds = modRows.map((m) => m.id);
        if (modIds.length > 0) {
          lesRows = await db.select().from(courseLessons).where(inArray(courseLessons.moduleId, modIds));
        }
      }

      const modToCourse = new Map<number, number>();
      for (const m of modRows) modToCourse.set(m.id, m.courseId);

      myCourses = courseRows.map((c) => {
        const cMods = modRows.filter((m) => m.courseId === c.id);
        const cLes = lesRows.filter((l) => modToCourse.get(l.moduleId) === c.id);
        const completedLessons = progRows.filter((p) => p.courseId === c.id && p.lessonId && p.isCompleted).length;
        const progressPct = cLes.length > 0 ? Math.round((completedLessons / cLes.length) * 100) : 0;
        return {
          ...c,
          moduleCount: cMods.length,
          lessonCount: cLes.length,
          completedLessons,
          progressPct,
        };
      });
    }

    return {
      success: true,
      student,
      isElearning,
      courses: myCourses,
      exams,
    };
  } catch (error: any) {
    console.error("getStudentElearningPortalData error:", error);
    return { success: false, error: error.message || "Failed to load E-Learning classroom" };
  }
}
