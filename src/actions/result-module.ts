"use server";

import { hasRole, hasPermission } from "@/lib/rbac";
import { revalidatePath } from "next/cache";
import { sendEmail } from "@/lib/mail";
import { parseMatric } from "@/lib/matric-parser";
import { db } from "@/db";
import { auth } from "@/auth";
import {
  gradingScales,
  resultBatches,
  studentResults,
  studentTranscripts,
  courses,
  students,
  academicSessions,
  users,
  programmes,
  departments,
  enrollments,
  results,
  semesterSummaries,
  resultMarks,
  transcriptAuditLogs,
  courseDepartmentSettings,
} from "@/db/schema";
import { eq, inArray, and, like, or, sql, isNotNull } from "drizzle-orm";

/**
 * A course code carries a single default unit count, but the same code can be
 * offered with a different weight per department (e.g. `STA 111` is 3 units in
 * Statistics and 2 units in Business Administration). Those per-department
 * weights live in `course_department_settings.credit_units`; when the column
 * is NULL the course default applies.
 *
 * Keyed by course + department + level, falling back to the course default.
 */
function creditUnitKey(courseId: number, deptId: number | null, level: number | null) {
  return `${courseId}:${deptId ?? 0}:${level ?? 0}`;
}

/** Minimal shape needed to resolve a result row's effective credit units. */
type BatchResultRowWithUnits = {
  courseId: number;
  creditLoad?: number | null;
  student?: { deptId?: number | null; currentLevel?: number | null } | null;
  course?: { creditUnits?: number | null } | null;
  effectiveCreditUnits?: number | null;
};

async function loadCreditUnitOverrides(courseIds: number[]) {
  const map = new Map<string, number>();
  if (!courseIds.length) return map;

  const rows = await db
    .select({
      courseId: courseDepartmentSettings.courseId,
      deptId: courseDepartmentSettings.deptId,
      level: courseDepartmentSettings.level,
      creditUnits: courseDepartmentSettings.creditUnits,
    })
    .from(courseDepartmentSettings)
    .where(
      and(
        inArray(courseDepartmentSettings.courseId, courseIds),
        isNotNull(courseDepartmentSettings.creditUnits)
      )
    );

  for (const r of rows) {
    if (r.creditUnits == null || r.creditUnits <= 0) continue;
    map.set(creditUnitKey(r.courseId, r.deptId, r.level), r.creditUnits);
  }
  return map;
}
import { buildCourseCodeIndex, normalizeCourseCode } from "@/lib/course-code";
import {
  resolveGrade,
  publishResultBatch,
  getStudentTranscriptData,
  calculateSemesterGPA,
  calculateCumulativeCGPA,
} from "@/services/results.service";

type ResultRowInput = {
  studentId: number;
  courseId: number;
  score: string;
  grade: string;
  gradePoint: string;
  creditLoad: number;
};

/**
 * Persist result rows idempotently.
 *
 * `student_results` has no unique index on (student_id, course_id, batch_id)
 * and the uploader used to blind-insert, so re-uploading a CSV into the same
 * batch duplicated every row and the batch page rendered the same course twice
 * per student. This resolves each incoming row against what the batch already
 * holds:
 *   - not present  -> insert
 *   - present      -> overwrite (default) or skip, per `mode`
 *   - repeated twice within the same upload -> collapsed
 */
async function persistResultRows(
  batchId: number,
  rows: ResultRowInput[],
  mode: "overwrite" | "skip" = "overwrite"
) {
  const summary = { inserted: 0, updated: 0, skipped: 0, existingDuplicates: 0 };
  if (rows.length === 0) return summary;

  const existing = await db
    .select({
      id: studentResults.id,
      studentId: studentResults.studentId,
      courseId: studentResults.courseId,
    })
    .from(studentResults)
    .where(eq(studentResults.batchId, batchId));

  const existingByKey = new Map<string, number>();
  for (const row of existing) {
    const key = `${row.studentId}:${row.courseId}`;
    if (existingByKey.has(key)) {
      summary.existingDuplicates++;
      continue;
    }
    existingByKey.set(key, row.id);
  }

  const toInsert: ResultRowInput[] = [];
  const updates: { id: number; values: ResultRowInput }[] = [];
  const handled = new Set<string>();

  for (const row of rows) {
    const key = `${row.studentId}:${row.courseId}`;
    if (handled.has(key)) {
      summary.skipped++;
      continue;
    }
    handled.add(key);

    const existingId = existingByKey.get(key);
    if (existingId === undefined) {
      toInsert.push(row);
    } else if (mode === "skip") {
      summary.skipped++;
    } else {
      updates.push({ id: existingId, values: row });
    }
  }

  if (toInsert.length > 0) {
    const CHUNK_SIZE = 500;
    for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
      const chunk = toInsert.slice(i, i + CHUNK_SIZE);
      await db.insert(studentResults).values(chunk.map((row) => ({ ...row, batchId })));
    }
  }
  for (const update of updates) {
    await db
      .update(studentResults)
      .set({
        score: update.values.score,
        grade: update.values.grade,
        gradePoint: update.values.gradePoint,
        creditLoad: update.values.creditLoad,
      })
      .where(eq(studentResults.id, update.id));
  }

  summary.inserted = toInsert.length;
  summary.updated = updates.length;
  return summary;
}

// ──────────────────────────────────────────────
// GRADING SCALES
// ──────────────────────────────────────────────

export async function getGradingScales() {
  try {
    const scales = await db.query.gradingScales.findMany({
      orderBy: (g, { desc }) => [desc(g.createdAt)],
    });
    return { success: true, data: scales };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function createGradingScale(data: {
  name: string;
  description?: string;
  maxCgpa: string;
  rules: string; // JSON string
}) {
  try {
    // Validate JSON
    JSON.parse(data.rules);
    const [inserted] = await db.insert(gradingScales).values({
      name: data.name,
      description: data.description,
      maxCgpa: data.maxCgpa,
      rules: data.rules,
    });
    revalidatePath("/admin/result-module/scales");
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function deleteGradingScale(id: number) {
  try {
    await db.delete(gradingScales).where(eq(gradingScales.id, id));
    revalidatePath("/admin/result-module/scales");
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// RESULT BATCHES
// ──────────────────────────────────────────────

export async function getResultBatches() {
  try {
    const batches = await db.query.resultBatches.findMany({
      with: {
        academicSession: true,
        gradingScale: true,
        admin: true,
      },
      orderBy: (b, { desc }) => [desc(b.createdAt)],
    });
    return { success: true, data: batches };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function createResultBatch(data: {
  adminId: number;
  academicSessionId: number;
  semester: "1" | "2";
  gradingScaleId: number;
}) {
  try {
    if (!data.academicSessionId) return { success: false, error: "Academic session is required." };
    if (!data.gradingScaleId) return { success: false, error: "Grading scale is required. Grades will not reflect without a grading scale." };

    // Enforce: only one result batch per semester+session
    const existingBatch = await db.query.resultBatches.findFirst({
      where: and(
        eq(resultBatches.academicSessionId, data.academicSessionId),
        eq(resultBatches.semester, data.semester),
      ),
      with: { academicSession: true },
    });

    if (existingBatch) {
      const sessionName = existingBatch.academicSession?.name || `Session #${existingBatch.academicSessionId}`;
      const semLabel = data.semester === "1" ? "First" : "Second";
      return {
        success: false,
        error: `A result batch already exists for ${semLabel} Semester, ${sessionName}. You can update the existing batch instead of creating a new one.`,
        existingBatchId: existingBatch.id,
      };
    }

    const result = await db.insert(resultBatches).values({
      adminId: data.adminId,
      academicSessionId: data.academicSessionId,
      semester: data.semester,
      gradingScaleId: data.gradingScaleId,
      status: "pending",
    });
    const batchId = (result as any)[0]?.insertId ?? (result as any).insertId;
    revalidatePath("/admin/result-module");
    return { success: true, batchId };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function getBatchDetails(batchId: number) {
  try {
    const batch = await db.query.resultBatches.findFirst({
      where: eq(resultBatches.id, batchId),
      with: {
        academicSession: true,
        gradingScale: true,
        admin: true,
        studentResults: {
          with: {
            student: {
              // `department` is required by the batch page's department filter,
              // which was silently matching nothing because it was not loaded.
              with: { user: true, department: true, programme: true },
            },
            course: true,
          },
        },
      },
    });

    // Check if student view is enabled for this batch's session+semester
    if (batch) {
      const viewableTranscript = await db.query.studentTranscripts.findFirst({
        where: and(
          eq(studentTranscripts.academicSessionId, batch.academicSessionId),
          eq(studentTranscripts.semester, batch.semester),
          eq(studentTranscripts.isViewable, true)
        ),
        columns: { id: true }
      });
      (batch as any).isStudentViewable = !!viewableTranscript;

      // Resolve the department-specific unit weight for every result row so the
      // CU column and GPA do not fall back to a single global course value.
      const rows = (batch.studentResults ?? []) as BatchResultRowWithUnits[];
      const courseIds = [
        ...new Set(rows.map((r) => r.courseId).filter((id): id is number => typeof id === "number")),
      ];
      const overrides = await loadCreditUnitOverrides(courseIds);
      for (const r of rows) {
        const level = r.student?.currentLevel != null ? r.student.currentLevel * 100 : null;
        const override = overrides.get(creditUnitKey(r.courseId, r.student?.deptId ?? null, level));
        r.effectiveCreditUnits = override ?? r.course?.creditUnits ?? r.creditLoad ?? null;
      }
    }

    return { success: true, data: batch };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function getFilteredBatchResults(batchId: number, filters?: { departmentId?: number; programmeId?: number; nameSort?: "asc" | "desc"; gradeMin?: number; gradeMax?: number; search?: string; page?: number; pageSize?: number }) {
  try {
    const batch = await db.query.resultBatches.findFirst({ where: eq(resultBatches.id, batchId), with: { gradingScale: true } });
    if (!batch) return { success: false, error: "Batch not found" };
    const page = filters?.page || 1;
    const pageSize = Math.min(filters?.pageSize || 50, 100);
    const offset = (page - 1) * pageSize;

    // Fetch all results for batch with student/user/programme/department
    const rows = await db.select({
      result: studentResults,
      student: students,
      user: users,
      programme: programmes,
      department: departments,
    }).from(studentResults)
      .leftJoin(students, eq(studentResults.studentId, students.id))
      .leftJoin(users, eq(students.userId, users.id))
      .leftJoin(programmes, eq(students.programmeId, programmes.id))
      .leftJoin(departments, eq(students.deptId, departments.id))
      .where(eq(studentResults.batchId, batchId));

    let filtered: any[] = rows as any[];

    if (filters?.departmentId) {
      filtered = filtered.filter(r => r.department?.id === filters.departmentId);
    }
    if (filters?.programmeId) {
      filtered = filtered.filter(r => r.programme?.id === filters.programmeId);
    }
    if (filters?.search) {
      const q = filters.search.toLowerCase();
      filtered = filtered.filter(r => (r.user?.name || "").toLowerCase().includes(q) || (r.student?.matricNumber || "").toLowerCase().includes(q) || (r.student?.admissionNumber || "").toLowerCase().includes(q));
    }
    if (filters?.gradeMin !== undefined || filters?.gradeMax !== undefined) {
      filtered = filtered.filter(r => {
        const gp = parseFloat(r.result.gradePoint || "0");
        if (filters.gradeMin !== undefined && gp < filters.gradeMin) return false;
        if (filters.gradeMax !== undefined && gp > filters.gradeMax) return false;
        return true;
      });
    }

    // Name sort
    if (filters?.nameSort) {
      filtered.sort((a, b) => {
        const an = (a.user?.name || `${a.student?.firstName || ""} ${a.student?.lastName || ""}`.trim()).toLowerCase();
        const bn = (b.user?.name || `${b.student?.firstName || ""} ${b.student?.lastName || ""}`.trim()).toLowerCase();
        return filters.nameSort === "asc" ? an.localeCompare(bn) : bn.localeCompare(an);
      });
    }

    const total = filtered.length;
    const paginated = filtered.slice(offset, offset + pageSize).map(r => ({
      id: r.result.id,
      studentId: r.result.studentId,
      courseId: r.result.courseId,
      score: r.result.score,
      grade: r.result.grade,
      gradePoint: r.result.gradePoint,
      creditLoad: r.result.creditLoad,
      student: r.student,
      user: r.user,
      programme: r.programme,
      department: r.department,
    }));

    return { success: true, data: paginated, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  } catch (e: any) {
    return { success: false, error: e.message, data: [], total: 0, page: 1, pageSize: 50, totalPages: 0 };
  }
}

// ──────────────────────────────────────────────
// ADDING RESULTS (Single Student)
// ──────────────────────────────────────────────

export async function addSingleStudentResult(data: {
  batchId: number;
  studentId: number;
  courseId: number;
  score: number;
  creditLoad: number;
  gradingScaleRules: string;
}) {
  try {
    const { grade, gradePoint } = resolveGrade(
      data.score,
      data.gradingScaleRules
    );
    const course = await db.query.courses.findFirst({
      where: eq(courses.id, data.courseId),
      columns: { creditUnits: true },
    });
    if (!course) return { success: false, error: "Course not found" };

    const summary = await persistResultRows(
      data.batchId,
      [
        {
          studentId: data.studentId,
          courseId: data.courseId,
          score: data.score.toString(),
          grade,
          gradePoint: gradePoint.toString(),
          creditLoad: data.creditLoad > 0 ? data.creditLoad : course.creditUnits,
        },
      ],
      "overwrite"
    );
    revalidatePath(`/admin/result-module/${data.batchId}`);
    return { success: true, grade, gradePoint, ...summary };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// ADDING RESULTS (Bulk CSV)
// ──────────────────────────────────────────────

export async function addBulkResults(
  batchId: number,
  rows: {
    studentId: number;
    courseId: number;
    score: number;
    creditLoad: number;
  }[],
  gradingScaleRules: string
) {
  try {
    const toInsert = rows.map((r) => {
      const { grade, gradePoint } = resolveGrade(r.score, gradingScaleRules);
      return {
        studentId: r.studentId,
        courseId: r.courseId,
        score: r.score.toString(),
        grade,
        gradePoint: gradePoint.toString(),
        creditLoad: r.creditLoad,
      };
    });
    const summary = await persistResultRows(batchId, toInsert, "overwrite");
    revalidatePath(`/admin/result-module/${batchId}`);
    return { success: true, count: toInsert.length, ...summary };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function addBulkResultsViaIdentifier(
  batchId: number,
  courseId: number,
  rows: { identifier: string; score: number }[],
  gradingScaleRules: string,
  options?: { autoCreateForSession?: number; autoCreateDeptId?: number; autoCreateProgrammeId?: number }
) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasRole("registrar") || await hasRole("record_officer") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized: record_officer or higher required" };
    // Course credit units are the single source of truth.
    // `courseDepartmentSettings.credit_units` is declared in the Drizzle schema
    // but does not exist in the deployed table, so reading it here threw an
    // "Unknown column" error on every upload.
    const course = await db.query.courses.findFirst({
      where: eq(courses.id, courseId),
      columns: { id: true, creditUnits: true }
    });
    if (!course) throw new Error("Course not found");

    // Get all students to map identifiers
    const allStudents = await db.query.students.findMany();
    
    const toInsert: any[] = [];
    const errors: string[] = [];
    let createdStudents = 0;

    // Helper to find or create student for previous session (record_officer)
    const findOrCreateForSession = async (matric: string): Promise<any | null> => {
      const created = await findOrCreateStudentForSession(matric, allStudents, options);
      if (created) createdStudents++;
      return created;
    };

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const identifier = String(row.identifier).trim().toLowerCase();
      
      let student: any = allStudents.find(
        (s) => 
          s.matricNumber?.toLowerCase() === identifier || 
          s.admissionNumber?.toLowerCase() === identifier
      );
      if (!student && options?.autoCreateForSession) {
        student = await findOrCreateForSession(String(row.identifier).trim());
      }

      if (!student) {
        errors.push(`Row ${i + 2}: Student not found for ID '${row.identifier}'${options?.autoCreateForSession ? " (auto-create enabled but failed - check matric format/dept)" : " (enable 'Create for previous session' to auto-create)"}`);
        continue;
      }

      const { grade, gradePoint } = resolveGrade(row.score, gradingScaleRules);
      const creditLoad = course.creditUnits;

      toInsert.push({
        studentId: student.id,
        courseId,
        score: row.score.toString(),
        grade,
        gradePoint: gradePoint.toString(),
        creditLoad,
      });
    }

    const summary = await persistResultRows(batchId, toInsert, "overwrite");

    revalidatePath(`/admin/result-module/${batchId}`);
    return { 
      success: true, 
      count: toInsert.length,
      errors,
      createdStudents,
      ...summary
    };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// PUBLISH BATCH
// ──────────────────────────────────────────────

export async function approveAndPublishBatch(batchId: number) {
  try {
    const result = await publishResultBatch(batchId);
    revalidatePath("/admin/result-module");
    revalidatePath(`/admin/result-module/${batchId}`);
    return { success: true, ...result };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// HELPER: Search students
// ──────────────────────────────────────────────

export async function searchStudents(query: string) {
  try {
    const term = `%${query}%`;
    const isNumeric = /^\d+$/.test(query.trim());

    // Match students by matric number, admission number
    const rows = await db.query.students.findMany({
      where: or(
        like(students.matricNumber, term),
        like(students.admissionNumber, term),
        isNumeric ? eq(students.id, Number(query.trim())) : undefined,
      ),
      with: { user: true, programme: true, department: true },
      limit: 20,
    });

    // Also search by name or email via users table
    const byName = await db.query.users.findMany({
      where: and(
        or(
          like(users.name, term),
          like(users.email, term),
        ),
        eq(users.role, "student")
      ),
      limit: 10,
    });

    // Merge results, de-duplicate by student id
    const seen = new Set(rows.map(r => r.id));
    for (const u of byName) {
      if (seen.has(u.id)) continue;
      const stu = await db.query.students.findFirst({
        where: eq(students.userId, u.id),
        with: { user: true, programme: true, department: true },
      });
      if (stu && !seen.has(stu.id)) {
        rows.push(stu);
        seen.add(stu.id);
      }
    }

    // Also search by programme name (e.g. typing "ND Computer Science")
    const byProg = await db.query.programmes.findMany({
      where: like(programmes.name, term),
      limit: 5,
    });
    if (byProg.length > 0) {
      const progIds = byProg.map(p => p.id);
      const progStudents = await db.query.students.findMany({
        where: inArray(students.programmeId, progIds),
        with: { user: true, programme: true, department: true },
        limit: 20,
      });
      for (const s of progStudents) {
        if (!seen.has(s.id)) {
          rows.push(s);
          seen.add(s.id);
        }
      }
    }

    return { success: true, data: rows.slice(0, 20) };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function getAcademicSessions() {
  try {
    const sessions = await db.query.academicSessions.findMany({
      orderBy: (s, { desc }) => [desc(s.id)],
    });
    return { success: true, data: sessions };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function getCoursesList() {
  try {
    const c = await db
      .select({ id: courses.id, name: courses.name, code: courses.code, creditUnits: courses.creditUnits })
      .from(courses)
      .orderBy(courses.code);
    return { success: true, data: c };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// STUDENT: Get own transcript
// ──────────────────────────────────────────────

export async function getMyTranscript(studentId?: number, options?: { viewForStudent?: boolean }) {
  try {
    let resolvedStudentId = studentId;
    if (!resolvedStudentId) {
      const session = await auth();
      if (!session?.user?.id) return { success: false, error: "Unauthorized" };
      const userId = parseInt(session.user.id);
      const student = await db.query.students.findFirst({
        where: eq(students.userId, userId),
        columns: { id: true }
      });
      if (!student) return { success: false, error: "Student profile not found" };
      resolvedStudentId = student.id;
    }

    const data = await getStudentTranscriptData(resolvedStudentId, options);
    return { success: true, data };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function getBulkTranscripts(filters: { programmeId?: number, departmentId?: number, facultyId?: number, studentIds?: number[], all?: boolean, level?: string, sessionId?: number, semester?: string, batchId?: number }) {
  try {
    let queryConditions = [];
    // Include active and graduant/graduated students in bulk transcripts
    queryConditions.push(inArray(students.status, ["active", "nd_graduant", "hnd_graduant", "nd_graduated", "hnd_graduated"] as any));
    
    if (filters.batchId) {
      const entries = await db.query.studentResults.findMany({
        where: eq(studentResults.batchId, filters.batchId),
        columns: { studentId: true }
      });
      const uniqueStudentIds = Array.from(new Set(entries.map(e => e.studentId)));
      if (uniqueStudentIds.length > 0) {
        queryConditions.push(inArray(students.id, uniqueStudentIds));
      } else {
        queryConditions.push(eq(students.id, 0)); // No students found
      }
    } else if (filters.studentIds && filters.studentIds.length > 0) {
      queryConditions.push(inArray(students.id, filters.studentIds));
    } else if (!filters.all) {
      if (filters.programmeId) {
        queryConditions.push(eq(students.programmeId, filters.programmeId));
      } else if (filters.departmentId) {
        queryConditions.push(eq(students.deptId, filters.departmentId));
      } else if (filters.facultyId) {
        const depts = await db.query.departments.findMany({
          where: eq(departments.facultyId, filters.facultyId),
          columns: { id: true }
        });
        const deptIds = depts.map(d => d.id);
        if (deptIds.length > 0) {
          queryConditions.push(inArray(students.deptId, deptIds));
        } else {
          queryConditions.push(eq(students.id, 0)); 
        }
      }
    }

    // Level filter: ND1, ND2, HND1, HND2
    if (filters.level && filters.level !== "all") {
      const levelMap: Record<string, { programmeType: string; currentLevel: number }> = {
        "ND1": { programmeType: "ND", currentLevel: 1 },
        "ND2": { programmeType: "ND", currentLevel: 2 },
        "HND1": { programmeType: "HND", currentLevel: 1 },
        "HND2": { programmeType: "HND", currentLevel: 2 },
      };
      const lvl = levelMap[filters.level];
      if (lvl) {
        queryConditions.push(eq(students.programmeType, lvl.programmeType as any));
        queryConditions.push(eq(students.currentLevel, lvl.currentLevel));
        // Exclude legacy placeholder records with no admissionYear and plain serial matric (e.g. 895) when filtering by level without explicit session
        if (!filters.sessionId && !filters.programmeId && !filters.departmentId && !filters.facultyId) {
          queryConditions.push(sql`${students.admissionYear} IS NOT NULL`);
        }
      }
    }

    const matchingStudents = await db.query.students.findMany({
      where: queryConditions.length > 0 ? and(...queryConditions) : undefined,
      with: { user: true, programme: true, department: true },
      orderBy: (s, { asc }) => [asc(sql`CAST(SUBSTRING_INDEX(${s.matricNumber}, '/', -1) AS UNSIGNED)`), asc(s.matricNumber)],
    });
    
    // Process in batches so we don't overload the DB
    const results = [];
    for (const student of matchingStudents) {
      try {
        const tData = await getStudentTranscriptData(student.id, { sessionId: filters.sessionId, semester: filters.semester });
        if (tData.transcripts && tData.transcripts.length > 0) {
          results.push(tData);
        }
      } catch (e) {
        console.error("Failed to fetch transcript for student", student.id, e);
      }
    }
    
    return { success: true, data: results };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// Add new course on-the-fly
// ──────────────────────────────────────────────

export async function createCourseOnTheFly(data: {
  name: string;
  code: string;
  creditUnits: number;
}) {
  try {
    const result = await db.insert(courses).values({
      name: data.name,
      code: data.code,
      creditUnits: data.creditUnits,
    });
    const courseId = (result as any)[0]?.insertId ?? (result as any).insertId;
    return { success: true, courseId };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// EMAIL TRANSCRIPT
// ──────────────────────────────────────────────

export async function sendStudentTranscriptEmail(email: string, pdfBase64: string, studentName: string) {
  try {
    const html = `
      <div style="font-family: sans-serif; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h2 style="color: #0f172a; margin-top: 0;">Official Academic Transcript</h2>
        <p>Dear ${studentName},</p>
        <p>Please find attached your official academic transcript from FSS Ibadan.</p>
        <p>If you have any questions or require further assistance, please contact the registrar's office.</p>
        <br />
        <p>Best regards,</p>
        <p><strong>FSS Ibadan Registry</strong></p>
      </div>
    `;

    const base64Data = pdfBase64.replace(/^data:application\/pdf;base64,/, "");

    const res = await sendEmail(
      email,
      "Your Official Academic Transcript - FSS Ibadan",
      html,
      undefined,
      undefined,
      [
        {
          filename: `Transcript_${studentName.replace(/\s+/g, "_")}.pdf`,
          content: Buffer.from(base64Data, "base64"),
        }
      ]
    );

    return res;
  } catch (e: any) {
    console.error("Transcript email error:", e);
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// CSV IMPORT PREVIEW (Smart Validation)
// ──────────────────────────────────────────────

export async function previewBulkImport(
  batchId: number,
  rows: { identifier: string; courseCode: string; score: number; name?: string }[],
  autoCreateForSession?: number
) {
  try {
    const MAX_BATCH_SIZE = 10000;
    if (rows.length > MAX_BATCH_SIZE) {
      return {
        success: false,
        error: `Batch size exceeds limit of ${MAX_BATCH_SIZE} records. Please split your data into smaller batches.`,
        preview: [],
        errors: [],
        warnings: [],
        anomalies: [],
        summary: null,
      };
    }
    const rawStudents = await db.query.students.findMany({
      columns: { id: true, matricNumber: true, admissionNumber: true, firstName: true, lastName: true, programmeType: true, deptId: true, currentLevel: true },
      with: { user: { columns: { name: true } } },
    });
    const allStudents = rawStudents.map((s) => ({
      ...s,
      name: s.user?.name || `${s.firstName || ""} ${s.lastName || ""}`.trim(),
      level: s.currentLevel,
    }));

    const batch = await db.query.resultBatches.findFirst({
      where: eq(resultBatches.id, batchId),
      with: { gradingScale: true },
    });
    const gradingRules = batch?.gradingScale?.rules || '[]';
    const rules: { min: number; max: number; grade: string; point: number }[] = JSON.parse(gradingRules);

    function gradeScore(score: number) {
      const match = rules.find(r => score >= r.min && score <= r.max);
      return match ? { grade: match.grade, gradePoint: match.point } : { grade: 'F', gradePoint: 0 };
    }

    // Import the smart matching modules
    const { parseMatric, validateScore: validateScoreFn, extractSerial } = await import('@/lib/matric-parser');
    const { matchStudent } = await import('@/lib/student-matcher');

    const previewRows: any[] = [];
    const errors: string[] = [];
    const warnings: string[] = [];
    const anomalies: string[] = [];

    // Track CSV-level duplicates
    const seenIdentifiers = new Map<string, number[]>();
    rows.forEach((row, i) => {
      const id = (row.identifier || '').trim().toLowerCase();
      if (!id) return;
      if (!seenIdentifiers.has(id)) seenIdentifiers.set(id, []);
      seenIdentifiers.get(id)!.push(i);
    });

    // Report duplicates
    for (const [id, indices] of seenIdentifiers) {
      if (indices.length > 1) {
        anomalies.push(`Duplicate in CSV: '${rows[indices[0]].identifier}' appears ${indices.length} times (rows ${indices.map(x => x + 2).join(', ')})`);
      }
    }

    // Resolve course codes so the preview can flag unknown codes and stored
    // variants (e.g. a course stored as "STA 111\t") before the upload creates
    // a duplicate row for it.
    const previewCourses = await db.query.courses.findMany({
      columns: { id: true, code: true, name: true, creditUnits: true, description: true },
    });
    const previewCourseIndex = buildCourseCodeIndex(previewCourses);

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const id = (row.identifier || '').trim();

      if (!id) {
        errors.push(`Row ${i + 2}: Missing identifier`);
        continue;
      }

      // Smart student matching
      const match = matchStudent(id, allStudents);

      // Course resolution
      const inputCode = normalizeCourseCode(row.courseCode);
      const matchedCourse = previewCourseIndex.find(row.courseCode);
      let courseNote: string | null = null;
      if (!inputCode) {
        errors.push(`Row ${i + 2}: Missing course code`);
      } else if (!matchedCourse) {
        courseNote = `Course '${row.courseCode}' does not exist yet — it will be created with 0 credit units, set them before publishing`;
        warnings.push(`Row ${i + 2}: ${courseNote}`);
      } else if (normalizeCourseCode(matchedCourse.code) !== inputCode) {
        courseNote = `Course '${row.courseCode}' matched stored code '${matchedCourse.code}'`;
        warnings.push(`Row ${i + 2}: ${courseNote}`);
      }
      if (matchedCourse && !matchedCourse.description) {
        warnings.push(`Row ${i + 2}: Course '${matchedCourse.code}' has no description on record`);
      }

      // Validate score
      const scoreValidation = validateScoreFn(row.score, 100);
      const { grade, gradePoint } = gradeScore(row.score);

      // If the row is missing but auto-create is enabled, it's still importable.
      const willCreate = !match.student && !!autoCreateForSession;

      previewRows.push({
        rowIndex: i + 2,
        identifier: id,
        matchedStudent: match.student ? {
          id: match.student.id,
          name: match.student.name || `${match.student.firstName} ${match.student.lastName}`,
          matricNumber: match.student.matricNumber,
        } : null,
        matchConfidence: match.confidence,
        matchStrategy: match.strategy,
        courseCode: row.courseCode,
        matchedCourse: matchedCourse
          ? {
              id: matchedCourse.id,
              code: matchedCourse.code,
              name: matchedCourse.name,
              creditUnits: matchedCourse.creditUnits,
              hasDescription: !!matchedCourse.description,
            }
          : null,
        courseNote,
        score: row.score,
        grade,
        gradePoint,
        isValid: scoreValidation.isValid && (!!match.student || willCreate),
        warning: scoreValidation.warning,
        status: willCreate ? 'ready' : (!match.student ? 'error' : match.confidence < 0.8 ? 'review' : 'ready'),
      });

      if (!match.student) {
        const serial = extractSerial(id, 5);
        errors.push(`Row ${i + 2}: Student not found for '${id}'${willCreate ? ' — will be auto-created on upload' : ''}${serial ? ` (serial: ${serial})` : ''}`);
      } else if (match.confidence < 0.8) {
        warnings.push(`Row ${i + 2}: Low confidence match for '${id}' → ${match.student.name} (${match.strategy}, ${Math.round(match.confidence * 100)}%)`);
      }

      if (scoreValidation.warning) {
        warnings.push(`Row ${i + 2}: ${scoreValidation.warning} for ${row.courseCode}`);
      }
    }

    const summary = {
      totalRows: rows.length,
      autoImport: previewRows.filter(r => r.status === 'ready').length,
      needsReview: previewRows.filter(r => r.status === 'review').length,
      willFail: previewRows.filter(r => r.status === 'error').length,
      duplicateCount: anomalies.length,
    };

    return {
      success: true,
      preview: previewRows,
      errors,
      warnings,
      anomalies,
      summary,
    };
  } catch (e: any) {
    return { success: false, error: e.message, preview: [], errors: [], warnings: [], anomalies: [], summary: null };
  }
}

// ──────────────────────────────────────────────
// ADDING RESULTS (Multi-Course Bulk CSV)
// ──────────────────────────────────────────────

// Shared helper: find an existing student, or create a missing user + student
// record for a previous session (used by Record Officer result uploads).
async function findOrCreateStudentForSession(
  matric: string,
  allStudents: any[],
  options?: { autoCreateForSession?: number; autoCreateDeptId?: number; autoCreateProgrammeId?: number },
  name?: string | null
): Promise<any | null> {
  if (!options?.autoCreateForSession) return null;

  // Try a duplicate-safe lookup inside the current in-memory snapshot first,
  // so rows for the same new student in one upload reuse the same record.
  const existing = allStudents.find(
    (s) =>
      s.matricNumber?.toLowerCase() === matric.toLowerCase() ||
      s.admissionNumber?.toLowerCase() === matric.toLowerCase()
  );
  if (existing) return existing;

  try {
    const parsedMatric = parseMatric(matric);
    const year = parsedMatric?.year || new Date().getFullYear();
    const deptCode = parsedMatric?.department || null;

    // Resolve dept from the matric code if not supplied explicitly.
    let deptId = options.autoCreateDeptId;
    if (!deptId && deptCode) {
      const dept = await db.query.departments.findFirst({
        where: eq(departments.code, deptCode),
      });
      deptId = dept?.id;
    }

    // Resolve programme from department and programmeType if not supplied explicitly
    let programmeId = options.autoCreateProgrammeId;
    if (!programmeId && deptId) {
      const progs = await db.query.programmes.findMany({
        where: eq(programmes.deptId, deptId),
      });
      const targetProgType = parsedMatric?.programmeType || 'ND';
      const matchingProg = progs.find((p) => p.programmeType === targetProgType) || progs[0];
      if (matchingProg) {
        programmeId = matchingProg.id;
      }
    }

    const initialLevel = 1;

    const email = `${matric.toLowerCase().replace(/\//g, "_")}@student.fss.edu.ng`;

    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    let userId = existingUser?.id;
    if (!userId) {
      const [newUser] = await db.insert(users).values({
        name: name || matric,
        firstName: name?.split(" ")[0] || matric,
        surname: name?.split(" ").slice(1).join(" ") || matric,
        email,
        password: sql`SHA2(${matric}, 256)`,
        role: "student",
      });
      userId = (newUser as any)[0]?.insertId ?? (newUser as any).insertId;
    }

    const [newStudent] = await db.insert(students).values({
      userId,
      firstName: name?.split(" ")[0] || matric,
      lastName: name?.split(" ").slice(1).join(" ") || matric,
      matricNumber: matric,
      admissionYear: year,
      currentSessionId: options.autoCreateForSession,
      currentLevel: initialLevel,
      programmeType: parsedMatric?.programmeType || 'ND',
      deptId: deptId || null,
      programmeId: programmeId || null,
      status: "active",
    } as any);

    const studentId = (newStudent as any)[0]?.insertId ?? (newStudent as any).insertId;
    const created = await db.query.students.findFirst({ where: eq(students.id, studentId) });
    if (created) allStudents.push(created);
    return created || null;
  } catch (e: any) {
    console.error(`[result-module] Failed to auto-create student '${matric}':`, e?.message);
    return null;
  }
}

export async function addMultiCourseBulkResults(
  batchId: number,
  rows: { identifier: string; courseCode: string; score: number }[],
  gradingScaleRules: string,
  autoCreateCourses: boolean = false,
  autoCreateOptions?: { autoCreateForSession?: number; autoCreateDeptId?: number; autoCreateProgrammeId?: number },
  duplicateMode: "overwrite" | "skip" = "overwrite"
) {
  try {
    const MAX_BATCH_SIZE = 10000;
    if (rows.length > MAX_BATCH_SIZE) {
      return {
        success: false,
        error: `Batch size exceeds limit of ${MAX_BATCH_SIZE} records. Please split your data into smaller batches.`,
        count: 0,
        errors: [],
        createdCourses: [],
      };
    }

    const allStudents = await db.query.students.findMany();
    const allCourses = await db.query.courses.findMany();
    // Tolerant lookup: stored codes carry stray tabs/spaces ("STA 111\t"), so
    // plain equality misses and used to trigger a duplicate auto-create.
    let courseIndex = buildCourseCodeIndex(allCourses);

    const errors: string[] = [];
    const toInsert: ResultRowInput[] = [];
    const createdCourses: { code: string; id: number; creditUnits: number }[] = [];
    const unitlessCourses: string[] = [];
    let createdStudents = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const identifier = String(row.identifier).trim().toLowerCase();
      const courseCode = String(row.courseCode).trim().toUpperCase();

      if (!identifier) { errors.push(`Row ${i + 2}: missing matric_number`); continue; }
      if (!courseCode) { errors.push(`Row ${i + 2}: missing course_code`); continue; }
      
      const rawScoreStr = String(row.score ?? "").trim();
      if (
        rawScoreStr === "" ||
        rawScoreStr === "-" ||
        rawScoreStr === "--" ||
        rawScoreStr.toLowerCase() === "n/a" ||
        rawScoreStr.toLowerCase() === "abs" ||
        rawScoreStr.toLowerCase() === "null" ||
        rawScoreStr.toLowerCase() === "undefined" ||
        isNaN(Number(rawScoreStr))
      ) {
        // Skip unentered/blank course cells cleanly without creating phantom entries
        continue;
      }
      const validScore = Number(rawScoreStr);
      if (validScore < 0 || validScore > 100) {
        errors.push(`Row ${i + 2}: Score '${validScore}' out of valid range (0-100) for course '${courseCode}'`);
        continue;
      }

      let student = allStudents.find(
        (s) =>
          s.matricNumber?.toLowerCase() === identifier ||
          s.admissionNumber?.toLowerCase() === identifier
      );
      if (!student && autoCreateOptions?.autoCreateForSession) {
        student = await findOrCreateStudentForSession(
          String(row.identifier).trim(),
          allStudents,
          autoCreateOptions,
          (row as any).name
        );
        if (student) createdStudents++;
      }
      if (!student) {
        errors.push(`Row ${i + 2}: Student not found for '${row.identifier}'`);
        continue;
      }

      let course = courseIndex.find(courseCode);
      if (!course) {
        if (autoCreateCourses) {
          // Units are unknown at this point. Previously this invented 3 units,
          // which is how 1-, 2- and 4-unit courses ended up stored as 3.
          const newCourse = await db
            .insert(courses)
            .values({ name: courseCode, code: courseCode, creditUnits: 0 });
          const courseId = (newCourse as any)[0]?.insertId ?? (newCourse as any).insertId;
          const saved = await db.query.courses.findFirst({ where: eq(courses.id, courseId) });
          if (!saved) {
            errors.push(`Row ${i + 2}: Failed to create course '${courseCode}'`);
            continue;
          }
          allCourses.push(saved as any);
          courseIndex = buildCourseCodeIndex(allCourses);
          createdCourses.push({ code: saved.code, id: saved.id, creditUnits: saved.creditUnits });
          unitlessCourses.push(saved.code);
          course = saved;
        } else {
          errors.push(`Row ${i + 2}: Course '${row.courseCode}' not found`);
          continue;
        }
      }

      const creditLoad = course.creditUnits;
      const { grade, gradePoint } = resolveGrade(validScore, gradingScaleRules);

      toInsert.push({
        studentId: student.id,
        courseId: course.id,
        score: validScore.toString(),
        grade,
        gradePoint: gradePoint.toString(),
        creditLoad,
      });
    }

    const summary = await persistResultRows(batchId, toInsert, duplicateMode);

    revalidatePath(`/admin/result-module/${batchId}`);
    return {
      success: true,
      count: toInsert.length,
      errors: errors.length > 0 ? errors : undefined,
      createdCourses,
      unitlessCourses: unitlessCourses.length > 0 ? unitlessCourses : undefined,
      createdStudents,
      ...summary,
    };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// CREATE STUDENT (standalone)
// ──────────────────────────────────────────────

export async function createStudent(data: {
  firstName: string;
  lastName: string;
  email: string;
  matricNumber: string;
  programmeId: number;
  deptId: number;
}) {
  try {
    const email = data.email || `${data.matricNumber.toLowerCase()}@student.edu`;

    const [existing] = await db
      .select({ id: students.id })
      .from(students)
      .where(eq(students.matricNumber, data.matricNumber))
      .limit(1);

    if (existing) {
      return { success: false, error: "A student with this matric number or email already exists" };
    }

    const [insertedUser] = await db.insert(users).values({
      name: `${data.firstName} ${data.lastName}`,
      firstName: data.firstName,
      surname: data.lastName,
      email,
      password: sql`SHA2(${data.matricNumber}, 256)`,
      role: "student",
    });

    const userId = (insertedUser as any)[0]?.insertId ?? (insertedUser as any).insertId;

    const [insertedStudent] = await db.insert(students).values({
      userId,
      firstName: data.firstName,
      lastName: data.lastName,
      matricNumber: data.matricNumber,
      programmeId: data.programmeId,
      deptId: data.deptId,
    });

    const studentId = (insertedStudent as any)[0]?.insertId ?? (insertedStudent as any).insertId;

    revalidatePath("/admin/result-module");
    return { success: true, studentId, userId };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function getProgrammesList() {
  try {
    const p = await db.query.programmes.findMany({
      with: { department: true },
    });
    return { success: true, data: p };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function getDepartmentsList() {
  try {
    const d = await db.query.departments.findMany();
    return { success: true, data: d };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function getFacultiesList() {
  try {
    const f = await db.query.faculties.findMany();
    return { success: true, data: f };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// RESULT UPLOAD TEMPLATE (downloadable roster)
// ──────────────────────────────────────────────

export async function getResultTemplateStudents(filters: {
  programmeId?: number;
  departmentId?: number;
  facultyId?: number;
  all?: boolean;
  level?: string;
  sessionId?: number;
  semester?: string;
  enrolledCourseId?: number;
  batchSessionId?: number;
  batchSemester?: string;
}) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasRole("registrar") || await hasRole("record_officer") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized: Insufficient permissions to download result template" };

    // Resolve target session context: explicit sessionId takes precedence, otherwise fall back to the batch's session.
    const targetSessionId = filters.sessionId || filters.batchSessionId;
    let targetSessionIds: number[] = [];
    let isHistoricalSession = false;
    let historicalCohortIds: number[] | null = null;
    let targetSessionName: string | null = null;

    if (targetSessionId) {
      const targetSession = await db.query.academicSessions.findFirst({
        where: eq(academicSessions.id, targetSessionId),
      });
      if (targetSession) {
        targetSessionName = targetSession.name;
        // Include duplicate session rows sharing the same name (e.g. duplicate '2025/2026' rows)
        const sameNameSessions = await db.query.academicSessions.findMany({
          where: eq(academicSessions.name, targetSession.name),
          columns: { id: true, isCurrent: true },
        });
        targetSessionIds = sameNameSessions.map((s) => s.id);
        isHistoricalSession = !sameNameSessions.some((s) => s.isCurrent);
      } else {
        targetSessionIds = [targetSessionId];
      }
    }

    // For a past/historical session (e.g. 2025/2026 after transitioning to 2026/2027),
    // students have been promoted (ND1->ND2, HND1->HND2) or moved to nd_graduant/hnd_graduant,
    // and their currentSessionId points to the newer session. Reconstruct the cohort from:
    //   1. Students with results in any result batch of that session (e.g. First Semester 2025/2026)
    //   2. Non-withdrawn students with enrollments in that session
    //   3. Non-withdrawn students whose currentSessionId is still in that session
    if (isHistoricalSession && targetSessionIds.length > 0) {
      const cohortSet = new Set<number>();

      const sessionBatches = await db.query.resultBatches.findMany({
        where: inArray(resultBatches.academicSessionId, targetSessionIds),
        columns: { id: true },
      });
      if (sessionBatches.length > 0) {
        const batchIds = sessionBatches.map((b) => b.id);
        const resStudents = await db
          .selectDistinct({ studentId: studentResults.studentId })
          .from(studentResults)
          .where(inArray(studentResults.batchId, batchIds));
        for (const r of resStudents) {
          if (r.studentId) cohortSet.add(r.studentId);
        }
      }

      const enrStudents = await db
        .selectDistinct({ studentId: enrollments.studentId })
        .from(enrollments)
        .innerJoin(students, eq(enrollments.studentId, students.id))
        .where(
          and(
            inArray(enrollments.sessionId, targetSessionIds),
            sql`${students.status} != 'withdrawn'`
          )
        );
      for (const e of enrStudents) {
        if (e.studentId) cohortSet.add(e.studentId);
      }

      const currentSessStudents = await db
        .select({ id: students.id })
        .from(students)
        .where(
          and(
            inArray(students.currentSessionId, targetSessionIds),
            sql`${students.status} != 'withdrawn'`
          )
        );
      for (const s of currentSessStudents) {
        cohortSet.add(s.id);
      }

      historicalCohortIds = Array.from(cohortSet);
    }

    const queryConditions: any[] = [];

    if (isHistoricalSession && historicalCohortIds !== null) {
      // Restrict to the historical session's cohort (includes promoted active + nd_graduant/hnd_graduant)
      queryConditions.push(
        historicalCohortIds.length > 0
          ? inArray(students.id, historicalCohortIds)
          : eq(students.id, 0)
      );
    } else {
      // Current session or unscoped query: only active students should appear
      queryConditions.push(eq(students.status, "active" as any));
      if (filters.sessionId && targetSessionIds.length > 0) {
        queryConditions.push(inArray(students.currentSessionId, targetSessionIds));
      }
      if (filters.semester) {
        queryConditions.push(eq(students.currentSemester, Number(filters.semester) as any));
      }
    }

    // Scope filter: Programme / Department / Faculty / Enrolled Course
    if (filters.programmeId) {
      queryConditions.push(eq(students.programmeId, filters.programmeId));
    } else if (filters.departmentId) {
      const deptProgs = await db.query.programmes.findMany({
        where: eq(programmes.deptId, filters.departmentId),
        columns: { id: true },
      });
      const progIds = deptProgs.map((p) => p.id);
      queryConditions.push(
        progIds.length > 0
          ? or(eq(students.deptId, filters.departmentId), inArray(students.programmeId, progIds))
          : eq(students.deptId, filters.departmentId)
      );
    } else if (filters.facultyId) {
      const depts = await db.query.departments.findMany({
        where: eq(departments.facultyId, filters.facultyId),
        columns: { id: true },
      });
      const deptIds = depts.map((d) => d.id);
      if (deptIds.length > 0) {
        const facProgs = await db.query.programmes.findMany({
          where: inArray(programmes.deptId, deptIds),
          columns: { id: true },
        });
        const progIds = facProgs.map((p) => p.id);
        queryConditions.push(
          progIds.length > 0
            ? or(inArray(students.deptId, deptIds), inArray(students.programmeId, progIds))
            : inArray(students.deptId, deptIds)
        );
      } else {
        queryConditions.push(eq(students.id, 0));
      }
    } else if ((filters as any).enrolledCourseId) {
      const enrConditions: any[] = [eq(enrollments.courseId, (filters as any).enrolledCourseId)];
      if (targetSessionIds.length > 0) {
        enrConditions.push(inArray(enrollments.sessionId, targetSessionIds));
      } else if ((filters as any).batchSessionId) {
        enrConditions.push(eq(enrollments.sessionId, (filters as any).batchSessionId));
      }
      if ((filters as any).batchSemester) {
        enrConditions.push(eq(enrollments.semester, Number((filters as any).batchSemester)));
      }
      const enr = await db.query.enrollments.findMany({
        where: and(...enrConditions),
        columns: { studentId: true },
      });
      const stIds = enr.filter((e) => e.studentId !== null).map((e) => e.studentId as number);
      queryConditions.push(stIds.length > 0 ? inArray(students.id, stIds) : eq(students.id, 0));
    }

    // Level filter: ND1, ND2, HND1, HND2
    if (filters.level && filters.level !== "all") {
      const levelMap: Record<string, { programmeType: string; currentLevel: number }> = {
        "ND1": { programmeType: "ND", currentLevel: 1 },
        "ND2": { programmeType: "ND", currentLevel: 2 },
        "HND1": { programmeType: "HND", currentLevel: 1 },
        "HND2": { programmeType: "HND", currentLevel: 2 },
      };
      const lvl = levelMap[filters.level];
      if (lvl) {
        queryConditions.push(eq(students.programmeType, lvl.programmeType as any));
        if (isHistoricalSession) {
          // Map the student's level during the historical session from their post-transition state:
          // - Level 1 in the past session -> now active (promoted to level 2, or still level 1 if unpromoted)
          // - Level 2 in the past session -> now graduant/graduated (or still level 2 in that same session)
          if (lvl.currentLevel === 1) {
            queryConditions.push(
              or(
                and(eq(students.status, "active" as any), inArray(students.currentLevel, [1, 2])),
                and(inArray(students.currentSessionId, targetSessionIds), eq(students.currentLevel, 1))
              )
            );
          } else {
            const graduantStatuses =
              lvl.programmeType === "ND"
                ? ["nd_graduant", "nd_graduated"]
                : ["hnd_graduant", "hnd_graduated"];
            queryConditions.push(
              or(
                inArray(students.status, graduantStatuses as any),
                and(inArray(students.currentSessionId, targetSessionIds), eq(students.currentLevel, 2))
              )
            );
          }
        } else {
          queryConditions.push(eq(students.currentLevel, lvl.currentLevel));
          // Exclude legacy placeholders without admissionYear when level is used without a broader scope — prevents 895-type rows leaking into ND1
          if (!filters.sessionId && !filters.programmeId && !filters.departmentId && !filters.facultyId && !(filters as any).enrolledCourseId) {
            queryConditions.push(sql`${students.admissionYear} IS NOT NULL`);
          }
        }
      }
    }

    // Only students with a matric/admission number can be matched on upload
    queryConditions.push(or(isNotNull(students.matricNumber), isNotNull(students.admissionNumber)));

    const matchingStudents = await db.query.students.findMany({
      where: queryConditions.length > 0 ? and(...queryConditions) : undefined,
      with: {
        user: true,
        programme: true,
      },
      orderBy: (s, { asc }) => [asc(sql`CAST(SUBSTRING_INDEX(${s.matricNumber}, '/', -1) AS UNSIGNED)`), asc(s.matricNumber)],
    });

    const rows = matchingStudents.map(s => ({
      matricNumber: s.matricNumber || s.admissionNumber || "",
      name: s.user?.name || `${s.firstName || ""} ${s.lastName || ""}`.trim() || "",
      programme: s.programme?.name || "",
    }));

    const MAX_ROWS = 5000;
    const truncated = rows.length > MAX_ROWS;

    return {
      success: true,
      data: truncated ? rows.slice(0, MAX_ROWS) : rows,
      total: rows.length,
      truncated,
      isHistoricalSession,
      sessionName: targetSessionName,
    };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// BULK STUDENT CSV IMPORT
// ──────────────────────────────────────────────

export async function bulkImportStudents(
  rows: { firstName: string; lastName: string; email: string; matricNumber: string; programmeId: number; deptId: number }[]
) {
  try {
    const created: number[] = [];
    const errors: { row: number; error: string }[] = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      try {
        if (!r.matricNumber) { errors.push({ row: i + 2, error: "missing matricNumber" }); continue; }

        const [existing] = await db
          .select({ id: students.id })
          .from(students)
          .where(eq(students.matricNumber, r.matricNumber))
          .limit(1);

        if (existing) { errors.push({ row: i + 2, error: `matric '${r.matricNumber}' already exists` }); continue; }

        const email = r.email || `${r.matricNumber.toLowerCase()}@student.edu`;

        const [insertedUser] = await db.insert(users).values({
          name: `${r.firstName} ${r.lastName}`,
          firstName: r.firstName,
          surname: r.lastName,
          email,
          password: sql`SHA2(${r.matricNumber}, 256)`,
          role: "student",
        });
        const userId = (insertedUser as any)[0]?.insertId ?? (insertedUser as any).insertId;

        const [insertedStudent] = await db.insert(students).values({
          userId,
          firstName: r.firstName,
          lastName: r.lastName,
          matricNumber: r.matricNumber,
          programmeId: r.programmeId || null,
          deptId: r.deptId || null,
        });
        const studentId = (insertedStudent as any)[0]?.insertId ?? (insertedStudent as any).insertId;
        created.push(studentId);
      } catch (e: any) {
        errors.push({ row: i + 2, error: e.message });
      }
    }

    revalidatePath("/admin/result-module");
    return { success: true, created: created.length, errors };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function createStudentRm(data: any) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized" };
    
    // Simplistic creation of user + student
    const [userRes] = await db.insert(users).values({
      name: data.name,
      email: (data.matricNumber || "unknown") + "@fssibadan.edu.ng",
      password: "hashed_password",
      role: "student"
    });
    
    await db.insert(students).values({
      userId: userRes.insertId,
      matricNumber: data.matricNumber,
      programmeId: data.programmeId || null,
      deptId: data.deptId || null,
    });
    
    await logTranscriptActivity({ action: "create_student", targetType: "student", targetId: userRes.insertId, targetLabel: data.matricNumber, details: { name: data.name, programmeId: data.programmeId, deptId: data.deptId } });
    revalidatePath("/admin/result-module/students");
    return { success: true };
  } catch(e) {
    return { success: false, error: "Failed to create student. " + String(e) };
  }
}

export async function deleteStudentRm(id: number) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized" };
    
    const [stu] = await db.select().from(students).where(eq(students.id, id));
    if (stu) {
      await db.delete(students).where(eq(students.id, id));
      await db.delete(users).where(eq(users.id, stu.userId));
      await logTranscriptActivity({ action: "delete_student", targetType: "student", targetId: id, targetLabel: stu.matricNumber || String(id), details: { matricNumber: stu.matricNumber } });
    }
    
    revalidatePath("/admin/result-module/students");
    return { success: true };
  } catch(e) {
    return { success: false, error: "Failed to delete student. " + String(e) };
  }
}

export async function updateStudentRm(id: number, data: any) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized" };
    
    await db.update(students).set({
      matricNumber: data.matricNumber,
    }).where(eq(students.id, id));
    
    const [stu] = await db.select().from(students).where(eq(students.id, id));
    if (stu) {
      await db.update(users).set({ name: data.name }).where(eq(users.id, stu.userId));
    }
    
    revalidatePath("/admin/result-module/students");
    return { success: true };
  } catch(e) {
    return { success: false, error: "Failed to update student. " + String(e) };
  }
}

// ──────────────────────────────────────────────
// EDIT / MODIFY RESULT RECORD
// ──────────────────────────────────────────────

export async function updateStudentResult(resultId: number, data: { score: number; creditLoad?: number; courseId?: number }) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasRole("registrar") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized" };

    const resultRow = await db.query.studentResults.findFirst({
      where: eq(studentResults.id, resultId),
      with: {
        batch: {
          with: { gradingScale: true }
        }
      }
    });

    if (!resultRow) return { success: false, error: "Result record not found" };

    const gradingScaleRules = resultRow.batch?.gradingScale?.rules || "[]";
    const { grade, gradePoint } = resolveGrade(data.score, gradingScaleRules);

    const updatePayload: any = {
      score: data.score.toString(),
      grade,
      gradePoint: gradePoint.toString(),
    };

    if (data.creditLoad !== undefined) {
      updatePayload.creditLoad = data.creditLoad;
    }
    if (data.courseId !== undefined) {
      updatePayload.courseId = data.courseId;
    }

    await db.update(studentResults)
      .set(updatePayload)
      .where(eq(studentResults.id, resultId));

    revalidatePath(`/admin/result-module/${resultRow.batchId}`);
    return { success: true, grade, gradePoint };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// DELETE SINGLE RESULT RECORD
// ──────────────────────────────────────────────

export async function deleteStudentResult(resultId: number) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasRole("registrar") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized" };

    const resultRow = await db.query.studentResults.findFirst({
      where: eq(studentResults.id, resultId)
    });

    if (!resultRow) return { success: false, error: "Result record not found" };

    await db.delete(studentResults).where(eq(studentResults.id, resultId));

    revalidatePath(`/admin/result-module/${resultRow.batchId}`);
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// CLEAR ALL RESULTS IN A BATCH
// ──────────────────────────────────────────────

export async function clearBatchResults(batchId: number) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasRole("registrar") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized" };

    await db.delete(studentResults).where(eq(studentResults.batchId, batchId));

    revalidatePath(`/admin/result-module/${batchId}`);
    revalidatePath("/admin/result-module");
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function clearBatchResultsByCourses(batchId: number, courseIds: number[]) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasRole("registrar") || await hasRole("record_officer") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized" };

    if (!Array.isArray(courseIds) || courseIds.length === 0) {
      return { success: false, error: "No courses selected for deletion" };
    }

    const batch = await db.query.resultBatches.findFirst({
      where: eq(resultBatches.id, batchId),
    });
    if (!batch) return { success: false, error: "Batch not found" };

    // 1. Find all student results in this batch matching the target courses
    const matchingResults = await db
      .select({
        id: studentResults.id,
        studentId: studentResults.studentId,
        courseId: studentResults.courseId,
      })
      .from(studentResults)
      .where(
        and(
          eq(studentResults.batchId, batchId),
          inArray(studentResults.courseId, courseIds)
        )
      );

    if (matchingResults.length === 0) {
      return { success: true, count: 0, coursesCount: courseIds.length };
    }

    const affectedStudentIds = Array.from(new Set(matchingResults.map((r) => r.studentId)));

    // 2. Delete from studentResults
    await db.delete(studentResults).where(
      and(
        eq(studentResults.batchId, batchId),
        inArray(studentResults.courseId, courseIds)
      )
    );

    // 3. Cascade delete bridged records (resultMarks, enrollments, results) if session & semester exist
    if (batch.academicSessionId && batch.semester) {
      const semesterNum = parseInt(batch.semester) as 1 | 2 | 3;

      // Clean resultMarks
      try {
        await db.delete(resultMarks).where(
          and(
            inArray(resultMarks.studentId, affectedStudentIds),
            inArray(resultMarks.courseId, courseIds),
            eq(resultMarks.sessionId, batch.academicSessionId),
            eq(resultMarks.semester, batch.semester as "1" | "2")
          )
        );
      } catch (err) {
        console.error("clearBatchResultsByCourses: resultMarks clean error", err);
      }

      // Clean enrollments & results
      try {
        const matchingEnrollments = await db
          .select({ id: enrollments.id })
          .from(enrollments)
          .where(
            and(
              inArray(enrollments.studentId, affectedStudentIds),
              inArray(enrollments.courseId, courseIds),
              eq(enrollments.sessionId, batch.academicSessionId),
              eq(enrollments.semester, semesterNum)
            )
          );

        if (matchingEnrollments.length > 0) {
          const enrIds = matchingEnrollments.map((e) => e.id);
          await db.delete(results).where(inArray(results.enrollmentId, enrIds));
          await db.delete(enrollments).where(inArray(enrollments.id, enrIds));
        }
      } catch (err) {
        console.error("clearBatchResultsByCourses: enrollment bridge clean error", err);
      }

      // 4. Recalculate GPAs for affected students
      for (const sId of affectedStudentIds) {
        const remainingBatchResults = await db
          .select()
          .from(studentResults)
          .where(
            and(
              eq(studentResults.batchId, batchId),
              eq(studentResults.studentId, sId)
            )
          );

        if (remainingBatchResults.length > 0) {
          const { gpa, credits } = calculateSemesterGPA(remainingBatchResults);
          const { cgpa, totalCredits } = await calculateCumulativeCGPA(sId);

          await db
            .update(studentTranscripts)
            .set({
              cgpa: cgpa.toFixed(2),
              gpa: gpa.toFixed(2),
              totalCreditsEarned: totalCredits,
              totalCreditsAttempted: credits,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(studentTranscripts.studentId, sId),
                eq(studentTranscripts.academicSessionId, batch.academicSessionId),
                eq(studentTranscripts.semester, batch.semester)
              )
            );

          if (batch.semester === "1" || batch.semester === "2") {
            const twgp = remainingBatchResults.reduce(
              (acc, r) => acc + (parseFloat(r.score) || 0) * (r.creditLoad || 0),
              0
            );
            await db
              .update(semesterSummaries)
              .set({
                tcr: credits,
                tce: credits,
                twgp: twgp.toString(),
                gpa: gpa.toFixed(2),
                cgpa: cgpa.toFixed(2),
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(semesterSummaries.studentId, sId),
                  eq(semesterSummaries.sessionId, batch.academicSessionId),
                  eq(semesterSummaries.semester, batch.semester)
                )
              );
          }
        } else {
          // No more results for this student in this batch
          await db.delete(studentTranscripts).where(
            and(
              eq(studentTranscripts.studentId, sId),
              eq(studentTranscripts.academicSessionId, batch.academicSessionId),
              eq(studentTranscripts.semester, batch.semester)
            )
          );
          if (batch.semester === "1" || batch.semester === "2") {
            await db.delete(semesterSummaries).where(
              and(
                eq(semesterSummaries.studentId, sId),
                eq(semesterSummaries.sessionId, batch.academicSessionId),
                eq(semesterSummaries.semester, batch.semester)
              )
            );
          }
        }
      }
    }

    revalidatePath(`/admin/result-module/${batchId}`);
    revalidatePath("/admin/result-module");
    revalidatePath("/admin/result-module/print");
    return {
      success: true,
      count: matchingResults.length,
      coursesCount: courseIds.length,
    };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

export async function clearBatchResultsByCourse(batchId: number, courseId: number) {
  return clearBatchResultsByCourses(batchId, [courseId]);
}

// ──────────────────────────────────────────────
// DELETE ENTIRE RESULT BATCH
// ──────────────────────────────────────────────

export async function deleteResultBatch(batchId: number) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasRole("registrar") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized" };

    await db.delete(studentResults).where(eq(studentResults.batchId, batchId));
    await db.delete(resultBatches).where(eq(resultBatches.id, batchId));

    revalidatePath("/admin/result-module");
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// TOGGLE BATCH PUBLICATION (Display on Student Dashboard)
// ──────────────────────────────────────────────

export async function toggleBatchPublication(batchId: number, publish: boolean) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasRole("registrar") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized" };

    const batch = await db.query.resultBatches.findFirst({
      where: eq(resultBatches.id, batchId)
    });

    if (!batch) return { success: false, error: "Batch not found" };

    if (publish) {
      // Publish batch & generate/enable transcripts
      await publishResultBatch(batchId);
    } else {
      // Unpublish batch & hide from student dashboard
      await db.update(resultBatches)
        .set({ status: "pending" })
        .where(eq(resultBatches.id, batchId));

      await db.update(studentTranscripts)
        .set({ isPublished: false, isViewable: false })
        .where(
          and(
            eq(studentTranscripts.academicSessionId, batch.academicSessionId),
            eq(studentTranscripts.semester, batch.semester)
          )
        );

      // Clean up LMS bridge data so students can't see results
      // Delete enrollments for this batch's session+semester
      const batchEnrollments = await db.select({ id: enrollments.id })
        .from(enrollments)
        .where(
          and(
            eq(enrollments.sessionId, batch.academicSessionId),
            eq(enrollments.semester, parseInt(batch.semester))
          )
        );

      if (batchEnrollments.length > 0) {
        const enrollIds = batchEnrollments.map(e => e.id);
        // Delete results linked to these enrollments
        await db.delete(results).where(inArray(results.enrollmentId, enrollIds));
        // Delete the enrollments themselves
        await db.delete(enrollments).where(inArray(enrollments.id, enrollIds));
      }

      // Delete semester summaries for this session+semester
      await db.delete(semesterSummaries).where(
        and(
          eq(semesterSummaries.sessionId, batch.academicSessionId),
          eq(semesterSummaries.semester, batch.semester as "1" | "2")
        )
      );

      // Clean up resultMarks for this batch's students+session+semester
      const batchResultsList = await db.select({ studentId: studentResults.studentId, courseId: studentResults.courseId })
        .from(studentResults)
        .where(eq(studentResults.batchId, batchId));

      for (const br of batchResultsList) {
        await db.delete(resultMarks).where(
          and(
            eq(resultMarks.studentId, br.studentId),
            eq(resultMarks.courseId, br.courseId),
            eq(resultMarks.sessionId, batch.academicSessionId),
            eq(resultMarks.semester, batch.semester as "1" | "2")
          )
        );
      }
    }

    revalidatePath("/admin/result-module");
    revalidatePath(`/admin/result-module/${batchId}`);

    await logTranscriptActivity({
      action: publish ? "publish" : "unpublish",
      targetType: "batch",
      targetId: batchId,
      targetLabel: `Batch #${batchId} (${batch.academicSessionId}/Sem ${batch.semester})`,
      details: { semester: batch.semester, sessionId: batch.academicSessionId },
    });

    return { success: true, isPublished: publish };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// TOGGLE STUDENT VIEW (separate from publish)
// ──────────────────────────────────────────────

export async function toggleStudentView(batchId: number, viewable: boolean) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasRole("registrar") || await hasPermission("result_module.manage");
    if (!allowed) return { success: false, error: "Unauthorized" };

    const batch = await db.query.resultBatches.findFirst({
      where: eq(resultBatches.id, batchId)
    });
    if (!batch) return { success: false, error: "Batch not found" };

    // Update student_transcripts isViewable for this batch's session+semester
    await db.update(studentTranscripts)
      .set({ isViewable: viewable, updatedAt: new Date() })
      .where(
        and(
          eq(studentTranscripts.academicSessionId, batch.academicSessionId),
          eq(studentTranscripts.semester, batch.semester)
        )
      );

    revalidatePath("/admin/result-module");
    revalidatePath(`/admin/result-module/${batchId}`);

    await logTranscriptActivity({
      action: viewable ? "toggle_student_view_on" : "toggle_student_view_off",
      targetType: "batch",
      targetId: batchId,
      targetLabel: `Batch #${batchId} (${batch.academicSessionId}/Sem ${batch.semester})`,
      details: { semester: batch.semester, sessionId: batch.academicSessionId, viewable },
    });

    return { success: true, isViewable: viewable };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ──────────────────────────────────────────────
// AUDIT LOGGING
// ──────────────────────────────────────────────

export async function logTranscriptActivity(data: {
  action: string;
  targetType: string;
  targetId?: number;
  targetLabel?: string;
  details?: Record<string, any>;
}) {
  try {
    const session = await auth() as any;
    const actorId = session?.user?.id;
    const actorName = session?.user?.name || session?.user?.email || "Unknown";
    const actorRole = session?.user?.role || "user";

    await db.insert(transcriptAuditLogs).values({
      actorId: actorId || 0,
      actorName,
      actorRole,
      action: data.action,
      targetType: data.targetType,
      targetId: data.targetId || null,
      targetLabel: data.targetLabel || null,
      details: data.details ? JSON.stringify(data.details) : null,
    });

    return { success: true };
  } catch (e: any) {
    console.error("Audit log error:", e);
    return { success: false, error: e.message };
  }
}

export async function getTranscriptAuditLogs(filters?: {
  action?: string;
  targetType?: string;
  actorId?: number;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}) {
  try {
    const allowed = await hasRole("admin") || await hasRole("superadmin") || await hasRole("registrar");
    if (!allowed) return { success: false, error: "Unauthorized" };

    const page = filters?.page || 1;
    const limit = Math.min(filters?.limit || 50, 100);
    const offset = (page - 1) * limit;

    const conditions: any[] = [];
    if (filters?.action) conditions.push(eq(transcriptAuditLogs.action, filters.action));
    if (filters?.targetType) conditions.push(eq(transcriptAuditLogs.targetType, filters.targetType));
    if (filters?.actorId) conditions.push(eq(transcriptAuditLogs.actorId, filters.actorId));

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [logs, countResult] = await Promise.all([
      db.query.transcriptAuditLogs.findMany({
        where: whereClause,
        orderBy: (l, { desc }) => [desc(l.createdAt)],
        limit,
        offset,
      }),
      db.select({ count: sql<number>`count(*)` })
        .from(transcriptAuditLogs)
        .where(whereClause),
    ]);

    const total = countResult[0]?.count || 0;

    return {
      success: true,
      data: logs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}


