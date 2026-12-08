import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, triggerBrowserBlobDownload } from '../lib/api.ts';
import type {
  AppSettings,
  ClassAIReportContent,
  PerformanceReportRecord,
  StudentAIReportContent,
  StudentPerformanceEvaluation,
} from '../types/academic.ts';
import { categoryTextClass } from './TeacherDashboardPage.tsx';

interface AIReportGenerationPageProps {
  onOpenStudent: (hallTicketNo: string) => void;
}

export function AIReportGenerationPage({ onOpenStudent }: AIReportGenerationPageProps) {
  const [evaluations, setEvaluations] = useState<StudentPerformanceEvaluation[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [selectedHt, setSelectedHt] = useState('');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [lastGenerationMeta, setLastGenerationMeta] = useState<{
    cached: boolean;
    generationTimeMs: number;
    reportId: string;
  } | null>(null);
  const [latestReport, setLatestReport] = useState<PerformanceReportRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Batch full-class generation state
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [failedBatchHts, setFailedBatchHts] = useState<string[]>([]);
  const [lastFailedAction, setLastFailedAction] = useState<'single' | 'batch' | null>(null);
  const cancelBatchRef = useRef(false);

  useEffect(() => {
    setLoading(true);
    api
      .getPerformanceOverview({ compact: true })
      .then((res) => {
        setEvaluations(res.evaluations);
        setSettings(res.settings);
        if (res.evaluations.length > 0) {
          setSelectedHt(res.evaluations[0].student.hallTicketNo);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load students.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!generating) {
      setElapsedMs(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => setElapsedMs(Date.now() - start), 100);
    return () => window.clearInterval(timer);
  }, [generating]);

  const selectedEval = useMemo(
    () => evaluations.find((e) => e.student.hallTicketNo === selectedHt) || null,
    [evaluations, selectedHt]
  );

  // Load any previously saved report when switching student
  useEffect(() => {
    if (!selectedHt) return;
    setLatestReport(null);
    setLastGenerationMeta(null);
    api
      .listReports(selectedHt)
      .then((res) => setLatestReport(res.reports[0] ?? null))
      .catch(() => {});
  }, [selectedHt]);

  // Poll if a newly generated report is finishing AI enrichment in the background
  useEffect(() => {
    if (!latestReport || latestReport.aiStatus !== 'pending') return;
    let cancelled = false;
    let attempts = 0;
    const timer = window.setInterval(async () => {
      if (cancelled) return;
      attempts += 1;
      try {
        const res = await api.getReport(latestReport.id);
        if (cancelled) return;
        if (res.report.aiStatus !== 'pending') {
          setLatestReport(res.report);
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
  }, [latestReport?.id, latestReport?.aiStatus]);

  const handleGenerateSingle = async (forceRegenerate = false) => {
    if (!selectedHt) return;
    setGenerating(true);
    setError(null);
    setLastFailedAction(null);
    try {
      const res = await api.generateStudentReport(selectedHt, forceRegenerate);
      setLatestReport(res.report);
      setLastGenerationMeta({
        cached: res.cached,
        generationTimeMs: res.generationTimeMs,
        reportId: res.report.id,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to generate AI report right now. Please try again.'
      );
      setLastFailedAction('single');
    } finally {
      setGenerating(false);
    }
  };

  const handleAuthorizedDownload = async (reportId: string) => {
    try {
      const pdfRes = await api.downloadStudentReportPdfFile(reportId);
      triggerBrowserBlobDownload(pdfRes.blob, pdfRes.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download PDF report.');
    }
  };

  const handleBatchGenerateClass = async (subsetHts?: string[]) => {
    const targetHts =
      subsetHts && subsetHts.length > 0
        ? subsetHts
        : evaluations.map((e) => e.student.hallTicketNo);
    if (targetHts.length === 0) return;

    cancelBatchRef.current = false;
    setBatchRunning(true);
    setError(null);
    setLastFailedAction(null);
    setFailedBatchHts([]);

    const total = targetHts.length;
    let done = 0;
    let failed = 0;
    const failedList: string[] = [];
    let lastErrMsg: string | null = null;
    setBatchProgress({ done: 0, total, failed: 0 });

    const chunkSize = 5;
    for (let i = 0; i < targetHts.length; i += chunkSize) {
      if (cancelBatchRef.current) break;
      const chunk = targetHts.slice(i, i + chunkSize);
      try {
        const res = await api.generateBatchReports(chunk);
        done += res.generated.length;
        failed += res.failed.length;
        for (const item of res.failed) {
          failedList.push(item.hallTicketNo);
          lastErrMsg = item.error;
        }
        setBatchProgress({ done, total, failed });
        if (res.failed.length > 0 && res.generated.length === 0) {
          setError(res.failed[0].error);
          setLastFailedAction('batch');
          break;
        }
      } catch (err) {
        const remaining = targetHts.slice(i);
        failedList.push(...remaining);
        failed += remaining.length;
        setBatchProgress({ done, total, failed });
        setError(err instanceof Error ? err.message : 'Batch generation interrupted.');
        setLastFailedAction('batch');
        break;
      }
    }

    if (failedList.length > 0) {
      setFailedBatchHts(failedList);
      if (lastErrMsg) {
        setError(lastErrMsg);
        setLastFailedAction('batch');
      }
    }

    setBatchRunning(false);
    if (selectedHt) {
      api
        .listReports(selectedHt)
        .then((res) => setLatestReport(res.reports[0] ?? null))
        .catch(() => {});
    }
  };

  if (loading) {
    return <div className="p-8 text-sm text-slate-500">Loading student performance records...</div>;
  }

  if (evaluations.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <FileText className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <p className="text-sm text-slate-600">
          Import student datasets first before generating AI performance reports.
        </p>
      </div>
    );
  }

  const ai = latestReport ? (latestReport.aiContent as StudentAIReportContent) : null;

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0C1B3A]">
            AI Student Performance Report Generator
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Review verified backend calculations for descriptive marks, assignments, and attendance, then generate personalized Gemini recommendations and export to A4 PDF.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {batchRunning ? (
            <button
              type="button"
              onClick={() => {
                cancelBatchRef.current = true;
              }}
              className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
            >
              Stop Batch ({batchProgress?.done}/{batchProgress?.total})
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleBatchGenerateClass()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-[#0C1B3A] text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
            >
              <Layers className="w-3.5 h-3.5" />
              Generate Reports for Entire Class ({evaluations.length})
            </button>
          )}
        </div>
      </div>

      {batchProgress && (
        <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl space-y-2">
          <div className="flex items-center justify-between text-xs text-[#0C1B3A] font-medium">
            <span>
              {batchRunning ? 'Generating class AI reports...' : 'Batch report generation finished'}
            </span>
            <span className="font-mono tabular-nums">
              {batchProgress.done} succeeded · {batchProgress.failed} failed · {batchProgress.total} total
            </span>
          </div>
          <div className="w-full h-2 bg-blue-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#1D4ED8] transition-all"
              style={{
                width: `${Math.round(
                  ((batchProgress.done + batchProgress.failed) / Math.max(batchProgress.total, 1)) *
                    100
                )}%`,
              }}
            />
          </div>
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
            disabled={generating || batchRunning}
            onClick={() => {
              if (lastFailedAction === 'batch') {
                handleBatchGenerateClass(failedBatchHts.length > 0 ? failedBatchHts : undefined);
              } else {
                handleGenerateSingle();
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white hover:bg-red-100 disabled:opacity-50 border border-red-300 text-red-900 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${generating || batchRunning ? 'animate-spin' : ''}`} />
            {lastFailedAction === 'batch' && failedBatchHts.length > 0
              ? `Retry Failed (${failedBatchHts.length})`
              : 'Retry'}
          </button>
        </div>
      )}

      {/* Student Selector & Pre-Generation Summary */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="flex-1 max-w-md">
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              1. Select Student (Hall Ticket Number)
            </label>
            <select
              value={selectedHt}
              onChange={(e) => setSelectedHt(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-lg text-sm font-mono text-[#0C1B3A]"
            >
              {evaluations.map((ev) => (
                <option key={ev.student.hallTicketNo} value={ev.student.hallTicketNo}>
                  {ev.student.hallTicketNo}
                  {ev.student.fullName ? ` — ${ev.student.fullName}` : ''} (Overall:{' '}
                  {ev.overallScore !== null ? `${ev.overallScore}%` : 'N/A'})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {selectedEval && (
              <button
                type="button"
                onClick={() => onOpenStudent(selectedEval.student.hallTicketNo)}
                className="px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:text-[#0C1B3A] border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                Open Full Profile
              </button>
            )}
            <button
              type="button"
              disabled={generating || !selectedEval}
              onClick={() => handleGenerateSingle(false)}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#0C1B3A] hover:bg-[#132952] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {generating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {generating
                ? `Generating (${(elapsedMs / 1000).toFixed(1)}s)...`
                : 'Generate AI Report'}
            </button>
            {latestReport && (
              <button
                type="button"
                onClick={() => handleAuthorizedDownload(latestReport.id)}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                Download PDF
              </button>
            )}
          </div>
        </div>

        {generating && (
          <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-[#0C1B3A] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 text-[#1D4ED8] animate-spin shrink-0" />
              <span>
                {elapsedMs >= 5000
                  ? `Still generating AI performance report (${(elapsedMs / 1000).toFixed(1)}s)... Waiting on Gemini API response.`
                  : 'Generating personalized report from verified student metrics...'}
              </span>
            </div>
            <span className="font-mono font-semibold tabular-nums">
              {(elapsedMs / 1000).toFixed(1)}s
            </span>
          </div>
        )}

        {lastGenerationMeta && latestReport?.id === lastGenerationMeta.reportId && !generating && (
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
              {lastGenerationMeta.cached ? (
                <span>
                  Loaded previously generated report from{' '}
                  <strong>{new Date(latestReport.generatedAt).toLocaleString()}</strong> (underlying student marks, attendance, and weights are unchanged).
                </span>
              ) : (
                <span>
                  New AI report generated in{' '}
                  <strong className="font-mono">
                    {(lastGenerationMeta.generationTimeMs / 1000).toFixed(2)}s
                  </strong>{' '}
                  using verified backend metrics.
                </span>
              )}
            </div>
            {lastGenerationMeta.cached && (
              <button
                type="button"
                disabled={generating}
                onClick={() => handleGenerateSingle(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-[#0C1B3A] text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Generate Fresh Report
              </button>
            )}
          </div>
        )}

        {/* Verified Numbers Strip before Generation */}
        {selectedEval && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-100">
            <div className="p-3.5 bg-slate-50 rounded-lg">
              <div className="text-[11px] text-slate-500">Descriptive Marks</div>
              <div className="font-mono text-lg font-semibold text-[#0C1B3A] tabular-nums mt-0.5">
                {selectedEval.descriptive.percentage !== null
                  ? `${selectedEval.descriptive.percentage}%`
                  : 'Missing'}
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                {selectedEval.descriptive.obtained}/{selectedEval.descriptive.max}
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-lg">
              <div className="text-[11px] text-slate-500">Assignment Marks</div>
              <div className="font-mono text-lg font-semibold text-[#0C1B3A] tabular-nums mt-0.5">
                {selectedEval.assignment.percentage !== null
                  ? `${selectedEval.assignment.percentage}%`
                  : 'Missing'}
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                {selectedEval.assignment.obtained}/{selectedEval.assignment.max}
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-lg">
              <div className="text-[11px] text-slate-500">Attendance</div>
              <div className="font-mono text-lg font-semibold text-[#0C1B3A] tabular-nums mt-0.5">
                {selectedEval.attendance.percentage !== null
                  ? `${selectedEval.attendance.percentage}%`
                  : 'Missing'}
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                {selectedEval.attendance.withBracketAttended}/{selectedEval.attendance.totalClasses}
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-lg">
              <div className="text-[11px] text-slate-500">Combined Score & Category</div>
              <div className="font-mono text-lg font-semibold text-[#0C1B3A] tabular-nums mt-0.5">
                {selectedEval.overallScore !== null ? `${selectedEval.overallScore}%` : '—'}
              </div>
              <div className={`text-[11px] ${categoryTextClass(selectedEval.category)}`}>
                {selectedEval.category}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Rendered AI Report Preview */}
      {latestReport && ai && (
        <StudentReportViewer
          report={latestReport}
          settings={settings || undefined}
        />
      )}
    </div>
  );
}

export function ReportHistoryPage({
  viewerRole,
}: {
  viewerRole: 'teacher' | 'student';
}) {
  const [reports, setReports] = useState<PerformanceReportRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [selectedReport, setSelectedReport] = useState<PerformanceReportRecord | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    Promise.all([api.listReports(), api.getSettings()])
      .then(([repRes, setRes]) => {
        setReports(repRes.reports);
        setSettings(setRes);
        if (repRes.reports.length > 0) {
          setSelectedReport(repRes.reports[0]);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return reports;
    return reports.filter(
      (r) =>
        r.scopeLabel.toLowerCase().includes(q) ||
        (r.hallTicketNo || '').toLowerCase().includes(q) ||
        r.reportType.toLowerCase().includes(q)
    );
  }, [reports, search]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0C1B3A]">
          {viewerRole === 'student' ? 'My Performance Reports' : 'Generated Report History'}
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          {viewerRole === 'student'
            ? 'Review your saved academic performance evaluations and download PDF copies.'
            : 'Browse previously generated individual student and class-level AI reports.'}
        </p>
      </div>

      {loading ? (
        <div className="p-8 text-sm text-slate-500">Loading saved reports...</div>
      ) : reports.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          No reports have been generated yet.
        </div>
      ) : (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Left Report List */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-3.5 border-b border-slate-200">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter reports..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                />
              </div>
            </div>
            <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
              {filtered.map((rep) => (
                <button
                  key={rep.id}
                  type="button"
                  onClick={() => setSelectedReport(rep)}
                  className={`w-full text-left p-4 transition-colors cursor-pointer ${
                    selectedReport?.id === rep.id ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-semibold text-[#0C1B3A]">{rep.scopeLabel}</div>
                  <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                    <span className="capitalize">{rep.reportType} Report</span>
                    <span className="font-mono tabular-nums">
                      {new Date(rep.generatedAt).toLocaleDateString()}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Right Report Detail */}
          <div className="lg:col-span-8">
            {selectedReport &&
              (selectedReport.reportType === 'individual' ? (
                <StudentReportViewer
                  report={selectedReport}
                  settings={settings || undefined}
                  viewerRole={viewerRole}
                />
              ) : (
                <ClassReportViewer report={selectedReport} settings={settings || undefined} />
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function StudentReportViewer({
  report,
  settings,
  viewerRole = 'teacher',
}: {
  report: PerformanceReportRecord;
  settings?: AppSettings;
  viewerRole?: 'teacher' | 'student';
}) {
  const ai = report.aiContent as StudentAIReportContent;
  const ev = report.metricsSnapshot as StudentPerformanceEvaluation;
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const handleDownload = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      const pdfRes = await api.downloadStudentReportPdfFile(report.id);
      triggerBrowserBlobDownload(pdfRes.blob, pdfRes.fileName);
      console.info('[ReportPdfTiming]', {
        event: 'student_pdf_downloaded',
        viewerRole,
        reportId: report.id,
        cacheHit: pdfRes.cacheHit,
        pdfPreparationTimeMs: pdfRes.prepTimeMs,
        pdfDownloadResponseTimeMs: pdfRes.clientResponseMs,
        serverTotalTimeMs: pdfRes.serverTotalMs,
      });
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Unable to verify report download permissions.'
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <article className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="bg-[#0C1B3A] text-white px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs text-blue-200">
            {settings?.collegeName || 'Academic Performance Cell'} · Internal Performance Report
          </div>
          <h2 className="font-display text-xl font-bold mt-1">{report.scopeLabel}</h2>
          <div className="text-xs text-slate-300 mt-1 font-mono tabular-nums">
            Overall: {ev.overallScore !== null ? `${ev.overallScore}%` : 'N/A'} · {ev.category} · Generated{' '}
            {new Date(report.generatedAt).toLocaleString()}
            {typeof report.generationTimeMs === 'number'
              ? ` · ${(report.generationTimeMs / 1000).toFixed(2)}s`
              : ''}
          </div>
        </div>
        <button
          type="button"
          disabled={downloading}
          onClick={handleDownload}
          className="inline-flex items-center gap-2 px-4 py-2 bg-white text-[#0C1B3A] hover:bg-slate-100 disabled:opacity-60 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          {downloading ? 'Preparing PDF...' : 'Download PDF'}
        </button>
      </div>

      {downloadError && (
        <div className="mx-6 mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{downloadError}</span>
        </div>
      )}

      <div className="p-6 space-y-6 text-sm text-slate-700 leading-relaxed">
        {ai.unavailableDataNotice &&
          (ev.isIncomplete || ev.descriptive.absentSubjects.length > 0) && (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
              <strong>Data Notice:</strong> {ai.unavailableDataNotice}
            </div>
          )}

        <div>
          <h3 className="font-display font-semibold text-[#0C1B3A] mb-1">1. Student Academic Overview</h3>
          <p>{ai.academicOverview}</p>
        </div>

        <div className="grid md:grid-cols-3 gap-5 pt-4 border-t border-slate-100 text-xs">
          <div>
            <h4 className="font-display font-semibold text-[#0C1B3A] text-sm mb-1">
              2. Descriptive Exam Analysis
            </h4>
            <p className="leading-relaxed">{ai.descriptiveAnalysis}</p>
          </div>
          <div>
            <h4 className="font-display font-semibold text-[#0C1B3A] text-sm mb-1">
              3. Assignment Analysis
            </h4>
            <p className="leading-relaxed">{ai.assignmentAnalysis}</p>
          </div>
          <div>
            <h4 className="font-display font-semibold text-[#0C1B3A] text-sm mb-1">
              4. Attendance Analysis
            </h4>
            <p className="leading-relaxed">{ai.attendanceAnalysis}</p>
          </div>
        </div>

        {ai.subjectWiseEvaluation && ai.subjectWiseEvaluation.length > 0 && (
          <div className="pt-4 border-t border-slate-100">
            <h3 className="font-display font-semibold text-[#0C1B3A] mb-2">
              5. Subject-Wise Performance Evaluation
            </h3>
            <div className="space-y-2 text-xs">
              {ai.subjectWiseEvaluation.map((item, i) => (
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

        <div className="grid md:grid-cols-2 gap-6 pt-4 border-t border-slate-100 text-xs">
          <div>
            <h4 className="font-display font-semibold text-emerald-800 text-sm mb-1.5">
              6. Academic Strengths
            </h4>
            <ul className="list-disc pl-5 space-y-1">
              {ai.strengths.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="font-display font-semibold text-red-800 text-sm mb-1.5">
              7. Academic Weaknesses
            </h4>
            <ul className="list-disc pl-5 space-y-1">
              {ai.weaknesses.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="font-display font-semibold text-[#0C1B3A] text-sm mb-1.5">
              8. Possible Learning Gaps
            </h4>
            <ul className="list-disc pl-5 space-y-1">
              {ai.possibleLearningGaps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="font-display font-semibold text-amber-800 text-sm mb-1.5">
              9. Academic Risk Indicators
            </h4>
            <ul className="list-disc pl-5 space-y-1">
              {ai.academicRiskIndicators.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 text-xs">
          <h3 className="font-display font-semibold text-[#0C1B3A] text-sm mb-2">
            10. Personalized Recommendations
          </h3>
          <ul className="space-y-1.5">
            {ai.personalizedRecommendations.map((r, i) => (
              <li key={i} className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#1D4ED8] mt-0.5 shrink-0" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
        </div>

        {ai.weeklyStudyPlan && ai.weeklyStudyPlan.length > 0 && (
          <div className="pt-4 border-t border-slate-100">
            <h3 className="font-display font-semibold text-[#0C1B3A] text-sm mb-2">
              11. Suggested Weekly Study Plan
            </h3>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3">Day</th>
                    <th className="py-2 px-3">Focus</th>
                    <th className="py-2 px-3">Activities</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ai.weeklyStudyPlan.map((d, i) => (
                    <tr key={i}>
                      <td className="py-2 px-3 font-semibold text-[#0C1B3A]">{d.day}</td>
                      <td className="py-2 px-3 font-medium">{d.focus}</td>
                      <td className="py-2 px-3 text-slate-600">{d.activities}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="pt-4 border-t border-slate-100">
          <h3 className="font-display font-semibold text-[#0C1B3A] text-sm mb-1">
            12. Final Performance Summary
          </h3>
          <p>{ai.finalSummary}</p>
        </div>
      </div>
    </article>
  );
}

export function ClassReportViewer({
  report,
  settings,
}: {
  report: PerformanceReportRecord;
  settings?: AppSettings;
}) {
  const ai = report.aiContent as ClassAIReportContent;
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const handleDownloadClassPdf = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      const pdfRes = await api.downloadStudentReportPdfFile(report.id);
      triggerBrowserBlobDownload(pdfRes.blob, pdfRes.fileName);
      console.info('[ReportPdfTiming]', {
        event: 'class_pdf_downloaded',
        reportId: report.id,
        cacheHit: pdfRes.cacheHit,
        pdfPreparationTimeMs: pdfRes.prepTimeMs,
        pdfDownloadResponseTimeMs: pdfRes.clientResponseMs,
        serverTotalTimeMs: pdfRes.serverTotalMs,
      });
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Unable to download class PDF report.'
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <article className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="bg-[#0C1B3A] text-white px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs text-blue-200">
            {settings?.collegeName || 'Academic Performance Cell'} · Aggregated Class-Level AI Summary
          </div>
          <h2 className="font-display text-lg font-bold mt-1">{report.scopeLabel}</h2>
          <div className="text-xs text-slate-300 mt-1 font-mono tabular-nums">
            Generated {new Date(report.generatedAt).toLocaleString()}
            {typeof report.generationTimeMs === 'number'
              ? ` · ${(report.generationTimeMs / 1000).toFixed(2)}s`
              : ''}
          </div>
        </div>
        <button
          type="button"
          disabled={downloading}
          onClick={handleDownloadClassPdf}
          className="inline-flex items-center gap-2 px-4 py-2 bg-white text-[#0C1B3A] hover:bg-slate-100 disabled:opacity-60 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          {downloading ? 'Preparing PDF...' : 'Download Class PDF'}
        </button>
      </div>

      {downloadError && (
        <div className="mx-6 mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{downloadError}</span>
        </div>
      )}

      <div className="p-6 space-y-5 text-sm text-slate-700 leading-relaxed">
        <div>
          <h3 className="font-display font-semibold text-[#0C1B3A] mb-1">Executive Cohort Overview</h3>
          <p>{ai.executiveOverview}</p>
        </div>
        <div className="grid md:grid-cols-3 gap-5 pt-4 border-t border-slate-100 text-xs">
          <div>
            <h4 className="font-display font-semibold text-[#0C1B3A] text-sm mb-1">Descriptive</h4>
            <p>{ai.descriptiveSummary}</p>
          </div>
          <div>
            <h4 className="font-display font-semibold text-[#0C1B3A] text-sm mb-1">Assignments</h4>
            <p>{ai.assignmentSummary}</p>
          </div>
          <div>
            <h4 className="font-display font-semibold text-[#0C1B3A] text-sm mb-1">Attendance</h4>
            <p>{ai.attendanceSummary}</p>
          </div>
        </div>
        <div className="grid md:grid-cols-2 gap-6 pt-4 border-t border-slate-100 text-xs">
          <div>
            <h4 className="font-display font-semibold text-[#0C1B3A] text-sm mb-1.5">
              Faculty Recommendations
            </h4>
            <ul className="list-disc pl-5 space-y-1">
              {ai.facultyRecommendations.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="font-display font-semibold text-amber-800 text-sm mb-1.5">
              Data Verification Notes
            </h4>
            <ul className="list-disc pl-5 space-y-1">
              {ai.dataVerificationNotes.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </article>
  );
}
