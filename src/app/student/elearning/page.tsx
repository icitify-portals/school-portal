import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getStudentElearningPortalData } from "@/actions/elearning";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BookOpen, Brain, ChevronRight, Clock, FolderOpen, GraduationCap, Target } from "lucide-react";

export default async function StudentElearningHubPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const data = await getStudentElearningPortalData();

  if (!data.success) {
    return (
      <div className="p-8 max-w-4xl mx-auto">
        <Card className="rounded-2xl border-amber-200 bg-amber-50">
          <CardContent className="p-6 text-amber-800 font-medium">
            {data.error || "Unable to load your E-Learning classroom."}
          </CardContent>
        </Card>
      </div>
    );
  }

  const courses = data.courses || [];
  const exams = data.exams || [];

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Badge className="bg-indigo-100 text-indigo-700 hover:bg-indigo-100">
              {data.isElearning ? "E-Learning Study Mode" : "Online Learning"}
            </Badge>
            {data.student?.matricNumber && (
              <Badge variant="outline">{data.student.matricNumber}</Badge>
            )}
          </div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight flex items-center gap-3">
            <GraduationCap className="w-8 h-8 text-indigo-600" />
            My E-Learning Classroom
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Access your dedicated E-Learning courses, lecture modules, study materials, and CBT assessments.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/student/courses/registration">
            <Button variant="outline" className="rounded-xl">
              <BookOpen className="w-4 h-4 mr-2" /> Course Registration
            </Button>
          </Link>
          <Link href="/student/cbt">
            <Button className="rounded-xl bg-slate-900 hover:bg-black">
              <Brain className="w-4 h-4 mr-2" /> CBT Center
            </Button>
          </Link>
        </div>
      </div>

      {/* E-Learning Courses */}
      <section className="space-y-4">
        <h2 className="text-lg font-black text-slate-800 flex items-center gap-2">
          <FolderOpen className="w-5 h-5 text-indigo-600" />
          My E-Learning Courses ({courses.length})
        </h2>

        {courses.length === 0 ? (
          <Card className="rounded-2xl border-dashed border-2 border-slate-200 bg-slate-50">
            <CardContent className="p-10 text-center space-y-3">
              <BookOpen className="w-10 h-10 text-slate-300 mx-auto" />
              <h3 className="font-bold text-slate-800">No E-Learning Courses Yet</h3>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                Register for your E-Learning courses from Course Registration, or wait for your Admin / ICT Manager to enroll you.
              </p>
              <Link href="/student/courses/registration">
                <Button className="rounded-xl mt-2">Go to Course Registration</Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {courses.map((c: any) => (
              <Card key={c.id} className="rounded-2xl border-slate-200 hover:shadow-lg transition-all flex flex-col">
                <CardContent className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center justify-between">
                      <Badge className="bg-indigo-100 text-indigo-700 hover:bg-indigo-100">{c.code}</Badge>
                      <span className="text-xs font-bold text-slate-500">{c.creditUnits} Units</span>
                    </div>
                    <h3 className="font-bold text-slate-900 text-lg mt-2">{c.name}</h3>
                    {c.description && (
                      <p className="text-xs text-slate-500 mt-1 line-clamp-2">{c.description}</p>
                    )}
                    <div className="mt-4 space-y-1.5">
                      <div className="flex justify-between text-xs font-medium text-slate-600">
                        <span>{c.moduleCount} Module(s) • {c.lessonCount} Resource(s)</span>
                        <span>{c.progressPct}%</span>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-indigo-600 rounded-full transition-all"
                          style={{ width: `${c.progressPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                  <Link href={`/student/classroom/${c.id}`}>
                    <Button className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700">
                      Enter Classroom <ChevronRight className="w-4 h-4 ml-1" />
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Active CBT Assessments */}
      <section className="space-y-4">
        <h2 className="text-lg font-black text-slate-800 flex items-center gap-2">
          <Brain className="w-5 h-5 text-purple-600" />
          Available CBT Assessments ({exams.length})
        </h2>

        {exams.length === 0 ? (
          <Card className="rounded-2xl border-slate-200">
            <CardContent className="p-6 text-sm text-slate-500">
              No active CBT assessments are currently assigned to you.
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {exams.map((exam: any) => (
              <Card key={exam.id} className="rounded-2xl border-slate-200 hover:shadow-lg transition-all">
                <CardContent className="p-5 space-y-4">
                  <div>
                    <Badge className="bg-purple-100 text-purple-700 hover:bg-purple-100 capitalize">
                      {exam.contextType || "CBT"}
                    </Badge>
                    <h3 className="font-bold text-slate-900 mt-2">{exam.title}</h3>
                    {exam.description && (
                      <p className="text-xs text-slate-500 mt-1 line-clamp-2">{exam.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-4 text-xs text-slate-600">
                    <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {exam.durationMinutes} min</span>
                    <span className="flex items-center gap-1"><Target className="w-3.5 h-3.5" /> {exam.totalMarks} marks</span>
                  </div>
                  <Link href={`/student/cbt/take/${exam.id}`}>
                    <Button className="w-full rounded-xl bg-slate-900 hover:bg-purple-700">
                      Start CBT Exam <ChevronRight className="w-4 h-4 ml-1" />
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
