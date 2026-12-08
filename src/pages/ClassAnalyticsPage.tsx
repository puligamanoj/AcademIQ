import { AlertTriangle, Clock, Loader2, RefreshCw, Search, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ValidationWarningBadge } from '../components/ValidationWarningBadge.tsx';
import { api } from '../lib/api.ts';
import type {
  AppSettings,
  ClassAnalyticsSummary,
  PerformanceReportRecord,
  StudentPerformanceEvaluation,
} from '../types/academic.ts';
import { ClassReportViewer } from './AIReportsPages.tsx';
import { categoryTextClass } from './TeacherDashboardPage.tsx';

export function ClassAnalyticsPage({
  onOpenStudent,
}: {
  onOpenStudent?: (hallTicketNo: string) => void;
}) {
  const [analytics, setAnalytics] = useState<ClassAnalyticsSummary | null>(null);
  const [evaluations, setEvaluations] = useState<StudentPerformanceEvaluation[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [showAllStudents, setShowAllStudents] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [classReport, setClassReport] = useState<PerformanceReportRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingReport, setLoadingReport] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastClassMeta, setLastClassMeta] = useState<{
    cached: boolean;
    generationTimeMs: number;
    reportId: string;
  } | null>(null);

  const loadAnalytics = useCallback((bypassCache = false) => {
    setLoading(true);
    setAnalyticsError(null);
    api
      .getClassAnalytics({ bypassCache })
      .then((perfRes) => {
        setAnalytics(perfRes.analytics);
        setEvaluations(perfRes.evaluations ?? []);
        setSettings(perfRes.settings);
      })
      .catch((err) =>
        setAnalyticsError(err instanceof Error ? err.message : 'Failed to load class analytics.')
      )
      .finally(() => setLoading(false));
  }, []);

  const loadLatestClassReport = useCallback(() => {
    setLoadingReport(true);
    api
      .listReports({ reportType: 'class', limit: 1 })
      .then((repRes) => {
        setClassReport(repRes.reports[0] ?? null);
      })
      .catch(() => {
        // Report history is independent of analytics KPIs
      })
      .finally(() => setLoadingReport(false));
  }, []);

  useEffect(() => {
    loadAnalytics(false);
    loadLatestClassReport();
  }, [loadAnalytics, loadLatestClassReport]);

  // If a class report is finishing AI enrichment in the background, poll until complete
  useEffect(() => {
    if (!classReport || classReport.aiStatus !== 'pending') return;
    let cancelled = false;
    let attempts = 0;
    const timer = window.setInterval(async () => {
      if (cancelled) return;
      attempts += 1;
      try {
        const res = await api.getReport(classReport.id);
        if (cancelled) return;
        if (res.report.aiStatus !== 'pending') {
          setClassReport(res.report);
          window.clearInterval(timer);
        }
      } catch {
        // Ignore transient poll errors
      }
      if (attempts >= 12) window.clearInterval(timer);
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [classReport?.id, classReport?.aiStatus]);

  const handleGenerateClassAI = async (forceRegenerate = false) => {
    setGenerating(true);
    setError(null);
    try {
      const res = await api.generateClassReport({ forceRegenerate });
      setClassReport(res.report);
      if (typeof res.generationTimeMs === 'number') {
        setLastClassMeta({
          cached: Boolean(res.cached),
          generationTimeMs: res.generationTimeMs,
          reportId: res.report.id,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate class AI summary.');
    } finally {
      setGenerating(false);
    }
  };

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return evaluations;
    return evaluations.filter(
      (ev) =>
        ev.student.hallTicketNo.toLowerCase().includes(q) ||
        (ev.student.fullName || '').toLowerCase().includes(q) ||
        (ev.student.section || '').toLowerCase().includes(q) ||
        (ev.validationStatus || '').toLowerCase().includes(q)
    );
  }, [evaluations, studentSearch]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-14 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (analyticsError) {
    return (
      <div className="p-5 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{analyticsError}</span>
        </div>
        <button
          type="button"
          onClick={() => loadAnalytics(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white hover:bg-red-100 border border-red-300 text-red-900 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }

  if (!analytics || analytics.totalStudents === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
        Import academic datasets to unlock cohort-level analytics and class AI summaries.
      </div>
    );
  }

  const categoryChartData = Object.entries(analytics.categoryBreakdown)
    .filter(([, count]) => count > 0)
    .map(([category, count]) => ({ category, count }));

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0C1B3A]">
            Class-Wise Performance Analytics
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Aggregated cohort metrics across {analytics.totalStudents} students. Class-level briefings protect individual student privacy.
          </p>
        </div>

        <button
          type="button"
          disabled={generating}
          onClick={() => handleGenerateClassAI(false)}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#0C1B3A] hover:bg-[#132952] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {generating ? 'Generating Class AI Briefing...' : 'Generate Class-Level AI Summary'}
        </button>
      </div>

      {lastClassMeta && classReport?.id === lastClassMeta.reportId && !generating && (
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
            {lastClassMeta.cached ? (
              <span>
                Loaded previously generated class summary from{' '}
                <strong>{new Date(classReport.generatedAt).toLocaleString()}</strong> (underlying cohort data is unchanged).
              </span>
            ) : (
              <span>
                Class AI summary generated in{' '}
                <strong className="font-mono">{(lastClassMeta.generationTimeMs / 1000).toFixed(2)}s</strong>.
              </span>
            )}
          </div>
          {lastClassMeta.cached && (
            <button
              type="button"
              disabled={generating}
              onClick={() => handleGenerateClassAI(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-[#0C1B3A] text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Generate Fresh Summary
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            disabled={generating}
            onClick={() => handleGenerateClassAI(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white hover:bg-red-100 disabled:opacity-50 border border-red-300 text-red-900 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
            Retry
          </button>
        </div>
      )}

      {/* Cohort KPI Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Class Avg Descriptive</div>
          <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-1.5">
            {analytics.averageDescriptive !== null ? `${analytics.averageDescriptive}%` : '—'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Class Avg Assignment</div>
          <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-1.5">
            {analytics.averageAssignment !== null ? `${analytics.averageAssignment}%` : '—'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">Class Avg Attendance</div>
          <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-1.5">
            {analytics.averageAttendance !== null ? `${analytics.averageAttendance}%` : '—'}
          </div>
          <div className="text-xs text-red-700 mt-1">
            {analytics.lowAttendanceCount} students below 75%
          </div>
        </div>
        <div className="bg-[#0C1B3A] text-white border border-[#132952] rounded-xl p-5">
          <div className="text-xs text-blue-200">Class Avg Overall</div>
          <div className="font-mono text-2xl font-semibold tabular-nums mt-1.5">
            {analytics.averageOverall !== null ? `${analytics.averageOverall}%` : '—'}
          </div>
          <div className="text-xs text-slate-300 mt-1">
            {analytics.outstandingCount} Outstanding · {analytics.requiresAttentionCount} Risk
          </div>
        </div>
      </section>

      {/* Category Distribution & Common Weak Subjects */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="font-display text-base font-semibold text-[#0C1B3A] mb-4">
            Internal Evaluation Category Distribution
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryChartData} layout="vertical" margin={{ top: 4, right: 16, left: 24, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis type="category" dataKey="category" width={120} tick={{ fontSize: 11, fill: '#0C1B3A' }} />
                <Tooltip />
                <Bar dataKey="count" name="Students" fill="#1D4ED8" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
              Subject-Wise Class Performance Matrix
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Common weak subjects (Descriptive &lt; 70% or Attendance &lt; 75%) highlighted for faculty review
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Subject</th>
                  <th className="py-2.5 px-3 text-right">Descriptive Avg</th>
                  <th className="py-2.5 px-3 text-right">Assignment Avg</th>
                  <th className="py-2.5 px-3 text-right">Attendance Avg</th>
                  <th className="py-2.5 px-3 text-right">With Addl. Att.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {analytics.subjectAverages.map((s) => {
                  const weakDesc = s.descriptiveAvg !== null && s.descriptiveAvg < 70;
                  const weakAtt = s.attendanceAvg !== null && s.attendanceAvg < 75;
                  return (
                    <tr key={s.subjectCode} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-[#0C1B3A]">{s.subjectName}</div>
                        <div className="font-mono text-[10px] text-slate-400">{s.subjectCode}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {s.descriptiveAvg !== null ? (
                          <span className={weakDesc ? 'text-red-700 font-semibold' : 'text-slate-900'}>
                            {s.descriptiveAvg}% <span className="text-slate-400">(n={s.descriptiveCount})</span>
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {s.assignmentAvg !== null ? (
                          <span>
                            {s.assignmentAvg}% <span className="text-slate-400">(n={s.assignmentCount})</span>
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {s.attendanceAvg !== null ? (
                          <span className={weakAtt ? 'text-red-700 font-semibold' : 'text-slate-900'}>
                            {s.attendanceAvg}% <span className="text-slate-400">(n={s.attendanceCount})</span>
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {s.bracketedCount}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Student Analytics & Validation Table */}
      {evaluations.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
                Student Analytics Table ({filteredStudents.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Unique active students ({analytics.totalStudents}) · {analytics.validStudentCount ?? 0} Valid · {analytics.incompleteCount} Incomplete · {analytics.flaggedStudentCount ?? 0} Flagged
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Search Hall Ticket, section, status..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Hall Ticket No</th>
                  <th className="py-2.5 px-3">Section</th>
                  <th className="py-2.5 px-3 text-right">Descriptive %</th>
                  <th className="py-2.5 px-3 text-right">Assignment %</th>
                  <th className="py-2.5 px-3 text-right">Attendance %</th>
                  <th className="py-2.5 px-3 text-right">Overall</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-4">Validation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(showAllStudents ? filteredStudents : filteredStudents.slice(0, 20)).map((ev) => (
                  <tr
                    key={ev.student.hallTicketNo}
                    onClick={() => onOpenStudent?.(ev.student.hallTicketNo)}
                    className={`hover:bg-slate-50 ${onOpenStudent ? 'cursor-pointer' : ''}`}
                  >
                    <td className="py-2.5 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-[#0C1B3A]">
                          {ev.student.hallTicketNo}
                        </span>
                        <ValidationWarningBadge evaluation={ev} />
                      </div>
                      {ev.student.fullName && (
                        <div className="text-[11px] text-slate-500">{ev.student.fullName}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">
                      {ev.student.section || 'Missing'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {ev.descriptive.percentage !== null ? `${ev.descriptive.percentage}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {ev.assignment.percentage !== null ? `${ev.assignment.percentage}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {ev.attendance.percentage !== null ? `${ev.attendance.percentage}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#0C1B3A] tabular-nums">
                      {ev.overallScore !== null ? `${ev.overallScore}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={categoryTextClass(ev.category)}>{ev.category}</span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {ev.validationStatus ?? (ev.isIncomplete ? 'Incomplete' : 'Valid')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredStudents.length > 20 && (
            <div className="p-3 border-t border-slate-100 text-center bg-slate-50/60">
              <button
                type="button"
                onClick={() => setShowAllStudents((v) => !v)}
                className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
              >
                {showAllStudents ? 'Show first 20 students' : `Show all ${filteredStudents.length} students`}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Class-Level AI Summary */}
      {loadingReport ? (
        <div className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : (
        classReport && (
          <ClassReportViewer report={classReport} settings={settings || undefined} />
        )
      )}
    </div>
  );
}
