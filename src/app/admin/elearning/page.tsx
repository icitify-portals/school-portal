"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  BookOpen,
  Users,
  Brain,
  FolderOpen,
  Plus,
  Trash2,
  Loader2,
  UserPlus,
  Search,
  CheckCircle2,
  ExternalLink,
  GraduationCap,
  Layers,
  Clock,
  Sparkles,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  getElearningDashboardData,
  createElearningCourse,
  deleteElearningCourse,
  createElearningStudent,
  searchRegularStudentsForElearning,
  assignExistingStudentToElearning,
  removeStudentFromElearning,
  enrollElearningStudentInCourse,
  bulkEnrollAllElearningStudentsInCourse,
  createElearningCBT,
} from "@/actions/elearning";

type TabKey = "courses" | "students" | "resources" | "cbt";

export default function AdminElearningHubPage() {
  const [tab, setTab] = useState<TabKey>("courses");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [courses, setCourses] = useState<any[]>([]);
  const [students, setStudents] = useState<any[]>([]);
  const [exams, setExams] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [programmes, setProgrammes] = useState<any[]>([]);
  const [currentSession, setCurrentSession] = useState<any>(null);

  // Add E-Learning Course state
  const [showCourseForm, setShowCourseForm] = useState(false);
  const [savingCourse, setSavingCourse] = useState(false);
  const [courseForm, setCourseForm] = useState({
    code: "",
    name: "",
    creditUnits: 2,
    description: "",
    deptId: "",
    level: 100,
    semester: "1" as "1" | "2",
    status: "compulsory" as "compulsory" | "required" | "elective",
    openToAllDepartments: true,
  });

  // Add New E-Learning Student state
  const [showNewStudentForm, setShowNewStudentForm] = useState(false);
  const [savingStudent, setSavingStudent] = useState(false);
  const [studentForm, setStudentForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    matricNumber: "",
    password: "Elearn@2026!",
    deptId: "",
    programmeId: "",
    programmeType: "ND" as "ND" | "HND",
    currentLevel: 1,
  });

  // Assign Existing Student search state
  const [showAssignExisting, setShowAssignExisting] = useState(false);
  const [studentSearch, setStudentSearch] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  // Enroll Student in Course inline state
  const [enrollTargetStudent, setEnrollTargetStudent] = useState<any | null>(null);
  const [enrollCourseId, setEnrollCourseId] = useState("");

  // Create CBT Exam state
  const [showCbtForm, setShowCbtForm] = useState(false);
  const [savingCbt, setSavingCbt] = useState(false);
  const [cbtForm, setCbtForm] = useState({
    title: "",
    description: "",
    courseId: "",
    durationMinutes: 45,
    totalMarks: 100,
    passingScore: 50,
    showResultsInstantly: true,
    assignAllElearningStudents: true,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await getElearningDashboardData();
    if (!res.success) {
      setError(res.error || "Failed to load E-Learning Hub");
    } else {
      setCourses(res.courses || []);
      setStudents(res.students || []);
      setExams(res.exams || []);
      setDepartments(res.departments || []);
      setProgrammes(res.programmes || []);
      setCurrentSession(res.currentSession || null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleCreateCourse(e: React.FormEvent) {
    e.preventDefault();
    setSavingCourse(true);
    const res = await createElearningCourse({
      code: courseForm.code,
      name: courseForm.name,
      creditUnits: Number(courseForm.creditUnits),
      description: courseForm.description,
      deptId: courseForm.deptId ? Number(courseForm.deptId) : null,
      level: Number(courseForm.level),
      semester: courseForm.semester,
      status: courseForm.status,
      openToAllDepartments: courseForm.openToAllDepartments,
    });
    setSavingCourse(false);
    if (res.success) {
      toast.success("E-Learning course created!");
      setShowCourseForm(false);
      setCourseForm({
        code: "",
        name: "",
        creditUnits: 2,
        description: "",
        deptId: "",
        level: 100,
        semester: "1",
        status: "compulsory",
        openToAllDepartments: true,
      });
      loadData();
    } else {
      toast.error(res.error || "Failed to create course");
    }
  }

  async function handleDeleteCourse(courseId: number, code: string) {
    if (!confirm(`Delete E-Learning course ${code}?`)) return;
    const res = await deleteElearningCourse(courseId);
    if (res.success) {
      toast.success(`Deleted ${code}`);
      loadData();
    } else {
      toast.error(res.error || "Could not delete course");
    }
  }

  async function handleBulkEnrollCourse(courseId: number, code: string) {
    const res = await bulkEnrollAllElearningStudentsInCourse(courseId);
    if (res.success) {
      toast.success(`Enrolled ${res.count} E-Learning student(s) in ${code}`);
      loadData();
    } else {
      toast.error(res.error || "Bulk enrollment failed");
    }
  }

  async function handleCreateStudent(e: React.FormEvent) {
    e.preventDefault();
    setSavingStudent(true);
    const res = await createElearningStudent({
      firstName: studentForm.firstName,
      lastName: studentForm.lastName,
      email: studentForm.email,
      matricNumber: studentForm.matricNumber,
      password: studentForm.password,
      deptId: Number(studentForm.deptId),
      programmeId: studentForm.programmeId ? Number(studentForm.programmeId) : null,
      programmeType: studentForm.programmeType,
      currentLevel: Number(studentForm.currentLevel),
    });
    setSavingStudent(false);
    if (res.success) {
      toast.success("E-Learning student created!");
      setShowNewStudentForm(false);
      setStudentForm({
        firstName: "",
        lastName: "",
        email: "",
        matricNumber: "",
        password: "Elearn@2026!",
        deptId: "",
        programmeId: "",
        programmeType: "ND",
        currentLevel: 1,
      });
      loadData();
    } else {
      toast.error(res.error || "Failed to create student");
    }
  }

  async function handleSearchRegular(q: string) {
    setStudentSearch(q);
    if (q.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    const res = await searchRegularStudentsForElearning(q);
    if (res.success) setSearchResults(res.data || []);
    setSearching(false);
  }

  async function handleAssignExisting(studentId: number) {
    const res = await assignExistingStudentToElearning(studentId);
    if (res.success) {
      toast.success("Student moved to E-Learning mode");
      setSearchResults((prev) => prev.filter((s) => s.id !== studentId));
      loadData();
    } else {
      toast.error(res.error || "Failed to assign student");
    }
  }

  async function handleRemoveFromElearning(studentId: number, name: string) {
    if (!confirm(`Move ${name} back to Full-Time study mode?`)) return;
    const res = await removeStudentFromElearning(studentId, "full-time");
    if (res.success) {
      toast.success(`${name} moved to Full-Time mode`);
      loadData();
    } else {
      toast.error(res.error || "Update failed");
    }
  }

  async function handleEnrollSingleStudent() {
    if (!enrollTargetStudent || !enrollCourseId) return;
    const res = await enrollElearningStudentInCourse(enrollTargetStudent.id, Number(enrollCourseId));
    if (res.success) {
      toast.success(`Enrolled ${enrollTargetStudent.displayName}`);
      setEnrollTargetStudent(null);
      setEnrollCourseId("");
      loadData();
    } else {
      toast.error(res.error || "Enrollment failed");
    }
  }

  async function handleCreateCbt(e: React.FormEvent) {
    e.preventDefault();
    if (!cbtForm.courseId) {
      toast.error("Please select an E-Learning course");
      return;
    }
    setSavingCbt(true);
    const res = await createElearningCBT({
      title: cbtForm.title,
      description: cbtForm.description,
      courseId: Number(cbtForm.courseId),
      durationMinutes: Number(cbtForm.durationMinutes),
      totalMarks: Number(cbtForm.totalMarks),
      passingScore: Number(cbtForm.passingScore),
      showResultsInstantly: cbtForm.showResultsInstantly,
      assignAllElearningStudents: cbtForm.assignAllElearningStudents,
    });
    setSavingCbt(false);
    if (res.success) {
      toast.success("E-Learning CBT created! You can now add questions in the CBT Editor.");
      setShowCbtForm(false);
      setCbtForm({
        title: "",
        description: "",
        courseId: "",
        durationMinutes: 45,
        totalMarks: 100,
        passingScore: 50,
        showResultsInstantly: true,
        assignAllElearningStudents: true,
      });
      loadData();
    } else {
      toast.error(res.error || "Failed to create CBT exam");
    }
  }

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-8 max-w-4xl mx-auto">
        <Card className="border-red-200 bg-red-50">
          <CardContent className="p-6 text-red-700 font-medium">{error}</CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 md:p-8 max-w-[1600px] mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Badge className="bg-indigo-100 text-indigo-700 hover:bg-indigo-100">Dedicated E-Learning Track</Badge>
            {currentSession && (
              <Badge variant="outline">{currentSession.name} Session</Badge>
            )}
          </div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight mt-2 flex items-center gap-3">
            <GraduationCap className="w-8 h-8 text-indigo-600" />
            E-Learning Management Hub
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Manage dedicated E-Learning courses (strictly isolated from regular courses), E-Learning students, learning resources, and CBT assessments.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/cbt/editor">
            <Button variant="outline" className="rounded-xl">
              <Brain className="w-4 h-4 mr-2" /> Full CBT Question Editor
            </Button>
          </Link>
          <Button
            className="rounded-xl bg-indigo-600 hover:bg-indigo-700"
            onClick={() => {
              setTab("courses");
              setShowCourseForm(true);
            }}
          >
            <Plus className="w-4 h-4 mr-2" /> Add E-Learning Course
          </Button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="rounded-2xl border-slate-200">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">E-Learning Courses</p>
              <p className="text-3xl font-black text-slate-900 mt-1">{courses.length}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-indigo-50 flex items-center justify-center">
              <BookOpen className="w-5 h-5 text-indigo-600" />
            </div>
          </CardContent>
        </Card>
        <Card className="rounded-2xl border-slate-200">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">E-Learning Students</p>
              <p className="text-3xl font-black text-slate-900 mt-1">{students.length}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-emerald-50 flex items-center justify-center">
              <Users className="w-5 h-5 text-emerald-600" />
            </div>
          </CardContent>
        </Card>
        <Card className="rounded-2xl border-slate-200">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Course Resources</p>
              <p className="text-3xl font-black text-slate-900 mt-1">
                {courses.reduce((sum, c) => sum + (c.lessonCount || 0), 0)}
              </p>
              <p className="text-xs text-slate-400">
                {courses.reduce((sum, c) => sum + (c.moduleCount || 0), 0)} modules
              </p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-amber-50 flex items-center justify-center">
              <FolderOpen className="w-5 h-5 text-amber-600" />
            </div>
          </CardContent>
        </Card>
        <Card className="rounded-2xl border-slate-200">
          <CardContent className="p-5 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">E-Learning CBTs</p>
              <p className="text-3xl font-black text-slate-900 mt-1">{exams.length}</p>
            </div>
            <div className="w-11 h-11 rounded-xl bg-purple-50 flex items-center justify-center">
              <Brain className="w-5 h-5 text-purple-600" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { key: "courses", label: `E-Learning Courses (${courses.length})`, icon: BookOpen },
          { key: "students", label: `E-Learning Students (${students.length})`, icon: Users },
          { key: "resources", label: "Course Modules & Resources", icon: FolderOpen },
          { key: "cbt", label: `CBT Assessments (${exams.length})`, icon: Brain },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              onClick={() => setTab(item.key as TabKey)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${
                active
                  ? "bg-slate-900 text-white shadow-sm"
                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: E-LEARNING COURSES */}
      {tab === "courses" && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <p className="text-sm text-slate-600">
              Courses created here are marked <strong>E-Learning Only</strong> and will never appear to regular Full-Time or Part-Time students.
            </p>
            <Button onClick={() => setShowCourseForm((v) => !v)} className="rounded-xl">
              <Plus className="w-4 h-4 mr-2" /> {showCourseForm ? "Close Form" : "New E-Learning Course"}
            </Button>
          </div>

          {showCourseForm && (
            <Card className="rounded-2xl border-indigo-200 bg-indigo-50/30">
              <CardHeader>
                <CardTitle className="text-lg">Create Dedicated E-Learning Course</CardTitle>
                <CardDescription>Only students in E-Learning study mode can see and register for this course.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreateCourse} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Course Code *</label>
                    <Input
                      required
                      placeholder="e.g. EL-COM 101"
                      value={courseForm.code}
                      onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="text-xs font-bold text-slate-700 uppercase">Course Title *</label>
                    <Input
                      required
                      placeholder="e.g. Introduction to Digital Computing (E-Learning)"
                      value={courseForm.name}
                      onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Credit Units</label>
                    <Input
                      type="number"
                      min={1}
                      max={6}
                      value={courseForm.creditUnits}
                      onChange={(e) => setCourseForm({ ...courseForm, creditUnits: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Department (Optional if Open to All)</label>
                    <select
                      className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                      value={courseForm.deptId}
                      onChange={(e) => setCourseForm({ ...courseForm, deptId: e.target.value })}
                    >
                      <option value="">-- Any / All Departments --</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-xs font-bold text-slate-700 uppercase">Level</label>
                      <select
                        className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                        value={courseForm.level}
                        onChange={(e) => setCourseForm({ ...courseForm, level: Number(e.target.value) })}
                      >
                        <option value={100}>ND 1 (100)</option>
                        <option value={200}>ND 2 (200)</option>
                        <option value={300}>HND 1 (300)</option>
                        <option value={400}>HND 2 (400)</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-700 uppercase">Semester</label>
                      <select
                        className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                        value={courseForm.semester}
                        onChange={(e) => setCourseForm({ ...courseForm, semester: e.target.value as "1" | "2" })}
                      >
                        <option value="1">1st Semester</option>
                        <option value="2">2nd Semester</option>
                      </select>
                    </div>
                  </div>
                  <div className="md:col-span-3">
                    <label className="text-xs font-bold text-slate-700 uppercase">Course Description</label>
                    <Textarea
                      rows={2}
                      placeholder="Brief overview of what E-Learning students will learn..."
                      value={courseForm.description}
                      onChange={(e) => setCourseForm({ ...courseForm, description: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-3 flex items-center justify-between pt-2">
                    <label className="flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={courseForm.openToAllDepartments}
                        onChange={(e) => setCourseForm({ ...courseForm, openToAllDepartments: e.target.checked })}
                        className="rounded border-slate-300"
                      />
                      Available to all E-Learning students across all departments
                    </label>
                    <Button type="submit" disabled={savingCourse} className="rounded-xl bg-indigo-600 hover:bg-indigo-700">
                      {savingCourse && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                      Save E-Learning Course
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {courses.length === 0 ? (
            <Card className="rounded-2xl border-dashed border-2 border-slate-200">
              <CardContent className="p-10 text-center">
                <BookOpen className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <h3 className="font-bold text-slate-800">No E-Learning Courses Yet</h3>
                <p className="text-sm text-slate-500 mt-1">
                  Click <strong>New E-Learning Course</strong> above to create your first dedicated E-Learning course.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {courses.map((c) => (
                <Card key={c.id} className="rounded-2xl border-slate-200 hover:shadow-md transition-shadow">
                  <CardContent className="p-5 space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <Badge className="bg-indigo-100 text-indigo-700 hover:bg-indigo-100">{c.code}</Badge>
                          <Badge variant="outline">{c.creditUnits} Units</Badge>
                          {c.isUniversityRequired && (
                            <Badge variant="secondary" className="text-[10px]">All E-Learning</Badge>
                          )}
                        </div>
                        <h3 className="font-bold text-slate-900 mt-2">{c.name}</h3>
                        {c.description && (
                          <p className="text-xs text-slate-500 mt-1 line-clamp-2">{c.description}</p>
                        )}
                      </div>
                      <button
                        onClick={() => handleDeleteCourse(c.id, c.code)}
                        className="text-slate-400 hover:text-red-600 p-1"
                        title="Delete course"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-xl p-2.5 text-xs">
                      <div>
                        <p className="font-black text-slate-800">{c.enrolledCount}</p>
                        <p className="text-slate-500">Students</p>
                      </div>
                      <div>
                        <p className="font-black text-slate-800">{c.moduleCount} / {c.lessonCount}</p>
                        <p className="text-slate-500">Mod / Res</p>
                      </div>
                      <div>
                        <p className="font-black text-slate-800">{c.cbtCount}</p>
                        <p className="text-slate-500">CBTs</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <Link href={`/admin/elearning/courses/${c.id}`} className="flex-1">
                        <Button size="sm" className="w-full rounded-xl bg-slate-900 hover:bg-black text-xs">
                          <FolderOpen className="w-3.5 h-3.5 mr-1.5" /> Resources
                        </Button>
                      </Link>
                      <Button
                        size="sm"
                        variant="outline"
                        className="rounded-xl text-xs"
                        onClick={() => handleBulkEnrollCourse(c.id, c.code)}
                      >
                        <UserPlus className="w-3.5 h-3.5 mr-1.5" /> Enroll All
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="rounded-xl text-xs"
                        onClick={() => {
                          setCbtForm((prev) => ({ ...prev, courseId: String(c.id) }));
                          setShowCbtForm(true);
                          setTab("cbt");
                        }}
                      >
                        <Brain className="w-3.5 h-3.5 mr-1.5" /> + CBT
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: E-LEARNING STUDENTS */}
      {tab === "students" && (
        <div className="space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <p className="text-sm text-slate-600">
              Students listed here are in <strong>E-Learning Study Mode</strong> and only see E-Learning courses.
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="rounded-xl"
                onClick={() => {
                  setShowAssignExisting((v) => !v);
                  setShowNewStudentForm(false);
                }}
              >
                <Search className="w-4 h-4 mr-2" /> Assign Existing Student
              </Button>
              <Button
                className="rounded-xl bg-indigo-600 hover:bg-indigo-700"
                onClick={() => {
                  setShowNewStudentForm((v) => !v);
                  setShowAssignExisting(false);
                }}
              >
                <UserPlus className="w-4 h-4 mr-2" /> Create E-Learning Student
              </Button>
            </div>
          </div>

          {showAssignExisting && (
            <Card className="rounded-2xl border-slate-200">
              <CardHeader>
                <CardTitle className="text-base">Move Existing Student to E-Learning Mode</CardTitle>
                <CardDescription>Search by name, email, or matric number.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Input
                  placeholder="Type at least 2 characters (name, email, or matric)..."
                  value={studentSearch}
                  onChange={(e) => handleSearchRegular(e.target.value)}
                />
                {searching && <p className="text-xs text-slate-500">Searching...</p>}
                {searchResults.length > 0 && (
                  <div className="divide-y border rounded-xl overflow-hidden">
                    {searchResults.map((s) => (
                      <div key={s.id} className="p-3 flex items-center justify-between bg-white">
                        <div>
                          <p className="font-bold text-sm text-slate-900">{s.name}</p>
                          <p className="text-xs text-slate-500">
                            {s.matricNumber || "No Matric"} • {s.email} • {s.deptName || "No Dept"} ({s.studyMode || "full-time"})
                          </p>
                        </div>
                        <Button size="sm" onClick={() => handleAssignExisting(s.id)} className="rounded-lg">
                          Assign to E-Learning
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {showNewStudentForm && (
            <Card className="rounded-2xl border-emerald-200 bg-emerald-50/30">
              <CardHeader>
                <CardTitle className="text-lg">Create New E-Learning Student Account</CardTitle>
                <CardDescription>Creates a login account and active student profile set to E-Learning mode.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreateStudent} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">First Name *</label>
                    <Input required value={studentForm.firstName} onChange={(e) => setStudentForm({ ...studentForm, firstName: e.target.value })} />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Last Name *</label>
                    <Input required value={studentForm.lastName} onChange={(e) => setStudentForm({ ...studentForm, lastName: e.target.value })} />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Email *</label>
                    <Input type="email" required value={studentForm.email} onChange={(e) => setStudentForm({ ...studentForm, email: e.target.value })} />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Matric / ID Number *</label>
                    <Input required placeholder="e.g. EL/2026/001" value={studentForm.matricNumber} onChange={(e) => setStudentForm({ ...studentForm, matricNumber: e.target.value })} />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Initial Password *</label>
                    <Input required value={studentForm.password} onChange={(e) => setStudentForm({ ...studentForm, password: e.target.value })} />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Department *</label>
                    <select
                      required
                      className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                      value={studentForm.deptId}
                      onChange={(e) => setStudentForm({ ...studentForm, deptId: e.target.value })}
                    >
                      <option value="">-- Select Department --</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Programme Type</label>
                    <select
                      className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                      value={studentForm.programmeType}
                      onChange={(e) => setStudentForm({ ...studentForm, programmeType: e.target.value as "ND" | "HND" })}
                    >
                      <option value="ND">ND</option>
                      <option value="HND">HND</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Level</label>
                    <select
                      className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                      value={studentForm.currentLevel}
                      onChange={(e) => setStudentForm({ ...studentForm, currentLevel: Number(e.target.value) })}
                    >
                      <option value={1}>Level 1 (ND 1 / HND 1)</option>
                      <option value={2}>Level 2 (ND 2 / HND 2)</option>
                    </select>
                  </div>
                  <div className="flex items-end">
                    <Button type="submit" disabled={savingStudent} className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700">
                      {savingStudent && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                      Create E-Learning Student
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {enrollTargetStudent && (
            <Card className="rounded-2xl border-indigo-200 bg-indigo-50/40">
              <CardContent className="p-4 flex flex-col md:flex-row md:items-center gap-3">
                <div className="flex-1">
                  <p className="text-sm font-bold text-slate-900">
                    Enroll {enrollTargetStudent.displayName} ({enrollTargetStudent.matricNumber}) in an E-Learning Course
                  </p>
                </div>
                <select
                  className="h-10 rounded-md border border-slate-200 bg-white px-3 text-sm min-w-[260px]"
                  value={enrollCourseId}
                  onChange={(e) => setEnrollCourseId(e.target.value)}
                >
                  <option value="">-- Select E-Learning Course --</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>{c.code} - {c.name}</option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <Button size="sm" onClick={handleEnrollSingleStudent} disabled={!enrollCourseId}>
                    Enroll
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setEnrollTargetStudent(null)}>
                    Cancel
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          <Card className="rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500 font-bold">
                  <tr>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Matric Number</th>
                    <th className="px-4 py-3">Department / Level</th>
                    <th className="px-4 py-3">Enrolled E-Learning Courses</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {students.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        No students are currently assigned to E-Learning mode.
                      </td>
                    </tr>
                  ) : (
                    students.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <p className="font-bold text-slate-900">{s.displayName}</p>
                          <p className="text-xs text-slate-500">{s.email}</p>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs font-bold">{s.matricNumber || "—"}</td>
                        <td className="px-4 py-3">
                          <p className="text-slate-800">{s.deptName || "Unassigned"}</p>
                          <p className="text-xs text-slate-500">{s.programmeType || "ND"} {s.currentLevel || 1}</p>
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="secondary">{s.enrolledCoursesCount} course(s)</Badge>
                        </td>
                        <td className="px-4 py-3 text-right space-x-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className="rounded-lg text-xs"
                            onClick={() => setEnrollTargetStudent(s)}
                            disabled={courses.length === 0}
                          >
                            Enroll Course
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="rounded-lg text-xs text-red-600 hover:text-red-700"
                            onClick={() => handleRemoveFromElearning(s.id, s.displayName)}
                          >
                            Remove
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: COURSE MODULES & RESOURCES */}
      {tab === "resources" && (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Select any E-Learning course below to create <strong>Modules</strong>, upload <strong>PDF Handouts</strong>, add <strong>Video Lectures</strong>, write <strong>Rich Text Lessons</strong>, or create <strong>Assignments</strong>.
          </p>
          {courses.length === 0 ? (
            <Card className="rounded-2xl border-dashed border-2 border-slate-200">
              <CardContent className="p-10 text-center text-slate-500">
                Create an E-Learning course first in the <strong>E-Learning Courses</strong> tab.
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {courses.map((c) => (
                <Card key={c.id} className="rounded-2xl border-slate-200">
                  <CardContent className="p-5 flex flex-col justify-between gap-4 h-full">
                    <div>
                      <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">{c.code}</Badge>
                      <h3 className="font-bold text-slate-900 mt-2">{c.name}</h3>
                      <p className="text-xs text-slate-500 mt-1">
                        {c.moduleCount} Module(s) • {c.lessonCount} Lesson(s) / Resource(s)
                      </p>
                    </div>
                    <Link href={`/admin/elearning/courses/${c.id}`}>
                      <Button className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700">
                        <Layers className="w-4 h-4 mr-2" /> Open Resource & Module Editor
                      </Button>
                    </Link>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: E-LEARNING CBT ASSESSMENTS */}
      {tab === "cbt" && (
        <div className="space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <p className="text-sm text-slate-600">
              Create CBT exams linked to your E-Learning courses and automatically make them available to E-Learning students.
            </p>
            <Button
              className="rounded-xl bg-purple-600 hover:bg-purple-700"
              onClick={() => setShowCbtForm((v) => !v)}
            >
              <Plus className="w-4 h-4 mr-2" /> {showCbtForm ? "Close Form" : "Create E-Learning CBT"}
            </Button>
          </div>

          {showCbtForm && (
            <Card className="rounded-2xl border-purple-200 bg-purple-50/30">
              <CardHeader>
                <CardTitle className="text-lg">New E-Learning CBT Exam</CardTitle>
                <CardDescription>Link this CBT to an E-Learning course. After creating, add questions in the CBT Editor.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreateCbt} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2">
                    <label className="text-xs font-bold text-slate-700 uppercase">Exam / Quiz Title *</label>
                    <Input
                      required
                      placeholder="e.g. Module 1 Assessment - EL-COM 101"
                      value={cbtForm.title}
                      onChange={(e) => setCbtForm({ ...cbtForm, title: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">E-Learning Course *</label>
                    <select
                      required
                      className="w-full h-10 rounded-md border border-slate-200 bg-white px-3 text-sm"
                      value={cbtForm.courseId}
                      onChange={(e) => setCbtForm({ ...cbtForm, courseId: e.target.value })}
                    >
                      <option value="">-- Select E-Learning Course --</option>
                      {courses.map((c) => (
                        <option key={c.id} value={c.id}>{c.code} - {c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Duration (Minutes)</label>
                    <Input
                      type="number"
                      min={5}
                      value={cbtForm.durationMinutes}
                      onChange={(e) => setCbtForm({ ...cbtForm, durationMinutes: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Total Marks</label>
                    <Input
                      type="number"
                      min={1}
                      value={cbtForm.totalMarks}
                      onChange={(e) => setCbtForm({ ...cbtForm, totalMarks: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 uppercase">Passing Score</label>
                    <Input
                      type="number"
                      min={1}
                      value={cbtForm.passingScore}
                      onChange={(e) => setCbtForm({ ...cbtForm, passingScore: Number(e.target.value) })}
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="text-xs font-bold text-slate-700 uppercase">Instructions / Description</label>
                    <Textarea
                      rows={2}
                      value={cbtForm.description}
                      onChange={(e) => setCbtForm({ ...cbtForm, description: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-3 pt-2">
                    <div className="flex flex-wrap gap-4">
                      <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cbtForm.assignAllElearningStudents}
                          onChange={(e) => setCbtForm({ ...cbtForm, assignAllElearningStudents: e.target.checked })}
                        />
                        Auto-assign to all current E-Learning students
                      </label>
                      <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cbtForm.showResultsInstantly}
                          onChange={(e) => setCbtForm({ ...cbtForm, showResultsInstantly: e.target.checked })}
                        />
                        Show results immediately after submission
                      </label>
                    </div>
                    <Button type="submit" disabled={savingCbt} className="rounded-xl bg-purple-600 hover:bg-purple-700">
                      {savingCbt && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                      Create E-Learning CBT
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {exams.length === 0 ? (
            <Card className="rounded-2xl border-dashed border-2 border-slate-200">
              <CardContent className="p-10 text-center text-slate-500">
                No E-Learning CBT assessments created yet.
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {exams.map((ex) => (
                <Card key={ex.id} className="rounded-2xl border-slate-200">
                  <CardContent className="p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <Badge className="bg-purple-100 text-purple-700 hover:bg-purple-100">
                        {ex.courseCode || ex.contextType}
                      </Badge>
                      <Badge variant={ex.isActive ? "default" : "secondary"}>
                        {ex.isActive ? "Active" : "Draft"}
                      </Badge>
                    </div>
                    <h3 className="font-bold text-slate-900">{ex.title}</h3>
                    <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                      <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {ex.durationMinutes} min</span>
                      <span>{ex.questionCount} Qs</span>
                      <span>{ex.assignedCount} Assigned</span>
                      <span>{ex.attemptCount} Attempts</span>
                    </div>
                    <div className="flex gap-2 pt-2">
                      <Link href="/admin/cbt/editor" className="flex-1">
                        <Button size="sm" className="w-full rounded-xl text-xs">
                          <Sparkles className="w-3.5 h-3.5 mr-1.5" /> Add Questions
                        </Button>
                      </Link>
                      <Link href={`/admin/cbt/results`}>
                        <Button size="sm" variant="outline" className="rounded-xl text-xs">
                          Results <ExternalLink className="w-3 h-3 ml-1" />
                        </Button>
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
