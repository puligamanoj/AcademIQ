import {
  AlertTriangle,
  ArrowUpDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, triggerBrowserBlobDownload } from '../lib/api.ts';
import { ValidationWarningBadge } from '../components/ValidationWarningBadge.tsx';
import type {
  ClassAnalyticsSummary,
  PerformanceCategory,
  SectionWiseOverviewResponse,
  StudentPerformanceEvaluation,
} from '../types/academic.ts';
import type { AppPage } from '../components/WorkspaceShell.tsx';

function formatSectionDisplay(raw: string): string {
  const clean = raw.trim().toUpperCase();
  if (clean === 'I' || clean === '1') return 'Section 1';
  if (clean === 'II' || clean === '2') return 'Section 2';
  if (clean === 'III' || clean === '3') return 'Section 3';
  if (clean === 'IV' || clean === '4') return 'Section 4';
  return clean ? `Section ${clean}` : 'Unassigned';
}

interface TeacherDashboardPageProps {
  onOpenStudent: (hallTicketNo: string) => void;
  onNavigate: (page: AppPage) => void;
}

type SortKey = 'hallTicketNo' | 'descriptive' | 'assignment' | 'attendance' | 'overall';

export function categoryTextClass(cat: PerformanceCategory): string {
  switch (cat) {
    case 'Outstanding':
    case 'Excellent':
      return 'text-emerald-700 font-semibold';
    case 'Good':
    case 'Satisfactory':
      return 'text-blue-700 font-medium';
    case 'Needs Improvement':
      return 'text-amber-700 font-semibold';
    case 'Requires Attention':
      return 'text-red-700 font-semibold';
    default:
      return 'text-slate-500';
  }
}

export function TeacherDashboardPage({
  onOpenStudent,
  onNavigate,
}: TeacherDashboardPageProps) {
  const [evaluations, setEvaluations] = useState<StudentPerformanceEvaluation[]>([]);
  const [analytics, setAnalytics] = useState<ClassAnalyticsSummary | null>(null);
  const [filterOptions, setFilterOptions] = useState<{
    departments: string[];
    years: string[];
    semesters: string[];
    sections: string[];
    subjects: Array<{ subjectCode: string; subjectName: string }>;
  }>({ departments: [], years: [], semesters: [], sections: [], subjects: [] });

  const [department, setDepartment] = useState('');
  const [year, setYear] = useState('');
  const [semester, setSemester] = useState('');
  const [section, setSection] = useState('');
  const [subjectCode, setSubjectCode] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('overall');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Section-Wise Reports state
  const [sectionData, setSectionData] = useState<SectionWiseOverviewResponse | null>(null);
  const [selectedSectionKey, setSelectedSectionKey] = useState('');
  const [selectedSectionSemester, setSelectedSectionSemester] = useState('');
  const [sectionSearch, setSectionSearch] = useState('');
  const [sectionLoading, setSectionLoading] = useState(false);
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [sectionPdfDownloading, setSectionPdfDownloading] = useState(false);
  const [sectionAiGenerating, setSectionAiGenerating] = useState(false);
  const [studentReportLoadingHt, setStudentReportLoadingHt] = useState<string | null>(null);
  const [generatedStudentReports, setGeneratedStudentReports] = useState<Record<string, string>>({});
  const [studentReportBanner, setStudentReportBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [showAllSectionStudents, setShowAllSectionStudents] = useState(false);

  const retryLoad = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getPerformanceOverview({
        department: department || undefined,
        year: year || undefined,
        semester: semester || undefined,
        section: section || undefined,
        subjectCode: subjectCode || undefined,
        compact: true,
        bypassCache: reloadTick > 0,
      })
      .then((res) => {
        if (!active) return;
        setEvaluations(res.evaluations);
        setAnalytics(res.analytics);
        setFilterOptions(res.filterOptions);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [department, year, semester, section, subjectCode, reloadTick]);

  // Load Section-Wise Reports overview (strictly isolated by selected section & semester)
  useEffect(() => {
    let active = true;
    setSectionLoading(true);
    setSectionError(null);
    api
      .getSectionWiseOverview(
        selectedSectionKey || undefined,
        selectedSectionSemester || undefined,
        reloadTick > 0
      )
      .then((res) => {
        if (!active) return;
        setSectionData(res);
        if (!selectedSectionKey && res.selectedSection?.sectionKey) {
          setSelectedSectionKey(res.selectedSection.sectionKey);
        }
      })
      .catch((err) => {
        if (!active) return;
        setSectionError(err instanceof Error ? err.message : 'Failed to load section-wise reports.');
      })
      .finally(() => {
        if (active) setSectionLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedSectionKey, selectedSectionSemester, reloadTick]);

  const handleSelectSection = (secKey: string) => {
    setSelectedSectionKey(secKey);
    setSelectedSectionSemester('');
    setSectionSearch('');
    setShowAllSectionStudents(false);
    setStudentReportBanner(null);
  };

  const handleDownloadSectionPdf = async () => {
    const activeSec = sectionData?.selectedSection;
    if (!activeSec) return;
    setSectionPdfDownloading(true);
    setSectionError(null);
    try {
      const pdfRes = await api.downloadSectionConsolidatedPdf(
        activeSec.sectionKey,
        selectedSectionSemester || undefined
      );
      triggerBrowserBlobDownload(pdfRes.blob, pdfRes.fileName);
    } catch (err) {
      setSectionError(
        err instanceof Error ? err.message : 'Failed to download consolidated section PDF.'
      );
    } finally {
      setSectionPdfDownloading(false);
    }
  };

  const handleGenerateSectionAiSummary = async () => {
    const activeSec = sectionData?.selectedSection;
    if (!activeSec) return;
    setSectionAiGenerating(true);
    setSectionError(null);
    try {
      const res = await api.generateSectionConsolidatedReport({
        section: activeSec.sectionKey,
        semester: selectedSectionSemester || undefined,
        forceRegenerate: true,
      });
      setSectionData((prev) =>
        prev
          ? {
              ...prev,
              selectedSection: res.selectedSection,
            }
          : prev
      );
    } catch (err) {
      setSectionError(
        err instanceof Error ? err.message : 'Failed to generate section AI analysis.'
      );
    } finally {
      setSectionAiGenerating(false);
    }
  };

  const handleGenerateStudentInSection = async (hallTicketNo: string, downloadImmediately = false) => {
    setStudentReportLoadingHt(hallTicketNo);
    setStudentReportBanner(null);
    try {
      let reportId = generatedStudentReports[hallTicketNo];
      if (!reportId || !downloadImmediately) {
        const res = await api.generateStudentReport(hallTicketNo, false);
        reportId = res.report.id;
        setGeneratedStudentReports((prev) => ({ ...prev, [hallTicketNo]: reportId }));
      }
      if (downloadImmediately && reportId) {
        const pdfRes = await api.downloadStudentReportPdfFile(reportId);
        triggerBrowserBlobDownload(pdfRes.blob, pdfRes.fileName);
        setStudentReportBanner({
          type: 'success',
          text: `Downloaded individual PDF report for ${hallTicketNo}.`,
        });
      } else {
        setStudentReportBanner({
          type: 'success',
          text: `Generated individual performance report for ${hallTicketNo}. You can now download its PDF or open the student profile.`,
        });
      }
    } catch (err) {
      setStudentReportBanner({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to generate report for ${hallTicketNo}.`,
      });
    } finally {
      setStudentReportLoadingHt(null);
    }
  };

  const filteredSectionStudents = useMemo(() => {
    const list = sectionData?.selectedSection?.evaluations ?? [];
    const q = sectionSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (ev) =>
        ev.student.hallTicketNo.toLowerCase().includes(q) ||
        (ev.student.fullName || '').toLowerCase().includes(q) ||
        ev.category.toLowerCase().includes(q)
    );
  }, [sectionData?.selectedSection?.evaluations, sectionSearch]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = evaluations.filter((ev) => {
      if (categoryFilter && ev.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        ev.student.hallTicketNo.toLowerCase().includes(q) ||
        (ev.student.fullName || '').toLowerCase().includes(q) ||
        ev.category.toLowerCase().includes(q)
      );
    });

    list = [...list].sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1;
      if (sortKey === 'hallTicketNo') {
        return a.student.hallTicketNo.localeCompare(b.student.hallTicketNo) * dir;
      }
      const getVal = (e: StudentPerformanceEvaluation) => {
        if (sortKey === 'descriptive') return e.descriptive.percentage ?? -1;
        if (sortKey === 'assignment') return e.assignment.percentage ?? -1;
        if (sortKey === 'attendance') return e.attendance.percentage ?? -1;
        return e.overallScore ?? -1;
      };
      return (getVal(a) - getVal(b)) * dir;
    });
    return list;
  }, [evaluations, search, categoryFilter, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'hallTicketNo' ? 'asc' : 'desc');
    }
  };

  // Distribution datasets for charts
  const distributionData = useMemo(() => {
    const buckets = [
      { band: '<50%', descriptive: 0, assignment: 0, attendance: 0, overall: 0 },
      { band: '50-59%', descriptive: 0, assignment: 0, attendance: 0, overall: 0 },
      { band: '60-69%', descriptive: 0, assignment: 0, attendance: 0, overall: 0 },
      { band: '70-79%', descriptive: 0, assignment: 0, attendance: 0, overall: 0 },
      { band: '80-89%', descriptive: 0, assignment: 0, attendance: 0, overall: 0 },
      { band: '90-100%', descriptive: 0, assignment: 0, attendance: 0, overall: 0 },
    ];
    const idxOf = (v: number | null) => {
      if (v === null) return -1;
      if (v < 50) return 0;
      if (v < 60) return 1;
      if (v < 70) return 2;
      if (v < 80) return 3;
      if (v < 90) return 4;
      return 5;
    };
    for (const ev of evaluations) {
      const d = idxOf(ev.descriptive.percentage);
      const a = idxOf(ev.assignment.percentage);
      const t = idxOf(ev.attendance.percentage);
      const o = idxOf(ev.overallScore);
      if (d >= 0) buckets[d].descriptive++;
      if (a >= 0) buckets[a].assignment++;
      if (t >= 0) buckets[t].attendance++;
      if (o >= 0) buckets[o].overall++;
    }
    return buckets;
  }, [evaluations]);

  const subjectChartData = useMemo(() => {
    if (!analytics) return [];
    return analytics.subjectAverages
      .filter((s) => s.descriptiveAvg !== null || s.assignmentAvg !== null)
      .map((s) => ({
        subject: s.subjectName,
        descriptive: s.descriptiveAvg ?? 0,
        assignment: s.assignmentAvg ?? 0,
        attendance: s.attendanceAvg ?? 0,
      }));
  }, [analytics]);

  const topComparisonData = useMemo(() => {
    return [...evaluations]
      .filter((e) => e.overallScore !== null)
      .sort((a, b) => (b.overallScore ?? 0) - (a.overallScore ?? 0))
      .slice(0, 10)
      .map((e) => ({
        student: e.student.hallTicketNo.slice(-4),
        fullId: e.student.hallTicketNo,
        overall: e.overallScore ?? 0,
        descriptive: e.descriptive.percentage ?? 0,
        attendance: e.attendance.percentage ?? 0,
      }));
  }, [evaluations]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-5 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
        <button
          type="button"
          onClick={retryLoad}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white hover:bg-red-100 border border-red-300 text-red-900 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }

  // Empty State when datasets have not been imported yet
  if (!analytics || analytics.totalStudents === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-2xl mx-auto mt-8">
        <FileSpreadsheet className="w-10 h-10 text-[#1D4ED8] mx-auto mb-4" />
        <h2 className="font-display text-2xl font-bold text-[#0C1B3A]">
          No Academic Datasets Imported Yet
        </h2>
        <p className="text-sm text-slate-600 mt-2 leading-relaxed">
          Begin by reviewing and importing the three supplied B.Tech CSE III Year I Semester PDF datasets (Descriptive-I, Assignment-I, and Attendance) or upload your own XLSX, CSV, or PDF sheets.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('data-preview')}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#0C1B3A] hover:bg-[#132952] text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Import Initial 3 Datasets (72 Students)
          </button>
          <button
            type="button"
            onClick={() => onNavigate('upload-descriptive')}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 text-[#0C1B3A] text-sm font-semibold rounded-lg transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Upload Custom File
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Primary KPI Row */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Students</div>
          <div className="font-mono text-3xl font-semibold text-[#0C1B3A] tabular-nums mt-2">
            {analytics.totalStudents}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {analytics.outstandingCount} Outstanding · {analytics.requiresAttentionCount} Need Support
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Avg Descriptive %</div>
          <div className="font-mono text-3xl font-semibold text-[#0C1B3A] tabular-nums mt-2">
            {analytics.averageDescriptive !== null ? `${analytics.averageDescriptive}%` : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {analytics.weakAcademicCount} students below 60%
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Avg Assignment %</div>
          <div className="font-mono text-3xl font-semibold text-[#0C1B3A] tabular-nums mt-2">
            {analytics.averageAssignment !== null ? `${analytics.averageAssignment}%` : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1">Excludes missing ("-") cells</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Avg Attendance %</div>
          <div className="font-mono text-3xl font-semibold text-[#0C1B3A] tabular-nums mt-2">
            {analytics.averageAttendance !== null ? `${analytics.averageAttendance}%` : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {analytics.lowAttendanceCount} students below 75%
          </div>
        </div>

        <div className="bg-[#0C1B3A] text-white border border-[#132952] rounded-xl p-5 col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-blue-200">Avg Overall Score</div>
          <div className="font-mono text-3xl font-semibold text-white tabular-nums mt-2">
            {analytics.averageOverall !== null ? `${analytics.averageOverall}%` : '—'}
          </div>
          <div className="text-xs text-slate-300 mt-1">Weighted internal score</div>
        </div>
      </section>

      {/* SECTION-WISE REPORTS AREA */}
      <section
        id="section-wise-reports"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="p-6 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-[#1D4ED8]" />
              <h2 className="font-display text-lg font-bold text-[#0C1B3A]">
                Section-Wise Reports
              </h2>
            </div>
            <p className="text-xs text-slate-600 mt-1">
              Automatically detected sections from your imported datasets, matched strictly by Hall Ticket / Roll Number with zero cross-section mixing.
            </p>
          </div>

          {sectionData?.selectedSection && (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={sectionAiGenerating || sectionLoading}
                onClick={handleGenerateSectionAiSummary}
                className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-[#0C1B3A] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {sectionAiGenerating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8]" />
                )}
                {sectionAiGenerating ? 'Analyzing Section...' : 'Refresh Section AI Analysis'}
              </button>

              <button
                type="button"
                disabled={sectionPdfDownloading || sectionLoading}
                onClick={handleDownloadSectionPdf}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#0C1B3A] hover:bg-[#132952] disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {sectionPdfDownloading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {sectionPdfDownloading
                  ? 'Building Section PDF...'
                  : `Download ${sectionData.selectedSection.label} Consolidated PDF`}
              </button>
            </div>
          )}
        </div>

        <div className="p-6 space-y-6">
          {/* Missing / Conflicting Section Teacher Review Alert */}
          {sectionData && sectionData.sectionIssues.length > 0 && (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
              <div className="flex items-start gap-2.5 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-700" />
                <div>
                  <div className="font-semibold">
                    Section Verification Required ({sectionData.sectionIssues.length} student record
                    {sectionData.sectionIssues.length === 1 ? '' : 's'} flagged)
                  </div>
                  <p className="mt-0.5 text-amber-800">
                    Missing or conflicting section values across Descriptive, Assignment, and Attendance datasets are flagged for teacher review and never mixed across sections.
                  </p>
                </div>
              </div>
              <div className="max-h-32 overflow-y-auto bg-white/80 border border-amber-200 rounded-lg divide-y divide-amber-100 text-[11px] text-amber-950">
                {sectionData.sectionIssues.slice(0, 20).map((issue) => (
                  <div key={issue.hallTicketNo} className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{issue.hallTicketNo}</span>
                    <span className="text-amber-800">{issue.message}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {sectionError && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{sectionError}</span>
            </div>
          )}

          {/* Available Sections Selector (only actual sections present in data) */}
          {sectionData && sectionData.availableSections.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500 bg-slate-50 rounded-lg border border-slate-200">
              No section assignments detected in the imported datasets yet.
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-600 mr-1">
                  Available Sections:
                </span>
                {sectionData?.availableSections.map((sec) => {
                  const active = sectionData.selectedSection?.sectionKey === sec.sectionKey;
                  return (
                    <button
                      key={sec.sectionKey}
                      type="button"
                      onClick={() => handleSelectSection(sec.sectionKey)}
                      className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#0C1B3A] text-white border-[#0C1B3A]'
                          : 'bg-slate-50 text-[#0C1B3A] border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span>{sec.label}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[11px] ${
                          active ? 'bg-[#1B3B73] text-blue-100' : 'bg-white text-slate-600'
                        }`}
                      >
                        {sec.studentCount}
                      </span>
                      {(sec.flaggedCount ?? 0) > 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-amber-100 text-amber-900 font-mono text-[10px]"
                          title={`${sec.flaggedCount} flagged student(s) in ${sec.label}`}
                        >
                          <AlertTriangle className="w-2.5 h-2.5 text-amber-600" />
                          {sec.flaggedCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Semester Filter within Selected Section (keeps semester-wise marks separate) */}
              {sectionData?.selectedSection && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-slate-500 mr-1">Semester:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedSectionSemester('')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                      !selectedSectionSemester
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    All Semesters
                  </button>
                  {(
                    sectionData.availableSections.find(
                      (s) => s.sectionKey === sectionData.selectedSection?.sectionKey
                    )?.semesters ?? []
                  ).map((sem) => (
                    <button
                      key={sem}
                      type="button"
                      onClick={() => setSelectedSectionSemester(sem)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                        selectedSectionSemester === sem
                          ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      Semester {sem}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {sectionLoading && (
            <div className="p-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
              Loading selected section records...
            </div>
          )}

          {!sectionLoading && sectionData?.selectedSection && (
            <div className="space-y-6">
              {/* Selected Section KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">
                    {sectionData.selectedSection.label} Students
                  </div>
                  <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-1">
                    {sectionData.selectedSection.analytics.totalStudents}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {sectionData.selectedSection.analytics.validStudentCount ?? 0} Valid ·{' '}
                    {sectionData.selectedSection.analytics.incompleteCount} Incomplete ·{' '}
                    {sectionData.selectedSection.analytics.flaggedStudentCount ?? 0} Flagged
                  </div>
                </div>
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Descriptive Avg</div>
                  <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-1">
                    {sectionData.selectedSection.analytics.averageDescriptive !== null
                      ? `${sectionData.selectedSection.analytics.averageDescriptive}%`
                      : '—'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {sectionData.selectedSection.analytics.weakAcademicCount} below 60%
                  </div>
                </div>
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Assignment Avg</div>
                  <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-1">
                    {sectionData.selectedSection.analytics.averageAssignment !== null
                      ? `${sectionData.selectedSection.analytics.averageAssignment}%`
                      : '—'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Missing ("-") excluded</div>
                </div>
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Attendance Avg</div>
                  <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-1">
                    {sectionData.selectedSection.analytics.averageAttendance !== null
                      ? `${sectionData.selectedSection.analytics.averageAttendance}%`
                      : '—'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {sectionData.selectedSection.analytics.lowAttendanceCount} below 75%
                  </div>
                </div>
                <div className="p-4 bg-[#0C1B3A] text-white rounded-lg col-span-2 lg:col-span-1">
                  <div className="text-[11px] text-blue-200">Section Overall Avg</div>
                  <div className="font-mono text-2xl font-semibold tabular-nums mt-1">
                    {sectionData.selectedSection.analytics.averageOverall !== null
                      ? `${sectionData.selectedSection.analytics.averageOverall}%`
                      : '—'}
                  </div>
                  <div className="text-[11px] text-slate-300 mt-0.5">Strictly section-isolated</div>
                </div>
              </div>

              {/* Semester-Wise & Subject-Wise Breakdown (kept separate per semester) */}
              {sectionData.selectedSection.semesterSummaries.length > 0 && (
                <div className="space-y-4">
                  <h3 className="font-display text-sm font-semibold text-[#0C1B3A]">
                    Semester-Wise & Subject-Wise Averages ({sectionData.selectedSection.label})
                  </h3>
                  <div className="grid lg:grid-cols-1 gap-4">
                    {sectionData.selectedSection.semesterSummaries.map((semBlock) => (
                      <div
                        key={semBlock.semester}
                        className="border border-slate-200 rounded-lg overflow-hidden"
                      >
                        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#0C1B3A]">
                            Semester {semBlock.semester}
                          </span>
                          <span className="text-slate-500 font-mono">
                            {semBlock.analytics.subjectAverages.length} Subjects ·{' '}
                            {semBlock.analytics.totalStudents} Students
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-white border-b border-slate-100 text-slate-500">
                              <tr>
                                <th className="py-2 px-3">Code</th>
                                <th className="py-2 px-3">Subject</th>
                                <th className="py-2 px-3 text-right">Descriptive Avg</th>
                                <th className="py-2 px-3 text-right">Assignment Avg</th>
                                <th className="py-2 px-3 text-right">Attendance Avg</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {semBlock.analytics.subjectAverages.map((subj) => (
                                <tr key={subj.subjectCode} className="hover:bg-slate-50">
                                  <td className="py-2 px-3 font-mono text-slate-500">
                                    {subj.subjectCode}
                                  </td>
                                  <td className="py-2 px-3 font-medium text-[#0C1B3A]">
                                    {subj.subjectName}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                                    {subj.descriptiveAvg !== null
                                      ? `${subj.descriptiveAvg}% (n=${subj.descriptiveCount})`
                                      : '—'}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                                    {subj.assignmentAvg !== null
                                      ? `${subj.assignmentAvg}% (n=${subj.assignmentCount})`
                                      : '—'}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                                    {subj.attendanceAvg !== null
                                      ? `${subj.attendanceAvg}% (n=${subj.attendanceCount})`
                                      : '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Academic Performance Analysis & Recommendations for Selected Section */}
              <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                <h3 className="font-display text-sm font-semibold text-[#0C1B3A]">
                  {sectionData.selectedSection.label} — Academic Performance Analysis & Recommendations
                </h3>
                <p className="text-xs text-slate-700 leading-relaxed">
                  {sectionData.selectedSection.recommendations.executiveOverview}
                </p>
                <div className="grid md:grid-cols-3 gap-4 text-xs">
                  <div className="p-3 bg-white border border-slate-200 rounded-lg">
                    <div className="font-semibold text-[#0C1B3A] mb-1">Descriptive Analysis</div>
                    <p className="text-slate-600 leading-relaxed">
                      {sectionData.selectedSection.recommendations.descriptiveSummary}
                    </p>
                  </div>
                  <div className="p-3 bg-white border border-slate-200 rounded-lg">
                    <div className="font-semibold text-[#0C1B3A] mb-1">Assignment Analysis</div>
                    <p className="text-slate-600 leading-relaxed">
                      {sectionData.selectedSection.recommendations.assignmentSummary}
                    </p>
                  </div>
                  <div className="p-3 bg-white border border-slate-200 rounded-lg">
                    <div className="font-semibold text-[#0C1B3A] mb-1">Attendance Analysis</div>
                    <p className="text-slate-600 leading-relaxed">
                      {sectionData.selectedSection.recommendations.attendanceSummary}
                    </p>
                  </div>
                </div>
                {(sectionData.selectedSection.recommendations.facultyRecommendations.length > 0 ||
                  sectionData.selectedSection.recommendations.interventionPriorities.length > 0) && (
                  <div className="grid md:grid-cols-2 gap-4 text-xs">
                    {sectionData.selectedSection.recommendations.interventionPriorities.length > 0 && (
                      <div className="p-3 bg-white border border-slate-200 rounded-lg">
                        <div className="font-semibold text-amber-800 mb-1">
                          Intervention Priorities
                        </div>
                        <ul className="list-disc pl-4 space-y-1 text-slate-700">
                          {sectionData.selectedSection.recommendations.interventionPriorities.map(
                            (item, idx) => (
                              <li key={idx}>{item}</li>
                            )
                          )}
                        </ul>
                      </div>
                    )}
                    {sectionData.selectedSection.recommendations.facultyRecommendations.length > 0 && (
                      <div className="p-3 bg-white border border-slate-200 rounded-lg">
                        <div className="font-semibold text-[#0C1B3A] mb-1">
                          Faculty Recommendations
                        </div>
                        <ul className="list-disc pl-4 space-y-1 text-slate-700">
                          {sectionData.selectedSection.recommendations.facultyRecommendations.map(
                            (item, idx) => (
                              <li key={idx}>{item}</li>
                            )
                          )}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {studentReportBanner && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                    studentReportBanner.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  <span>{studentReportBanner.text}</span>
                </div>
              )}

              {/* Selected Section Student List + Individual Report Generation */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[#0C1B3A]">
                      {sectionData.selectedSection.label} Students ({filteredSectionStudents.length})
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Showing only students enrolled in {sectionData.selectedSection.label}. Generate individual student reports or open full semester/subject profiles.
                    </p>
                  </div>

                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={sectionSearch}
                      onChange={(e) => setSectionSearch(e.target.value)}
                      placeholder={`Search in ${sectionData.selectedSection.label}...`}
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-white border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2.5 px-3">Hall Ticket No</th>
                        <th className="py-2.5 px-3">Sem</th>
                        <th className="py-2.5 px-3 text-right">Descriptive</th>
                        <th className="py-2.5 px-3 text-right">Assignment</th>
                        <th className="py-2.5 px-3 text-right">Attendance</th>
                        <th className="py-2.5 px-3 text-right">Overall</th>
                        <th className="py-2.5 px-3">Category</th>
                        <th className="py-2.5 px-3 text-right">Individual Report</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(showAllSectionStudents
                        ? filteredSectionStudents
                        : filteredSectionStudents.slice(0, 15)
                      ).map((ev) => {
                        const isBusy = studentReportLoadingHt === ev.student.hallTicketNo;
                        const generatedId = generatedStudentReports[ev.student.hallTicketNo];
                        return (
                          <tr key={ev.student.hallTicketNo} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onOpenStudent(ev.student.hallTicketNo)}
                                  className="font-mono font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                                >
                                  {ev.student.hallTicketNo}
                                </button>
                                <ValidationWarningBadge evaluation={ev} />
                              </div>
                              {ev.student.fullName && (
                                <div className="text-[11px] text-slate-500">
                                  {ev.student.fullName}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-600">
                              {ev.student.semester || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {ev.descriptive.percentage !== null
                                ? `${ev.descriptive.obtained}/${ev.descriptive.max} (${ev.descriptive.percentage}%)`
                                : 'Missing'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {ev.assignment.percentage !== null
                                ? `${ev.assignment.obtained}/${ev.assignment.max} (${ev.assignment.percentage}%)`
                                : 'Missing'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {ev.attendance.percentage !== null ? (
                                <span
                                  className={
                                    ev.attendance.percentage < 75
                                      ? 'text-red-700 font-semibold'
                                      : 'text-slate-800'
                                  }
                                >
                                  {ev.attendance.withBracketAttended}/{ev.attendance.totalClasses} (
                                  {ev.attendance.percentage}%)
                                </span>
                              ) : (
                                'Missing'
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#0C1B3A] tabular-nums">
                              {ev.overallScore !== null ? `${ev.overallScore.toFixed(2)}%` : '—'}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className={categoryTextClass(ev.category)}>{ev.category}</span>
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleGenerateStudentInSection(ev.student.hallTicketNo, false)
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 text-[#0C1B3A] font-semibold rounded-md cursor-pointer"
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <FileText className="w-3 h-3" />
                                )}
                                {generatedId ? 'Refresh' : 'Generate'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleGenerateStudentInSection(ev.student.hallTicketNo, true)
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white font-semibold rounded-md cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                PDF
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {filteredSectionStudents.length > 15 && (
                  <div className="p-3 border-t border-slate-100 text-center bg-slate-50/60">
                    <button
                      type="button"
                      onClick={() => setShowAllSectionStudents((v) => !v)}
                      className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {showAllSectionStudents
                        ? 'Show first 15 students'
                        : `Show all ${filteredSectionStudents.length} ${sectionData.selectedSection.label} students`}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Charts Grid */}
      <section className="grid lg:grid-cols-2 gap-6">
        {/* Overall + Component Distribution */}
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-baseline justify-between mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
                Performance Score Distribution
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Student count across Descriptive, Assignment, Attendance, and Overall bands
              </p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={distributionData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="band" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis tick={{ fontSize: 12, fill: '#475569' }} allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="overall" name="Overall" fill="#0C1B3A" radius={[3, 3, 0, 0]} />
                <Bar dataKey="descriptive" name="Descriptive" fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                <Bar dataKey="attendance" name="Attendance" fill="#64748B" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Subject-wise Average Marks */}
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-baseline justify-between mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
                Subject-Wise Class Averages (%)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Comparing normalized percentages across Descriptive, Assignment, and Attendance
              </p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={subjectChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="subject" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#475569' }} />
                <Tooltip formatter={(val) => `${val ?? 0}%`} />
                <Bar dataKey="descriptive" name="Descriptive %" fill="#0C1B3A" radius={[3, 3, 0, 0]} />
                <Bar dataKey="assignment" name="Assignment %" fill="#2563EB" radius={[3, 3, 0, 0]} />
                <Bar dataKey="attendance" name="Attendance %" fill="#94A3B8" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Top 10 Student Comparison */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 lg:col-span-2">
          <div className="flex items-baseline justify-between mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
                Top 10 Student Comparison (Overall Weighted Score)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Click any row in the performance ledger below to inspect an individual student profile
              </p>
            </div>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topComparisonData} margin={{ top: 8, right: 16, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="fullId" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#475569' }} />
                <Tooltip formatter={(val) => `${val ?? 0}%`} />
                <Bar dataKey="overall" name="Overall Score %" radius={[4, 4, 0, 0]}>
                  {topComparisonData.map((entry, idx) => (
                    <Cell key={entry.fullId} fill={idx < 3 ? '#0C1B3A' : '#1D4ED8'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Search, Filters & Student Performance Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#0C1B3A]">
                Student Performance Ledger
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Showing {filteredRows.length} of {evaluations.length} students · Click any student to open their detailed profile
              </p>
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Hall Ticket No or name..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          {/* Filter Selects */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="">All Departments</option>
              {filterOptions.departments.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>

            <select
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="">All Years</option>
              {filterOptions.years.map((y) => (
                <option key={y} value={y}>Year {y}</option>
              ))}
            </select>

            <select
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="">All Semesters</option>
              {filterOptions.semesters.map((s) => (
                <option key={s} value={s}>Semester {s}</option>
              ))}
            </select>

            <select
              value={section}
              onChange={(e) => setSection(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="">All Sections</option>
              {filterOptions.sections.map((s) => (
                <option key={s} value={s}>{formatSectionDisplay(s)}</option>
              ))}
            </select>

            <select
              value={subjectCode}
              onChange={(e) => setSubjectCode(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="">All Subjects</option>
              {filterOptions.subjects.map((s) => (
                <option key={s.subjectCode} value={s.subjectCode}>
                  {s.subjectName} ({s.subjectCode})
                </option>
              ))}
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="">All Categories</option>
              <option value="Outstanding">Outstanding (90-100)</option>
              <option value="Excellent">Excellent (80-89.99)</option>
              <option value="Good">Good (70-79.99)</option>
              <option value="Satisfactory">Satisfactory (60-69.99)</option>
              <option value="Needs Improvement">Needs Improvement (50-59.99)</option>
              <option value="Requires Attention">Requires Attention (&lt;50)</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('hallTicketNo')}
                    className="inline-flex items-center gap-1 hover:text-[#0C1B3A] cursor-pointer"
                  >
                    Hall Ticket Number
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('descriptive')}
                    className="inline-flex items-center gap-1 hover:text-[#0C1B3A] cursor-pointer"
                  >
                    Descriptive %
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('assignment')}
                    className="inline-flex items-center gap-1 hover:text-[#0C1B3A] cursor-pointer"
                  >
                    Assignment %
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('attendance')}
                    className="inline-flex items-center gap-1 hover:text-[#0C1B3A] cursor-pointer"
                  >
                    Attendance %
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </button>
                </th>
                <th className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('overall')}
                    className="inline-flex items-center gap-1 hover:text-[#0C1B3A] cursor-pointer"
                  >
                    Overall Score
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </button>
                </th>
                <th className="py-3 px-4">Category & Flags</th>
                <th className="py-3 px-4 w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.map((ev) => (
                <tr
                  key={ev.student.hallTicketNo}
                  onClick={() => onOpenStudent(ev.student.hallTicketNo)}
                  className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                >
                  <td className="py-3 px-4">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-[#0C1B3A] tabular-nums">
                        {ev.student.hallTicketNo}
                      </span>
                      <ValidationWarningBadge evaluation={ev} />
                    </div>
                    {ev.student.fullName && (
                      <div className="text-xs text-slate-500">{ev.student.fullName}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {ev.descriptive.percentage !== null ? (
                      <div>
                        <span className="font-medium text-slate-900">{ev.descriptive.percentage.toFixed(2)}%</span>
                        <span className="block text-[11px] text-slate-500">
                          {ev.descriptive.obtained}/{ev.descriptive.max}
                        </span>
                      </div>
                    ) : (
                      <span className="text-slate-400">Missing</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {ev.assignment.percentage !== null ? (
                      <div>
                        <span className="font-medium text-slate-900">{ev.assignment.percentage.toFixed(2)}%</span>
                        <span className="block text-[11px] text-slate-500">
                          {ev.assignment.obtained}/{ev.assignment.max}
                        </span>
                      </div>
                    ) : (
                      <span className="text-slate-400">Missing</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {ev.attendance.percentage !== null ? (
                      <div>
                        <span
                          className={
                            ev.attendance.percentage < 75
                              ? 'font-semibold text-red-700'
                              : 'font-medium text-slate-900'
                          }
                        >
                          {ev.attendance.percentage.toFixed(2)}%
                        </span>
                        <span className="block text-[11px] text-slate-500">
                          {ev.attendance.withBracketAttended}/{ev.attendance.totalClasses}
                        </span>
                      </div>
                    ) : (
                      <span className="text-slate-400">Missing</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-semibold text-[#0C1B3A] tabular-nums">
                    {ev.overallScore !== null ? `${ev.overallScore.toFixed(2)}%` : '—'}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div className={categoryTextClass(ev.category)}>{ev.category}</div>
                    <div className="text-slate-500 mt-0.5">
                      {[
                        ev.validationStatus || (ev.isIncomplete ? 'Incomplete' : 'Valid'),
                        ev.descriptive.absentSubjects.length > 0 ? 'Absent Exam' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right text-slate-400">
                    <ChevronRight className="w-4 h-4 inline" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
