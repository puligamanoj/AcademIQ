import { AlertTriangle, X } from 'lucide-react';
import { useState } from 'react';
import type { StudentPerformanceEvaluation } from '../types/academic.ts';

interface ValidationWarningBadgeProps {
  evaluation: StudentPerformanceEvaluation;
}

export function ValidationWarningBadge({ evaluation }: ValidationWarningBadgeProps) {
  const [open, setOpen] = useState(false);

  const issues = evaluation.validationIssues ?? [];
  const status =
    evaluation.validationStatus ?? (evaluation.isIncomplete ? 'Incomplete' : 'Valid');

  if (status === 'Valid' || issues.length === 0) {
    return null;
  }

  const primary = issues[0];
  const extraCount = issues.length - 1;

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={`${primary.shortReason}${extraCount > 0 ? ` (+${extraCount} more)` : ''} — Click to inspect all validation details`}
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-300/80 text-amber-900 text-[11px] font-medium leading-tight transition-colors cursor-pointer text-left"
      >
        <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
        <span className="truncate max-w-[175px]">{primary.shortReason}</span>
        {extraCount > 0 && (
          <span className="font-mono text-[10px] font-semibold text-amber-800 bg-amber-200/70 px-1 rounded">
            +{extraCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-amber-50/60">
              <div className="flex items-start gap-2.5">
                <div className="p-1.5 rounded-lg bg-amber-100 text-amber-700 mt-0.5 shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-[#0C1B3A] flex flex-wrap items-center gap-2">
                    <span className="font-mono">{evaluation.student.hallTicketNo}</span>
                    {evaluation.student.fullName && (
                      <span className="font-normal text-slate-600">
                        · {evaluation.student.fullName}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-900 border border-amber-300">
                      {status} ({issues.length} {issues.length === 1 ? 'issue' : 'issues'})
                    </span>
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Original dataset values are preserved without silent modification. Review and update the source file, then re-import to revalidate.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close validation details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3">
              {issues.map((issue, idx) => (
                <div
                  key={`${issue.code}-${issue.subjectCode ?? idx}-${idx}`}
                  className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/40 space-y-1.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-[#0C1B3A]">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>{issue.shortReason}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-semibold uppercase text-slate-600">
                      {issue.datasetCategory}
                    </span>
                  </div>

                  <p className="text-slate-700 leading-relaxed">{issue.explanation}</p>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 pt-1 border-t border-amber-200/60">
                    {issue.datasetName && (
                      <span>
                        <strong className="text-slate-800">Affected Dataset:</strong>{' '}
                        {issue.datasetName}
                      </span>
                    )}
                    {(issue.subjectName || issue.subjectCode) && (
                      <span>
                        <strong className="text-slate-800">Subject:</strong>{' '}
                        {issue.subjectName || ''}
                        {issue.subjectCode ? ` (${issue.subjectCode})` : ''}
                      </span>
                    )}
                    {issue.originalValue && (
                      <span>
                        <strong className="text-slate-800">Original Value:</strong>{' '}
                        <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-amber-200 text-amber-950">
                          {issue.originalValue}
                        </code>
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-4 py-1.5 bg-[#0C1B3A] hover:bg-[#132952] text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
