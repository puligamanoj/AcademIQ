import {
  AlertTriangle,
  ArrowUpDown,
  ChevronRight,
  FileSpreadsheet,
  RefreshCw,
  Search,
  Upload,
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
import { api } from '../lib/api.ts';
import type {
  ClassAnalyticsSummary,
  PerformanceCategory,
  StudentPerformanceEvaluation,
} from '../types/academic.ts';
import type { AppPage } from '../components/WorkspaceShell.tsx';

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
                <option key={s} value={s}>Section {s}</option>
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
                    <div className="font-mono font-semibold text-[#0C1B3A] tabular-nums">
                      {ev.student.hallTicketNo}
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
                        ev.isIncomplete ? 'Incomplete' : null,
                        ev.descriptive.absentSubjects.length > 0 ? 'Absent Exam' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Verified'}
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
