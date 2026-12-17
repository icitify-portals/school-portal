import { auth } from "@/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { db } from "@/db/db";
import { courses } from "@/db/schema";
import { eq } from "drizzle-orm";
import { hasRole, hasPermission } from "@/lib/rbac";
import { getCourseContent } from "@/actions/lms";
import CourseEditor from "@/components/lms/CourseEditor";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Brain, ExternalLink } from "lucide-react";

interface PageProps {
  params: Promise<{ courseId: string }>;
}

export default async function AdminElearningCourseResourcesPage(props: PageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const allowed =
    (await hasRole(["admin", "superadmin", "icitify_dev", "ict_manager"])) ||
    (await hasPermission("academic.courses.manage"));
  if (!allowed) redirect("/admin/dashboard");

  const params = await props.params;
  const courseId = Number(params.courseId);
  if (!courseId || Number.isNaN(courseId)) redirect("/admin/elearning");

  const [course] = await db.select().from(courses).where(eq(courses.id, courseId)).limit(1);
  if (!course) redirect("/admin/elearning");

  const contentRes = await getCourseContent(courseId);
  const initialModules = (contentRes.success && Array.isArray(contentRes.content) ? contentRes.content : []) as any[];

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <Link href="/admin/elearning" className="inline-flex items-center text-xs font-bold text-indigo-600 hover:underline mb-2">
            <ArrowLeft className="w-3.5 h-3.5 mr-1" /> Back to E-Learning Hub
          </Link>
          <div className="flex items-center gap-2">
            <Badge className="bg-indigo-100 text-indigo-700 hover:bg-indigo-100">{course.code}</Badge>
            {course.isElearning && (
              <Badge variant="outline" className="border-emerald-300 text-emerald-700">E-Learning Only</Badge>
            )}
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">{course.name} — Modules &amp; Resources</h1>
          <p className="text-sm text-slate-500">
            Add modules, rich text notes, video lectures, PDF handouts, SCORM packages, and assignments for E-Learning students.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/admin/cbt/editor">
            <Button variant="outline" className="rounded-xl">
              <Brain className="w-4 h-4 mr-2" /> Manage CBT Exams
            </Button>
          </Link>
          <Link href={`/student/classroom/${courseId}`} target="_blank">
            <Button variant="outline" className="rounded-xl">
              Preview Classroom <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
            </Button>
          </Link>
        </div>
      </div>

      <CourseEditor courseId={courseId} initialModules={initialModules} />
    </div>
  );
}
