"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useParams, useRouter } from "next/navigation";
import Papa from "papaparse";
import {
  getBatchDetails,
  addSingleStudentResult,
  addBulkResultsViaIdentifier,
  addMultiCourseBulkResults,
  previewBulkImport,
  approveAndPublishBatch,
  searchStudents,
  getCoursesList,
  createCourseOnTheFly,
  createStudent,
  getProgrammesList,
  getDepartmentsList,
  getFacultiesList,
  getResultTemplateStudents,
  bulkImportStudents,
  updateStudentResult,
  deleteStudentResult,
  clearBatchResults,
  clearBatchResultsByCourse,
  clearBatchResultsByCourses,
  deleteResultBatch,
  toggleBatchPublication,
  toggleStudentView,
} from "@/actions/result-module";
import {
  ArrowLeft, Upload, UserPlus, CheckCircle2, Loader2, Search,
  Plus, FileUp, Trash2, AlertTriangle, BookOpen, X, Eye, EyeOff, Lock, ChevronDown, Edit3, Printer, CheckSquare, Square, Check,
} from "lucide-react";
import Link from "next/link";
import { ImportPreviewModal } from "@/components/result-module/ImportPreviewModal";
import { courseCodeKey } from "@/lib/course-code";

type Tab = "single" | "bulk";

type BatchResultRow = {
  id: number;
  studentId: number;
  courseId: number;
  score?: string | number;
  grade?: string;
  gradePoint?: string | number;
  creditLoad?: number;
  course?: { code?: string | null; name?: string | null; creditUnits?: number | null } | null;
};

export default function BatchDetailPage() {
  const params = useParams();
  const router = useRouter();
  const batchId = Number(params.batchId);

  const [batch, setBatch] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("single");
  const [publishing, setPublishing] = useState(false);
  const [publishSuccess, setPublishSuccess] = useState(false);

  // Single student entry state
  const [studentQuery, setStudentQuery] = useState("");
  const [studentResults, setStudentResults] = useState<any[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<any>(null);
  const [courses, setCourses] = useState<any[]>([]);
  const [entries, setEntries] = useState<{ courseId: string; score: string; creditLoad: string }[]>([
    { courseId: "", score: "", creditLoad: "" }
  ]);
  const [savingSingle, setSavingSingle] = useState(false);
  const [singleSuccess, setSingleSuccess] = useState(false);

  // New course modal
  const [showNewCourse, setShowNewCourse] = useState(false);
  const [newCourse, setNewCourse] = useState({ name: "", code: "", creditUnits: "" });
  const [savingCourse, setSavingCourse] = useState(false);

  // Bulk upload state
  const [csvData, setCsvData] = useState<any[]>([]);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [uploadingBulk, setUploadingBulk] = useState(false);
  const [bulkErrors, setBulkErrors] = useState<string[]>([]);
  const [skippedRows, setSkippedRows] = useState<string[]>([]);
  const [autoCreateCourses, setAutoCreateCourses] = useState(true);

  // Add student modal
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [newStudent, setNewStudent] = useState({ firstName: "", lastName: "", email: "", matricNumber: "", programmeId: "", deptId: "" });
  const [savingStudent, setSavingStudent] = useState(false);
  const [programmes, setProgrammes] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);

  // Student CSV import
  const [showStudentImport, setShowStudentImport] = useState(false);
  const [studentCsvData, setStudentCsvData] = useState<any[]>([]);
  const [studentCsvFile, setStudentCsvFile] = useState<File | null>(null);
  const [importingStudents, setImportingStudents] = useState(false);
  const [studentImportResult, setStudentImportResult] = useState<any>(null);

  // Result template download modal
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [templateScope, setTemplateScope] = useState<"all" | "faculty" | "department" | "programme" | "course">("all");
  const [templateFacultyId, setTemplateFacultyId] = useState("");
  const [templateDeptId, setTemplateDeptId] = useState("");
  const [templateProgrammeId, setTemplateProgrammeId] = useState("");
  const [templateEnrolledCourseId, setTemplateEnrolledCourseId] = useState("");
  const [templateFaculties, setTemplateFaculties] = useState<any[]>([]);
  const [templateDepartments, setTemplateDepartments] = useState<any[]>([]);
  const [templateProgrammes, setTemplateProgrammes] = useState<any[]>([]);
  const [templateCount, setTemplateCount] = useState<number | null>(null);
  const [templateTruncated, setTemplateTruncated] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [templateHistoricalSession, setTemplateHistoricalSession] = useState<string | null>(null);
  const [templateLoading, setTemplateLoading] = useState(false);
  const [templateDownloading, setTemplateDownloading] = useState(false);
  const [templateIncludeName, setTemplateIncludeName] = useState(true);
  const [templateCourseCodes, setTemplateCourseCodes] = useState<string[]>([]);
  const [templateCoursePick, setTemplateCoursePick] = useState("");
  const [templateCourseSearch, setTemplateCourseSearch] = useState("");
  const [templateCourseOpen, setTemplateCourseOpen] = useState(false);
  const [templateLevel, setTemplateLevel] = useState<string>("");
  const [templateSessionId, setTemplateSessionId] = useState<string>("");
  const [academicSessions, setAcademicSessions] = useState<any[]>([]);

  // Edit Result record state
  const [editingResult, setEditingResult] = useState<{ id: number; studentName: string; courseCode: string; courseName: string; score: string; creditLoad: string } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Robust filters for result-module/{id}
  const [filterDept, setFilterDept] = useState<string>("");
  const [filterNameSort, setFilterNameSort] = useState<"asc" | "desc" | "">("");
  const [filterGradeMin, setFilterGradeMin] = useState<string>("");
  const [filterGradeMax, setFilterGradeMax] = useState<string>("");
  const [filterGradePreset, setFilterGradePreset] = useState<string>("");
  const [autoCreateForPreviousSession, setAutoCreateForPreviousSession] = useState(false);
  const [previousSessionId, setPreviousSessionId] = useState<string>("");

  // Clear / Delete Batch action states
  const [clearingBatch, setClearingBatch] = useState(false);
  const [clearingByCourse, setClearingByCourse] = useState(false);
  const [deletingBatch, setDeletingBatch] = useState(false);

  // Multi-Course Deletion Modal States
  const [showClearCoursesModal, setShowClearCoursesModal] = useState(false);
  const [clearCoursesSearch, setClearCoursesSearch] = useState("");
  const [selectedCourseIdsToDelete, setSelectedCourseIdsToDelete] = useState<number[]>([]);
  const [clearingCourses, setClearingCourses] = useState(false);
  const [clearCourseTab, setClearCourseTab] = useState<"batch" | "all">("batch");

  // Smart import preview state
  const [showPreview, setShowPreview] = useState(false);
  const [previewData, setPreviewData] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewRows, setPreviewRows] = useState<{ identifier: string; courseCode: string; score: number }[]>([]);

  async function handleUpdateResultSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingResult) return;
    setSavingEdit(true);
    const res = await updateStudentResult(editingResult.id, {
      score: Number(editingResult.score),
      creditLoad: Number(editingResult.creditLoad),
    });
    setSavingEdit(false);
    if (res.success) {
      setEditingResult(null);
      fetchBatch();
    } else {
      alert("Error: " + res.error);
    }
  }

  async function handleDeleteSingleResult(resultId: number, courseCode: string, studentName: string) {
    if (!confirm(`Are you sure you want to delete result record for ${courseCode} (${studentName})?`)) return;
    const res = await deleteStudentResult(resultId);
    if (res.success) {
      fetchBatch();
    } else {
      alert("Error: " + res.error);
    }
  }

  async function handleClearAllResults() {
    if (!confirm(`Are you sure you want to delete ALL sample / uploaded result records in this batch (${resultsInBatch.length} entries)? This action cannot be undone.`)) return;
    setClearingBatch(true);
    const res = await clearBatchResults(batchId);
    setClearingBatch(false);
    if (res.success) {
      fetchBatch();
      alert("✓ All result entries cleared successfully!");
    } else {
      alert("Error: " + res.error);
    }
  }

  // Strict helper: only extracts cells that contain an explicit, valid numerical score
  function extractScoreRowsFromCsv(data: any[], courseCols: string[]) {
    const rows: { identifier: string; courseCode: string; score: number; name?: string }[] = [];
    data.forEach((r) => {
      for (const cc of courseCols) {
        const val = r[cc];
        const raw = val !== undefined && val !== null ? String(val).trim() : "";
        if (
          raw === "" ||
          raw === "-" ||
          raw === "--" ||
          raw.toLowerCase() === "n/a" ||
          raw.toLowerCase() === "null" ||
          raw.toLowerCase() === "undefined" ||
          raw.toLowerCase() === "abs" ||
          isNaN(Number(raw))
        ) {
          // Strictly skip blank or non-score cells
          continue;
        }
        const numScore = Number(raw);
        if (numScore >= 0 && numScore <= 100) {
          const name =
            r.name || r.student_name || r["student name"] || r.full_name || r["full name"] || r.surname ||
            r.last_name || r["last name"] || r.first_name || r["first name"] || undefined;
          rows.push({
            identifier: r.matric_number,
            courseCode: cc,
            score: numScore,
            name: name ? String(name).trim() : undefined,
          });
        }
      }
    });
    return rows;
  }

  // Multi-Course list for batch deletion
  const batchCoursesList = useMemo(() => {
    const map = new Map<string, {
      key: string;
      label: string;
      name: string;
      ids: number[];
      creditUnits: number | null;
      count: number;
    }>();
    for (const r of (batch?.studentResults || []) as BatchResultRow[]) {
      const key = courseCodeKey(r.course?.code) || `id-${r.courseId}`;
      const existing = map.get(key);
      if (existing) {
        if (!existing.ids.includes(r.courseId)) existing.ids.push(r.courseId);
        existing.count++;
      } else {
        map.set(key, {
          key,
          label: r.course?.code || `Course ${r.courseId}`,
          name: r.course?.name || "Untitled Course",
          ids: [r.courseId],
          creditUnits: r.course?.creditUnits ?? r.creditLoad ?? null,
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [batch?.studentResults]);

  const allCoursesList = useMemo(() => {
    return (courses || []).map((c: any) => ({
      key: courseCodeKey(c.code) || `id-${c.id}`,
      label: c.code,
      name: c.name || "Untitled Course",
      ids: [c.id],
      creditUnits: c.creditUnits ?? null,
      count: ((batch?.studentResults || []) as BatchResultRow[]).filter((r) => r.courseId === c.id).length,
    })).sort((a: any, b: any) => a.label.localeCompare(b.label));
  }, [courses, batch?.studentResults]);

  const activeCourseItems = clearCourseTab === "batch" ? batchCoursesList : allCoursesList;

  const filteredActiveCourses = useMemo(() => {
    const q = clearCoursesSearch.trim().toLowerCase();
    if (!q) return activeCourseItems;
    return activeCourseItems.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.ids.some((id) => String(id).includes(q))
    );
  }, [activeCourseItems, clearCoursesSearch]);

  function toggleCourseSelection(item: { ids: number[] }) {
    setSelectedCourseIdsToDelete((prev) => {
      const hasAny = item.ids.some((id) => prev.includes(id));
      if (hasAny) {
        return prev.filter((id) => !item.ids.includes(id));
      } else {
        return Array.from(new Set([...prev, ...item.ids]));
      }
    });
  }

  function handleSelectAllFiltered() {
    const allFilteredIds = filteredActiveCourses.flatMap((c) => c.ids);
    setSelectedCourseIdsToDelete((prev) => Array.from(new Set([...prev, ...allFilteredIds])));
  }

  function handleClearSelection() {
    setSelectedCourseIdsToDelete([]);
  }

  const selectedRecordCount = useMemo(() => {
    const set = new Set(selectedCourseIdsToDelete);
    return ((batch?.studentResults || []) as BatchResultRow[]).filter((r) => set.has(r.courseId)).length;
  }, [batch?.studentResults, selectedCourseIdsToDelete]);

  async function handleExecuteClearCourses() {
    if (selectedCourseIdsToDelete.length === 0) return;
    const selectedItems = activeCourseItems.filter((c) =>
      c.ids.some((id) => selectedCourseIdsToDelete.includes(id))
    );
    const courseLabels = selectedItems.map((c) => c.label).join(", ");
    const count = selectedItems.length;

    const confirmMsg = `Are you sure you want to delete ALL results for ${count} course(s) (${courseLabels}) in this batch?\n\nThis will remove ${selectedRecordCount} student result record(s) and automatically recalculate affected GPAs/transcripts.\n\nThis action cannot be undone.`;
    if (!confirm(confirmMsg)) return;

    setClearingCourses(true);
    const res = await clearBatchResultsByCourses(batchId, selectedCourseIdsToDelete);
    setClearingCourses(false);

    if (res.success) {
      setShowClearCoursesModal(false);
      setSelectedCourseIdsToDelete([]);
      setClearCoursesSearch("");
      fetchBatch();
      alert(`✓ Successfully deleted ${count} course(s) from this batch (${res.count ?? selectedRecordCount} student records removed).`);
    } else {
      alert("Error: " + res.error);
    }
  }

  function handleOpenClearCoursesModal() {
    setSelectedCourseIdsToDelete([]);
    setClearCoursesSearch("");
    setShowClearCoursesModal(true);
  }

  const [togglingPublication, setTogglingPublication] = useState(false);
  const [togglingStudentView, setTogglingStudentView] = useState(false);

  async function handleTogglePublication(targetState: boolean) {
    if (targetState && resultsInBatch.length === 0) {
      return alert("Cannot display empty batch to students. Please add student results first.");
    }
    const confirmMsg = targetState
      ? "Finalize and display results to student dashboard? Students will be able to see their GP/CGPA and grades."
      : "Hide results from student dashboard? Results will be switched off and hidden from student view.";
    if (!confirm(confirmMsg)) return;

    setTogglingPublication(true);
    const res = await toggleBatchPublication(batchId, targetState);
    setTogglingPublication(false);

    if (res.success) {
      fetchBatch();
    } else {
      alert("Error: " + res.error);
    }
  }

  async function handleToggleStudentView(targetState: boolean) {
    if (targetState && !isPublished) {
      return alert("Please publish the batch first before enabling student view.");
    }
    const confirmMsg = targetState
      ? "Allow students to view these results on their dashboard?"
      : "Hide these results from student dashboard?";
    if (!confirm(confirmMsg)) return;

    setTogglingStudentView(true);
    const res = await toggleStudentView(batchId, targetState);
    setTogglingStudentView(false);

    if (res.success) {
      fetchBatch();
    } else {
      alert("Error: " + res.error);
    }
  }

  async function handleDeleteBatch() {
    if (!confirm("Are you sure you want to delete this ENTIRE batch and all its result records? This action cannot be undone.")) return;
    setDeletingBatch(true);
    const res = await deleteResultBatch(batchId);
    setDeletingBatch(false);
    if (res.success) {
      router.push("/admin/result-module");
    } else {
      alert("Error: " + res.error);
    }
  }

  useEffect(() => { fetchBatch(); }, [batchId]);

  // The department/programme dropdowns are rendered on first paint, but the
  // lists were only ever fetched when the "Add Student" or "Import Students"
  // modals were opened (see loadProgrammesAndDepts call sites below). On a fresh
  // page load `departments` stayed [] so the Department Filter showed only
  // "All Departments" and could not be used.
  useEffect(() => { loadProgrammesAndDepts(); }, []);

  async function fetchBatch() {
    setLoading(true);
    const [bRes, cRes] = await Promise.all([getBatchDetails(batchId), getCoursesList()]);
    setBatch(bRes.data);
    setCourses(cRes.data || []);
    setLoading(false);
  }

  const searchStudentsFn = useCallback(async (q: string) => {
    if (!q.trim()) return;
    const res = await searchStudents(q);
    setStudentResults(res.data || []);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => searchStudentsFn(studentQuery), 400);
    return () => clearTimeout(t);
  }, [studentQuery, searchStudentsFn]);

  async function handleSingleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent) return alert("Please select a student");
    setSavingSingle(true);
    for (const entry of entries) {
      if (!entry.courseId || !entry.score || !entry.creditLoad) continue;
      await addSingleStudentResult({
        batchId,
        studentId: selectedStudent.id,
        courseId: Number(entry.courseId),
        score: Number(entry.score),
        creditLoad: Number(entry.creditLoad),
        gradingScaleRules: batch?.gradingScale?.rules || "[]",
      });
    }
    setSavingSingle(false);
    setSingleSuccess(true);
    setTimeout(() => setSingleSuccess(false), 3000);
    setEntries([{ courseId: "", score: "", creditLoad: "" }]);
    setSelectedStudent(null);
    setStudentQuery("");
    fetchBatch();
  }

  // Track the column headers that are course codes
  const [csvCourseColumns, setCsvCourseColumns] = useState<string[]>([]);

  function handleCsvUpload(file: File) {
    setCsvFile(file);
    setBulkErrors([]);
    setSkippedRows([]);
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      // Strip BOM, surrounding quotes, and extra whitespace Google Sheets may add
      transformHeader: (h) => (h ?? "").replace(/^\uFEFF/, "").replace(/^["']|["']$/g, "").trim(),
      complete: (res) => {
        const meta = res.meta as any;
        const headers = (meta.fields || []) as string[];
        const errors: string[] = [];
        const rawRows = res.data as any[];

        // Locate the student identifier column by alias (BOM/whitespace/quotes already stripped)
        const ID_ALIASES = new Set([
          "matric_number", "matric no", "matric_no", "matricnumber", "matric no.",
          "matric", "mat number", "mat_number", "admission_number", "admission no",
          "admissionno", "student_number", "student no", "matric number",
          "matriculation number", "matriculation no", "matric.no", "mat.no",
          "reg number", "reg_number", "regno", "reg no",
        ]);
        const idHeader = headers.find(h => ID_ALIASES.has(h.toLowerCase()));

        if (!idHeader) {
          errors.push("Could not find a student ID column. Expected the first column to be named 'matric_number'.");
          setCsvCourseColumns([]);
          setCsvData([]);
          setBulkErrors(errors);
          return;
        }

        // Normalize rows so the identifier is always exposed as 'matric_number'.
        // Duplicate headers ("BAM 111" and "BAM 111" with a tab) used to survive
        // as two course columns and emit two result rows per student.
        const headerKeys = new Map<string, string>();
        const duplicateHeaders: string[] = [];
        for (const h of headers) {
          if (!h) continue;
          const key = courseCodeKey(h);
          if (headerKeys.has(key)) duplicateHeaders.push(h);
          else headerKeys.set(key, h);
        }
        const uniqueHeaders = Array.from(headerKeys.values());
        if (duplicateHeaders.length > 0) {
          errors.push(`Ignored duplicate column(s): ${duplicateHeaders.join(", ")}`);
        }

        const rows = rawRows.map(r => {
          const cleaned: any = {};
          for (const h of uniqueHeaders) {
            if (h === idHeader) cleaned["matric_number"] = r[idHeader];
            else cleaned[h] = r[h];
          }
          return cleaned;
        });

        const NON_COURSE_COLUMNS = new Set([
          "name", "student_name", "student name", "full_name", "full name",
          "surname", "last name", "first name", "programme", "programme name",
          "program", "s/n", "sn", "serial", "serial no", "no",
        ]);
        const courseColumns = uniqueHeaders.filter(h => h !== idHeader && !NON_COURSE_COLUMNS.has(h.toLowerCase()));
        if (courseColumns.length === 0) {
          errors.push("No course code columns found (add course columns after 'matric_number')");
        }

        // Validate each row
        rows.forEach((r, i) => {
          if (!r.matric_number || String(r.matric_number).trim() === "") {
            errors.push(`Row ${i + 2}: missing matric_number`);
          } else {
            for (const cc of courseColumns) {
              const val = r[cc];
              if (val !== undefined && val !== null && String(val).trim() !== "" && isNaN(Number(val))) {
                errors.push(`Row ${i + 2}: '${cc}' has non-numeric value '${val}'`);
              }
            }
          }
        });

        setCsvCourseColumns(courseColumns);
        setCsvData(rows);
        setBulkErrors(errors);
      },
    });
  }

  const templateFilters = useCallback(() => {
    const f: any = {};
    if (templateScope === "faculty" && templateFacultyId) f.facultyId = Number(templateFacultyId);
    else if (templateScope === "department" && templateDeptId) f.departmentId = Number(templateDeptId);
    else if (templateScope === "programme" && templateProgrammeId) f.programmeId = Number(templateProgrammeId);
    else if (templateScope === "course" && templateEnrolledCourseId) f.enrolledCourseId = Number(templateEnrolledCourseId);
    if (templateLevel) f.level = templateLevel;
    if (templateSessionId) f.sessionId = Number(templateSessionId);
    // Add batch context so the server can filter by active session/semester if needed
    f.batchSessionId = batch?.academicSessionId;
    f.batchSemester = batch?.semester;
    return f;
  }, [templateScope, templateFacultyId, templateDeptId, templateProgrammeId, templateEnrolledCourseId, templateLevel, templateSessionId, batch]);

  const templateScopeNeedsSelection =
    (templateScope === "faculty" && !templateFacultyId) ||
    (templateScope === "department" && !templateDeptId) ||
    (templateScope === "programme" && !templateProgrammeId) ||
    (templateScope === "course" && !templateEnrolledCourseId);

  useEffect(() => {
    if (!showTemplateModal) return;
    if (templateScopeNeedsSelection) {
      setTemplateCount(null);
      setTemplateTruncated(false);
      setTemplateError(null);
      setTemplateLoading(false);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      setTemplateLoading(true);
      setTemplateError(null);
      const res: any = await getResultTemplateStudents(templateFilters());
      if (cancelled) return;
      if (res.success) {
        setTemplateCount(res.total ?? 0);
        setTemplateTruncated(res.truncated ?? false);
        setTemplateHistoricalSession(res.isHistoricalSession ? (res.sessionName || batch?.academicSession?.name || null) : null);
      } else {
        setTemplateCount(null);
        setTemplateError(res.error || "Failed to load template roster");
      }
      setTemplateLoading(false);
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [showTemplateModal, templateFilters, templateScopeNeedsSelection, batch]);

  function openTemplateModal() {
    setShowTemplateModal(true);
    setTemplateCount(null);
    setTemplateTruncated(false);
    setTemplateError(null);
    setTemplateHistoricalSession(null);
    Promise.all([getFacultiesList(), getDepartmentsList(), getProgrammesList()]).then(([f, d, p]) => {
      setTemplateFaculties(f.data || []);
      setTemplateDepartments(d.data || []);
      setTemplateProgrammes(p.data || []);
    });
    // Fetch academic sessions for manual session filter (dedupe by name so duplicate 2025/2026 rows don't confuse users)
    import("@/actions/portal").then(m => m.getAcademicSessions?.().then((r: any) => {
      const list = (r.data || r || []) as any[];
      const seenNames = new Set<string>();
      const deduped = list.filter((s: any) => {
        const key = String(s.name || "").trim();
        if (!key || seenNames.has(key)) return false;
        seenNames.add(key);
        return true;
      });
      setAcademicSessions(deduped);
    }).catch(()=>{}));
  }

  function closeTemplateModal() {
    setShowTemplateModal(false);
    setTemplateCourseCodes([]);
    setTemplateCoursePick("");
    setTemplateCourseSearch("");
    setTemplateCourseOpen(false);
    setTemplateScope("all");
    setTemplateFacultyId("");
    setTemplateDeptId("");
    setTemplateProgrammeId("");
    setTemplateEnrolledCourseId("");
    setTemplateLevel("");
    setTemplateSessionId("");
    setTemplateCount(null);
    setTemplateError(null);
    setTemplateHistoricalSession(null);
  }

  async function handleDownloadTemplate() {
    if (templateScopeNeedsSelection) {
      return alert(`Please choose a ${templateScope} before downloading.`);
    }
    setTemplateDownloading(true);
    const res = await getResultTemplateStudents(templateFilters());
    setTemplateDownloading(false);
    if (!res.success) return alert("Error: " + res.error);
    const studentRows = (res.data || []) as any[];
    if (!studentRows.length) return alert("No students found for the selected scope.");

    const headers = ["matric_number"];
    if (templateIncludeName) headers.push("name");
    if (templateCourseCodes.length > 0) headers.push(...templateCourseCodes);

    const csv = Papa.unparse({
      fields: headers,
      data: studentRows.map(s => {
        const r: any = { matric_number: s.matricNumber };
        if (templateIncludeName) r.name = s.name;
        for (const cc of templateCourseCodes) r[cc] = "";
        return r;
      }),
    });

    // Build descriptive filename
    const slug = (str: string) => str.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "");
    const parts = ["results_template"];
    if (batch?.academicSession?.name) parts.push(slug(batch.academicSession.name));
    if (batch?.semester) parts.push(`sem${batch.semester}`);
    if (templateScope === "faculty" && templateFacultyId) {
      const f = templateFaculties.find(x => String(x.id) === templateFacultyId);
      if (f?.name) parts.push(slug(f.name));
    } else if (templateScope === "department" && templateDeptId) {
      const d = templateDepartments.find(x => String(x.id) === templateDeptId);
      if (d?.name) parts.push(slug(d.name));
    } else if (templateScope === "programme" && templateProgrammeId) {
      const p = templateProgrammes.find(x => String(x.id) === templateProgrammeId);
      if (p?.name) parts.push(slug(p.name));
    }
    if (templateLevel) parts.push(templateLevel);

    // Prepend BOM so Excel / Google Sheets opens the file with correct UTF-8 encoding
    const BOM = "\uFEFF";
    const blob = new Blob([BOM + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${parts.join("_")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setShowTemplateModal(false);
  }

  async function handleBulkUpload(mode: 'all' | 'valid_only' | 'skip_duplicates' = 'all') {
    if (bulkErrors.length > 0) return alert("Fix CSV format errors before uploading.");
    if (!csvData.length) return alert("No data to upload.");

    setUploadingBulk(true);
    setSkippedRows([]);
    setShowPreview(false);

    // Transform pivot format into row-per-result using strict cell extraction
    const rows = extractScoreRowsFromCsv(csvData, csvCourseColumns);

    // Filter rows based on mode
    let filteredRows = rows;
    if (mode === 'valid_only' && previewData?.preview) {
      const validIds = new Set(
        previewData.preview
          .filter((r: any) => r.status === 'ready')
          .map((r: any) => `${r.rowIndex}:${r.courseCode}`)
      );
      filteredRows = rows.filter((r, i) => validIds.has(`${i + 2}:${r.courseCode}`));
    } else if (mode === 'skip_duplicates' && previewData?.anomalies) {
      // Rows already carrying a result for the same (student, course) in this
      // batch are dropped server-side via duplicateMode='skip'.
      filteredRows = rows;
    }

    if (!filteredRows.length) {
      setUploadingBulk(false);
      return alert("No valid score data found in the CSV.");
    }

    const res: any = await (addMultiCourseBulkResults as any)(
      batchId,
      filteredRows,
      batch?.gradingScale?.rules || "[]",
      autoCreateCourses,
      autoCreateForPreviousSession && previousSessionId
        ? { autoCreateForSession: Number(previousSessionId), autoCreateDeptId: undefined, autoCreateProgrammeId: undefined }
        : undefined,
      mode === 'skip_duplicates' ? 'skip' : 'overwrite'
    );

    setUploadingBulk(false);

    if (res.success) {
      setCsvData([]);
      setCsvCourseColumns([]);
      setCsvFile(null);
      fetchBatch();
      let msg = `✓ Saved ${res.inserted ?? res.count} new result(s)`;
      if (res.updated) msg += `, updated ${res.updated} existing`;
      if (res.skipped) msg += `, skipped ${res.skipped} duplicate`;
      msg += ` (from ${filteredRows.length} score cells)`;
      if (res.createdStudents) {
        msg += `\nCreated ${res.createdStudents} new student record(s).`;
      }
      if (res.createdCourses?.length) {
        msg += `\nCreated ${res.createdCourses.length} new course(s): ${res.createdCourses.map((c: any) => c.code).join(", ")}`;
      }
      if (res.unitlessCourses?.length) {
        msg += `\n⚠ Created with 0 credit units — set them before publishing: ${res.unitlessCourses.join(", ")}`;
      }
      if (res.existingDuplicates) {
        msg += `\n⚠ This batch already holds ${res.existingDuplicates} duplicate result row(s) from an earlier upload.`;
      }
      if (res.errors && res.errors.length > 0) {
        setSkippedRows(res.errors);
        alert(msg + `\n\n${res.errors.length} row(s) were skipped.`);
      } else {
        alert(msg);
      }
    } else {
      alert("Error: " + res.error);
    }
  }

  async function handlePreviewImport() {
    if (!csvData.length || !csvCourseColumns.length) return;

    setPreviewLoading(true);
    setShowPreview(true);

    // Transform pivot format into row-per-result using strict cell extraction
    const rows = extractScoreRowsFromCsv(csvData, csvCourseColumns);

    setPreviewRows(rows);

    const res = await previewBulkImport(batchId, rows, autoCreateForPreviousSession && previousSessionId ? Number(previousSessionId) : undefined);
    setPreviewData(res);
    setPreviewLoading(false);
  }

  async function handleAddStudent(e: React.FormEvent) {
    e.preventDefault();
    setSavingStudent(true);
    const res = await createStudent({
      firstName: newStudent.firstName,
      lastName: newStudent.lastName,
      email: newStudent.email,
      matricNumber: newStudent.matricNumber,
      programmeId: Number(newStudent.programmeId),
      deptId: Number(newStudent.deptId),
    });
    setSavingStudent(false);
    if (res.success) {
      setShowAddStudent(false);
      setNewStudent({ firstName: "", lastName: "", email: "", matricNumber: "", programmeId: "", deptId: "" });
      alert(`✓ Student created successfully`);
      fetchBatch();
    } else {
      alert(res.error);
    }
  }

  function handleStudentCsvUpload(file: File) {
    setStudentCsvFile(file);
    setStudentImportResult(null);
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => (h ?? "").replace(/^\uFEFF/, "").trim(),
      complete: (res) => {
        setStudentCsvData(res.data as any[]);
      },
    });
  }

  async function handleImportStudents() {
    if (!studentCsvData.length) return;
    setImportingStudents(true);
    const rows = studentCsvData.map(r => ({
      firstName: r.first_name || "",
      lastName: r.last_name || r.surname || "",
      email: r.email || "",
      matricNumber: r.matric_number || "",
      programmeId: Number(r.programme_id) || 0,
      deptId: Number(r.dept_id) || 0,
    }));
    const res = await bulkImportStudents(rows);
    setImportingStudents(false);
    setStudentImportResult(res);
    if (res.success) {
      setStudentCsvData([]);
      setStudentCsvFile(null);
    }
  }

  async function handlePublish() {
    if (!confirm("Are you sure you want to publish this batch? Students will see their results.")) return;
    setPublishing(true);
    const res = await approveAndPublishBatch(batchId);
    setPublishing(false);
    if (res.success) {
      setPublishSuccess(true);
      fetchBatch();
    } else {
      alert("Error: " + res.error);
    }
  }

  async function loadProgrammesAndDepts() {
    const [pRes, dRes] = await Promise.all([getProgrammesList(), getDepartmentsList()]);
    if (pRes.success) setProgrammes(pRes.data || []);
    if (dRes.success) setDepartments(dRes.data || []);
  }

  async function handleCreateCourse(e: React.FormEvent) {
    e.preventDefault();
    setSavingCourse(true);
    const res = await createCourseOnTheFly({
      name: newCourse.name,
      code: newCourse.code,
      creditUnits: Number(newCourse.creditUnits),
    });
    setSavingCourse(false);
    if (res.success) {
      setShowNewCourse(false);
      const cRes = await getCoursesList();
      setCourses(cRes.data || []);
      setNewCourse({ name: "", code: "", creditUnits: "" });
    } else {
      alert(res.error);
    }
  }

  if (loading) return (
    <div className="min-h-screen bg-gradient-to-br from-[#0f172a] via-[#1e293b] to-[#0f172a] flex items-center justify-center">
      <Loader2 className="w-10 h-10 text-violet-400 animate-spin" />
    </div>
  );

  const resultsInBatch = batch?.studentResults || [];
  const isPublished = batch?.status === "published";
  const isStudentViewable = batch?.isStudentViewable || false;

  // Apply robust filters: department, name sort, grade range
  const filteredResultsInBatch = (() => {
    let filtered: any[] = [...resultsInBatch];
    if (filterDept) {
      filtered = filtered.filter((r: any) => String(r.student?.deptId) === String(filterDept) || String(r.student?.department?.id) === String(filterDept));
    }
    if (filterGradeMin !== "" || filterGradeMax !== "") {
      const min = filterGradeMin === "" ? -Infinity : parseFloat(filterGradeMin);
      const max = filterGradeMax === "" ? Infinity : parseFloat(filterGradeMax);
      filtered = filtered.filter((r: any) => {
        const gp = parseFloat(r.gradePoint || "0");
        return gp >= min && gp <= max;
      });
    }
    return filtered;
  })();

  // Group results by student (after filtering)
  const studentMap = new Map<number, { student: any; results: any[] }>();
  filteredResultsInBatch.forEach((r: any) => {
    if (!studentMap.has(r.studentId)) {
      studentMap.set(r.studentId, { student: r.student, results: [] });
    }
    studentMap.get(r.studentId)!.results.push(r);
  });
  // Name sort (asc/desc) on grouped students
  const sortedStudentEntries = (() => {
    const entries = Array.from(studentMap.entries());
    if (filterNameSort === "asc" || filterNameSort === "desc") {
      entries.sort((a, b) => {
        const an = (a[1].student?.user?.name || `${a[1].student?.firstName || ""} ${a[1].student?.lastName || ""}`.trim()).toLowerCase();
        const bn = (b[1].student?.user?.name || `${b[1].student?.firstName || ""} ${b[1].student?.lastName || ""}`.trim()).toLowerCase();
        return filterNameSort === "asc" ? an.localeCompare(bn) : bn.localeCompare(an);
      });
    }
    return entries;
  })();

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#0f172a] via-[#1e293b] to-[#0f172a] text-white">
      {/* Header */}
      <div className="border-b border-white/10 bg-white/5 backdrop-blur-sm px-6 py-5">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link href="/admin/result-module" className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center transition-colors">
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-xl font-bold">
                {batch?.academicSession?.name} — Semester {batch?.semester}
              </h1>
              <p className="text-sm text-slate-400">
                Scale: {batch?.gradingScale?.name} &bull; {resultsInBatch.length} result entries
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {resultsInBatch.length > 0 && (
              <>
                <button onClick={handleOpenClearCoursesModal} disabled={clearingCourses}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/30 text-orange-300 font-semibold text-xs transition-all disabled:opacity-60">
                  {clearingCourses ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  Clear Courses
                </button>
                <button onClick={handleClearAllResults} disabled={clearingBatch}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 text-amber-300 font-semibold text-xs transition-all disabled:opacity-60">
                  {clearingBatch ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  Clear All Results
                </button>
              </>
            )}
            <button onClick={handleDeleteBatch} disabled={deletingBatch}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-rose-300 font-semibold text-xs transition-all disabled:opacity-60">
              {deletingBatch ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              Delete Batch
            </button>

            {/* Display to Student Portal Toggle Switch */}
            <div className="flex items-center gap-3 pl-3 border-l border-white/10">
              <Link href="/admin/result-module/print"
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-white font-semibold text-xs transition-all">
                <Printer className="w-3.5 h-3.5" /> Print Transcripts
              </Link>

              {/* Publish Toggle (Admin Print) */}
              <div className="text-right hidden sm:block">
                <p className="text-xs font-semibold text-white">Publish (Admin Print)</p>
                <p className={`text-[11px] font-mono ${isPublished ? "text-emerald-400 font-bold" : "text-amber-400"}`}>
                  {isPublished ? "ON" : "OFF"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleTogglePublication(!isPublished)}
                disabled={togglingPublication}
                className={`relative inline-flex h-8 w-16 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-300 ease-in-out focus:outline-none disabled:opacity-50 ${
                  isPublished ? "bg-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.5)]" : "bg-slate-700 border border-white/20"
                }`}
                title={isPublished ? "Turn off to unpublish" : "Turn on to publish for admin print"}
              >
                <span className="sr-only">Publish for admin print</span>
                <span
                  className={`pointer-events-none inline-block h-7 w-7 transform rounded-full bg-white shadow-lg ring-0 transition duration-300 ease-in-out flex items-center justify-center ${
                    isPublished ? "translate-x-8 text-emerald-600" : "translate-x-0 text-slate-500"
                  }`}
                >
                  {togglingPublication ? (
                    <Loader2 className="w-4 h-4 animate-spin text-slate-600" />
                  ) : isPublished ? (
                    <Eye className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <EyeOff className="w-4 h-4 text-slate-500" />
                  )}
                </span>
              </button>

              {/* Student View Toggle */}
              <div className="text-right hidden sm:block">
                <p className="text-xs font-semibold text-white">Student Dashboard</p>
                <p className={`text-[11px] font-mono ${isStudentViewable ? "text-blue-400 font-bold" : "text-amber-400"}`}>
                  {isStudentViewable ? "ON (VISIBLE)" : "OFF (HIDDEN)"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleToggleStudentView(!isStudentViewable)}
                disabled={togglingStudentView || !isPublished}
                className={`relative inline-flex h-8 w-16 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-300 ease-in-out focus:outline-none disabled:opacity-50 ${
                  isStudentViewable ? "bg-blue-500 shadow-[0_0_12px_rgba(59,130,246,0.5)]" : "bg-slate-700 border border-white/20"
                }`}
                title={!isPublished ? "Publish batch first" : isStudentViewable ? "Turn off to hide from students" : "Turn on to show students their results"}
              >
                <span className="sr-only">Display results to student dashboard</span>
                <span
                  className={`pointer-events-none inline-block h-7 w-7 transform rounded-full bg-white shadow-lg ring-0 transition duration-300 ease-in-out flex items-center justify-center ${
                    isStudentViewable ? "translate-x-8 text-blue-600" : "translate-x-0 text-slate-500"
                  }`}
                >
                  {togglingStudentView ? (
                    <Loader2 className="w-4 h-4 animate-spin text-slate-600" />
                  ) : isStudentViewable ? (
                    <Eye className="w-4 h-4 text-blue-600" />
                  ) : (
                    <EyeOff className="w-4 h-4 text-slate-500" />
                  )}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Robust Filters Bar for result-module/{id} */}
      <div className="max-w-7xl mx-auto px-6">
        <div className="bg-white/5 border border-white/10 rounded-2xl p-4 flex flex-wrap gap-3 items-end">
          <div className="flex-1 min-w-[180px]">
            <label className="block text-xs text-slate-400 mb-1 uppercase tracking-wide">Department Filter</label>
            <select value={filterDept} onChange={e => setFilterDept(e.target.value)} className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-violet-400">
              <option value="" className="bg-slate-800">All Departments</option>
              {departments.map((d: any) => <option key={d.id} value={d.id} className="bg-slate-800">{d.name} ({d.code})</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1 uppercase tracking-wide">Name Sort</label>
            <select value={filterNameSort} onChange={e => setFilterNameSort(e.target.value as any)} className="bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-violet-400">
              <option value="" className="bg-slate-800">Default</option>
              <option value="asc" className="bg-slate-800">A → Z</option>
              <option value="desc" className="bg-slate-800">Z → A</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1 uppercase tracking-wide">Grade Range</label>
            <select value={filterGradePreset} onChange={e => {
              const v = e.target.value; setFilterGradePreset(v);
              if (v === "all" || v === "") { setFilterGradeMin(""); setFilterGradeMax(""); }
              else if (v === "A-AA") { setFilterGradeMin("3.5"); setFilterGradeMax("4.0"); }
              else if (v === "B-BC") { setFilterGradeMin("3.0"); setFilterGradeMax("3.4"); }
              else if (v === "C") { setFilterGradeMin("2.5"); setFilterGradeMax("2.9"); }
              else if (v === "F") { setFilterGradeMin("0"); setFilterGradeMax("0.9"); }
            }} className="bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-violet-400">
              <option value="" className="bg-slate-800">All Grades</option>
              <option value="all" className="bg-slate-800">All</option>
              <option value="A-AA" className="bg-slate-800">A — AA (3.5-4.0)</option>
              <option value="B-BC" className="bg-slate-800">B — BC (3.0-3.4)</option>
              <option value="C" className="bg-slate-800">C (2.5-2.9)</option>
              <option value="F" className="bg-slate-800">F Only (0-0.9)</option>
            </select>
          </div>
          <div className="flex gap-2">
            <div>
              <label className="block text-xs text-slate-400 mb-1 uppercase tracking-wide">Min GP</label>
              <input type="number" step="0.1" min={0} max={4} value={filterGradeMin} onChange={e => setFilterGradeMin(e.target.value)} placeholder="0.0" className="w-20 bg-white/10 border border-white/20 rounded-lg px-2 py-2 text-sm text-white focus:outline-none focus:border-violet-400" />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1 uppercase tracking-wide">Max GP</label>
              <input type="number" step="0.1" min={0} max={4} value={filterGradeMax} onChange={e => setFilterGradeMax(e.target.value)} placeholder="4.0" className="w-20 bg-white/10 border border-white/20 rounded-lg px-2 py-2 text-sm text-white focus:outline-none focus:border-violet-400" />
            </div>
          </div>
          <button onClick={() => { setFilterDept(""); setFilterNameSort(""); setFilterGradeMin(""); setFilterGradeMax(""); setFilterGradePreset(""); }} className="px-3 py-2 rounded-lg bg-white/10 border border-white/20 text-slate-300 text-xs hover:bg-white/15">Clear Filters</button>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-6 py-8 grid grid-cols-1 xl:grid-cols-3 gap-8">
        {/* Left: Upload Panel */}
        {!isPublished && (
          <div className="xl:col-span-1 space-y-4">
            <div className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden">
              <div className="flex border-b border-white/10">
                {(["single", "bulk"] as Tab[]).map(t => (
                  <button key={t} onClick={() => setTab(t)}
                    className={`flex-1 py-3 text-sm font-semibold transition-colors ${tab === t ? "bg-violet-600/30 text-violet-300 border-b-2 border-violet-400" : "text-slate-400 hover:text-white"}`}>
                    {t === "single" ? "Single Student" : "Bulk Upload (CSV)"}
                  </button>
                ))}
              </div>

              {tab === "single" && (
                <div className="p-5">
                  <form onSubmit={handleSingleSubmit} className="space-y-4">
                    {/* Student Search */}
                    <div>
                      <label className="block text-xs text-slate-400 mb-1 uppercase tracking-wide">Search Student</label>
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        <input value={studentQuery} onChange={e => setStudentQuery(e.target.value)} placeholder="Name, matric, admission no..."
                          className="w-full bg-white/10 border border-white/20 rounded-lg pl-9 pr-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-400" />
                      </div>
                      {studentResults.length > 0 && !selectedStudent && (
                        <div className="mt-1 bg-[#0f172a] border border-white/20 rounded-lg overflow-hidden max-h-40 overflow-y-auto">
                          {studentResults.map(s => (
                            <button key={s.id} type="button" onClick={() => { setSelectedStudent(s); setStudentResults([]); }}
                              className="w-full text-left px-3 py-2 text-sm hover:bg-white/10 transition-colors border-b border-white/5 last:border-0">
                              <p className="font-medium text-white">{s.user?.name}</p>
                              <p className="text-xs text-slate-400">{s.matricNumber || s.admissionNumber}</p>
                            </button>
                          ))}
                        </div>
                      )}
                      {selectedStudent && (
                        <div className="mt-2 flex items-center justify-between px-3 py-2 bg-violet-500/20 rounded-lg border border-violet-500/30">
                          <div>
                            <p className="text-sm font-semibold text-violet-200">{selectedStudent.user?.name}</p>
                            <p className="text-xs text-slate-400">{selectedStudent.matricNumber || selectedStudent.admissionNumber}</p>
                          </div>
                          <button type="button" onClick={() => { setSelectedStudent(null); setStudentQuery(""); }}>
                            <X className="w-4 h-4 text-slate-400 hover:text-white" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Course Entries */}
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs text-slate-400 uppercase tracking-wide">Courses & Scores</label>
                        <button type="button" onClick={() => setShowNewCourse(true)} className="text-xs text-violet-400 hover:text-violet-300 flex items-center gap-1">
                          <Plus className="w-3 h-3" /> New Course
                        </button>
                      </div>
                      {entries.map((entry, idx) => (
                        <div key={idx} className="grid grid-cols-12 gap-2 mb-2">
                          <CourseSearchableSelect
                            courses={courses}
                            value={entry.courseId}
                            onChange={(courseId, creditLoad) => {
                              setEntries(en => en.map((en2, i) => i === idx ? { ...en2, courseId, creditLoad } : en2));
                            }}
                          />
                          <input type="number" min={0} max={100} placeholder="Score" value={entry.score}
                            onChange={e => setEntries(en => en.map((en2, i) => i === idx ? { ...en2, score: e.target.value } : en2))}
                            className="col-span-3 bg-white/10 border border-white/20 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-violet-400" />
                          <input type="number" min={1} placeholder="Cr." value={entry.creditLoad}
                            onChange={e => setEntries(en => en.map((en2, i) => i === idx ? { ...en2, creditLoad: e.target.value } : en2))}
                            className="col-span-2 bg-white/10 border border-white/20 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-violet-400" />
                          <button type="button" onClick={() => setEntries(en => en.filter((_, i) => i !== idx))} disabled={entries.length === 1}
                            className="col-span-1 flex items-center justify-center text-red-400 hover:text-red-300 disabled:opacity-30">
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                      <button type="button" onClick={() => setEntries(en => [...en, { courseId: "", score: "", creditLoad: "" }])}
                        className="text-xs text-slate-400 hover:text-white flex items-center gap-1 mt-1">
                        <Plus className="w-3 h-3" /> Add course
                      </button>
                    </div>

                    <button type="submit" disabled={savingSingle || !selectedStudent}
                      className="w-full py-2.5 rounded-xl bg-gradient-to-r from-violet-500 to-indigo-600 text-white text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2 hover:opacity-90 transition-opacity">
                      {savingSingle ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                      {singleSuccess ? "Saved!" : "Save Results"}
                    </button>
                  </form>
                </div>
              )}

              {tab === "bulk" && (
                <div className="p-5 space-y-4">
                  {/* Action Buttons */}
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setShowNewCourse(true)}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-violet-600/20 border border-violet-500/30 text-violet-300 text-xs font-semibold hover:bg-violet-600/30 transition-colors">
                      <Plus className="w-3 h-3" /> New Course
                    </button>
                    <button type="button" onClick={() => { setShowAddStudent(true); loadProgrammesAndDepts(); }}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 text-xs font-semibold hover:bg-emerald-600/30 transition-colors">
                      <UserPlus className="w-3 h-3" /> Add Student
                    </button>
                    <button type="button" onClick={() => { setShowStudentImport(true); loadProgrammesAndDepts(); }}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-blue-600/20 border border-blue-500/30 text-blue-300 text-xs font-semibold hover:bg-blue-600/30 transition-colors">
                      <FileUp className="w-3 h-3" /> Import Students
                    </button>
                  </div>

                  {/* CSV Template Download */}
                  <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-3">
                    <p className="text-xs text-blue-300 font-semibold mb-1">CSV Format (Pivot)</p>
                    <p className="text-xs text-slate-400 font-mono">matric_number, COURSE_CODE_1, COURSE_CODE_2, ...</p>
                    <p className="text-xs text-slate-500 mt-1">First column = matric number, subsequent columns = course codes with scores as cell values</p>
                    <button type="button" onClick={openTemplateModal}
                      className="inline-block mt-2 text-xs text-blue-400 hover:text-blue-300 underline">
                      Download Template
                    </button>
                  </div>

                  {/* File Upload */}
                  <label className="flex flex-col items-center justify-center gap-3 border-2 border-dashed border-white/20 rounded-xl p-6 cursor-pointer hover:border-violet-400/50 transition-colors">
                    <FileUp className="w-8 h-8 text-slate-500" />
                    <div className="text-center">
                      <p className="text-sm font-medium text-slate-300">{csvFile ? csvFile.name : "Upload CSV File"}</p>
                      <p className="text-xs text-slate-500 mt-1">Click to browse or drag & drop</p>
                    </div>
                    <input type="file" accept=".csv" className="hidden" onChange={e => e.target.files?.[0] && handleCsvUpload(e.target.files[0])} />
                  </label>

                  {/* Preview Table */}
                  {csvData.length > 0 && bulkErrors.length === 0 && (
                    <div className="bg-white/5 border border-white/10 rounded-xl overflow-hidden">
                      <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between">
                        <span className="text-xs text-slate-400 font-semibold uppercase tracking-wide">
                          Preview ({csvData.length} students, {csvCourseColumns.length} courses)
                        </span>
                      </div>
                      <div className="max-h-52 overflow-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-slate-500 border-b border-white/5">
                              <th className="px-3 py-1.5 text-left sticky top-0 bg-[#0f172a] z-10">Matric</th>
                              {csvCourseColumns.map(cc => (
                                <th key={cc} className="px-3 py-1.5 text-center font-mono sticky top-0 bg-[#0f172a] z-10">{cc}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {csvData.slice(0, 15).map((r, i) => (
                              <tr key={i} className="border-b border-white/5 last:border-0">
                                <td className="px-3 py-1.5 text-white font-medium whitespace-nowrap">{r.matric_number}</td>
                                {csvCourseColumns.map(cc => {
                                  const val = r[cc];
                                  const hasVal = val !== undefined && val !== null && val !== "";
                                  return (
                                    <td key={cc} className={`px-3 py-1.5 text-center ${hasVal ? "text-white" : "text-slate-600"}`}>
                                      {hasVal ? val : "—"}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {csvData.length > 15 && (
                          <div className="px-3 py-1.5 text-center text-xs text-slate-500 border-t border-white/5">
                            ... and {csvData.length - 15} more student(s)
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Auto-create toggle */}
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={autoCreateCourses} onChange={e => setAutoCreateCourses(e.target.checked)}
                      className="rounded bg-white/10 border-white/20 accent-violet-500" />
                    <span className="text-xs text-slate-300">Auto-create missing courses (default: 3 credit units)</span>
                  </label>

                  {/* Record officer: previous session auto-create */}
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={autoCreateForPreviousSession} onChange={e => setAutoCreateForPreviousSession(e.target.checked)} className="rounded bg-white/10 border-white/20 accent-amber-500" />
                      <span className="text-xs font-bold text-amber-300">Record Officer: Create missing student for previous session if not exists</span>
                    </label>
                    {autoCreateForPreviousSession && (
                      <div className="grid grid-cols-2 gap-2">
                        <select value={previousSessionId} onChange={e => setPreviousSessionId(e.target.value)} className="bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400">
                          <option value="" className="bg-slate-800">Select Previous Session...</option>
                          {academicSessions.map((s: any) => <option key={s.id} value={s.id} className="bg-slate-800">{s.name} {s.isCurrent ? "(Current)" : ""}</option>)}
                        </select>
                        <span className="text-xs text-amber-200/70 flex items-center">Will create account for that session if matric not found</span>
                      </div>
                    )}
                  </div>

                  {bulkErrors.length > 0 && (
                    <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 space-y-1">
                      <p className="text-xs font-semibold text-red-400 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> CSV Errors</p>
                      {bulkErrors.slice(0, 5).map((e, i) => <p key={i} className="text-xs text-red-300">{e}</p>)}
                    </div>
                  )}

                  {skippedRows.length > 0 && (
                    <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-xl p-3 space-y-1">
                      <p className="text-xs font-semibold text-yellow-400 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Skipped Rows</p>
                      <div className="max-h-24 overflow-y-auto">
                        {skippedRows.map((e, i) => <p key={i} className="text-xs text-yellow-300">{e}</p>)}
                      </div>
                    </div>
                  )}

                  <button onClick={handlePreviewImport} disabled={uploadingBulk || !csvData.length || bulkErrors.length > 0}
                    className="w-full py-2.5 rounded-xl bg-gradient-to-r from-violet-500 to-indigo-600 text-white text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2 hover:opacity-90 transition-opacity">
                    {uploadingBulk ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
                    Preview & Import CSV Results
                  </button>

                  <ImportPreviewModal
                    open={showPreview}
                    onClose={() => setShowPreview(false)}
                    onConfirm={(mode) => handleBulkUpload(mode)}
                    previewData={previewData}
                    loading={previewLoading}
                  />

                  {/* Template Download Modal */}
                  {showTemplateModal && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={closeTemplateModal}>
                      <div className="bg-slate-900 border border-white/10 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
                          <div>
                            <h3 className="text-white font-bold flex items-center gap-2"><FileUp className="w-4 h-4 text-blue-400" /> Download Result Template</h3>
                            <p className="text-xs text-slate-400 mt-0.5">Pre-filled with registered students for this scope</p>
                          </div>
                          <button type="button" onClick={closeTemplateModal} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
                        </div>

                        <div className="p-5 space-y-4">
                          <div>
                            <label className="text-xs font-bold text-slate-500 uppercase">Scope</label>
                            <div className="flex bg-white/5 p-1 rounded-lg flex-wrap mt-1">
                              {["all", "faculty", "department", "programme", "course"].map(scope => (
                                <button key={scope} type="button"
                                  onClick={() => setTemplateScope(scope as any)}
                                  className={`py-2 px-3 flex-1 text-center rounded-lg text-xs font-semibold border transition-colors ${templateScope === scope ? "bg-blue-600/30 border-blue-500/40 text-blue-300" : "bg-white/5 border-white/10 text-slate-400 hover:border-white/20"}`}>
                                  {scope.charAt(0).toUpperCase() + scope.slice(1)}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="text-xs font-bold text-slate-500 uppercase">Level Filter</label>
                              <select value={templateLevel} onChange={e => setTemplateLevel(e.target.value)}
                                className="mt-1 w-full bg-slate-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-400">
                                <option value="" className="bg-slate-900 text-white">All Levels</option>
                                <option value="ND1" className="bg-slate-900 text-white">ND 1</option>
                                <option value="ND2" className="bg-slate-900 text-white">ND 2</option>
                                <option value="HND1" className="bg-slate-900 text-white">HND 1</option>
                                <option value="HND2" className="bg-slate-900 text-white">HND 2</option>
                              </select>
                            </div>
                            <div>
                              <label className="text-xs font-bold text-slate-500 uppercase">Session (optional)</label>
                              <select value={templateSessionId} onChange={e => setTemplateSessionId(e.target.value)}
                                className="mt-1 w-full bg-slate-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-400">
                                <option value="" className="bg-slate-900 text-white">
                                  {batch?.academicSession?.name ? `Batch Default (${batch.academicSession.name})` : "All Sessions"}
                                </option>
                                {academicSessions.map(s => <option key={s.id} value={s.id} className="bg-slate-900 text-white">{s.name}</option>)}
                              </select>
                            </div>
                          </div>

                          {templateScope !== "all" && (
                            <div className="grid grid-cols-1 gap-4">
                              <div>
                                <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">
                                  Select {templateScope.charAt(0).toUpperCase() + templateScope.slice(1)}
                                </label>
                                {templateScope === "faculty" && (
                                  <select value={templateFacultyId} onChange={e => setTemplateFacultyId(e.target.value)}
                                    className="w-full bg-slate-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-400">
                                    <option value="" className="bg-slate-900 text-white">-- Choose Faculty --</option>
                                    {templateFaculties.map(f => <option key={f.id} value={f.id} className="bg-slate-900 text-white">{f.name}</option>)}
                                  </select>
                                )}
                                {templateScope === "department" && (
                                  <select value={templateDeptId} onChange={e => setTemplateDeptId(e.target.value)}
                                    className="w-full bg-slate-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-400">
                                    <option value="" className="bg-slate-900 text-white">-- Choose Department --</option>
                                    {templateDepartments.map(d => <option key={d.id} value={d.id} className="bg-slate-900 text-white">{d.name}</option>)}
                                  </select>
                                )}
                                {templateScope === "programme" && (
                                  <select value={templateProgrammeId} onChange={e => setTemplateProgrammeId(e.target.value)}
                                    className="w-full bg-slate-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-400">
                                    <option value="" className="bg-slate-900 text-white">-- Choose Programme --</option>
                                    {templateProgrammes.map(p => <option key={p.id} value={p.id} className="bg-slate-900 text-white">{p.name}{p.department?.name ? ` (${p.department.name})` : ""}</option>)}
                                  </select>
                                )}
                                {templateScope === "course" && (
                                  <select value={templateEnrolledCourseId} onChange={e => setTemplateEnrolledCourseId(e.target.value)}
                                    className="w-full bg-slate-800 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-400">
                                    <option value="" className="bg-slate-900 text-white">-- Choose Course --</option>
                                    {courses.map((c: any) => <option key={c.id} value={c.id} className="bg-slate-900 text-white">{c.code} - {c.name}</option>)}
                                  </select>
                                )}
                              </div>
                            </div>
                          )}

                          {templateHistoricalSession && (
                            <p className="text-xs text-blue-300/90 border border-blue-500/20 bg-blue-500/10 rounded-lg px-3 py-2">
                              Using <strong>{templateHistoricalSession}</strong> cohort (includes promoted &amp; graduant students from First Semester {templateHistoricalSession}).
                            </p>
                          )}

                          {templateError && (
                            <p className="text-xs text-rose-300 border border-rose-500/20 bg-rose-500/10 rounded-lg px-3 py-2">
                              {templateError}
                            </p>
                          )}

                          <div className="bg-white/5 border border-white/10 rounded-lg px-4 py-3 flex items-center justify-between">
                            <span className="text-xs text-slate-400 font-semibold uppercase tracking-wide">Students in template</span>
                            <span className="text-sm font-bold text-white">
                              {templateLoading ? <Loader2 className="w-4 h-4 animate-spin text-blue-400" /> : templateScopeNeedsSelection ? `Select a ${templateScope}` : templateCount === null ? "—" : templateCount.toLocaleString()}
                            </span>
                          </div>
                          {templateTruncated && (
                            <p className="text-xs text-amber-400/90 border border-amber-500/20 bg-amber-500/10 rounded-lg px-3 py-2">
                              Large selection — capped at 5,000 rows. Narrow the scope to include everyone.
                            </p>
                          )}

                          <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={templateIncludeName} onChange={e => setTemplateIncludeName(e.target.checked)} className="rounded bg-white/10 border-white/20 accent-blue-500" />
                            <span className="text-xs text-slate-300">Include student name column (ignored on upload)</span>
                          </label>

                          <div>
                            <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">Course columns (optional)</label>
                            <div className="relative">
                              <div className="flex items-center bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm focus-within:border-blue-400 transition-colors">
                                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 mr-2" />
                                <input
                                  type="text"
                                  value={templateCourseSearch}
                                  onChange={e => { setTemplateCourseSearch(e.target.value); setTemplateCourseOpen(true); }}
                                  onFocus={() => setTemplateCourseOpen(true)}
                                  placeholder="Search course code or name..."
                                  className="bg-transparent border-none outline-none text-white w-full text-sm placeholder:text-slate-500"
                                />
                              </div>
                              {templateCourseOpen && templateCourseSearch.trim() && (
                                <>
                                  <div className="fixed inset-0 z-40" onClick={() => setTemplateCourseOpen(false)} />
                                  <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-slate-800 border border-white/20 rounded-lg max-h-48 overflow-y-auto shadow-xl">
                                    {courses.filter((c: any) => !templateCourseCodes.includes(c.code)).filter((c: any) =>
                                      c.code?.toLowerCase().includes(templateCourseSearch.toLowerCase()) ||
                                      c.name?.toLowerCase().includes(templateCourseSearch.toLowerCase())
                                    ).length === 0 ? (
                                      <div className="p-3 text-xs text-slate-400 text-center">No courses found</div>
                                    ) : (
                                      courses.filter((c: any) => !templateCourseCodes.includes(c.code)).filter((c: any) =>
                                        c.code?.toLowerCase().includes(templateCourseSearch.toLowerCase()) ||
                                        c.name?.toLowerCase().includes(templateCourseSearch.toLowerCase())
                                      ).map((c: any) => (
                                        <button key={c.id} type="button" onClick={() => {
                                          setTemplateCourseCodes([...templateCourseCodes, c.code]);
                                          setTemplateCourseSearch("");
                                          setTemplateCourseOpen(false);
                                        }}
                                          className="w-full text-left px-3 py-2 text-sm text-white hover:bg-white/10 transition-colors border-b border-white/5 last:border-0">
                                          <span className="font-mono text-blue-300 mr-2">{c.code}</span>
                                          {c.name}
                                        </button>
                                      ))
                                    )}
                                  </div>
                                </>
                              )}
                            </div>
                            {templateCourseCodes.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mt-2">
                                {templateCourseCodes.map(cc => (
                                  <span key={cc} className="inline-flex items-center gap-1 bg-blue-600/20 border border-blue-500/30 text-blue-300 text-xs font-mono rounded-full px-2.5 py-1">
                                    {cc}
                                    <button type="button" onClick={() => setTemplateCourseCodes(templateCourseCodes.filter(x => x !== cc))} className="hover:text-white"><X className="w-3 h-3" /></button>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <button type="button" onClick={handleDownloadTemplate} disabled={templateLoading || templateScopeNeedsSelection || (templateCount !== null && templateCount === 0)}
                            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-blue-500 to-indigo-600 text-white text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2 hover:opacity-90 transition-opacity">
                            {templateDownloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
                            Download Template ({templateCount === null ? "…" : templateCount.toLocaleString()} students)
                          </button>
                          <p className="text-[11px] text-slate-500 text-center">Fill course score columns, remove the name column if unused, then upload the CSV above.</p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Right: Results Preview */}
        <div className={`${!isPublished ? "xl:col-span-2" : "xl:col-span-3"} space-y-4`}>
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-lg font-bold text-white">Results in this Batch</h2>
            {resultsInBatch.length > 0 && (
              <span className="px-3 py-1 rounded-full bg-white/10 text-xs text-slate-300 font-medium">
                {studentMap.size} students · {resultsInBatch.length} entries
              </span>
            )}
          </div>

          {resultsInBatch.length === 0 ? (
            <div className="bg-white/5 border border-white/10 rounded-2xl p-16 text-center">
              <BookOpen className="w-12 h-12 text-slate-600 mx-auto mb-3" />
              <p className="text-slate-400">No results added to this batch yet</p>
              <p className="text-sm text-slate-500 mt-1">Use the {isPublished ? "" : "panel on the left"} to add results</p>
            </div>
          ) : (
            sortedStudentEntries.map(([_, { student, results }]) => {
              // `creditLoad` is a snapshot taken at upload time. The effective
              // weight is the department-specific override when one exists
              // (e.g. STA 111 is 3 units in Statistics, 2 in Business), then the
              // course master, and only then the stored snapshot.
              const unitsOf = (r: BatchResultRow) => {
                const override = Number((r as { effectiveCreditUnits?: number })?.effectiveCreditUnits);
                if (Number.isFinite(override) && override > 0) return override;
                const real = Number(r.course?.creditUnits);
                return Number.isFinite(real) && real > 0 ? real : Number(r.creditLoad) || 0;
              };
              const credits = results.reduce((a: number, r: BatchResultRow) => a + unitsOf(r), 0);
              const points = results.reduce((a: number, r: BatchResultRow) => a + Number(r.gradePoint) * unitsOf(r), 0);
              const gpa = credits > 0 ? (points / credits).toFixed(2) : "N/A";
              return (
                <div key={student.id} className="bg-white/5 border border-white/10 rounded-2xl overflow-hidden hover:border-violet-500/20 transition-colors">
                  <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 bg-white/5">
                    <div>
                      <p className="font-semibold text-white">{student.user?.name}</p>
                      <p className="text-sm text-slate-400">{student.matricNumber || student.admissionNumber}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-2xl font-bold text-violet-300">{gpa}</p>
                      <p className="text-xs text-slate-400">Semester GPA</p>
                    </div>
                  </div>
                  <table className="w-full">
                    <thead>
                      <tr className="text-xs text-slate-500 uppercase tracking-wide">
                        <th className="px-5 py-2 text-left">Course</th>
                        <th className="px-5 py-2 text-center">Score</th>
                        <th className="px-5 py-2 text-center">Grade</th>
                        <th className="px-5 py-2 text-center">GP</th>
                        <th className="px-5 py-2 text-center">CU</th>
                        <th className="px-5 py-2 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((r: any) => (
                        <tr key={r.id} className="border-t border-white/5 hover:bg-white/5 transition-colors">
                          <td className="px-5 py-3 text-sm">
                            <span className="font-mono text-violet-300">{r.course?.code}</span>
                            {r.course?.name && courseCodeKey(r.course.name) !== courseCodeKey(r.course?.code) && (
                              <span className="text-slate-300 ml-2">{r.course.name}</span>
                            )}
                            {r.course?.description ? (
                              <p className="text-xs text-slate-500 mt-0.5">{r.course.description}</p>
                            ) : (
                              <p className="text-xs text-amber-500/80 mt-0.5">No course description on record</p>
                            )}
                          </td>
                          <td className="px-5 py-3 text-center text-sm text-white">{r.score}</td>
                          <td className="px-5 py-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-xs font-bold ${r.grade === "A" ? "bg-emerald-500/20 text-emerald-300" : r.grade === "B" ? "bg-blue-500/20 text-blue-300" : r.grade === "C" ? "bg-yellow-500/20 text-yellow-300" : r.grade === "D" ? "bg-orange-500/20 text-orange-300" : "bg-red-500/20 text-red-300"}`}>
                              {r.grade}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-center text-sm text-slate-300">{Number(r.gradePoint).toFixed(1)}</td>
                          <td className="px-5 py-3 text-center text-sm text-slate-300">
                            {unitsOf(r)}
                            {unitsOf(r) !== Number(r.creditLoad) && (
                              <p className="text-[10px] text-amber-500/80 mt-0.5">stored: {r.creditLoad}</p>
                            )}
                          </td>
                          <td className="px-5 py-3 text-center">
                            <div className="flex items-center justify-center gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingResult({
                                  id: r.id,
                                  studentName: student.user?.name || "Student",
                                  courseCode: r.course?.code || "COURSE",
                                  courseName: courseCodeKey(r.course?.name) === courseCodeKey(r.course?.code) ? "" : r.course?.name || "",
                                  score: String(r.score),
                                  creditLoad: String(unitsOf(r))
                                })}
                                className="p-1.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/40 text-violet-300 transition-colors"
                                title="Edit Record"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSingleResult(r.id, r.course?.code || "Course", student.user?.name || "Student")}
                                className="p-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/40 text-red-300 transition-colors"
                                title="Delete Record"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Add Student Modal */}
      {showAddStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-[#1e293b] border border-white/10 rounded-2xl p-8 w-full max-w-lg shadow-2xl">
            <h2 className="text-lg font-bold text-white mb-5">Add New Student</h2>
            <form onSubmit={handleAddStudent} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm text-slate-400 mb-1">First Name</label>
                  <input required value={newStudent.firstName} onChange={e => setNewStudent(s => ({ ...s, firstName: e.target.value }))}
                    className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400" />
                </div>
                <div>
                  <label className="block text-sm text-slate-400 mb-1">Last Name</label>
                  <input required value={newStudent.lastName} onChange={e => setNewStudent(s => ({ ...s, lastName: e.target.value }))}
                    className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400" />
                </div>
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-1">Email (optional)</label>
                <input type="email" value={newStudent.email} onChange={e => setNewStudent(s => ({ ...s, email: e.target.value }))}
                  placeholder="auto-generated if empty"
                  className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400" />
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-1">Matric Number</label>
                <input required value={newStudent.matricNumber} onChange={e => setNewStudent(s => ({ ...s, matricNumber: e.target.value.toUpperCase() }))}
                  placeholder="e.g., 180404022"
                  className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm text-slate-400 mb-1">Programme</label>
                  <select required value={newStudent.programmeId} onChange={e => setNewStudent(s => ({ ...s, programmeId: e.target.value }))}
                    className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400">
                    <option value="" className="bg-slate-800">Select...</option>
                    {programmes.map(p => (
                      <option key={p.id} value={p.id} className="bg-slate-800">{p.name} ({p.code})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm text-slate-400 mb-1">Department</label>
                  <select required value={newStudent.deptId} onChange={e => setNewStudent(s => ({ ...s, deptId: e.target.value }))}
                    className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400">
                    <option value="" className="bg-slate-800">Select...</option>
                    {departments.map(d => (
                      <option key={d.id} value={d.id} className="bg-slate-800">{d.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowAddStudent(false)}
                  className="flex-1 py-2.5 rounded-lg border border-white/20 text-slate-300 text-sm hover:bg-white/5 transition-colors">Cancel</button>
                <button type="submit" disabled={savingStudent}
                  className="flex-1 py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-60 flex items-center justify-center gap-2">
                  {savingStudent ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Add Student
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Students Modal */}
      {showStudentImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-[#1e293b] border border-white/10 rounded-2xl p-8 w-full max-w-lg shadow-2xl">
            <h2 className="text-lg font-bold text-white mb-1">Import Students (CSV)</h2>
            <p className="text-sm text-slate-400 mb-4">CSV format: <span className="font-mono text-xs">first_name, last_name, matric_number, email, programme_id, dept_id</span></p>

            <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-white/20 rounded-xl p-4 cursor-pointer hover:border-violet-400/50 transition-colors mb-4">
              <FileUp className="w-6 h-6 text-slate-500" />
              <p className="text-sm text-slate-300">{studentCsvFile ? studentCsvFile.name : "Upload Student CSV"}</p>
              <input type="file" accept=".csv" className="hidden" onChange={e => e.target.files?.[0] && handleStudentCsvUpload(e.target.files[0])} />
            </label>

            {studentImportResult && (
              <div className={`rounded-xl p-3 text-xs space-y-1 mb-3 ${studentImportResult.success ? "bg-emerald-500/10 border border-emerald-500/20" : "bg-red-500/10 border border-red-500/20"}`}>
                <p className={`font-semibold ${studentImportResult.success ? "text-emerald-300" : "text-red-300"}`}>
                  Created {studentImportResult.created} student(s)
                </p>
                {studentImportResult.errors?.length > 0 && (
                  <div className="max-h-24 overflow-y-auto">
                    {studentImportResult.errors.slice(0, 5).map((err: any, i: number) => (
                      <p key={i} className="text-yellow-300">Row {err.row}: {err.error}</p>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex gap-3">
              <button type="button" onClick={() => { setShowStudentImport(false); setStudentImportResult(null); setStudentCsvData([]); setStudentCsvFile(null); }}
                className="flex-1 py-2.5 rounded-lg border border-white/20 text-slate-300 text-sm hover:bg-white/5 transition-colors">Close</button>
              <button onClick={handleImportStudents} disabled={importingStudents || !studentCsvData.length}
                className="flex-1 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:opacity-90 disabled:opacity-60 flex items-center justify-center gap-2">
                {importingStudents ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                Import
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Course Modal */}
      {showNewCourse && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-[#1e293b] border border-white/10 rounded-2xl p-8 w-full max-w-md shadow-2xl">
            <h2 className="text-lg font-bold text-white mb-5">Add New Course</h2>
            <form onSubmit={handleCreateCourse} className="space-y-4">
              <div>
                <label className="block text-sm text-slate-400 mb-1">Course Name</label>
                <input required value={newCourse.name} onChange={e => setNewCourse(c => ({ ...c, name: e.target.value }))}
                  placeholder="e.g., Introduction to Programming"
                  className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400" />
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-1">Course Code</label>
                <input required value={newCourse.code} onChange={e => setNewCourse(c => ({ ...c, code: e.target.value.toUpperCase() }))}
                  placeholder="e.g., CSC101"
                  className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400" />
              </div>
              <div>
                <label className="block text-sm text-slate-400 mb-1">Credit Units</label>
                <input required type="number" min={1} value={newCourse.creditUnits} onChange={e => setNewCourse(c => ({ ...c, creditUnits: e.target.value }))}
                  className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400" />
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowNewCourse(false)}
                  className="flex-1 py-2.5 rounded-lg border border-white/20 text-slate-300 text-sm hover:bg-white/5 transition-colors">Cancel</button>
                <button type="submit" disabled={savingCourse}
                  className="flex-1 py-2.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-60 flex items-center justify-center gap-2">
                  {savingCourse ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add Course
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Result Record Modal */}
      {editingResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-[#1e293b] border border-white/10 rounded-2xl p-8 w-full max-w-md shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h2 className="text-lg font-bold text-white">Modify Result Record</h2>
                <p className="text-xs text-slate-400 mt-0.5">{editingResult.studentName} &bull; <span className="font-mono text-violet-300">{editingResult.courseCode}</span></p>
              </div>
              <button type="button" onClick={() => setEditingResult(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleUpdateResultSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Score (0 - 100)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  required
                  value={editingResult.score}
                  onChange={e => setEditingResult(prev => prev ? { ...prev, score: e.target.value } : null)}
                  className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Credit Load / Units</label>
                <input
                  type="number"
                  min="1"
                  max="20"
                  required
                  value={editingResult.creditLoad}
                  onChange={e => setEditingResult(prev => prev ? { ...prev, creditLoad: e.target.value } : null)}
                  className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-violet-400"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingResult(null)}
                  className="flex-1 py-2.5 rounded-lg border border-white/20 text-slate-300 text-sm hover:bg-white/5 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="flex-1 py-2.5 rounded-lg bg-gradient-to-r from-violet-500 to-indigo-600 text-white text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {savingEdit ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Multi-Course Deletion Modal */}
      {showClearCoursesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={() => setShowClearCoursesModal(false)}>
          <div className="bg-slate-900 border border-white/10 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-white/5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-400">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-white font-bold text-lg">Clear Results by Course</h3>
                  <p className="text-xs text-slate-400">
                    Select one or multiple courses to delete all associated student results in this batch
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowClearCoursesModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Tabs & Search */}
            <div className="p-6 border-b border-white/10 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="flex bg-white/5 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setClearCourseTab("batch")}
                    className={`py-1.5 px-3 rounded-md text-xs font-semibold transition-colors ${
                      clearCourseTab === "batch"
                        ? "bg-rose-600/30 border border-rose-500/40 text-rose-300"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Courses in Batch ({batchCoursesList.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setClearCourseTab("all")}
                    className={`py-1.5 px-3 rounded-md text-xs font-semibold transition-colors ${
                      clearCourseTab === "all"
                        ? "bg-rose-600/30 border border-rose-500/40 text-rose-300"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    All Institution Courses ({courses.length})
                  </button>
                </div>

                <div className="text-xs text-slate-400">
                  {selectedCourseIdsToDelete.length > 0 ? (
                    <span className="font-semibold text-rose-400">
                      {selectedCourseIdsToDelete.length} course(s) selected ({selectedRecordCount} records)
                    </span>
                  ) : (
                    <span>0 selected</span>
                  )}
                </div>
              </div>

              {/* Search Bar */}
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by course code (e.g. BAM, ACC, STA) or title..."
                  value={clearCoursesSearch}
                  onChange={(e) => setClearCoursesSearch(e.target.value)}
                  className="w-full bg-white/5 border border-white/10 rounded-xl pl-9 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-rose-400/60"
                />
                {clearCoursesSearch && (
                  <button
                    type="button"
                    onClick={() => setClearCoursesSearch("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Selection Tools */}
              <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllFiltered}
                    className="px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition-colors"
                  >
                    Select All Filtered ({filteredActiveCourses.length})
                  </button>
                  {selectedCourseIdsToDelete.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearSelection}
                      className="px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-slate-400 hover:text-white transition-colors"
                    >
                      Clear Selection
                    </button>
                  )}
                </div>
                <span>Showing {filteredActiveCourses.length} of {activeCourseItems.length}</span>
              </div>
            </div>

            {/* Course List Scroll Area */}
            <div className="flex-1 overflow-y-auto max-h-[360px] divide-y divide-white/5 px-6">
              {filteredActiveCourses.length === 0 ? (
                <div className="py-12 text-center text-slate-500">
                  <BookOpen className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p className="text-sm">No courses matching \"{clearCoursesSearch}\"</p>
                </div>
              ) : (
                filteredActiveCourses.map((c) => {
                  const isSelected = c.ids.some((id) => selectedCourseIdsToDelete.includes(id));
                  return (
                    <div
                      key={c.key}
                      onClick={() => toggleCourseSelection(c)}
                      className={`py-3 px-3 -mx-3 rounded-xl flex items-center justify-between gap-4 cursor-pointer transition-colors ${
                        isSelected ? "bg-rose-500/15 border border-rose-500/30" : "hover:bg-white/5 border border-transparent"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-5 h-5 rounded flex items-center justify-center border transition-colors ${
                          isSelected ? "bg-rose-500 border-rose-500 text-white" : "border-slate-600 bg-white/5 text-transparent"
                        }`}>
                          {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-sm text-white">{c.label}</span>
                            {c.creditUnits != null && (
                              <span className="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded bg-white/10 text-slate-300">
                                {c.creditUnits} CU
                              </span>
                            )}
                            <span className="text-[10px] text-slate-500 font-mono">
                              (ID: {c.ids.join(", ")})
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 truncate">{c.name}</p>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span className={`text-xs font-semibold px-2 py-1 rounded-full ${
                          c.count > 0 ? "bg-amber-500/15 text-amber-300 border border-amber-500/30" : "bg-slate-800 text-slate-500"
                        }`}>
                          {c.count} {c.count === 1 ? "record" : "records"}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between px-6 py-4 border-t border-white/10 bg-white/5">
              <button
                type="button"
                onClick={() => setShowClearCoursesModal(false)}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-300 font-semibold text-xs transition-colors"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleExecuteClearCourses}
                disabled={selectedCourseIdsToDelete.length === 0 || clearingCourses}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs transition-all shadow-lg shadow-rose-600/30 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {clearingCourses ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Deleting {selectedCourseIdsToDelete.length} Course(s)...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Selected Courses ({selectedCourseIdsToDelete.length})
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DarkSelect({ value, onChange, options, placeholder }: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const selected = options.find(o => o.value === value);

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(!open)}
        className="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-sm text-left flex items-center justify-between focus:outline-none focus:border-violet-400 transition-colors">
        <span className={selected ? "text-white" : "text-slate-500"}>{selected ? selected.label : (placeholder || "Select...")}</span>
        <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-slate-800 border border-white/20 rounded-lg max-h-48 overflow-y-auto shadow-xl">
          {placeholder && (
            <button type="button" onClick={() => { onChange(""); setOpen(false); }}
              className="w-full text-left px-3 py-2 text-xs text-slate-400 hover:bg-white/10 transition-colors border-b border-white/5">
              {placeholder}
            </button>
          )}
          {options.map(o => (
            <button key={o.value} type="button" onClick={() => { onChange(o.value); setOpen(false); }}
              className={`w-full text-left px-3 py-2 text-xs transition-colors border-b border-white/5 last:border-0 ${o.value === value ? "bg-violet-600/30 text-violet-300" : "text-white hover:bg-white/10"}`}>
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CourseSearchableSelect({ courses, value, onChange }: {
  courses: { id: number; code: string; name: string; creditUnits?: number | null }[];
  value: string;
  onChange: (courseId: string, creditLoad: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);

  const selected = courses.find(c => c.id === Number(value));
  const filtered = courses.filter(c =>
    !search.trim() || c.code?.toLowerCase().includes(search.toLowerCase()) ||
    c.name?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="col-span-6 relative">
      <div className="flex items-center bg-white/10 border border-white/20 rounded-lg px-2 py-1.5 text-xs focus-within:border-violet-400 transition-colors">
        <Search className="w-3 h-3 text-slate-400 shrink-0 mr-1" />
        <input
          type="text"
          value={search}
          onChange={e => { setSearch(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          placeholder={selected ? `${selected.code} — ${selected.name}` : "Search course..."}
          className="bg-transparent border-none outline-none text-white w-full text-xs placeholder:text-slate-500"
        />
        {value && (
          <button type="button" onClick={() => { onChange("", ""); setSearch(""); }} className="text-slate-400 hover:text-white ml-1">
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
      {open && search.trim() && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-slate-800 border border-white/20 rounded-lg max-h-40 overflow-y-auto shadow-xl">
            {filtered.length === 0 ? (
              <div className="p-3 text-xs text-slate-400 text-center">No courses found</div>
            ) : (
              filtered.map(c => (
                <button key={c.id} type="button" onClick={() => {
                  onChange(String(c.id), c.creditUnits?.toString() || "");
                  setSearch(c.code);
                  setOpen(false);
                }}
                  className="w-full text-left px-3 py-2 text-xs text-white hover:bg-white/10 transition-colors border-b border-white/5 last:border-0">
                  <span className="font-mono text-violet-300 mr-2">{c.code}</span>
                  {c.name}
                </button>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
