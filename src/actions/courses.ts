"use strict";
"use server";

import { db } from "@/db/db";
import { courses, courseDepartmentSettings, coursePrerequisites, departments, staffProfiles, students, enrollments } from "@/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { hasPermission, hasRole } from "@/lib/rbac";
import { auth } from "@/auth";

export async function getCourses() {
    try {
        const allCourses = await db.select().from(courses);

        // Fetch relations separately using explicit joins
        const settingsRaw = await db
            .select({
                setting: courseDepartmentSettings,
                department: departments,
            })
            .from(courseDepartmentSettings)
            .innerJoin(departments, eq(courseDepartmentSettings.deptId, departments.id));

        const prerequisitesRaw = await db
            .select({
                prerequisiteEntry: coursePrerequisites,
                prerequisite: courses,
            })
            .from(coursePrerequisites)
            .innerJoin(courses, eq(coursePrerequisites.prerequisiteId, courses.id));

        const settings = settingsRaw.map(r => ({ ...r.setting, department: r.department }));
        const prerequisites = prerequisitesRaw.map(r => ({ ...r.prerequisiteEntry, prerequisite: r.prerequisite }));

        // Capacity: count enrollments per course-dept for enrolledCount (non-breaking, additive)
        let capacityMap = new Map<string, number>();
        try {
            const { enrollments } = await import("@/db/schema");
            const counts = await db.select({ courseId: enrollments.courseId, deptId: students.deptId, cnt: sql<number>`count(*)` })
                .from(enrollments)
                .leftJoin(students, eq(enrollments.studentId, students.id))
                .groupBy(enrollments.courseId, students.deptId);
            for (const row of counts as any[]) {
                if (row.courseId && row.deptId) capacityMap.set(`${row.courseId}-${row.deptId}`, Number(row.cnt));
            }
        } catch {}

        let resultCourses = allCourses.map(course => ({
            ...course,
            departmentSettings: settings.filter(s => s.courseId === course.id).map(s => ({
                ...s,
                // @ts-ignore capacity may not be in Drizzle schema yet (added via ALTER), read raw
                capacity: (s as any).capacity ?? null,
                enrolledCount: capacityMap.get(`${course.id}-${s.deptId}`) || 0,
            })),
            prerequisites: prerequisites.filter(p => p.courseId === course.id)
        }));

        const session = await auth();
        const isAdmin = await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"]) || await hasPermission("academic.courses.manage");
        
        if (!isAdmin && await hasRole("hod") && session?.user?.id) {
            const [staffProfile] = await db.select().from(staffProfiles).where(eq(staffProfiles.userId, Number(session.user.id))).limit(1);
            if (staffProfile && staffProfile.departmentId) {
                resultCourses = resultCourses.filter(c => c.departmentSettings.some(s => s.deptId === staffProfile.departmentId));
            } else {
                // If HOD has no department, they see nothing
                resultCourses = [];
            }
        }

        return resultCourses;
    } catch (error) {
        console.error("Failed to fetch courses:", error);
        return [];
    }
}

export async function createCourse(data: {
    name: string;
    code: string;
    creditUnits: number;
    description?: string;
    isUniversityRequired?: boolean;
    countsForCgpa?: boolean;
    isGroupSubject?: boolean;
    parentCourseId?: number | null;
    isElearning?: boolean;
}) {
    try {
        const session = await auth();
        const isAdmin = await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"]) || await hasPermission("academic.courses.manage");
        let allowed = isAdmin;

        if (!allowed && await hasRole("hod") && session?.user?.id) {
            // HODs are allowed to create courses so they can later link them to their department
            allowed = true;
        }

        if (!allowed) return { success: false, error: "Unauthorized: Insufficient permissions to create course" };

        const [result] = await db.insert(courses).values({
            ...data,
            isUniversityRequired: data.isUniversityRequired || false,
            countsForCgpa: data.countsForCgpa ?? true,
            isGroupSubject: data.isGroupSubject || false,
            parentCourseId: data.parentCourseId || null,
            isElearning: data.isElearning ?? false,
        });
        try { const { logTranscriptActivity } = await import("@/actions/result-module"); await logTranscriptActivity({ action: "create_course", targetType: "course", targetId: result.insertId, targetLabel: data.code, details: { name: data.name, code: data.code } }); } catch {}
        revalidatePath("/admin/courses");
        return { success: true, courseId: result.insertId };
    } catch (error) {
        console.error("Failed to create course:", error);
        return { success: false, error: "Course code must be unique" };
    }
}

export async function addCourseToDepartment(data: {
    courseId: number;
    deptId: number;
    semester: "1" | "2";
    status: "compulsory" | "required" | "elective";
    level: number;
capacity?: number | null;
    creditUnits?: number | null;
    courseTitle?: string | null;
}) {
    try {
        const session = await auth();
        const isAdmin = await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"]) || await hasPermission("academic.courses.manage");
        let allowed = isAdmin;

        if (!allowed && await hasRole(["hod"]) && session?.user?.id) {
            const [staffProfile] = await db.select().from(staffProfiles).where(eq(staffProfiles.userId, Number(session.user.id))).limit(1);
            if (staffProfile && staffProfile.departmentId === data.deptId) {
                allowed = true;
            }
        }

        if (!allowed) return { success: false, error: "Unauthorized: Insufficient permissions to link course to department" };

         const { capacity, creditUnits, courseTitle, ...rest } = data;
        await db.insert(courseDepartmentSettings).values({
            ...rest,
            capacity: capacity || null,
            creditUnits: creditUnits || null,
            courseTitle: courseTitle || null,
        });
        revalidatePath("/admin/courses");
        return { success: true };
    } catch (error) {
        console.error("Failed to link course to department:", error);
        // uniq_course_dept_sem_level rejects only an exact repeat of the same
        // course/department/semester/level. The same course may still be linked
        // to that department at a different semester or level, so a blanket
        // "already linked" message would be misleading.
        const isDuplicateOffering = /uniq_course_dept_sem_level|Duplicate entry/i.test(
            error instanceof Error ? String(error.message) : String(error)
        );
        return {
            success: false,
            error: isDuplicateOffering
                ? "This course is already offered to that department for this semester and level."
                : "Could not link course to department.",
        };
    }
}

export async function updateCourseDepartmentSetting(courseId: number, deptId: number, semester: "1" | "2", level: number, data: {
    semester?: "1" | "2";
    status?: "compulsory" | "required" | "elective";
    level?: number;
capacity?: number | null;
    creditUnits?: number | null;
    courseTitle?: string | null;
}) {
    try {
        const session = await auth();
        const isAdmin = await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"]) || await hasPermission("academic.courses.manage");
        let allowed = isAdmin;

        if (!allowed && await hasRole(["hod"]) && session?.user?.id) {
            const [staffProfile] = await db.select().from(staffProfiles).where(eq(staffProfiles.userId, Number(session.user.id))).limit(1);
            if (staffProfile && staffProfile.departmentId === deptId) {
                allowed = true;
            }
        }

        if (!allowed) return { success: false, error: "Unauthorized: Insufficient permissions to update department course setting" };

        // Target exactly the offering that is being edited. Keying on
        // courseId+deptId alone would also overwrite every other semester and
        // level this course runs in for that department.
        await db.update(courseDepartmentSettings)
            .set(data)
            .where(and(
                eq(courseDepartmentSettings.courseId, courseId),
                eq(courseDepartmentSettings.deptId, deptId),
                eq(courseDepartmentSettings.semester, semester),
                eq(courseDepartmentSettings.level, level)
            ));
        revalidatePath("/admin/courses");
        return { success: true };
    } catch (error) {
        console.error("Failed to update department setting:", error);
        return { success: false, error: "Failed to update department setting" };
    }
}

export async function removeCourseFromDepartment(courseId: number, deptId: number, semester: "1" | "2", level: number) {
    try {
        const session = await auth();
        const isAdmin = await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"]) || await hasPermission("academic.courses.manage");
        let allowed = isAdmin;

        if (!allowed && await hasRole("hod") && session?.user?.id) {
            const [staffProfile] = await db.select().from(staffProfiles).where(eq(staffProfiles.userId, Number(session.user.id))).limit(1);
            if (staffProfile && staffProfile.departmentId === deptId) {
                allowed = true;
            }
        }

        if (!allowed) return { success: false, error: "Unauthorized: Insufficient permissions to remove course from department" };

        await db.delete(courseDepartmentSettings)
            .where(and(
                eq(courseDepartmentSettings.courseId, courseId),
                eq(courseDepartmentSettings.deptId, deptId),
                eq(courseDepartmentSettings.semester, semester),
                eq(courseDepartmentSettings.level, level)
            ));
        revalidatePath("/admin/courses");
        return { success: true };
    } catch (error) {
        console.error("Failed to remove course from department:", error);
        return { success: false, error: "Failed to remove course from department" };
    }
}

export async function addPrerequisite(courseId: number, prerequisiteId: number) {
    try {
        const session = await auth();
        const isAdmin = await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"]) || await hasPermission("academic.courses.manage");
        let allowed = isAdmin;

        if (!allowed && await hasRole("hod") && session?.user?.id) {
            const [staffProfile] = await db.select().from(staffProfiles).where(eq(staffProfiles.userId, Number(session.user.id))).limit(1);
            if (staffProfile && staffProfile.departmentId) {
                const existingLinks = await db.select().from(courseDepartmentSettings).where(and(eq(courseDepartmentSettings.courseId, courseId), eq(courseDepartmentSettings.deptId, staffProfile.departmentId))).limit(1);
                if (existingLinks.length > 0) allowed = true;
            }
        }

        if (!allowed) return { success: false, error: "Unauthorized: Insufficient permissions to add course prerequisite" };

        await db.insert(coursePrerequisites).values({ courseId, prerequisiteId });
        revalidatePath("/admin/courses");
        return { success: true };
    } catch (error) {
        console.error("Failed to add prerequisite:", error);
        return { success: false, error: "Prerequisite already added" };
    }
}

export async function removePrerequisite(courseId: number, prerequisiteId: number) {
    try {
        const session = await auth();
        const isAdmin = await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"]) || await hasPermission("academic.courses.manage");
        let allowed = isAdmin;

        if (!allowed && await hasRole("hod") && session?.user?.id) {
            const [staffProfile] = await db.select().from(staffProfiles).where(eq(staffProfiles.userId, Number(session.user.id))).limit(1);
            if (staffProfile && staffProfile.departmentId) {
                const existingLinks = await db.select().from(courseDepartmentSettings).where(and(eq(courseDepartmentSettings.courseId, courseId), eq(courseDepartmentSettings.deptId, staffProfile.departmentId))).limit(1);
                if (existingLinks.length > 0) allowed = true;
            }
        }

        if (!allowed) return { success: false, error: "Unauthorized: Insufficient permissions to remove course prerequisite" };

        await db.delete(coursePrerequisites).where(
            and(eq(coursePrerequisites.courseId, courseId), eq(coursePrerequisites.prerequisiteId, prerequisiteId))
        );
        revalidatePath("/admin/courses");
        return { success: true };
    } catch (error) {
        console.error("Failed to remove prerequisite:", error);
        return { success: false, error: "Failed to remove prerequisite" };
    }
}

export async function updateCourse(id: number, data: any) {
    try {
        const session = await auth();
        const isAdmin = await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"]) || await hasPermission("academic.courses.manage");
        let allowed = isAdmin;

        if (!allowed && await hasRole("hod") && session?.user?.id) {
            const [staffProfile] = await db.select().from(staffProfiles).where(eq(staffProfiles.userId, Number(session.user.id))).limit(1);
            if (staffProfile && staffProfile.departmentId) {
                const existingLinks = await db.select().from(courseDepartmentSettings).where(and(eq(courseDepartmentSettings.courseId, id), eq(courseDepartmentSettings.deptId, staffProfile.departmentId))).limit(1);
                if (existingLinks.length > 0) allowed = true;
            }
        }

        if (!allowed) return { success: false, error: "Unauthorized: Insufficient permissions to update course" };

        await db.update(courses).set(data).where(eq(courses.id, id));
        try { const { logTranscriptActivity } = await import("@/actions/result-module"); await logTranscriptActivity({ action: "update_course", targetType: "course", targetId: id, targetLabel: data.code || String(id), details: data }); } catch {}
        revalidatePath("/admin/courses");
        return { success: true };
    } catch (error) {
        console.error("Failed to update course:", error);
        return { success: false, error: "Failed to update course" };
    }
}

export async function deleteCourse(id: number) {
    try {
        const session = await auth();
        const isAdmin = await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"]) || await hasPermission("academic.courses.manage");
        let allowed = isAdmin;

        if (!allowed && await hasRole("hod") && session?.user?.id) {
            const [staffProfile] = await db.select().from(staffProfiles).where(eq(staffProfiles.userId, Number(session.user.id))).limit(1);
            if (staffProfile && staffProfile.departmentId) {
                const existingLinks = await db.select().from(courseDepartmentSettings).where(and(eq(courseDepartmentSettings.courseId, id), eq(courseDepartmentSettings.deptId, staffProfile.departmentId))).limit(1);
                if (existingLinks.length > 0) allowed = true;
            }
        }

        if (!allowed) return { success: false, error: "Unauthorized: Insufficient permissions to delete course" };

        // Dependencies are handled by DB-level references or needs manual cleanup if not cascading
        await db.delete(courses).where(eq(courses.id, id));
        try { const { logTranscriptActivity } = await import("@/actions/result-module"); await logTranscriptActivity({ action: "delete_course", targetType: "course", targetId: id, targetLabel: String(id), details: {} }); } catch {}
        revalidatePath("/admin/courses");
        return { success: true };
    } catch (error) {
        console.error("Failed to delete course:", error);
        return { success: false, error: "Failed to delete course. Ensure it has no students enrolled." };
    }
}

export async function bulkImportCourses(data: any[]) {
    try {
        const allowed = await hasPermission("academic.courses.manage") || await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"]);
        if (!allowed) return { success: false, error: "Unauthorized: Insufficient permissions to import courses" };

        await db.transaction(async (tx) => {
            for (const row of data) {
                const { name, code, creditUnits, description } = row;
                if (!name || !code || !creditUnits) continue;

                // Check if course exists
                const existing = await tx.select().from(courses).where(eq(courses.code, code)).limit(1);
                if (existing.length > 0) continue;

                await tx.insert(courses).values({
                    name,
                    code,
                    creditUnits: parseInt(creditUnits),
                    description: description || null
                });
            }
        });

        revalidatePath("/admin/courses");
        return { success: true, message: `Successfully processed ${data.length} records.` };
    } catch (error) {
        console.error("Bulk Course Import Error:", error);
        return { success: false, error: "Failed to process bulk import. Ensure course codes are unique." };
    }
}

export async function getAvailableCourses(deptId: number, level: number) {
    try {
        const results = await db.select({
            id: courses.id,
            name: courses.name,
            code: courses.code,
            units: sql<number>`COALESCE(${courseDepartmentSettings.creditUnits}, ${courses.creditUnits})`.mapWith(Number),
            status: courseDepartmentSettings.status
        })
            .from(courses)
            .innerJoin(courseDepartmentSettings, eq(courses.id, courseDepartmentSettings.courseId))
            .where(
                and(
                    eq(courseDepartmentSettings.deptId, deptId),
                    eq(courseDepartmentSettings.level, level)
                )
            );
        return results;
    } catch (error) {
        console.error("Failed to fetch available courses:", error);
        return [];
    }
}
