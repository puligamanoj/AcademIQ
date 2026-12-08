import { AlertTriangle, CheckCircle2, Save, Upload } from 'lucide-react';
import { type ChangeEvent, type FormEvent, useEffect, useState } from 'react';
import { ValidationWarningBadge } from '../components/ValidationWarningBadge.tsx';
import { api } from '../lib/api.ts';
import type {
  AppSettings,
  EvaluationWeights,
  StudentPerformanceEvaluation,
} from '../types/academic.ts';

interface PerformanceAnalysisPageProps {
  onOpenStudent: (hallTicketNo: string) => void;
}

export function PerformanceAnalysisPage({ onOpenStudent }: PerformanceAnalysisPageProps) {
  const [evaluations, setEvaluations] = useState<StudentPerformanceEvaluation[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [weights, setWeights] = useState<EvaluationWeights>({
    descriptive: 50,
    assignment: 20,
    attendance: 30,
  });
  const [collegeName, setCollegeName] = useState('');
  const [logoDataUrl, setLogoDataUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadAll = () => {
    setLoading(true);
    api
      .getPerformanceOverview()
      .then((res) => {
        setEvaluations(res.evaluations);
        setSettings(res.settings);
        setWeights(res.settings.weights);
        setCollegeName(res.settings.collegeName);
        setLogoDataUrl(res.settings.collegeLogoDataUrl || '');
      })
      .catch((err) =>
        setNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to load analysis data.',
        })
      )
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadAll();
  }, []);

  const weightSum = Number(weights.descriptive) + Number(weights.assignment) + Number(weights.attendance);
  const weightsValid = Math.abs(weightSum - 100) < 0.01;

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    if (!weightsValid) {
      setNotice({ type: 'error', text: 'Evaluation weights must total exactly 100%.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const updated = await api.updateSettings({
        weights,
        collegeName,
        collegeLogoDataUrl: logoDataUrl,
      });
      setSettings(updated);
      setNotice({
        type: 'success',
        text: 'Evaluation weights and report branding updated. All student overall scores have been recalculated.',
      });
      loadAll();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleLogoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 512 * 1024) {
      setNotice({ type: 'error', text: 'College logo image must be smaller than 512 KB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const validationFlaggedStudents = evaluations.filter(
    (e) =>
      e.validationStatus === 'Flagged' ||
      e.validationStatus === 'Incomplete' ||
      (e.validationIssues?.length ?? 0) > 0
  );

  const flaggedStudents = evaluations.filter(
    (e) =>
      e.descriptive.absentSubjects.length > 0 ||
      e.insights.descriptiveVsAssignmentGaps.length > 0 ||
      (e.attendance.percentage !== null && e.attendance.percentage < 75)
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0C1B3A]">
          Performance Evaluation Configuration & Audit
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Configure evaluation formula weights (must total 100%), customize institutional PDF branding, and audit students with attendance flags, absent exams, or score gaps.
        </p>
      </div>

      {notice && (
        <div
          className={`p-3.5 rounded-lg border text-sm flex items-center gap-2 ${
            notice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {notice.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Configurable Weights & Branding Form */}
      <form
        onSubmit={handleSaveConfig}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
      >
        <div className="grid lg:grid-cols-2 gap-8">
          <div className="space-y-4">
            <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
              Overall Score Formula Weights
            </h2>
            <p className="text-xs text-slate-500">
              When a component is missing for a student, its weight is not treated as zero — available weights are renormalized and the report is marked incomplete.
            </p>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Descriptive (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={weights.descriptive}
                  onChange={(e) =>
                    setWeights({ ...weights, descriptive: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Assignments (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={weights.assignment}
                  onChange={(e) =>
                    setWeights({ ...weights, assignment: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Attendance (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={weights.attendance}
                  onChange={(e) =>
                    setWeights({ ...weights, attendance: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="text-xs font-mono tabular-nums">
              Total Weight:{' '}
              <span className={weightsValid ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                {weightSum}% {weightsValid ? '(Valid)' : '(Must equal 100%)'}
              </span>
            </div>
          </div>

          <div className="space-y-4">
            <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
              PDF Report Institutional Header
            </h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                College / Institution Name
              </label>
              <input
                type="text"
                value={collegeName}
                onChange={(e) => setCollegeName(e.target.value)}
                placeholder="Institution Name displayed on PDF reports"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex items-center gap-4">
              {logoDataUrl && (
                <img
                  src={logoDataUrl}
                  alt="College logo preview"
                  className="w-12 h-12 object-contain border border-slate-200 rounded-lg p-1 bg-white"
                />
              )}
              <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded-lg text-xs font-semibold text-slate-700 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                {logoDataUrl ? 'Replace Logo (PNG/JPG)' : 'Upload College Logo (Optional)'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
              </label>
              {logoDataUrl && (
                <button
                  type="button"
                  onClick={() => setLogoDataUrl('')}
                  className="text-xs text-red-600 hover:underline cursor-pointer"
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-4 border-t border-slate-100">
          <div className="text-xs text-slate-500">
            Internal Categories: 90-100 Outstanding · 80-89.99 Excellent · 70-79.99 Good · 60-69.99 Satisfactory · 50-59.99 Needs Improvement · &lt;50 Requires Attention
          </div>
          <button
            type="submit"
            disabled={saving || !weightsValid}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#0C1B3A] hover:bg-[#132952] disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Configuration'}
          </button>
        </div>
      </form>

      {/* Data Validation & Flagged Students Audit */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
            Flagged Students &amp; Data Validation ({validationFlaggedStudents.length} Flagged / Incomplete)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Driven strictly by dataset validation and completeness checks (marks &gt; max, attendance &gt; total classes, missing Hall Ticket Numbers, section mismatches, or missing datasets). Low academic marks alone never flag a student.
          </p>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Running validation checks...</div>
        ) : validationFlaggedStudents.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {settings
              ? 'All active student records passed data validation with zero missing or conflicting entries.'
              : 'No data available.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4">Hall Ticket No</th>
                  <th className="py-3 px-3">Section</th>
                  <th className="py-3 px-3">Validation Status</th>
                  <th className="py-3 px-3 text-right">Overall</th>
                  <th className="py-3 px-4">Detected Issues (Click warning for full details)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {validationFlaggedStudents.map((ev) => (
                  <tr
                    key={ev.student.hallTicketNo}
                    onClick={() => onOpenStudent(ev.student.hallTicketNo)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-2.5 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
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
                    <td className="py-2.5 px-3 font-semibold text-amber-800">
                      {ev.validationStatus ?? (ev.isIncomplete ? 'Incomplete' : 'Flagged')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {ev.overallScore !== null ? `${ev.overallScore}%` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">
                      {(ev.validationIssues ?? []).map((i) => i.shortReason).join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Academic Risk Audit Ledger */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
            Academic Risk Indicators ({flaggedStudents.length} Students)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Highlights absent exams, low attendance (&lt;75%), and descriptive-vs-assignment performance gaps (&ge;20%).
          </p>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Computing audit...</div>
        ) : flaggedStudents.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {settings ? 'No students currently flagged for academic risk.' : 'No data available.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4">Hall Ticket No</th>
                  <th className="py-3 px-3 text-right">Overall</th>
                  <th className="py-3 px-3 text-right">Attendance %</th>
                  <th className="py-3 px-3 text-right">Attended / Total</th>
                  <th className="py-3 px-4">Flagged Items</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {flaggedStudents.map((ev) => {
                  const flags: string[] = [];
                  if (ev.descriptive.absentSubjects.length > 0) {
                    flags.push(`Absent in ${ev.descriptive.absentSubjects.join(', ')}`);
                  }
                  if (ev.attendance.percentage !== null && ev.attendance.percentage < 75) {
                    flags.push(`Low Attendance (${ev.attendance.percentage}%)`);
                  }
                  if (ev.insights.descriptiveVsAssignmentGaps.length > 0) {
                    flags.push(
                      `Score gap in ${ev.insights.descriptiveVsAssignmentGaps
                        .map((g) => g.subject)
                        .join(', ')}`
                    );
                  }
                  if (ev.isIncomplete) {
                    flags.push(`Missing ${ev.missingComponents.join(', ')}`);
                  }
                  return (
                    <tr
                      key={ev.student.hallTicketNo}
                      onClick={() => onOpenStudent(ev.student.hallTicketNo)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-2.5 px-4 font-mono font-semibold text-[#1D4ED8] tabular-nums">
                        {ev.student.hallTicketNo}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {ev.overallScore !== null ? `${ev.overallScore}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {ev.attendance.percentage !== null ? `${ev.attendance.percentage}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {ev.attendance.available
                          ? `${ev.attendance.withBracketAttended}/${ev.attendance.totalClasses}`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{flags.join(' · ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
