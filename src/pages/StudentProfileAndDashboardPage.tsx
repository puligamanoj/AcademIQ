import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, triggerBrowserBlobDownload } from '../lib/api.ts';
import type {
  AppSettings,
  PerformanceReportRecord,
  StudentAIReportContent,
  StudentPerformanceEvaluation,
} from '../types/academic.ts';
import { categoryTextClass } from './TeacherDashboardPage.tsx';

interface StudentProfileAndDashboardPageProps {
  hallTicketNo: string;
  viewerRole: 'teacher' | 'student';
  onBack?: () => void;
}

export function StudentProfileAndDashboardPage({
  hallTicketNo,
  viewerRole,
  onBack,
}: StudentProfileAndDashboardPageProps) {
  const [evaluation, setEvaluation] = useState<StudentPerformanceEvaluation | null>(null);
  const [reports, setReports] = useState<PerformanceReportRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [lastGenerationMeta, setLastGenerationMeta] = useState<{
    cached: boolean;
    generationTimeMs: number;
    reportId: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);

  const pendingReportIdRef = useRef<string | null>(null);

  const loadData = () => {
    setLoading(true);
    setError(null);
    api
      .getStudentPerformance(hallTicketNo)
      .then((res) => {
        setEvaluation(res.evaluation);
        setReports(res.reports);
        setSettings(res.settings);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Failed to load student profile.')
      )
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    setReportError(null);
    setLastGenerationMeta(null);
    loadData();
  }, [hallTicketNo]);

  useEffect(() => {
    if (!generating) {
      setElapsedMs(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - start);
    }, 100);
    return () => window.clearInterval(timer);
  }, [generating]);

  const latestReportForPoll = reports[0] ?? null;

  // If a fast student report was returned immediately while Gemini finishes in background,
  // poll the saved report until AI insights land so the page updates without blocking the user.
  useEffect(() => {
    if (!latestReportForPoll || latestReportForPoll.aiStatus !== 'pending') {
      pendingReportIdRef.current = null;
      return;
    }
    const reportId = latestReportForPoll.id;
    pendingReportIdRef.current = reportId;
    let attempts = 0;
    let cancelled = false;

    const timer = window.setInterval(async () => {
      if (cancelled || pendingReportIdRef.current !== reportId) return;
      attempts += 1;
      try {
        const res = await api.getReport(reportId);
        if (cancelled) return;
        if (res.report.aiStatus !== 'pending') {
          setReports((prev) => prev.map((r) => (r.id === res.report.id ? res.report : r)));
          window.clearInterval(timer);
          console.info('[StudentDashboardTiming]', {
            event: 'background_ai_enrichment_finished',
            reportId: res.report.id,
            aiStatus: res.report.aiStatus,
          });
        }
      } catch {
        // Ignore transient poll errors; stop after max attempts
      }
      if (attempts >= 12) {
        window.clearInterval(timer);
      }
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [viewerRole, latestReportForPoll?.id, latestReportForPoll?.aiStatus]);

  const handleGenerateReport = async (forceRegenerate = false) => {
    setGenerating(true);
    setReportError(null);
    const apiStartedAt = performance.now();
    try {
      const res =
        viewerRole === 'student'
          ? await api.generateMyReport(forceRegenerate)
          : await api.generateStudentReport(hallTicketNo, forceRegenerate);

      const apiResponseMs = Math.round(performance.now() - apiStartedAt);
      const renderStartAt = performance.now();

      setReports((prev) => {
        const withoutDup = prev.filter((r) => r.id !== res.report.id);
        return [res.report, ...withoutDup];
      });
      setLastGenerationMeta({
        cached: res.cached,
        generationTimeMs: res.generationTimeMs,
        reportId: res.report.id,
      });

      if (viewerRole === 'student') {
        window.requestAnimationFrame(() => {
          const displayTimeMs = Math.round(performance.now() - renderStartAt);
          const endToEndDisplayMs = Math.round(performance.now() - apiStartedAt);
          console.info('[StudentDashboardTiming]', {
            event: 'student_report_generated',
            reportId: res.report.id,
            cached: res.cached,
            aiStatus: res.report.aiStatus || 'complete',
            apiResponseTimeMs: apiResponseMs,
            serverGenerationTimeMs: res.generationTimeMs,
            reportDisplayTimeMs: displayTimeMs,
            endToEndDisplayTimeMs: endToEndDisplayMs,
          });
        });
      }
    } catch (err) {
      setReportError(
        err instanceof Error
          ? err.message
          : 'Unable to generate AI report right now. Please try again.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadPdf = async (reportId: string) => {
    setDownloadingPdf(true);
    setReportError(null);
    try {
      const pdfRes = await api.downloadStudentReportPdfFile(reportId);
      triggerBrowserBlobDownload(pdfRes.blob, pdfRes.fileName);
      console.info('[StudentDashboardTiming]', {
        event: 'student_pdf_downloaded',
        viewerRole,
        reportId,
        cacheHit: pdfRes.cacheHit,
        pdfPreparationTimeMs: pdfRes.prepTimeMs,
        pdfDownloadResponseTimeMs: pdfRes.clientResponseMs,
        serverTotalTimeMs: pdfRes.serverTotalMs,
      });
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : 'Unable to download PDF report right now.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error && !evaluation) {
    return (
      <div className="p-5 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
        {error}
      </div>
    );
  }

  if (!evaluation) return null;

  const latestReport = reports[0] ?? null;
  const aiContent = latestReport
    ? (latestReport.aiContent as StudentAIReportContent)
    : null;

  const chartData = evaluation.subjects.map((s) => ({
    subject: s.subjectName,
    descriptive: s.descriptive?.percentage ?? 0,
    assignment: s.assignment?.percentage ?? 0,
    attendance: s.attendance?.percentage ?? 0,
  }));

  return (
    <div className="space-y-8">
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          {viewerRole === 'teacher' && onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0C1B3A] mb-2 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Student Ledger
            </button>
          )}
          <h1 className="font-display text-2xl font-bold text-[#0C1B3A] flex flex-wrap items-baseline gap-3">
            <span className="font-mono">{evaluation.student.hallTicketNo}</span>
            {evaluation.student.fullName && (
              <span className="text-lg font-medium text-slate-600">
                · {evaluation.student.fullName}
              </span>
            )}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {evaluation.student.programme} · {evaluation.student.department} · Year{' '}
            {evaluation.student.year} · Semester {evaluation.student.semester} · Section{' '}
            {evaluation.student.section}
            {evaluation.student.email ? ` · ${evaluation.student.email}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {latestReport && (
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={() => handleDownloadPdf(latestReport.id)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-[#0C1B3A] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingPdf
                ? 'Preparing PDF...'
                : viewerRole === 'student'
                ? 'Download My Performance Report (PDF)'
                : 'Download PDF Report'}
            </button>
          )}
          <button
            type="button"
            disabled={generating}
            onClick={() => handleGenerateReport(false)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#0C1B3A] hover:bg-[#132952] disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {generating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {generating
              ? `Generating Report (${(elapsedMs / 1000).toFixed(1)}s)...`
              : viewerRole === 'student'
              ? 'Generate My AI Performance Report'
              : latestReport
              ? 'Regenerate AI Report'
              : 'Generate AI Report'}
          </button>
        </div>
      </div>

      {/* Live Generation Progress Indicator */}
      {generating && (
        <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl text-xs text-[#0C1B3A] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Loader2 className="w-4 h-4 text-[#1D4ED8] animate-spin shrink-0" />
            <span>
              {elapsedMs >= 5000
                ? `Still generating your personalized report (${(elapsedMs / 1000).toFixed(1)}s elapsed)... Processing verified academic metrics with Gemini AI; response time depends on network and API load.`
                : `Generating your personalized AI performance report from verified marks and attendance...`}
            </span>
          </div>
          <span className="font-mono font-semibold tabular-nums whitespace-nowrap">
            {(elapsedMs / 1000).toFixed(1)}s
          </span>
        </div>
      )}

      {reportError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{reportError}</span>
          </div>
          <button
            type="button"
            disabled={generating}
            onClick={() => handleGenerateReport(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white hover:bg-red-100 disabled:opacity-50 border border-red-300 text-red-900 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
            Retry
          </button>
        </div>
      )}

      {/* Completeness Notice (only when a dataset component is genuinely missing) */}
      {evaluation.isIncomplete && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-1.5">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>
              <strong>Incomplete Evaluation:</strong> Missing{' '}
              {evaluation.missingComponents.join(', ')}. Overall score is computed by renormalizing available component weights ({evaluation.effectiveWeights.descriptive}% / {evaluation.effectiveWeights.assignment}% / {evaluation.effectiveWeights.attendance}%).
            </span>
          </div>
        </div>
      )}

      {/* 4 Component Summary Metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">
            Descriptive ({evaluation.effectiveWeights.descriptive}% eff. weight)
          </div>
          <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-2">
            {evaluation.descriptive.percentage !== null
              ? `${evaluation.descriptive.percentage}%`
              : 'Unavailable'}
          </div>
          <div className="text-xs text-slate-500 font-mono mt-1 tabular-nums">
            {evaluation.descriptive.available
              ? `${evaluation.descriptive.obtained} / ${evaluation.descriptive.max} marks`
              : 'No records'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">
            Assignments ({evaluation.effectiveWeights.assignment}% eff. weight)
          </div>
          <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-2">
            {evaluation.assignment.percentage !== null
              ? `${evaluation.assignment.percentage}%`
              : 'Unavailable'}
          </div>
          <div className="text-xs text-slate-500 font-mono mt-1 tabular-nums">
            {evaluation.assignment.available
              ? `${evaluation.assignment.obtained} / ${evaluation.assignment.max} marks`
              : 'No records'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500">
            Attendance ({evaluation.effectiveWeights.attendance}% eff. weight)
          </div>
          <div
            className={`font-mono text-2xl font-semibold tabular-nums mt-2 ${
              evaluation.attendance.percentage !== null && evaluation.attendance.percentage < 75
                ? 'text-red-700'
                : 'text-[#0C1B3A]'
            }`}
          >
            {evaluation.attendance.percentage !== null
              ? `${evaluation.attendance.percentage}%`
              : 'Unavailable'}
          </div>
          <div className="text-xs text-slate-500 font-mono mt-1 tabular-nums">
            {evaluation.attendance.available
              ? `${evaluation.attendance.withBracketAttended} / ${evaluation.attendance.totalClasses} classes${
                  evaluation.attendance.withBracketAttended - evaluation.attendance.baseAttended > 0
                    ? ` (${evaluation.attendance.baseAttended} + ${
                        evaluation.attendance.withBracketAttended - evaluation.attendance.baseAttended
                      })`
                    : ''
                }`
              : 'No records'}
          </div>
        </div>

        <div className="bg-[#0C1B3A] text-white border border-[#132952] rounded-xl p-5">
          <div className="text-xs text-blue-200">Overall Performance Score</div>
          <div className="font-mono text-2xl font-semibold tabular-nums mt-2">
            {evaluation.overallScore !== null ? `${evaluation.overallScore}%` : 'N/A'}
          </div>
          <div className="text-xs text-blue-200 mt-1">
            Internal Category: <strong className="text-white">{evaluation.category}</strong>
          </div>
        </div>
      </section>

      {/* Subject-Wise Chart & Table */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
            Subject-Wise Percentage Profile
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Comparing normalized percentages across matching subjects
          </p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="subject" tick={{ fontSize: 11, fill: '#475569' }} angle={-25} textAnchor="end" />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip formatter={(v) => `${v ?? 0}%`} />
                <Bar dataKey="descriptive" name="Descriptive %" fill="#0C1B3A" radius={[2, 2, 0, 0]} />
                <Bar dataKey="assignment" name="Assignment %" fill="#1D4ED8" radius={[2, 2, 0, 0]} />
                <Bar dataKey="attendance" name="Attendance %" fill="#94A3B8" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
              Combined Subject-Wise Breakdown
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Missing cells ("-") are preserved as missing; bracketed values are counted as additional attended classes
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Subject</th>
                  <th className="py-2.5 px-3 text-right">Descriptive</th>
                  <th className="py-2.5 px-3 text-right">Assignment</th>
                  <th className="py-2.5 px-3 text-right">Attendance</th>
                  <th className="py-2.5 px-3">Evaluation Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {evaluation.subjects.map((s) => (
                  <tr key={s.subjectCode} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-[#0C1B3A]">{s.subjectName}</div>
                      <div className="font-mono text-[10px] text-slate-400">{s.subjectCode}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {s.descriptive ? (
                        s.descriptive.status === 'absent' ? (
                          <span className="text-red-700 font-semibold">Absent (A)</span>
                        ) : (
                          <div>
                            <span>{s.descriptive.obtained}/{s.descriptive.max}</span>
                            <span className="block text-[10px] text-slate-500">
                              {s.descriptive.percentage}%
                            </span>
                          </div>
                        )
                      ) : (
                        <span className="text-slate-400">Missing</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {s.assignment ? (
                        <div>
                          <span>{s.assignment.obtained}/{s.assignment.max}</span>
                          <span className="block text-[10px] text-slate-500">
                            {s.assignment.percentage}%
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">Missing</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {s.attendance ? (
                        <div>
                          <span className="text-slate-900">
                            {s.attendance.rawValue}
                          </span>
                          <span
                            className={`block text-[10px] ${
                              (s.attendance.percentage ?? 100) < 75 ? 'text-red-700 font-semibold' : 'text-slate-500'
                            }`}
                          >
                            {s.attendance.percentage}%
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">Missing</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {s.flags.length > 0 ? s.flags.join(' · ') : 'Nominal'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Automated Analytical Indicators (Backend Derived) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="font-display text-base font-semibold text-[#0C1B3A] mb-4">
          Verified Analytical Indicators
        </h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6 text-xs">
          <div>
            <div className="font-semibold text-emerald-700 mb-1.5">Strong Subjects (&ge;80%)</div>
            <p className="text-slate-700 leading-relaxed">
              {evaluation.insights.strongSubjects.length > 0
                ? evaluation.insights.strongSubjects.join(', ')
                : 'None recorded'}
            </p>
          </div>
          <div>
            <div className="font-semibold text-red-700 mb-1.5">Subjects Needing Attention (&lt;60%)</div>
            <p className="text-slate-700 leading-relaxed">
              {evaluation.insights.weakSubjects.length > 0
                ? evaluation.insights.weakSubjects.join(', ')
                : 'None recorded'}
            </p>
          </div>
          <div>
            <div className="font-semibold text-amber-700 mb-1.5">Low Attendance (&lt;75%)</div>
            <p className="text-slate-700 leading-relaxed">
              {evaluation.insights.lowAttendanceSubjects.length > 0
                ? evaluation.insights.lowAttendanceSubjects.join(', ')
                : 'All subjects at or above 75%'}
            </p>
          </div>
          <div>
            <div className="font-semibold text-[#0C1B3A] mb-1.5">Descriptive vs Assignment Gaps</div>
            <p className="text-slate-700 leading-relaxed">
              {evaluation.insights.descriptiveVsAssignmentGaps.length > 0
                ? evaluation.insights.descriptiveVsAssignmentGaps
                    .map((g) => `${g.subject}: Assign ${g.assignmentPct}% vs Desc ${g.descriptivePct}%`)
                    .join('; ')
                : 'No significant gaps detected'}
            </p>
          </div>
        </div>
      </section>

      {/* AI Generated Report & Weekly Study Plan */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#0C1B3A]">
              Personalized AI Performance Report & Recommendations
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              {latestReport ? (
                <>
                  <span>
                    {lastGenerationMeta?.reportId === latestReport.id && lastGenerationMeta.cached
                      ? `Previously generated on ${new Date(latestReport.generatedAt).toLocaleString()} (loaded from verified cache — underlying records unchanged)`
                      : `Generated ${new Date(latestReport.generatedAt).toLocaleString()}`}
                  </span>
                  {typeof latestReport.generationTimeMs === 'number' && (
                    <span className="inline-flex items-center gap-1 font-mono text-slate-600 tabular-nums">
                      · <Clock className="w-3 h-3" />
                      {(latestReport.generationTimeMs / 1000).toFixed(2)}s
                    </span>
                  )}
                  <span>· Category: {evaluation.category}</span>
                </>
              ) : (
                'No AI report generated yet for this student.'
              )}
            </p>
          </div>
          {latestReport && (
            <div className="flex flex-wrap items-center gap-3">
              {lastGenerationMeta?.reportId === latestReport.id && lastGenerationMeta.cached && (
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => handleGenerateReport(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-[#0C1B3A] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Generate Fresh Report
                </button>
              )}
              <span className={`text-xs ${categoryTextClass(evaluation.category)}`}>
                {evaluation.category} (Internal Evaluation)
              </span>
            </div>
          )}
        </div>

        {!aiContent ? (
          <div className="py-10 text-center space-y-4">
            <FileText className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm text-slate-600 max-w-lg mx-auto">
              {viewerRole === 'student'
                ? 'Click "Generate My AI Performance Report" to create your personalized academic evaluation, subject-wise analysis, and weekly study plan from your verified marks and attendance.'
                : 'Click "Generate AI Report" above to synthesize personalized academic recommendations and a weekly study plan from verified scores.'}
            </p>
            <button
              type="button"
              disabled={generating}
              onClick={() => handleGenerateReport(false)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0C1B3A] hover:bg-[#132952] disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {viewerRole === 'student'
                ? 'Generate My AI Performance Report'
                : 'Generate AI Report'}
            </button>
          </div>
        ) : (
          <div className="space-y-6 text-sm text-slate-700 leading-relaxed">
            {latestReport?.aiStatus === 'pending' && (
              <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-[#0C1B3A] flex items-center gap-2.5">
                <Loader2 className="w-4 h-4 text-[#1D4ED8] animate-spin shrink-0" />
                <span>
                  {latestReport.aiNotice ||
                    'Verified academic calculations are ready below. Personalized AI recommendations are updating automatically.'}
                </span>
              </div>
            )}

            {latestReport?.aiStatus === 'unavailable' && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
                  <span>
                    {latestReport.aiNotice ||
                      'Verified academic calculations are ready below. Live AI recommendations could not be refreshed right now.'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => handleGenerateReport(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 text-[#0C1B3A] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${generating ? 'animate-spin' : ''}`} />
                  Retry AI Insights
                </button>
              </div>
            )}

            <div className="grid md:grid-cols-2 gap-6">
              <div>
                <h3 className="font-display font-semibold text-[#0C1B3A] mb-1.5">
                  Academic Overview
                </h3>
                <p>{aiContent.academicOverview}</p>
              </div>
              <div>
                <h3 className="font-display font-semibold text-[#0C1B3A] mb-1.5">
                  Final Performance Summary
                </h3>
                <p>{aiContent.finalSummary}</p>
              </div>
            </div>

            <div className="grid md:grid-cols-3 gap-6 pt-4 border-t border-slate-100">
              <div>
                <h3 className="font-display font-semibold text-[#0C1B3A] mb-1.5">
                  Descriptive Examination Analysis
                </h3>
                <p className="text-xs leading-relaxed">{aiContent.descriptiveAnalysis}</p>
              </div>
              <div>
                <h3 className="font-display font-semibold text-[#0C1B3A] mb-1.5">
                  Assignment Analysis
                </h3>
                <p className="text-xs leading-relaxed">{aiContent.assignmentAnalysis}</p>
              </div>
              <div>
                <h3 className="font-display font-semibold text-[#0C1B3A] mb-1.5">
                  Attendance Analysis
                </h3>
                <p className="text-xs leading-relaxed">{aiContent.attendanceAnalysis}</p>
              </div>
            </div>

            {aiContent.subjectWiseEvaluation && aiContent.subjectWiseEvaluation.length > 0 && (
              <div className="pt-4 border-t border-slate-100">
                <h3 className="font-display font-semibold text-[#0C1B3A] mb-2">
                  Subject-Wise Performance Evaluation
                </h3>
                <div className="space-y-2 text-xs">
                  {aiContent.subjectWiseEvaluation.map((item, i) => (
                    <div key={i} className="pb-2 border-b border-slate-100 last:border-0">
                      <span className="font-semibold text-[#0C1B3A]">
                        {item.subjectName} ({item.subjectCode}):
                      </span>{' '}
                      <span>{item.assessment}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid md:grid-cols-2 gap-6 pt-4 border-t border-slate-100">
              <div>
                <h3 className="font-display font-semibold text-emerald-800 mb-2">
                  Academic Strengths
                </h3>
                <ul className="list-disc pl-5 space-y-1 text-xs">
                  {aiContent.strengths.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="font-display font-semibold text-red-800 mb-2">
                  Academic Weaknesses & Risk Indicators
                </h3>
                <ul className="list-disc pl-5 space-y-1 text-xs">
                  {[...aiContent.weaknesses, ...aiContent.academicRiskIndicators].map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 space-y-3">
              {latestReport?.usedCachedRecommendations && (
                <p className="text-xs text-slate-500">
                  Note: Showing previously cached personalized recommendations while verified academic metrics above reflect your current records.
                </p>
              )}
              <div className="grid md:grid-cols-2 gap-6">
                <div>
                  <h3 className="font-display font-semibold text-[#0C1B3A] mb-2">
                    Possible Learning Gaps
                  </h3>
                  {aiContent.possibleLearningGaps.length > 0 ? (
                    <ul className="list-disc pl-5 space-y-1 text-xs">
                      {aiContent.possibleLearningGaps.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500">
                      {latestReport?.aiStatus === 'pending'
                        ? 'Updating personalized learning gap analysis...'
                        : 'Personalized AI learning gap notes are currently unavailable; refer to the verified subject breakdown above.'}
                    </p>
                  )}
                </div>
                <div>
                  <h3 className="font-display font-semibold text-[#0C1B3A] mb-2">
                    Personalized Recommendations
                  </h3>
                  {aiContent.personalizedRecommendations.length > 0 ? (
                    <ul className="list-disc pl-5 space-y-1 text-xs">
                      {aiContent.personalizedRecommendations.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500">
                      {latestReport?.aiStatus === 'pending'
                        ? 'Updating personalized recommendations...'
                        : 'Personalized AI recommendations are currently unavailable; you can retry above or download your verified performance PDF now.'}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {aiContent.weeklyStudyPlan && aiContent.weeklyStudyPlan.length > 0 && (
              <div className="pt-4 border-t border-slate-100">
                <h3 className="font-display font-semibold text-[#0C1B3A] mb-3">
                  Suggested Weekly Study Plan
                </h3>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2.5 px-3 w-28">Day</th>
                        <th className="py-2.5 px-3 w-48">Focus Area</th>
                        <th className="py-2.5 px-3">Recommended Activities</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {aiContent.weeklyStudyPlan.map((slot, idx) => (
                        <tr key={idx}>
                          <td className="py-2.5 px-3 font-semibold text-[#0C1B3A]">{slot.day}</td>
                          <td className="py-2.5 px-3 font-medium text-slate-800">{slot.focus}</td>
                          <td className="py-2.5 px-3 text-slate-600">{slot.activities}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
