import { CheckCircle2, Edit3, Plus, RefreshCw, Search, Trash2, Upload, X } from 'lucide-react';
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.ts';
import type { StudentRecord } from '../types/academic.ts';

interface StudentManagementPageProps {
  onOpenStudent: (hallTicketNo: string) => void;
  onStudentsChanged?: () => void;
}

export function StudentManagementPage({
  onOpenStudent,
  onStudentsChanged,
}: StudentManagementPageProps) {
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<StudentRecord | null>(null);
  const [adding, setAdding] = useState(false);
  const [formState, setFormState] = useState({
    hallTicketNo: '',
    fullName: '',
    email: '',
    programme: 'B.TECH',
    department: 'COMPUTER SCIENCE AND ENGINEERING',
    year: 'III',
    semester: 'I',
    section: 'III',
    academicBatch: '2024-2028',
  });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadStudents = useCallback(() => {
    setLoading(true);
    api
      .listStudents()
      .then((res) => setStudents(res.students))
      .catch((err) => {
        setStudents([]);
        setMessage({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to load students.',
        });
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadStudents();
  }, [loadStudents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.hallTicketNo.toLowerCase().includes(q) ||
        (s.fullName || '').toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q) ||
        s.department.toLowerCase().includes(q)
    );
  }, [students, search]);

  const openEdit = (s: StudentRecord) => {
    setAdding(false);
    setEditing(s);
    setFormState({
      hallTicketNo: s.hallTicketNo,
      fullName: s.fullName || '',
      email: s.email || '',
      programme: s.programme,
      department: s.department,
      year: s.year,
      semester: s.semester,
      section: s.section,
      academicBatch: s.academicBatch,
    });
  };

  const openAdd = () => {
    setEditing(null);
    setAdding(true);
    setFormState({
      hallTicketNo: '',
      fullName: '',
      email: '',
      programme: 'B.TECH',
      department: 'COMPUTER SCIENCE AND ENGINEERING',
      year: 'III',
      semester: 'I',
      section: 'III',
      academicBatch: '2024-2028',
    });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      if (editing) {
        await api.updateStudent(editing.hallTicketNo, formState);
        setMessage({ type: 'success', text: `Updated student record for ${editing.hallTicketNo}.` });
      } else {
        await api.createOrUpdateStudent(formState);
        setMessage({
          type: 'success',
          text: `Added student record for ${formState.hallTicketNo.toUpperCase()}.`,
        });
      }
      setEditing(null);
      setAdding(false);
      loadStudents();
      onStudentsChanged?.();
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save student record.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleMasterUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMessage(null);
    try {
      const res = await api.importStudentMaster(file);
      setMessage({
        type: 'success',
        text: `Processed ${res.totalProcessed} student master records (${res.updated} updated, ${res.created} created).`,
      });
      loadStudents();
      onStudentsChanged?.();
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Master file import failed.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleDelete = async (ht: string) => {
    setMessage(null);
    try {
      await api.deleteStudent(ht);
      setMessage({ type: 'success', text: `Removed student ${ht} and associated records.` });
      loadStudents();
      onStudentsChanged?.();
    } catch (err) {
      setMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete student.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0C1B3A]">Student Directory</h1>
          <p className="text-sm text-slate-600 mt-1">
            Hall Ticket Number is the common identifier across all datasets. Add names and emails manually or import a Student Master Excel/CSV sheet without inventing missing details.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={loadStudents}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-[#0C1B3A] text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <label className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-[#0C1B3A] text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0">
            <Upload className="w-3.5 h-3.5" />
            Import Student Master (XLSX/CSV)
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleMasterUpload}
              className="hidden"
            />
          </label>

          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#0C1B3A] hover:bg-[#132952] text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Student
          </button>
        </div>
      </div>

      {message && (
        <div
          className={`p-3.5 rounded-lg border text-sm flex items-center gap-2 ${
            message.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message.text}</span>
        </div>
      )}

      {/* Add / Edit Inline Panel */}
      {(adding || editing) && (
        <form
          onSubmit={handleSave}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="font-display text-base font-semibold text-[#0C1B3A]">
              {editing ? `Edit Student — ${editing.hallTicketNo}` : 'Add New Student Record'}
            </h2>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setAdding(false);
              }}
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Hall Ticket Number *
              </label>
              <input
                type="text"
                required
                disabled={Boolean(editing)}
                value={formState.hallTicketNo}
                onChange={(e) =>
                  setFormState({ ...formState, hallTicketNo: e.target.value.toUpperCase() })
                }
                placeholder="24501A05D3"
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Full Name</label>
              <input
                type="text"
                value={formState.fullName}
                onChange={(e) => setFormState({ ...formState, fullName: e.target.value })}
                placeholder="Optional until provided"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Email Address</label>
              <input
                type="email"
                value={formState.email}
                onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                placeholder="student@college.edu"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Academic Batch</label>
              <input
                type="text"
                value={formState.academicBatch}
                onChange={(e) => setFormState({ ...formState, academicBatch: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Department</label>
              <input
                type="text"
                value={formState.department}
                onChange={(e) => setFormState({ ...formState, department: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Year / Sem</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={formState.year}
                  onChange={(e) => setFormState({ ...formState, year: e.target.value })}
                  placeholder="III"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={formState.semester}
                  onChange={(e) => setFormState({ ...formState, semester: e.target.value })}
                  placeholder="I"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Section</label>
              <input
                type="text"
                value={formState.section}
                onChange={(e) => setFormState({ ...formState, section: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setAdding(false);
              }}
              className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Student'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            Showing <span className="font-mono font-semibold text-[#0C1B3A]">{filtered.length}</span> of{' '}
            <span className="font-mono font-semibold text-[#0C1B3A]">{students.length}</span> students
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Hall Ticket, name, email..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading students...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {students.length === 0
              ? 'No student records found in the database. Import a Student Master file, import academic datasets, or add students manually.'
              : 'No student records match your current search.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4">Hall Ticket Number</th>
                  <th className="py-3 px-4">Full Name</th>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Class</th>
                  <th className="py-3 px-4">Batch</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => (
                  <tr key={s.hallTicketNo} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => onOpenStudent(s.hallTicketNo)}
                        className="font-mono font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                      >
                        {s.hallTicketNo}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-slate-800">
                      {s.fullName || <span className="text-slate-400">Not provided</span>}
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {s.email || <span className="text-slate-400">Not provided</span>}
                    </td>
                    <td className="py-3 px-4 text-slate-700">{s.department}</td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      {s.programme} · Yr {s.year} · Sem {s.semester} · Sec {s.section}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">{s.academicBatch}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEdit(s)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-slate-700 hover:text-[#0C1B3A] cursor-pointer"
                        title="Edit student details"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(s.hallTicketNo)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-red-600 hover:text-red-800 ml-1 cursor-pointer"
                        title="Delete student"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
