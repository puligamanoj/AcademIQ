import crypto from 'crypto';
import fs from 'fs';
import mongoose from 'mongoose';
import path from 'path';
import {
  AcademicRecordModel,
  AppSettingsModel,
  AssignmentRecordModel,
  AttendanceRecordModel,
  PerformanceReportModel,
  StudentModel,
  UploadedFileModel,
  UserModel,
} from '../models/schemas.ts';
import type {
  AppSettings,
  AttendanceRecord,
  MarkRecord,
  PerformanceReportRecord,
  StudentRecord,
  UploadedFileRecord,
  UserRole,
} from '../../src/types/academic.ts';

export interface StoredUser {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  fullName: string;
  hallTicketNo?: string;
  department?: string;
  createdAt: string;
}

interface LocalDbSnapshot {
  users: StoredUser[];
  students: StudentRecord[];
  academicRecords: MarkRecord[];
  assignmentRecords: MarkRecord[];
  attendanceRecords: AttendanceRecord[];
  uploadedFiles: UploadedFileRecord[];
  performanceReports: PerformanceReportRecord[];
  settings: AppSettings;
}

const DEFAULT_SETTINGS: AppSettings = {
  weights: { descriptive: 50, assignment: 20, attendance: 30 },
  collegeName: 'B.Tech Academic Performance Cell',
  departmentDefault: 'COMPUTER SCIENCE AND ENGINEERING',
  updatedAt: new Date().toISOString(),
};

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');
const LOCAL_DB_PATH = path.join(DATA_DIR, 'academiq-store.json');

class AcademicDataStore {
  private mode: 'mongodb' | 'local' = 'local';
  private db: LocalDbSnapshot = {
    users: [],
    students: [],
    academicRecords: [],
    assignmentRecords: [],
    attendanceRecords: [],
    uploadedFiles: [],
    performanceReports: [],
    settings: { ...DEFAULT_SETTINGS },
  };
  private initialized = false;
  // O(1) in-memory lookup indexes for local mode (rebuilt on init and mutations)
  private studentsByHt = new Map<string, StudentRecord>();
  private academicByHt = new Map<string, MarkRecord[]>();
  private assignmentsByHt = new Map<string, MarkRecord[]>();
  private attendanceByHt = new Map<string, AttendanceRecord[]>();

  private rebuildLocalIndexes(): void {
    if (this.mode !== 'local') return;
    this.studentsByHt.clear();
    for (const s of this.db.students) {
      this.studentsByHt.set(s.hallTicketNo, s);
    }
    this.academicByHt.clear();
    for (const r of this.db.academicRecords) {
      const list = this.academicByHt.get(r.hallTicketNo);
      if (list) list.push(r);
      else this.academicByHt.set(r.hallTicketNo, [r]);
    }
    this.assignmentsByHt.clear();
    for (const r of this.db.assignmentRecords) {
      const list = this.assignmentsByHt.get(r.hallTicketNo);
      if (list) list.push(r);
      else this.assignmentsByHt.set(r.hallTicketNo, [r]);
    }
    this.attendanceByHt.clear();
    for (const r of this.db.attendanceRecords) {
      const list = this.attendanceByHt.get(r.hallTicketNo);
      if (list) list.push(r);
      else this.attendanceByHt.set(r.hallTicketNo, [r]);
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;

    const mongoUri = process.env.MONGODB_URI?.trim();
    if (mongoUri) {
      await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 8000 });
      this.mode = 'mongodb';
      this.initialized = true;
      console.log('[DB] Connected to MongoDB Atlas');
      return;
    }

    this.mode = 'local';
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(LOCAL_DB_PATH)) {
      try {
        const raw = fs.readFileSync(LOCAL_DB_PATH, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<LocalDbSnapshot>;
        this.db = {
          users: parsed.users ?? [],
          students: parsed.students ?? [],
          academicRecords: parsed.academicRecords ?? [],
          assignmentRecords: parsed.assignmentRecords ?? [],
          attendanceRecords: parsed.attendanceRecords ?? [],
          uploadedFiles: parsed.uploadedFiles ?? [],
          performanceReports: parsed.performanceReports ?? [],
          settings: parsed.settings ?? { ...DEFAULT_SETTINGS },
        };
      } catch {
        this.persistLocal();
      }
    } else {
      this.persistLocal();
    }
    this.rebuildLocalIndexes();
    this.initialized = true;
    console.log('[DB] Local persistent store ready');
  }

  getMode(): 'mongodb' | 'local' {
    return this.mode;
  }

  private persistLocal(): void {
    if (this.mode !== 'local') return;
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    // Compact JSON reduces write latency and disk footprint
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(this.db), 'utf-8');
  }

  private newId(): string {
    return crypto.randomBytes(12).toString('hex');
  }

  // ---------------- USERS ----------------

  async countTeachers(): Promise<number> {
    if (this.mode === 'mongodb') {
      return UserModel.countDocuments({ role: 'teacher' });
    }
    return this.db.users.filter((u) => u.role === 'teacher').length;
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const clean = email.trim().toLowerCase();
    if (this.mode === 'mongodb') {
      const doc = await UserModel.findOne({ email: clean }).lean();
      if (!doc) return null;
      return {
        id: String(doc._id),
        email: doc.email,
        passwordHash: doc.passwordHash,
        role: doc.role as UserRole,
        fullName: doc.fullName,
        hallTicketNo: doc.hallTicketNo ?? undefined,
        department: doc.department ?? undefined,
        createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
      };
    }
    return this.db.users.find((u) => u.email === clean) ?? null;
  }

  async findUserByHallTicket(hallTicketNo: string): Promise<StoredUser | null> {
    const clean = hallTicketNo.trim().toUpperCase();
    if (this.mode === 'mongodb') {
      const doc = await UserModel.findOne({ hallTicketNo: clean }).lean();
      if (!doc) return null;
      return {
        id: String(doc._id),
        email: doc.email,
        passwordHash: doc.passwordHash,
        role: doc.role as UserRole,
        fullName: doc.fullName,
        hallTicketNo: doc.hallTicketNo ?? undefined,
        department: doc.department ?? undefined,
        createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
      };
    }
    return this.db.users.find((u) => u.hallTicketNo === clean) ?? null;
  }

  async findUserById(id: string): Promise<StoredUser | null> {
    if (this.mode === 'mongodb') {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const doc = await UserModel.findById(id).lean();
      if (!doc) return null;
      return {
        id: String(doc._id),
        email: doc.email,
        passwordHash: doc.passwordHash,
        role: doc.role as UserRole,
        fullName: doc.fullName,
        hallTicketNo: doc.hallTicketNo ?? undefined,
        department: doc.department ?? undefined,
        createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
      };
    }
    return this.db.users.find((u) => u.id === id) ?? null;
  }

  async createUser(input: Omit<StoredUser, 'id' | 'createdAt'>): Promise<StoredUser> {
    const email = input.email.trim().toLowerCase();
    const hallTicketNo = input.hallTicketNo ? input.hallTicketNo.trim().toUpperCase() : undefined;

    if (this.mode === 'mongodb') {
      const doc = await UserModel.create({
        ...input,
        email,
        hallTicketNo,
      });
      return {
        id: String(doc._id),
        email: doc.email,
        passwordHash: doc.passwordHash,
        role: doc.role as UserRole,
        fullName: doc.fullName,
        hallTicketNo: doc.hallTicketNo ?? undefined,
        department: doc.department ?? undefined,
        createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
      };
    }

    const user: StoredUser = {
      ...input,
      email,
      hallTicketNo,
      id: this.newId(),
      createdAt: new Date().toISOString(),
    };
    this.db.users.push(user);
    this.persistLocal();
    return user;
  }

  // ---------------- STUDENTS ----------------

  async listStudents(filters?: {
    department?: string;
    year?: string;
    semester?: string;
    section?: string;
  }): Promise<StudentRecord[]> {
    let students: StudentRecord[];
    if (this.mode === 'mongodb') {
      const docs = await StudentModel.find()
        .select('studentId hallTicketNo fullName email programme department year semester section academicBatch source createdAt updatedAt')
        .sort({ hallTicketNo: 1 })
        .lean();
      students = docs.map((d) => ({
        id: String(d._id),
        studentId: d.studentId,
        hallTicketNo: d.hallTicketNo,
        fullName: d.fullName ?? undefined,
        email: d.email ?? undefined,
        programme: d.programme,
        department: d.department,
        year: d.year,
        semester: d.semester,
        section: d.section,
        academicBatch: d.academicBatch,
        source: (d.source as StudentRecord['source']) ?? undefined,
        createdAt: d.createdAt ? new Date(d.createdAt).toISOString() : new Date().toISOString(),
        updatedAt: d.updatedAt ? new Date(d.updatedAt).toISOString() : new Date().toISOString(),
      }));
    } else {
      students = [...this.db.students].sort((a, b) => a.hallTicketNo.localeCompare(b.hallTicketNo));
    }

    if (!filters) return students;
    const dept = filters.department?.toUpperCase();
    const yr = filters.year?.toUpperCase();
    const sem = filters.semester?.toUpperCase();
    const sec = filters.section?.toUpperCase();
    return students.filter((s) => {
      if (dept && s.department.toUpperCase() !== dept) return false;
      if (yr && s.year.toUpperCase() !== yr) return false;
      if (sem && s.semester.toUpperCase() !== sem) return false;
      if (sec && s.section.toUpperCase() !== sec) return false;
      return true;
    });
  }

  async findStudentByHallTicket(hallTicketNo: string): Promise<StudentRecord | null> {
    const ht = hallTicketNo.trim().toUpperCase();
    if (this.mode === 'mongodb') {
      const d = await StudentModel.findOne({ hallTicketNo: ht }).select('-__v').lean();
      if (!d) return null;
      return {
        id: String(d._id),
        studentId: d.studentId,
        hallTicketNo: d.hallTicketNo,
        fullName: d.fullName ?? undefined,
        email: d.email ?? undefined,
        programme: d.programme,
        department: d.department,
        year: d.year,
        semester: d.semester,
        section: d.section,
        academicBatch: d.academicBatch,
        createdAt: d.createdAt ? new Date(d.createdAt).toISOString() : new Date().toISOString(),
        updatedAt: d.updatedAt ? new Date(d.updatedAt).toISOString() : new Date().toISOString(),
      };
    }
    return this.studentsByHt.get(ht) ?? null;
  }

  async upsertStudent(
    input: Partial<StudentRecord> & { hallTicketNo: string }
  ): Promise<{ student: StudentRecord; created: boolean }> {
    const ht = input.hallTicketNo.trim().toUpperCase();
    const now = new Date().toISOString();

    if (this.mode === 'mongodb') {
      const existing = await StudentModel.findOne({ hallTicketNo: ht });
      if (existing) {
        if (input.fullName !== undefined && input.fullName.trim()) existing.fullName = input.fullName.trim();
        if (input.email !== undefined && input.email.trim()) existing.email = input.email.trim().toLowerCase();
        if (input.programme) existing.programme = input.programme;
        if (input.department) existing.department = input.department;
        if (input.year) existing.year = input.year;
        if (input.semester) existing.semester = input.semester;
        if (input.section !== undefined) existing.section = input.section;
        if (input.academicBatch) existing.academicBatch = input.academicBatch;
        if (input.source && input.source !== 'dataset') existing.source = input.source;
        await existing.save();
        return {
          created: false,
          student: {
            id: String(existing._id),
            studentId: existing.studentId,
            hallTicketNo: existing.hallTicketNo,
            fullName: existing.fullName ?? undefined,
            email: existing.email ?? undefined,
            programme: existing.programme,
            department: existing.department,
            year: existing.year,
            semester: existing.semester,
            section: existing.section,
            academicBatch: existing.academicBatch,
            source: (existing.source as StudentRecord['source']) ?? undefined,
            createdAt: existing.createdAt ? new Date(existing.createdAt).toISOString() : now,
            updatedAt: now,
          },
        };
      }
      const batchPrefix = ht.slice(0, 2);
      const batchYear = /^\d{2}$/.test(batchPrefix) ? `20${batchPrefix}-20${Number(batchPrefix) + 4}` : '2024-2028';
      const createdDoc = await StudentModel.create({
        studentId: input.studentId || `STU-${ht}`,
        hallTicketNo: ht,
        fullName: input.fullName?.trim() || undefined,
        email: input.email?.trim().toLowerCase() || undefined,
        programme: input.programme || 'B.TECH',
        department: input.department || 'COMPUTER SCIENCE AND ENGINEERING',
        year: input.year || 'III',
        semester: input.semester || 'I',
        section: input.section !== undefined ? input.section : '',
        academicBatch: input.academicBatch || batchYear,
        source: input.source || 'dataset',
      });
      return {
        created: true,
        student: {
          id: String(createdDoc._id),
          studentId: createdDoc.studentId,
          hallTicketNo: createdDoc.hallTicketNo,
          fullName: createdDoc.fullName ?? undefined,
          email: createdDoc.email ?? undefined,
          programme: createdDoc.programme,
          department: createdDoc.department,
          year: createdDoc.year,
          semester: createdDoc.semester,
          section: createdDoc.section,
          academicBatch: createdDoc.academicBatch,
          source: (createdDoc.source as StudentRecord['source']) ?? undefined,
          createdAt: now,
          updatedAt: now,
        },
      };
    }

    const idx = this.db.students.findIndex((s) => s.hallTicketNo === ht);
    if (idx >= 0) {
      const prev = this.db.students[idx];
      const updated: StudentRecord = {
        ...prev,
        fullName: input.fullName !== undefined && input.fullName.trim() ? input.fullName.trim() : prev.fullName,
        email: input.email !== undefined && input.email.trim() ? input.email.trim().toLowerCase() : prev.email,
        programme: input.programme || prev.programme,
        department: input.department || prev.department,
        year: input.year || prev.year,
        semester: input.semester || prev.semester,
        section: input.section !== undefined ? input.section : prev.section,
        academicBatch: input.academicBatch || prev.academicBatch,
        source: input.source && input.source !== 'dataset' ? input.source : prev.source,
        updatedAt: now,
      };
      this.db.students[idx] = updated;
      this.studentsByHt.set(ht, updated);
      this.persistLocal();
      return { student: updated, created: false };
    }

    const batchPrefix = ht.slice(0, 2);
    const batchYear = /^\d{2}$/.test(batchPrefix) ? `20${batchPrefix}-20${Number(batchPrefix) + 4}` : '2024-2028';
    const created: StudentRecord = {
      id: this.newId(),
      studentId: input.studentId || `STU-${ht}`,
      hallTicketNo: ht,
      fullName: input.fullName?.trim() || undefined,
      email: input.email?.trim().toLowerCase() || undefined,
      programme: input.programme || 'B.TECH',
      department: input.department || 'COMPUTER SCIENCE AND ENGINEERING',
      year: input.year || 'III',
      semester: input.semester || 'I',
      section: input.section !== undefined ? input.section : '',
      academicBatch: input.academicBatch || batchYear,
      source: input.source || 'dataset',
      createdAt: now,
      updatedAt: now,
    };
    this.db.students.push(created);
    this.studentsByHt.set(ht, created);
    this.persistLocal();
    return { student: created, created: true };
  }

  async deleteStudent(hallTicketNo: string): Promise<boolean> {
    const ht = hallTicketNo.trim().toUpperCase();
    if (this.mode === 'mongodb') {
      const res = await StudentModel.deleteOne({ hallTicketNo: ht });
      await AcademicRecordModel.deleteMany({ hallTicketNo: ht });
      await AssignmentRecordModel.deleteMany({ hallTicketNo: ht });
      await AttendanceRecordModel.deleteMany({ hallTicketNo: ht });
      return res.deletedCount > 0;
    }
    const before = this.db.students.length;
    this.db.students = this.db.students.filter((s) => s.hallTicketNo !== ht);
    this.db.academicRecords = this.db.academicRecords.filter((r) => r.hallTicketNo !== ht);
    this.db.assignmentRecords = this.db.assignmentRecords.filter((r) => r.hallTicketNo !== ht);
    this.db.attendanceRecords = this.db.attendanceRecords.filter((r) => r.hallTicketNo !== ht);
    this.rebuildLocalIndexes();
    this.persistLocal();
    return this.db.students.length < before;
  }

  // ---------------- ACADEMIC (DESCRIPTIVE) RECORDS ----------------

  async listAcademicRecords(
    hallTicketNo?: string,
    opts?: { hallTicketNos?: string[]; forEvaluation?: boolean }
  ): Promise<MarkRecord[]> {
    const ht = hallTicketNo?.trim().toUpperCase();
    const htList = opts?.hallTicketNos?.map((h) => h.trim().toUpperCase()).filter(Boolean);
    if (this.mode === 'mongodb') {
      const query: Record<string, unknown> = ht
        ? { hallTicketNo: ht }
        : htList && htList.length > 0
        ? { hallTicketNo: { $in: htList } }
        : {};
      const projection = opts?.forEvaluation
        ? 'hallTicketNo assessmentName subjectCode subjectName marksObtained maxMarks status rawValue suppliedTotalObtained suppliedTotalMax suppliedPercentage semester section year department uploadFileId'
        : '-__v';
      const docs = await AcademicRecordModel.find(query).select(projection).lean();
      return docs.map((d) => ({
        id: d._id ? String(d._id) : '',
        hallTicketNo: d.hallTicketNo,
        assessmentName: d.assessmentName,
        subjectCode: d.subjectCode,
        subjectName: d.subjectName,
        marksObtained: d.marksObtained ?? null,
        maxMarks: d.maxMarks,
        percentage: d.percentage ?? null,
        status: d.status as 'present' | 'absent' | 'missing',
        rawValue: d.rawValue,
        suppliedTotalObtained: d.suppliedTotalObtained ?? null,
        suppliedTotalMax: d.suppliedTotalMax ?? null,
        suppliedPercentage: d.suppliedPercentage ?? null,
        programme: d.programme ?? '',
        department: d.department ?? '',
        year: d.year ?? '',
        semester: d.semester ?? '',
        section: d.section ?? '',
        uploadFileId: d.uploadFileId ?? '',
        importedAt: d.importedAt ? new Date(d.importedAt).toISOString() : '',
      }));
    }
    if (ht) return [...(this.academicByHt.get(ht) ?? [])];
    if (htList && htList.length > 0) {
      const out: MarkRecord[] = [];
      for (const h of htList) {
        const list = this.academicByHt.get(h);
        if (list) out.push(...list);
      }
      return out;
    }
    return [...this.db.academicRecords];
  }

  async insertAcademicRecords(
    records: Omit<MarkRecord, 'id'>[],
    allowOverwrite = false
  ): Promise<{ inserted: number; skippedDuplicates: number }> {
    let inserted = 0;
    let skippedDuplicates = 0;
    if (records.length === 0) return { inserted, skippedDuplicates };

    if (this.mode === 'mongodb') {
      const uniqueHts = Array.from(new Set(records.map((r) => r.hallTicketNo.toUpperCase())));
      const uniqueAssessments = Array.from(new Set(records.map((r) => r.assessmentName)));
      const existingDocs = await AcademicRecordModel.find({
        hallTicketNo: { $in: uniqueHts },
        assessmentName: { $in: uniqueAssessments },
      })
        .select('hallTicketNo assessmentName subjectCode')
        .lean();

      const existingKeys = new Set(
        existingDocs.map(
          (d) => `${d.hallTicketNo}::${d.assessmentName}::${d.subjectCode}`
        )
      );

      const toInsert: Omit<MarkRecord, 'id'>[] = [];
      const toOverwrite: Array<{ filter: Record<string, string>; doc: Omit<MarkRecord, 'id'> }> = [];

      for (const r of records) {
        const key = `${r.hallTicketNo.toUpperCase()}::${r.assessmentName}::${r.subjectCode.toUpperCase()}`;
        if (existingKeys.has(key)) {
          if (allowOverwrite) {
            toOverwrite.push({
              filter: {
                hallTicketNo: r.hallTicketNo.toUpperCase(),
                assessmentName: r.assessmentName,
                subjectCode: r.subjectCode.toUpperCase(),
              },
              doc: r,
            });
          } else {
            skippedDuplicates++;
          }
        } else {
          existingKeys.add(key);
          toInsert.push(r);
        }
      }

      if (toInsert.length > 0) {
        await AcademicRecordModel.insertMany(toInsert, { ordered: false });
        inserted += toInsert.length;
      }
      if (toOverwrite.length > 0) {
        await AcademicRecordModel.bulkWrite(
          toOverwrite.map((item) => ({
            updateOne: {
              filter: item.filter,
              update: { $set: item.doc },
            },
          })),
          { ordered: false }
        );
        inserted += toOverwrite.length;
      }
      return { inserted, skippedDuplicates };
    }

    for (const r of records) {
      const idx = this.db.academicRecords.findIndex(
        (x) =>
          x.hallTicketNo === r.hallTicketNo.toUpperCase() &&
          x.assessmentName === r.assessmentName &&
          x.subjectCode === r.subjectCode.toUpperCase()
      );
      if (idx >= 0) {
        if (allowOverwrite) {
          this.db.academicRecords[idx] = { ...r, id: this.db.academicRecords[idx].id };
          inserted++;
        } else {
          skippedDuplicates++;
        }
      } else {
        this.db.academicRecords.push({ ...r, id: this.newId() });
        inserted++;
      }
    }
    this.rebuildLocalIndexes();
    this.persistLocal();
    return { inserted, skippedDuplicates };
  }

  // ---------------- ASSIGNMENT RECORDS ----------------

  async listAssignmentRecords(
    hallTicketNo?: string,
    opts?: { hallTicketNos?: string[]; forEvaluation?: boolean }
  ): Promise<MarkRecord[]> {
    const ht = hallTicketNo?.trim().toUpperCase();
    const htList = opts?.hallTicketNos?.map((h) => h.trim().toUpperCase()).filter(Boolean);
    if (this.mode === 'mongodb') {
      const query: Record<string, unknown> = ht
        ? { hallTicketNo: ht }
        : htList && htList.length > 0
        ? { hallTicketNo: { $in: htList } }
        : {};
      const projection = opts?.forEvaluation
        ? 'hallTicketNo assessmentName subjectCode subjectName marksObtained maxMarks status rawValue suppliedTotalObtained suppliedTotalMax suppliedPercentage semester section year department uploadFileId'
        : '-__v';
      const docs = await AssignmentRecordModel.find(query).select(projection).lean();
      return docs.map((d) => ({
        id: d._id ? String(d._id) : '',
        hallTicketNo: d.hallTicketNo,
        assessmentName: d.assessmentName,
        subjectCode: d.subjectCode,
        subjectName: d.subjectName,
        marksObtained: d.marksObtained ?? null,
        maxMarks: d.maxMarks,
        percentage: d.percentage ?? null,
        status: d.status as 'present' | 'absent' | 'missing',
        rawValue: d.rawValue,
        suppliedTotalObtained: d.suppliedTotalObtained ?? null,
        suppliedTotalMax: d.suppliedTotalMax ?? null,
        suppliedPercentage: d.suppliedPercentage ?? null,
        programme: d.programme ?? '',
        department: d.department ?? '',
        year: d.year ?? '',
        semester: d.semester ?? '',
        section: d.section ?? '',
        uploadFileId: d.uploadFileId ?? '',
        importedAt: d.importedAt ? new Date(d.importedAt).toISOString() : '',
      }));
    }
    if (ht) return [...(this.assignmentsByHt.get(ht) ?? [])];
    if (htList && htList.length > 0) {
      const out: MarkRecord[] = [];
      for (const h of htList) {
        const list = this.assignmentsByHt.get(h);
        if (list) out.push(...list);
      }
      return out;
    }
    return [...this.db.assignmentRecords];
  }

  async insertAssignmentRecords(
    records: Omit<MarkRecord, 'id'>[],
    allowOverwrite = false
  ): Promise<{ inserted: number; skippedDuplicates: number }> {
    let inserted = 0;
    let skippedDuplicates = 0;
    if (records.length === 0) return { inserted, skippedDuplicates };

    if (this.mode === 'mongodb') {
      const uniqueHts = Array.from(new Set(records.map((r) => r.hallTicketNo.toUpperCase())));
      const uniqueAssessments = Array.from(new Set(records.map((r) => r.assessmentName)));
      const existingDocs = await AssignmentRecordModel.find({
        hallTicketNo: { $in: uniqueHts },
        assessmentName: { $in: uniqueAssessments },
      })
        .select('hallTicketNo assessmentName subjectCode')
        .lean();

      const existingKeys = new Set(
        existingDocs.map(
          (d) => `${d.hallTicketNo}::${d.assessmentName}::${d.subjectCode}`
        )
      );

      const toInsert: Omit<MarkRecord, 'id'>[] = [];
      const toOverwrite: Array<{ filter: Record<string, string>; doc: Omit<MarkRecord, 'id'> }> = [];

      for (const r of records) {
        const key = `${r.hallTicketNo.toUpperCase()}::${r.assessmentName}::${r.subjectCode.toUpperCase()}`;
        if (existingKeys.has(key)) {
          if (allowOverwrite) {
            toOverwrite.push({
              filter: {
                hallTicketNo: r.hallTicketNo.toUpperCase(),
                assessmentName: r.assessmentName,
                subjectCode: r.subjectCode.toUpperCase(),
              },
              doc: r,
            });
          } else {
            skippedDuplicates++;
          }
        } else {
          existingKeys.add(key);
          toInsert.push(r);
        }
      }

      if (toInsert.length > 0) {
        await AssignmentRecordModel.insertMany(toInsert, { ordered: false });
        inserted += toInsert.length;
      }
      if (toOverwrite.length > 0) {
        await AssignmentRecordModel.bulkWrite(
          toOverwrite.map((item) => ({
            updateOne: {
              filter: item.filter,
              update: { $set: item.doc },
            },
          })),
          { ordered: false }
        );
        inserted += toOverwrite.length;
      }
      return { inserted, skippedDuplicates };
    }

    for (const r of records) {
      const idx = this.db.assignmentRecords.findIndex(
        (x) =>
          x.hallTicketNo === r.hallTicketNo.toUpperCase() &&
          x.assessmentName === r.assessmentName &&
          x.subjectCode === r.subjectCode.toUpperCase()
      );
      if (idx >= 0) {
        if (allowOverwrite) {
          this.db.assignmentRecords[idx] = { ...r, id: this.db.assignmentRecords[idx].id };
          inserted++;
        } else {
          skippedDuplicates++;
        }
      } else {
        this.db.assignmentRecords.push({ ...r, id: this.newId() });
        inserted++;
      }
    }
    this.rebuildLocalIndexes();
    this.persistLocal();
    return { inserted, skippedDuplicates };
  }

  // ---------------- ATTENDANCE RECORDS ----------------

  async listAttendanceRecords(
    hallTicketNo?: string,
    opts?: { hallTicketNos?: string[]; forEvaluation?: boolean }
  ): Promise<AttendanceRecord[]> {
    const ht = hallTicketNo?.trim().toUpperCase();
    const htList = opts?.hallTicketNos?.map((h) => h.trim().toUpperCase()).filter(Boolean);
    if (this.mode === 'mongodb') {
      const query: Record<string, unknown> = ht
        ? { hallTicketNo: ht }
        : htList && htList.length > 0
        ? { hallTicketNo: { $in: htList } }
        : {};
      const projection = opts?.forEvaluation
        ? 'hallTicketNo attendancePeriod subjectCode subjectName classesAttended bracketedValue totalClasses status rawValue hasBracketedValue verificationFlagged discrepancyFlag discrepancyNote suppliedTotalAttended suppliedTotalClasses suppliedPercentage semester section year department uploadFileId'
        : '-__v';
      const docs = await AttendanceRecordModel.find(query).select(projection).lean();
      return docs.map((d) => ({
        id: d._id ? String(d._id) : '',
        hallTicketNo: d.hallTicketNo,
        attendancePeriod: d.attendancePeriod,
        subjectCode: d.subjectCode,
        subjectName: d.subjectName,
        classesAttended: d.classesAttended ?? null,
        bracketedValue: d.bracketedValue ?? null,
        totalClasses: d.totalClasses ?? null,
        percentage: d.percentage ?? null,
        status: d.status as 'present' | 'missing',
        rawValue: d.rawValue,
        hasBracketedValue: Boolean(d.hasBracketedValue),
        verificationFlagged: Boolean(d.verificationFlagged),
        suppliedTotalAttended: d.suppliedTotalAttended ?? null,
        suppliedTotalClasses: d.suppliedTotalClasses ?? null,
        suppliedPercentage: d.suppliedPercentage ?? null,
        calculatedBaseAttended: d.calculatedBaseAttended ?? null,
        calculatedWithBracketAttended: d.calculatedWithBracketAttended ?? null,
        calculatedTotalClasses: d.calculatedTotalClasses ?? null,
        discrepancyFlag: Boolean(d.discrepancyFlag),
        discrepancyNote: d.discrepancyNote ?? undefined,
        programme: d.programme ?? '',
        department: d.department ?? '',
        year: d.year ?? '',
        semester: d.semester ?? '',
        section: d.section ?? '',
        uploadFileId: d.uploadFileId ?? '',
        importedAt: d.importedAt ? new Date(d.importedAt).toISOString() : '',
      }));
    }
    if (ht) return [...(this.attendanceByHt.get(ht) ?? [])];
    if (htList && htList.length > 0) {
      const out: AttendanceRecord[] = [];
      for (const h of htList) {
        const list = this.attendanceByHt.get(h);
        if (list) out.push(...list);
      }
      return out;
    }
    return [...this.db.attendanceRecords];
  }

  async insertAttendanceRecords(
    records: Omit<AttendanceRecord, 'id'>[],
    allowOverwrite = false
  ): Promise<{ inserted: number; skippedDuplicates: number }> {
    let inserted = 0;
    let skippedDuplicates = 0;
    if (records.length === 0) return { inserted, skippedDuplicates };

    if (this.mode === 'mongodb') {
      const uniqueHts = Array.from(new Set(records.map((r) => r.hallTicketNo.toUpperCase())));
      const uniquePeriods = Array.from(new Set(records.map((r) => r.attendancePeriod)));
      const existingDocs = await AttendanceRecordModel.find({
        hallTicketNo: { $in: uniqueHts },
        attendancePeriod: { $in: uniquePeriods },
      })
        .select('hallTicketNo attendancePeriod subjectCode')
        .lean();

      const existingKeys = new Set(
        existingDocs.map(
          (d) => `${d.hallTicketNo}::${d.attendancePeriod}::${d.subjectCode}`
        )
      );

      const toInsert: Omit<AttendanceRecord, 'id'>[] = [];
      const toOverwrite: Array<{ filter: Record<string, string>; doc: Omit<AttendanceRecord, 'id'> }> = [];

      for (const r of records) {
        const key = `${r.hallTicketNo.toUpperCase()}::${r.attendancePeriod}::${r.subjectCode.toUpperCase()}`;
        if (existingKeys.has(key)) {
          if (allowOverwrite) {
            toOverwrite.push({
              filter: {
                hallTicketNo: r.hallTicketNo.toUpperCase(),
                attendancePeriod: r.attendancePeriod,
                subjectCode: r.subjectCode.toUpperCase(),
              },
              doc: r,
            });
          } else {
            skippedDuplicates++;
          }
        } else {
          existingKeys.add(key);
          toInsert.push(r);
        }
      }

      if (toInsert.length > 0) {
        await AttendanceRecordModel.insertMany(toInsert, { ordered: false });
        inserted += toInsert.length;
      }
      if (toOverwrite.length > 0) {
        await AttendanceRecordModel.bulkWrite(
          toOverwrite.map((item) => ({
            updateOne: {
              filter: item.filter,
              update: { $set: item.doc },
            },
          })),
          { ordered: false }
        );
        inserted += toOverwrite.length;
      }
      return { inserted, skippedDuplicates };
    }

    for (const r of records) {
      const idx = this.db.attendanceRecords.findIndex(
        (x) =>
          x.hallTicketNo === r.hallTicketNo.toUpperCase() &&
          x.attendancePeriod === r.attendancePeriod &&
          x.subjectCode === r.subjectCode.toUpperCase()
      );
      if (idx >= 0) {
        if (allowOverwrite) {
          this.db.attendanceRecords[idx] = { ...r, id: this.db.attendanceRecords[idx].id };
          inserted++;
        } else {
          skippedDuplicates++;
        }
      } else {
        this.db.attendanceRecords.push({ ...r, id: this.newId() });
        inserted++;
      }
    }
    this.rebuildLocalIndexes();
    this.persistLocal();
    return { inserted, skippedDuplicates };
  }

  // ---------------- UPLOADED FILES ----------------

  async listUploadedFiles(): Promise<UploadedFileRecord[]> {
    if (this.mode === 'mongodb') {
      const docs = await UploadedFileModel.find().sort({ uploadedAt: -1 }).lean();
      return docs.map((d) => ({
        id: String(d._id),
        originalFileName: d.originalFileName,
        category: d.category as UploadedFileRecord['category'],
        assessmentName: d.assessmentName,
        fileFormat: d.fileFormat,
        academicMetadata: d.academicMetadata,
        recordCount: d.recordCount,
        matchedStudentCount: d.matchedStudentCount,
        unmatchedStudentCount: d.unmatchedStudentCount,
        flaggedCount: d.flaggedCount,
        validationStatus: d.validationStatus as 'verified' | 'flagged',
        uploadedBy: d.uploadedBy,
        uploadedAt: d.uploadedAt ? new Date(d.uploadedAt).toISOString() : new Date().toISOString(),
        fileHash: d.fileHash,
      }));
    }
    return [...this.db.uploadedFiles].sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  }

  async findUploadedFileByHashOrAssessment(
    fileHash: string,
    category: string,
    assessmentName: string
  ): Promise<UploadedFileRecord | null> {
    const files = await this.listUploadedFiles();
    return (
      files.find(
        (f) =>
          f.fileHash === fileHash ||
          (f.category === category && f.assessmentName.toLowerCase() === assessmentName.toLowerCase())
      ) ?? null
    );
  }

  async createUploadedFile(input: Omit<UploadedFileRecord, 'id'>): Promise<UploadedFileRecord> {
    if (this.mode === 'mongodb') {
      const doc = await UploadedFileModel.create(input);
      return {
        ...input,
        id: String(doc._id),
      };
    }
    const rec: UploadedFileRecord = { ...input, id: this.newId() };
    this.db.uploadedFiles.push(rec);
    this.persistLocal();
    return rec;
  }

  async findUploadedFileById(id: string): Promise<UploadedFileRecord | null> {
    if (this.mode === 'mongodb') {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const d = await UploadedFileModel.findById(id).lean();
      if (!d) return null;
      return {
        id: String(d._id),
        originalFileName: d.originalFileName,
        category: d.category as UploadedFileRecord['category'],
        assessmentName: d.assessmentName,
        fileFormat: d.fileFormat,
        academicMetadata: d.academicMetadata,
        recordCount: d.recordCount,
        matchedStudentCount: d.matchedStudentCount,
        unmatchedStudentCount: d.unmatchedStudentCount,
        flaggedCount: d.flaggedCount,
        validationStatus: d.validationStatus as 'verified' | 'flagged',
        uploadedBy: d.uploadedBy,
        uploadedAt: d.uploadedAt ? new Date(d.uploadedAt).toISOString() : new Date().toISOString(),
        fileHash: d.fileHash,
      };
    }
    return this.db.uploadedFiles.find((f) => f.id === id) ?? null;
  }

  /**
   * Safely deletes an imported dataset and ONLY the academic/assignment/attendance
   * records associated with that dataset (`uploadFileId === id`).
   * Preserves all unrelated datasets, all student accounts/records, and all teacher accounts.
   * Uses MongoDB transactions when supported by the deployment, with a safe ordered fallback.
   */
  async deleteUploadedDataset(id: string): Promise<{
    deleted: boolean;
    file?: UploadedFileRecord;
    deletedRecordsCount: number;
  }> {
    const file = await this.findUploadedFileById(id);
    if (!file) {
      return { deleted: false, deletedRecordsCount: 0 };
    }

    if (this.mode === 'mongodb') {
      const executeDelete = async (session?: mongoose.ClientSession) => {
        const opt = session ? { session } : {};
        let deletedRecordsCount = 0;
        let affectedHts: string[] = [];

        if (file.category === 'descriptive') {
          affectedHts = (await AcademicRecordModel.distinct('hallTicketNo', { uploadFileId: id })) as string[];
          const res = await AcademicRecordModel.deleteMany({ uploadFileId: id }, opt);
          deletedRecordsCount = res.deletedCount ?? 0;
        } else if (file.category === 'assignments') {
          affectedHts = (await AssignmentRecordModel.distinct('hallTicketNo', { uploadFileId: id })) as string[];
          const res = await AssignmentRecordModel.deleteMany({ uploadFileId: id }, opt);
          deletedRecordsCount = res.deletedCount ?? 0;
        } else if (file.category === 'attendance') {
          affectedHts = (await AttendanceRecordModel.distinct('hallTicketNo', { uploadFileId: id })) as string[];
          const res = await AttendanceRecordModel.deleteMany({ uploadFileId: id }, opt);
          deletedRecordsCount = res.deletedCount ?? 0;
        }

        const fileRes = await UploadedFileModel.deleteOne({ _id: id }, opt);
        if ((fileRes.deletedCount ?? 0) === 0) {
          throw new Error('Dataset record could not be deleted or was already removed.');
        }

        // Remove dataset-auto-created StudentModel records that no longer have any active
        // dataset records and are not linked to a registered student account or manual/master entry
        if (affectedHts.length > 0) {
          const [remDesc, remAssign, remAtt, registeredUsers] = await Promise.all([
            AcademicRecordModel.distinct('hallTicketNo', { hallTicketNo: { $in: affectedHts } }, opt),
            AssignmentRecordModel.distinct('hallTicketNo', { hallTicketNo: { $in: affectedHts } }, opt),
            AttendanceRecordModel.distinct('hallTicketNo', { hallTicketNo: { $in: affectedHts } }, opt),
            UserModel.distinct('hallTicketNo', { role: 'student', hallTicketNo: { $in: affectedHts } }),
          ]);
          const keepSet = new Set<string>([
            ...(remDesc as string[]),
            ...(remAssign as string[]),
            ...(remAtt as string[]),
            ...(registeredUsers as string[]).filter(Boolean),
          ]);
          const orphanHts = affectedHts.filter((ht) => !keepSet.has(ht));
          if (orphanHts.length > 0) {
            await StudentModel.deleteMany(
              {
                hallTicketNo: { $in: orphanHts },
                $or: [
                  { source: 'dataset' },
                  {
                    source: { $exists: false },
                    fullName: { $in: [null, ''] },
                    email: { $in: [null, ''] },
                  },
                ],
              },
              opt
            );
          }
        }
        return deletedRecordsCount;
      };

      const session = await mongoose.startSession();
      try {
        let deletedRecordsCount = 0;
        try {
          await session.withTransaction(async () => {
            deletedRecordsCount = await executeDelete(session);
          });
        } catch (txErr) {
          const msg = txErr instanceof Error ? txErr.message : String(txErr);
          const txUnsupported =
            /Transaction numbers are only allowed on a replica set|IllegalOperation|does not support transactions/i.test(
              msg
            );
          if (!txUnsupported) {
            throw txErr;
          }
          // Standalone MongoDB fallback: delete child records first, then UploadedFile metadata
          deletedRecordsCount = await executeDelete(undefined);
        }
        return { deleted: true, file, deletedRecordsCount };
      } finally {
        await session.endSession();
      }
    }

    // Local persistent JSON store with snapshot rollback safety
    const prevAcademic = this.db.academicRecords;
    const prevAssignments = this.db.assignmentRecords;
    const prevAttendance = this.db.attendanceRecords;
    const prevFiles = this.db.uploadedFiles;
    const prevStudents = this.db.students;

    try {
      let deletedRecordsCount = 0;
      const affectedHts = new Set<string>();
      if (file.category === 'descriptive') {
        for (const r of prevAcademic) if (r.uploadFileId === id) affectedHts.add(r.hallTicketNo);
        this.db.academicRecords = prevAcademic.filter((r) => r.uploadFileId !== id);
        deletedRecordsCount = prevAcademic.length - this.db.academicRecords.length;
      } else if (file.category === 'assignments') {
        for (const r of prevAssignments) if (r.uploadFileId === id) affectedHts.add(r.hallTicketNo);
        this.db.assignmentRecords = prevAssignments.filter((r) => r.uploadFileId !== id);
        deletedRecordsCount = prevAssignments.length - this.db.assignmentRecords.length;
      } else if (file.category === 'attendance') {
        for (const r of prevAttendance) if (r.uploadFileId === id) affectedHts.add(r.hallTicketNo);
        this.db.attendanceRecords = prevAttendance.filter((r) => r.uploadFileId !== id);
        deletedRecordsCount = prevAttendance.length - this.db.attendanceRecords.length;
      }

      if (affectedHts.size > 0) {
        const activeAfter = new Set<string>();
        for (const r of this.db.academicRecords) activeAfter.add(r.hallTicketNo);
        for (const r of this.db.assignmentRecords) activeAfter.add(r.hallTicketNo);
        for (const r of this.db.attendanceRecords) activeAfter.add(r.hallTicketNo);
        for (const u of this.db.users) {
          if (u.role === 'student' && u.hallTicketNo) activeAfter.add(u.hallTicketNo);
        }
        this.db.students = prevStudents.filter((s) => {
          if (!affectedHts.has(s.hallTicketNo)) return true;
          if (activeAfter.has(s.hallTicketNo)) return true;
          const isDatasetOnly =
            s.source === 'dataset' || (!s.source && !s.fullName && !s.email);
          return !isDatasetOnly;
        });
      }

      this.db.uploadedFiles = prevFiles.filter((f) => f.id !== id);
      this.rebuildLocalIndexes();
      this.persistLocal();
      return { deleted: true, file, deletedRecordsCount };
    } catch (err) {
      this.db.academicRecords = prevAcademic;
      this.db.assignmentRecords = prevAssignments;
      this.db.attendanceRecords = prevAttendance;
      this.db.uploadedFiles = prevFiles;
      this.db.students = prevStudents;
      this.rebuildLocalIndexes();
      throw err;
    }
  }

  // ---------------- OPTIMIZED STUDENT EVALUATION BUNDLE ----------------

  async getStudentEvaluationBundle(hallTicketNo: string): Promise<{
    student: StudentRecord | null;
    descriptiveRecords: MarkRecord[];
    assignmentRecords: MarkRecord[];
    attendanceRecords: AttendanceRecord[];
    settings: AppSettings;
  }> {
    const ht = hallTicketNo.trim().toUpperCase();
    const [student, descriptiveRecords, assignmentRecords, attendanceRecords, settings] =
      await Promise.all([
        this.findStudentByHallTicket(ht),
        this.listAcademicRecords(ht),
        this.listAssignmentRecords(ht),
        this.listAttendanceRecords(ht),
        this.getSettings(),
      ]);
    return {
      student,
      descriptiveRecords,
      assignmentRecords,
      attendanceRecords,
      settings,
    };
  }

  // ---------------- PERFORMANCE REPORTS ----------------

  private mapMongoReport(d: Record<string, any>): PerformanceReportRecord {
    return {
      id: String(d._id),
      reportType: d.reportType as 'individual' | 'class',
      hallTicketNo: d.hallTicketNo ?? undefined,
      scopeKey: d.scopeKey ?? undefined,
      scopeLabel: d.scopeLabel,
      generatedBy: d.generatedBy,
      generatedAt: d.generatedAt ? new Date(d.generatedAt).toISOString() : new Date().toISOString(),
      weights: d.weights,
      isIncomplete: Boolean(d.isIncomplete),
      modelUsed: d.modelUsed,
      dataFingerprint: d.dataFingerprint ?? undefined,
      generationTimeMs: typeof d.generationTimeMs === 'number' ? d.generationTimeMs : undefined,
      performanceTimings: d.performanceTimings ?? undefined,
      aiStatus: (d.aiStatus as PerformanceReportRecord['aiStatus']) ?? 'complete',
      aiNotice: d.aiNotice ?? undefined,
      usedCachedRecommendations: Boolean(d.usedCachedRecommendations),
      metricsSnapshot: d.metricsSnapshot,
      aiContent: d.aiContent,
    };
  }

  async listReports(
    filterOrHt?:
      | string
      | {
          hallTicketNo?: string;
          reportType?: 'individual' | 'class';
          limit?: number;
        }
  ): Promise<PerformanceReportRecord[]> {
    const opts =
      typeof filterOrHt === 'string'
        ? { hallTicketNo: filterOrHt }
        : filterOrHt ?? {};
    const ht = opts.hallTicketNo?.trim().toUpperCase();
    const reportType = ht ? 'individual' : opts.reportType;
    const limit = opts.limit && opts.limit > 0 ? opts.limit : undefined;

    if (this.mode === 'mongodb') {
      const query: Record<string, unknown> = {};
      if (reportType) query.reportType = reportType;
      if (ht) query.hallTicketNo = ht;
      let cursor = PerformanceReportModel.find(query).sort({ generatedAt: -1 });
      if (limit) cursor = cursor.limit(limit);
      const docs = await cursor.lean();
      return docs.map((d) => this.mapMongoReport(d));
    }

    let list = this.db.performanceReports.filter((r) => {
      if (reportType && r.reportType !== reportType) return false;
      if (ht && r.hallTicketNo !== ht) return false;
      return true;
    });
    list = [...list].sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
    return limit ? list.slice(0, limit) : list;
  }

  async findCachedClassReport(
    scopeKey: string,
    dataFingerprint: string
  ): Promise<PerformanceReportRecord | null> {
    if (!dataFingerprint) return null;
    if (this.mode === 'mongodb') {
      const d = await PerformanceReportModel.findOne({
        reportType: 'class',
        scopeKey,
        dataFingerprint,
      })
        .sort({ generatedAt: -1 })
        .lean();
      if (!d) return null;
      return this.mapMongoReport(d);
    }
    const matches = this.db.performanceReports
      .filter(
        (r) =>
          r.reportType === 'class' &&
          r.scopeKey === scopeKey &&
          r.dataFingerprint === dataFingerprint
      )
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
    return matches[0] ?? null;
  }

  async findLatestClassReport(scopeKey?: string): Promise<PerformanceReportRecord | null> {
    if (this.mode === 'mongodb') {
      const query: Record<string, unknown> = { reportType: 'class' };
      if (scopeKey) query.scopeKey = scopeKey;
      const d = await PerformanceReportModel.findOne(query).sort({ generatedAt: -1 }).lean();
      if (!d) return null;
      return this.mapMongoReport(d);
    }
    const matches = this.db.performanceReports
      .filter((r) => r.reportType === 'class' && (!scopeKey || r.scopeKey === scopeKey))
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
    return matches[0] ?? null;
  }

  async findCachedStudentReport(
    hallTicketNo: string,
    dataFingerprint: string
  ): Promise<PerformanceReportRecord | null> {
    const ht = hallTicketNo.trim().toUpperCase();
    if (!dataFingerprint) return null;
    if (this.mode === 'mongodb') {
      const d = await PerformanceReportModel.findOne({
        reportType: 'individual',
        hallTicketNo: ht,
        dataFingerprint,
      })
        .sort({ generatedAt: -1 })
        .lean();
      if (!d) return null;
      return this.mapMongoReport(d);
    }
    const matches = this.db.performanceReports
      .filter(
        (r) =>
          r.reportType === 'individual' &&
          r.hallTicketNo === ht &&
          r.dataFingerprint === dataFingerprint
      )
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
    return matches[0] ?? null;
  }

  async findLatestStudentReportWithAI(
    hallTicketNo: string
  ): Promise<PerformanceReportRecord | null> {
    const ht = hallTicketNo.trim().toUpperCase();
    if (this.mode === 'mongodb') {
      const d = await PerformanceReportModel.findOne({
        reportType: 'individual',
        hallTicketNo: ht,
        $or: [{ aiStatus: 'complete' }, { aiStatus: { $exists: false } }],
      })
        .sort({ generatedAt: -1 })
        .lean();
      if (!d) return null;
      return this.mapMongoReport(d);
    }
    const matches = this.db.performanceReports
      .filter(
        (r) =>
          r.reportType === 'individual' &&
          r.hallTicketNo === ht &&
          (!r.aiStatus || r.aiStatus === 'complete')
      )
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
    return matches[0] ?? null;
  }

  async findReportById(id: string): Promise<PerformanceReportRecord | null> {
    if (this.mode === 'mongodb') {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const d = await PerformanceReportModel.findById(id).lean();
      if (!d) return null;
      return this.mapMongoReport(d);
    }
    return this.db.performanceReports.find((r) => r.id === id) ?? null;
  }

  async createReport(input: Omit<PerformanceReportRecord, 'id'>): Promise<PerformanceReportRecord> {
    if (this.mode === 'mongodb') {
      const doc = await PerformanceReportModel.create(input);
      return { ...input, id: String(doc._id) };
    }
    const rec: PerformanceReportRecord = { ...input, id: this.newId() };
    this.db.performanceReports.push(rec);
    this.persistLocal();
    return rec;
  }

  async updateReport(
    id: string,
    patch: Partial<Omit<PerformanceReportRecord, 'id'>>
  ): Promise<PerformanceReportRecord | null> {
    if (this.mode === 'mongodb') {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const updated = await PerformanceReportModel.findByIdAndUpdate(
        id,
        { $set: patch },
        { new: true }
      ).lean();
      if (!updated) return null;
      return this.mapMongoReport(updated);
    }
    const idx = this.db.performanceReports.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    const merged: PerformanceReportRecord = { ...this.db.performanceReports[idx], ...patch };
    this.db.performanceReports[idx] = merged;
    this.persistLocal();
    return merged;
  }

  // ---------------- SETTINGS ----------------

  async getSettings(): Promise<AppSettings> {
    if (this.mode === 'mongodb') {
      let doc = await AppSettingsModel.findOne({ key: 'default' }).lean();
      if (!doc) {
        await AppSettingsModel.create({ key: 'default', ...DEFAULT_SETTINGS });
        return { ...DEFAULT_SETTINGS };
      }
      return {
        weights: {
          descriptive: doc.weights?.descriptive ?? 50,
          assignment: doc.weights?.assignment ?? 20,
          attendance: doc.weights?.attendance ?? 30,
        },
        collegeName: doc.collegeName || DEFAULT_SETTINGS.collegeName,
        collegeLogoDataUrl: doc.collegeLogoDataUrl ?? undefined,
        departmentDefault: doc.departmentDefault || DEFAULT_SETTINGS.departmentDefault,
        updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
      };
    }
    return { ...this.db.settings };
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.getSettings();
    const updated: AppSettings = {
      weights: patch.weights ? { ...patch.weights } : current.weights,
      collegeName: patch.collegeName !== undefined ? patch.collegeName : current.collegeName,
      collegeLogoDataUrl:
        patch.collegeLogoDataUrl !== undefined
          ? patch.collegeLogoDataUrl
          : current.collegeLogoDataUrl,
      departmentDefault:
        patch.departmentDefault !== undefined ? patch.departmentDefault : current.departmentDefault,
      updatedAt: new Date().toISOString(),
    };

    if (this.mode === 'mongodb') {
      await AppSettingsModel.findOneAndUpdate(
        { key: 'default' },
        { $set: updated },
        { upsert: true }
      );
      return updated;
    }

    this.db.settings = updated;
    this.persistLocal();
    return updated;
  }
}

export const dataStore = new AcademicDataStore();
