import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { type ChangeEvent, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import type {
  AcademicMetadata,
  ColumnMappingSuggestion,
  DatasetCategory,
  ParsedDatasetPreview,
  UploadedFileRecord,
} from '../types/academic.ts';
import type { AppPage } from '../components/WorkspaceShell.tsx';

interface DataImportPagesProps {
  mode: 'data-preview' | 'upload-descriptive' | 'upload-assignments' | 'upload-attendance';
  onImportComplete: () => void;
  onNavigate: (page: AppPage) => void;
}

const MODE_CONFIG: Record<
  DataImportPagesProps['mode'],
  { title: string; subtitle: string; category?: DatasetCategory }
> = {
  'data-preview': {
    title: 'Initial 3-Dataset Import & Column Mapping',
    subtitle:
      'Inspect, validate, cross-match by Hall Ticket Number, and confirm importing the three actual B.Tech CSE III Year I Sem PDF files — or preview any custom spreadsheet.',
  },
  'upload-descriptive': {
    title: 'Upload Descriptive Examination Marks',
    subtitle:
      'Upload XLSX, XLS, CSV, or PDF descriptive mark sheets. Supports flexible headers, decimal marks, Absent (A), and missing ("-") values without overwriting earlier assessments.',
    category: 'descriptive',
  },
  'upload-assignments': {
    title: 'Upload Internal Assignment Marks',
    subtitle:
      'Upload XLSX, XLS, CSV, or PDF assignment mark sheets. Preserves assignment history across Assignment-I, Assignment-II, and future assessments.',
    category: 'assignments',
  },
  'upload-attendance': {
    title: 'Upload Attendance Records',
    subtitle:
      'Upload XLSX, XLS, CSV, or PDF attendance reports. Interprets bracketed values (e.g. 9(3)/18) as additional attended classes while storing raw, base, and bracketed counts separately.',
    category: 'attendance',
  },
};

export function DataImportPages({
  mode,
  onImportComplete,
  onNavigate,
}: DataImportPagesProps) {
  const cfg = MODE_CONFIG[mode];

  // Initial 3-PDF bundle state
  const [bundleLoading, setBundleLoading] = useState(false);
  const [bundleConfirming, setBundleConfirming] = useState(false);
  const [bundleData, setBundleData] = useState<{
    previews: {
      descriptive: ParsedDatasetPreview;
      assignments: ParsedDatasetPreview;
      attendance: ParsedDatasetPreview;
    };
    crossMatchSummary: {
      totalUniqueStudents: number;
      matchedAcrossAllThree: number;
      unmatchedCount: number;
      unmatchedDetails: Array<{ hallTicketNo: string; presentIn: string[] }>;
    };
  } | null>(null);
  const [bundleTab, setBundleTab] = useState<'descriptive' | 'assignments' | 'attendance'>('descriptive');
  const [bundleOverwrite, setBundleOverwrite] = useState(false);

  // Single flexible file upload + column mapping state
  const [uploadCategory, setUploadCategory] = useState<DatasetCategory>(
    cfg.category || 'descriptive'
  );
  const [uploading, setUploading] = useState(false);
  const [remapping, setRemapping] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [activePreview, setActivePreview] = useState<ParsedDatasetPreview | null>(null);
  const [editableColumns, setEditableColumns] = useState<ColumnMappingSuggestion[]>([]);
  const [editableMeta, setEditableMeta] = useState<AcademicMetadata | null>(null);
  const [allowOverwrite, setAllowOverwrite] = useState(false);

  // Upload History & feedback
  const [history, setHistory] = useState<UploadedFileRecord[]>([]);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [datasetToRemove, setDatasetToRemove] = useState<UploadedFileRecord | null>(null);
  const [deletingDatasetId, setDeletingDatasetId] = useState<string | null>(null);

  useEffect(() => {
    if (cfg.category) setUploadCategory(cfg.category);
    setStatusMessage(null);
    setActivePreview(null);
    setEditableColumns([]);
    setEditableMeta(null);
    setAllowOverwrite(false);
    loadHistory();
  }, [mode, cfg.category]);

  const loadHistory = () => {
    api
      .getUploadHistory()
      .then((res) => setHistory(res.files))
      .catch(() => {});
  };

  const handleConfirmRemoveDataset = async () => {
    if (!datasetToRemove || deletingDatasetId) return;
    const target = datasetToRemove;
    setDeletingDatasetId(target.id);
    setStatusMessage(null);
    try {
      const res = await api.deleteUploadedDataset(target.id);
      setHistory((prev) => prev.filter((item) => item.id !== target.id));
      setDatasetToRemove(null);
      setStatusMessage({
        type: 'success',
        text: `Removed dataset "${target.originalFileName}" (${target.assessmentName}) and ${res.deletedRecordsCount} associated record(s).${
          typeof res.remainingTotalStudents === 'number'
            ? ` Active Total Students updated to ${res.remainingTotalStudents}.`
            : ''
        } Student login accounts and unrelated datasets remain intact.`,
      });
      loadHistory();
      onImportComplete();
    } catch (err) {
      setDatasetToRemove(null);
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to remove dataset.',
      });
    } finally {
      setDeletingDatasetId(null);
    }
  };

  const handleLoadInitialBundle = async () => {
    setBundleLoading(true);
    setStatusMessage(null);
    try {
      const res = await api.previewInitialBundle();
      setBundleData(res);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to parse initial 3 datasets.',
      });
    } finally {
      setBundleLoading(false);
    }
  };

  const handleConfirmBundle = async () => {
    if (!bundleData) return;
    setBundleConfirming(true);
    setStatusMessage(null);
    try {
      const previewIds = [
        bundleData.previews.descriptive.previewId,
        bundleData.previews.assignments.previewId,
        bundleData.previews.attendance.previewId,
      ];
      const res = await api.confirmInitialBundle(previewIds, bundleOverwrite);
      const totalInserted = res.results.reduce((s, r) => s + r.recordsInserted, 0);
      const totalSkipped = res.results.reduce((s, r) => s + r.recordsSkipped, 0);
      setBundleData(null);
      setStatusMessage({
        type: 'success',
        text: `Imported verified datasets for ${res.totalStudents} students (${totalInserted} normalized subject records saved${
          totalSkipped > 0 ? `, ${totalSkipped} existing duplicates skipped` : ''
        }).`,
      });
      loadHistory();
      onImportComplete();
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save initial datasets.',
      });
    } finally {
      setBundleConfirming(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusMessage(null);
    setActivePreview(null);

    if (file.size === 0) {
      setStatusMessage({
        type: 'error',
        text: 'The selected file is empty (0 bytes). Please upload a valid XLSX, XLS, CSV, or PDF file.',
      });
      e.target.value = '';
      return;
    }

    if (!/\.(xlsx|xls|csv|pdf)$/i.test(file.name)) {
      setStatusMessage({
        type: 'error',
        text: 'Unsupported file format. Please upload an XLSX, XLS, CSV, or PDF file.',
      });
      e.target.value = '';
      return;
    }

    setUploading(true);
    try {
      const res = await api.uploadPreview(file, uploadCategory);
      setActivePreview(res.preview);
      setEditableColumns(res.preview.columns);
      setEditableMeta(res.preview.academicMetadata);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to parse uploaded file.',
      });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleApplyMapping = async () => {
    if (!activePreview || !editableMeta) return;
    setRemapping(true);
    setStatusMessage(null);
    try {
      const res = await api.remapPreview({
        previewId: activePreview.previewId,
        category: uploadCategory,
        columns: editableColumns,
        academicMetadata: editableMeta,
      });
      setActivePreview(res.preview);
      setEditableColumns(res.preview.columns);
      setEditableMeta(res.preview.academicMetadata);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to apply column mapping.',
      });
    } finally {
      setRemapping(false);
    }
  };

  const handleConfirmSingleImport = async () => {
    if (!activePreview) return;
    setConfirming(true);
    setStatusMessage(null);
    try {
      const res = await api.confirmImport(activePreview.previewId, allowOverwrite);
      setActivePreview(null);
      setEditableColumns([]);
      setEditableMeta(null);
      const extraFlags: string[] = [];
      if (res.sectionConflictsCount && res.sectionConflictsCount > 0) {
        extraFlags.push(`${res.sectionConflictsCount} cross-dataset section conflict(s) flagged for review`);
      }
      if (res.missingSectionCount && res.missingSectionCount > 0) {
        extraFlags.push(`${res.missingSectionCount} row(s) missing section info`);
      }
      setStatusMessage({
        type: 'success',
        text: `Import confirmed: ${res.recordsInserted} records saved (${res.studentsMatched} matched existing students, ${res.studentsCreated} new students${
          res.recordsSkipped > 0 ? `, ${res.recordsSkipped} duplicates skipped` : ''
        })${extraFlags.length > 0 ? `. Review notice: ${extraFlags.join('; ')}.` : '.'}`,
      });
      loadHistory();
      onImportComplete();
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to confirm import.',
      });
    } finally {
      setConfirming(false);
    }
  };

  const updateColumnField = (
    idx: number,
    patch: Partial<ColumnMappingSuggestion>
  ) => {
    setEditableColumns((prev) =>
      prev.map((col, i) => (i === idx ? { ...col, ...patch } : col))
    );
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0C1B3A]">{cfg.title}</h1>
        <p className="text-sm text-slate-600 mt-1 max-w-3xl">{cfg.subtitle}</p>
      </div>

      {statusMessage && (
        <div
          role="status"
          className={`p-4 rounded-xl border text-sm flex items-start justify-between gap-4 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
          {statusMessage.type === 'success' && (
            <button
              type="button"
              onClick={() => onNavigate('teacher-dashboard')}
              className="text-xs font-semibold underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Dashboard
            </button>
          )}
        </div>
      )}

      {/* INITIAL 3-DATASET WORKFLOW (Visible on Data Preview & Mapping page) */}
      {mode === 'data-preview' && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#0C1B3A]">
                Initial College Dataset Import (3 Actual PDF Files)
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Parses descriptive_3268f6cb.pdf, assignments_105a2c67.pdf, and attendance_3a24f22d.pdf directly from server storage, matches all 72 students by Hall Ticket Number, and displays a full validation preview before saving.
              </p>
            </div>
            <button
              type="button"
              disabled={bundleLoading}
              onClick={handleLoadInitialBundle}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#0C1B3A] hover:bg-[#132952] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {bundleLoading ? 'Extracting 3 PDF Datasets...' : 'Extract & Preview Initial 3 Datasets'}
            </button>
          </div>

          {bundleData && (
            <div className="space-y-6 pt-4 border-t border-slate-200">
              {/* Cross-File Matching Summary */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-xs text-slate-500">Unique Students Detected</div>
                  <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-1">
                    {bundleData.crossMatchSummary.totalUniqueStudents}
                  </div>
                </div>
                <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-xs text-slate-500">Matched Across All 3 Files</div>
                  <div className="font-mono text-2xl font-semibold text-emerald-700 tabular-nums mt-1">
                    {bundleData.crossMatchSummary.matchedAcrossAllThree}
                  </div>
                </div>
                <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-xs text-slate-500">Unmatched Students</div>
                  <div className="font-mono text-2xl font-semibold text-slate-800 tabular-nums mt-1">
                    {bundleData.crossMatchSummary.unmatchedCount}
                  </div>
                </div>
                <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
                  <div className="text-xs text-slate-500">Entries with Addl. Attendance</div>
                  <div className="font-mono text-2xl font-semibold text-[#0C1B3A] tabular-nums mt-1">
                    {bundleData.previews.attendance.summary.bracketedCells}
                  </div>
                </div>
              </div>

              {/* Dataset Preview Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(['descriptive', 'assignments', 'attendance'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setBundleTab(tab)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                        bundleTab === tab
                          ? 'bg-white text-[#0C1B3A] shadow-sm'
                          : 'text-slate-600 hover:text-[#0C1B3A]'
                      }`}
                    >
                      {tab === 'descriptive'
                        ? `Descriptive-I (${bundleData.previews.descriptive.rows.length})`
                        : tab === 'assignments'
                        ? `Assignment-I (${bundleData.previews.assignments.rows.length})`
                        : `Attendance (${bundleData.previews.attendance.rows.length})`}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bundleOverwrite}
                      onChange={(e) => setBundleOverwrite(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Overwrite if assessment already imported
                  </label>

                  <button
                    type="button"
                    disabled={bundleConfirming}
                    onClick={handleConfirmBundle}
                    className="inline-flex items-center gap-2 px-5 py-2 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {bundleConfirming ? 'Saving Verified Records...' : 'Confirm & Save All 3 Datasets'}
                  </button>
                </div>
              </div>

              {/* Active Tab Validation Messages & Table */}
              <PreviewTableBlock preview={bundleData.previews[bundleTab]} />
            </div>
          )}
        </section>
      )}

      {/* FLEXIBLE FILE UPLOAD SECTION */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#0C1B3A]">
              {mode === 'data-preview'
                ? 'Upload Any New Dataset (XLSX, XLS, CSV, PDF)'
                : `Upload ${cfg.category?.toUpperCase()} File (XLSX, XLS, CSV, PDF)`}
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Intelligent column detection maps Hall Ticket No, Roll No, Student ID, and subject columns automatically. You can review and adjust mappings before committing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {mode === 'data-preview' && (
              <select
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value as DatasetCategory)}
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700"
              >
                <option value="descriptive">Descriptive Marks</option>
                <option value="assignments">Assignment Marks</option>
                <option value="attendance">Attendance Records</option>
              </select>
            )}

            <label className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#0C1B3A] hover:bg-[#132952] text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0">
              <Upload className="w-4 h-4" />
              {uploading ? 'Parsing File...' : 'Select File to Preview'}
              <input
                type="file"
                accept=".xlsx,.xls,.csv,.pdf"
                onChange={handleFileChange}
                disabled={uploading}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* Interactive Column Mapping + Data Preview */}
        {activePreview && editableMeta && (
          <div className="space-y-6 pt-5 border-t border-slate-200">
            {/* Academic Metadata Editor */}
            <div>
              <h3 className="text-sm font-semibold text-[#0C1B3A] mb-3">
                1. Extracted Academic Metadata (Editable)
              </h3>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Assessment / Period Name</label>
                  <input
                    type="text"
                    value={editableMeta.assessmentName}
                    onChange={(e) =>
                      setEditableMeta({ ...editableMeta, assessmentName: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Programme</label>
                  <input
                    type="text"
                    value={editableMeta.programme}
                    onChange={(e) => setEditableMeta({ ...editableMeta, programme: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Department / Branch</label>
                  <input
                    type="text"
                    value={editableMeta.branch}
                    onChange={(e) => setEditableMeta({ ...editableMeta, branch: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Year</label>
                  <input
                    type="text"
                    value={editableMeta.year}
                    onChange={(e) => setEditableMeta({ ...editableMeta, year: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Semester</label>
                  <input
                    type="text"
                    value={editableMeta.semester}
                    onChange={(e) => setEditableMeta({ ...editableMeta, semester: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Section</label>
                  <input
                    type="text"
                    value={editableMeta.section}
                    onChange={(e) => setEditableMeta({ ...editableMeta, section: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            </div>

            {/* Column Mapping Table */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-[#0C1B3A]">
                  2. Intelligent Column Detection & Mapping
                </h3>
                <button
                  type="button"
                  disabled={remapping}
                  onClick={handleApplyMapping}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0C1B3A] bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${remapping ? 'animate-spin' : ''}`} />
                  {remapping ? 'Re-validating...' : 'Apply Mapping Changes'}
                </button>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3">Source Header</th>
                      <th className="py-2.5 px-3">Detected Role</th>
                      <th className="py-2.5 px-3">Subject Code</th>
                      <th className="py-2.5 px-3">Subject Name</th>
                      {uploadCategory !== 'attendance' && <th className="py-2.5 px-3">Max Marks</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {editableColumns.map((col, idx) => (
                      <tr key={`${col.sourceHeader}-${idx}`}>
                        <td className="py-2 px-3 font-mono text-slate-800">{col.sourceHeader}</td>
                        <td className="py-2 px-3">
                          <select
                            value={col.detectedRole}
                            onChange={(e) =>
                              updateColumnField(idx, {
                                detectedRole: e.target.value as ColumnMappingSuggestion['detectedRole'],
                              })
                            }
                            className="px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                          >
                            <option value="serial">Serial No</option>
                            <option value="student_id">Student Identifier (Hall Ticket)</option>
                            <option value="section">Section</option>
                            <option value="semester">Semester</option>
                            <option value="subject">Subject Column</option>
                            <option value="total">Supplied Total</option>
                            <option value="percentage">Supplied Percentage</option>
                            <option value="ignore">Ignore</option>
                          </select>
                        </td>
                        <td className="py-2 px-3">
                          {col.detectedRole === 'subject' ? (
                            <input
                              type="text"
                              value={col.subjectCode || ''}
                              onChange={(e) =>
                                updateColumnField(idx, { subjectCode: e.target.value.toUpperCase() })
                              }
                              className="w-28 px-2 py-1 border border-slate-300 rounded font-mono text-xs"
                            />
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          {col.detectedRole === 'subject' ? (
                            <input
                              type="text"
                              value={col.subjectName || ''}
                              onChange={(e) =>
                                updateColumnField(idx, { subjectName: e.target.value })
                              }
                              className="w-36 px-2 py-1 border border-slate-300 rounded text-xs"
                            />
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        {uploadCategory !== 'attendance' && (
                          <td className="py-2 px-3">
                            {col.detectedRole === 'subject' ? (
                              <input
                                type="number"
                                min={1}
                                step="any"
                                value={col.maxMarks ?? 15}
                                onChange={(e) =>
                                  updateColumnField(idx, { maxMarks: Number(e.target.value) })
                                }
                                className="w-20 px-2 py-1 border border-slate-300 rounded font-mono text-xs"
                              />
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Preview Table */}
            <PreviewTableBlock preview={activePreview} />

            {/* Teacher Confirmation Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4 border-t border-slate-200">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowOverwrite}
                  onChange={(e) => setAllowOverwrite(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Allow overwriting existing records for the exact same assessment name
              </label>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActivePreview(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Discard Preview
                </button>
                <button
                  type="button"
                  disabled={confirming || activePreview.rows.length === 0}
                  onClick={handleConfirmSingleImport}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {confirming
                    ? 'Saving Verified Records...'
                    : `Confirm & Import ${activePreview.rows.length} Records`}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Upload Audit History */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
            Imported Dataset History
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Tracks upload source, import timestamp, academic period, and validation flags
          </p>
        </div>

        {history.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No files have been confirmed and imported yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4">File Name</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Assessment / Period</th>
                  <th className="py-3 px-4 text-right">Rows</th>
                  <th className="py-3 px-4 text-right">Matched / New</th>
                  <th className="py-3 px-4">Validation</th>
                  <th className="py-3 px-4">Imported</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((f) => {
                  const isDeleting = deletingDatasetId === f.id;
                  return (
                    <tr key={f.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-medium text-[#0C1B3A]">{f.originalFileName}</td>
                      <td className="py-3 px-4 capitalize text-slate-700">{f.category}</td>
                      <td className="py-3 px-4 text-slate-700">{f.assessmentName}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{f.recordCount}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {f.matchedStudentCount} / {f.unmatchedStudentCount}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={
                            f.validationStatus === 'flagged'
                              ? 'text-amber-700 font-semibold'
                              : 'text-emerald-700 font-medium'
                          }
                        >
                          {f.validationStatus === 'flagged'
                            ? `Flagged (${f.flaggedCount} items)`
                            : 'Verified'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-500 font-mono tabular-nums">
                        {new Date(f.uploadedAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={Boolean(deletingDatasetId)}
                          onClick={() => setDatasetToRemove(f)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-50 border border-red-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {isDeleting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                          {isDeleting ? 'Removing...' : 'Remove'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Dataset Removal Confirmation Modal */}
      {datasetToRemove && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="remove-dataset-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 text-red-700 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3
                  id="remove-dataset-title"
                  className="font-display text-base font-bold text-[#0C1B3A]"
                >
                  Remove Imported Dataset
                </h3>
                <p className="text-sm text-slate-700 mt-1.5">
                  Are you sure you want to remove this dataset? This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1 text-slate-600">
              <div>
                <strong className="text-[#0C1B3A]">File:</strong> {datasetToRemove.originalFileName}
              </div>
              <div>
                <strong className="text-[#0C1B3A]">Category:</strong>{' '}
                <span className="capitalize">{datasetToRemove.category}</span> ·{' '}
                {datasetToRemove.assessmentName}
              </div>
              <div>
                <strong className="text-[#0C1B3A]">Imported Student Rows:</strong>{' '}
                {datasetToRemove.recordCount}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={Boolean(deletingDatasetId)}
                onClick={() => setDatasetToRemove(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingDatasetId)}
                onClick={handleConfirmRemoveDataset}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {deletingDatasetId === datasetToRemove.id ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Removing...
                  </>
                ) : (
                  'Confirm Remove'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PreviewTableBlock({ preview }: { preview: ParsedDatasetPreview }) {
  const [showAll, setShowAll] = useState(false);
  const subjectCols = preview.columns.filter((c) => c.detectedRole === 'subject');
  const visibleRows = showAll ? preview.rows : preview.rows.slice(0, 15);

  return (
    <div className="space-y-4">
      {/* Validation messages */}
      <div className="space-y-2">
        {preview.validationMessages.map((msg, i) => (
          <div
            key={i}
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-start gap-2 ${
              msg.level === 'error'
                ? 'bg-red-50 border-red-200 text-red-800'
                : msg.level === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            {msg.level === 'info' ? (
              <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#1D4ED8]" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            )}
            <span>{msg.message}</span>
          </div>
        ))}
      </div>

      {/* Metadata Strip */}
      <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
        <span>
          <strong className="text-[#0C1B3A]">Assessment:</strong> {preview.academicMetadata.assessmentName}
        </span>
        <span>·</span>
        <span>
          {preview.academicMetadata.programme} · {preview.academicMetadata.branch}
        </span>
        <span>·</span>
        <span>
          Year {preview.academicMetadata.year} / Sem {preview.academicMetadata.semester} / Sec{' '}
          {preview.academicMetadata.section}
        </span>
        {preview.academicMetadata.attendancePeriod && (
          <>
            <span>·</span>
            <span>Period: {preview.academicMetadata.attendancePeriod}</span>
          </>
        )}
      </div>

      {/* Extracted Data Table */}
      <div className="overflow-x-auto border border-slate-200 rounded-lg">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="py-2.5 px-3">#</th>
              <th className="py-2.5 px-3">Hall Ticket No</th>
              <th className="py-2.5 px-3">Section</th>
              {subjectCols.map((c) => (
                <th key={c.subjectCode || c.sourceHeader} className="py-2.5 px-2.5 text-right whitespace-nowrap">
                  <div>{c.subjectName}</div>
                  <div className="text-[10px] font-mono text-slate-400">{c.subjectCode}</div>
                </th>
              ))}
              <th className="py-2.5 px-3 text-right">Calculated</th>
              <th className="py-2.5 px-3 text-right">Supplied</th>
              <th className="py-2.5 px-3">Check</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleRows.map((row) => (
              <tr key={`${row.hallTicketNo}-${row.rowIndex}`} className="hover:bg-slate-50">
                <td className="py-2 px-3 font-mono text-slate-400 tabular-nums">{row.rowIndex}</td>
                <td className="py-2 px-3 font-mono font-semibold text-[#0C1B3A] tabular-nums whitespace-nowrap">
                  {row.hallTicketNo}
                </td>
                <td className="py-2 px-3 font-mono whitespace-nowrap">
                  {row.section ? (
                    <span className="text-slate-700">{row.section}</span>
                  ) : (
                    <span className="text-amber-700 font-medium">Missing</span>
                  )}
                </td>
                {subjectCols.map((c) => {
                  const code = (c.subjectCode || '').toUpperCase();
                  const cell = row.subjects[code];
                  return (
                    <td
                      key={code}
                      className={`py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                        cell?.status === 'absent'
                          ? 'text-red-700 font-semibold'
                          : cell?.status === 'missing'
                          ? 'text-slate-400'
                          : 'text-slate-800'
                      }`}
                    >
                      {cell ? cell.rawValue : '-'}
                    </td>
                  );
                })}
                <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-800">
                  {preview.category === 'attendance'
                    ? row.calculatedWithBracketObtained ?? row.calculatedObtained
                    : row.calculatedObtained}
                  /{row.calculatedMax}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-600">
                  {row.suppliedTotalRaw || '—'}
                  {row.suppliedPercentage !== null && row.suppliedPercentage !== undefined
                    ? ` (${row.suppliedPercentage}%)`
                    : ''}
                </td>
                <td className="py-2 px-3 whitespace-nowrap">
                  {row.discrepancyFlag ? (
                    <span className="text-amber-700 font-medium" title={row.discrepancyNote}>
                      Verify Flag
                    </span>
                  ) : (
                    <span className="text-emerald-700">OK</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {preview.rows.length > 15 && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setShowAll((s) => !s)}
            className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
          >
            {showAll
              ? 'Show first 15 rows'
              : `Show all ${preview.rows.length} extracted student rows`}
          </button>
        </div>
      )}
    </div>
  );
}
