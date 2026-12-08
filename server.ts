import dns from "node:dns";

dns.setServers(["8.8.8.8", "8.8.4.4"]);
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { dataStore } from './server/db/store.ts';
import {
  type AuthenticatedRequest,
  extractBearerToken,
  requireAuth,
  requireRole,
  requireTeacherOrOwnStudent,
  safeString,
  signAuthToken,
  verifyAuthToken,
} from './server/middleware/auth.ts';
import {
  buildPreviewFromGrid,
  getInitialBundleAvailability,
  INITIAL_PDF_FILES,
  parseStudentMasterBuffer,
  parseUploadedFileBuffer,
} from './server/services/datasetParser.ts';
import {
  buildVerifiedClassReportBase,
  buildVerifiedStudentReportBase,
  type ClassFastAIInsights,
  computeClassAnalyticsFingerprint,
  computeEvaluationFingerprint,
  GeminiServiceError,
  generateClassFastAIInsights,
  generateStudentFastAIInsights,
  mergeClassFastAIContent,
  mergeStudentFastAIContent,
  type GeminiGenerationResult,
  type StudentFastAIInsights,
} from './server/services/geminiService.ts';
import {
  getOrBuildReportPdf,
  invalidatePdfCacheForReport,
} from './server/services/pdfService.ts';
import {
  buildClassAnalytics,
  evaluateStudentPerformance,
} from './server/services/performanceEngine.ts';
import type {
  AcademicMetadata,
  AppSettings,
  AttendanceRecord,
  ClassAIReportContent,
  ClassAnalyticsSummary,
  ColumnMappingSuggestion,
  DatasetCategory,
  MarkRecord,
  ParsedDatasetPreview,
  ReportPerformanceTimings,
  StudentPerformanceEvaluation,
} from './src/types/academic.ts';

// Temporary server-side staging cache for uploaded/parsed previews awaiting teacher confirmation
interface StagedPreviewEntry {
  preview: ParsedDatasetPreview;
  rawGrid: { headers: string[]; rows: string[][]; rawMetadataText: string };
  createdAt: number;
  createdBy: string;
}

const stagedPreviews = new Map<string, StagedPreviewEntry>();

function pruneStagedPreviews() {
  const cutoff = Date.now() - 45 * 60 * 1000;
  for (const [key, val] of stagedPreviews.entries()) {
    if (val.createdAt < cutoff) stagedPreviews.delete(key);
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

function handleSingleFileUpload(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  upload.single('file')(req, res, (err: unknown) => {
    if (err) {
      const msg =
        err instanceof multer.MulterError
          ? err.code === 'LIMIT_FILE_SIZE'
            ? 'Uploaded file exceeds the 15 MB size limit.'
            : err.message
          : err instanceof Error
          ? err.message
          : 'File upload failed.';
      res.status(400).json({ error: msg });
      return;
    }
    next();
  });
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

interface CachedOverviewSnapshot {
  evaluations: StudentPerformanceEvaluation[];
  analytics: ClassAnalyticsSummary;
  settings: AppSettings;
  filterOptions: {
    departments: string[];
    years: string[];
    semesters: string[];
    sections: string[];
    subjects: Array<{ subjectCode: string; subjectName: string }>;
  };
  builtAt: number;
}

let cachedUnfilteredOverview: CachedOverviewSnapshot | null = null;
let inFlightOverviewBuild: Promise<CachedOverviewSnapshot> | null = null;
const filteredOverviewCache = new Map<string, CachedOverviewSnapshot>();
const inFlightDatasetDeletes = new Set<string>();

function invalidatePerformanceCaches(): void {
  cachedUnfilteredOverview = null;
  inFlightOverviewBuild = null;
  filteredOverviewCache.clear();
}

function buildCompactEvaluations(
  evaluations: StudentPerformanceEvaluation[]
): StudentPerformanceEvaluation[] {
  return evaluations.map((ev) => ({
    ...ev,
    subjects: [],
  }));
}

async function getUnfilteredOverviewSnapshot(): Promise<{
  snapshot: CachedOverviewSnapshot;
  cacheHit: boolean;
  dbFetchMs: number;
  calcMs: number;
}> {
  if (cachedUnfilteredOverview) {
    return { snapshot: cachedUnfilteredOverview, cacheHit: true, dbFetchMs: 0, calcMs: 0 };
  }

  if (!inFlightOverviewBuild) {
    inFlightOverviewBuild = (async () => {
      const [students, descRecords, assignRecords, attRecords, settings] = await Promise.all([
        dataStore.listStudents(),
        dataStore.listAcademicRecords(undefined, { forEvaluation: true }),
        dataStore.listAssignmentRecords(undefined, { forEvaluation: true }),
        dataStore.listAttendanceRecords(undefined, { forEvaluation: true }),
        dataStore.getSettings(),
      ]);

      const descByHt = new Map<string, MarkRecord[]>();
      for (const r of descRecords) {
        let arr = descByHt.get(r.hallTicketNo);
        if (!arr) {
          arr = [];
          descByHt.set(r.hallTicketNo, arr);
        }
        arr.push(r);
      }

      const assignByHt = new Map<string, MarkRecord[]>();
      for (const r of assignRecords) {
        let arr = assignByHt.get(r.hallTicketNo);
        if (!arr) {
          arr = [];
          assignByHt.set(r.hallTicketNo, arr);
        }
        arr.push(r);
      }

      const attByHt = new Map<string, AttendanceRecord[]>();
      for (const r of attRecords) {
        let arr = attByHt.get(r.hallTicketNo);
        if (!arr) {
          arr = [];
          attByHt.set(r.hallTicketNo, arr);
        }
        arr.push(r);
      }

      const evaluations = students.map((student) =>
        evaluateStudentPerformance({
          student,
          descriptiveRecords: descByHt.get(student.hallTicketNo) ?? [],
          assignmentRecords: assignByHt.get(student.hallTicketNo) ?? [],
          attendanceRecords: attByHt.get(student.hallTicketNo) ?? [],
          weights: settings.weights,
        })
      );

      const analytics = buildClassAnalytics(evaluations, {});
      const filterOptions = {
        departments: Array.from(new Set(students.map((s) => s.department))).sort(),
        years: Array.from(new Set(students.map((s) => s.year))).sort(),
        semesters: Array.from(new Set(students.map((s) => s.semester))).sort(),
        sections: Array.from(new Set(students.map((s) => s.section))).sort(),
        subjects: analytics.subjectAverages.map((s) => ({
          subjectCode: s.subjectCode,
          subjectName: s.subjectName,
        })),
      };

      const snapshot: CachedOverviewSnapshot = {
        evaluations,
        analytics,
        settings,
        filterOptions,
        builtAt: Date.now(),
      };
      cachedUnfilteredOverview = snapshot;
      return snapshot;
    })().finally(() => {
      inFlightOverviewBuild = null;
    });
  }

  const t0 = Date.now();
  const snapshot = await inFlightOverviewBuild;
  return {
    snapshot,
    cacheHit: false,
    dbFetchMs: Date.now() - t0,
    calcMs: 0,
  };
}

function filterEvaluationsInMemory(
  evaluations: StudentPerformanceEvaluation[],
  filters?: {
    department?: string;
    year?: string;
    semester?: string;
    section?: string;
    subjectCode?: string;
  }
): StudentPerformanceEvaluation[] {
  let evals = evaluations;
  if (filters?.department) {
    const d = filters.department.toUpperCase();
    evals = evals.filter((e) => e.student.department.toUpperCase() === d);
  }
  if (filters?.year) {
    const y = filters.year.toUpperCase();
    evals = evals.filter((e) => e.student.year.toUpperCase() === y);
  }
  if (filters?.semester) {
    const sem = filters.semester.toUpperCase();
    evals = evals.filter((e) => e.student.semester.toUpperCase() === sem);
  }
  if (filters?.section) {
    const sec = filters.section.toUpperCase();
    evals = evals.filter((e) => e.student.section.toUpperCase() === sec);
  }
  if (filters?.subjectCode) {
    const sc = filters.subjectCode.toUpperCase();
    evals = evals.filter((e) => e.subjects.some((s) => s.subjectCode.toUpperCase() === sc));
  }
  return evals;
}

async function computeAllEvaluations(filters?: {
  department?: string;
  year?: string;
  semester?: string;
  section?: string;
  subjectCode?: string;
}): Promise<StudentPerformanceEvaluation[]> {
  const hasAnyFilter = Boolean(
    filters?.department ||
      filters?.year ||
      filters?.semester ||
      filters?.section ||
      filters?.subjectCode
  );
  if (cachedUnfilteredOverview || !hasAnyFilter) {
    const { snapshot } = await getUnfilteredOverviewSnapshot();
    return hasAnyFilter
      ? filterEvaluationsInMemory(snapshot.evaluations, filters)
      : snapshot.evaluations;
  }

  const students = await dataStore.listStudents({
    department: filters?.department,
    year: filters?.year,
    semester: filters?.semester,
    section: filters?.section,
  });
  const hts = students.map((s) => s.hallTicketNo);
  const settings = await dataStore.getSettings();
  if (hts.length === 0) return [];

  const [descRecords, assignRecords, attRecords] = await Promise.all([
    dataStore.listAcademicRecords(undefined, { hallTicketNos: hts, forEvaluation: true }),
    dataStore.listAssignmentRecords(undefined, { hallTicketNos: hts, forEvaluation: true }),
    dataStore.listAttendanceRecords(undefined, { hallTicketNos: hts, forEvaluation: true }),
  ]);

  const descByHt = new Map<string, MarkRecord[]>();
  for (const r of descRecords) {
    let arr = descByHt.get(r.hallTicketNo);
    if (!arr) {
      arr = [];
      descByHt.set(r.hallTicketNo, arr);
    }
    arr.push(r);
  }
  const assignByHt = new Map<string, MarkRecord[]>();
  for (const r of assignRecords) {
    let arr = assignByHt.get(r.hallTicketNo);
    if (!arr) {
      arr = [];
      assignByHt.set(r.hallTicketNo, arr);
    }
    arr.push(r);
  }
  const attByHt = new Map<string, AttendanceRecord[]>();
  for (const r of attRecords) {
    let arr = attByHt.get(r.hallTicketNo);
    if (!arr) {
      arr = [];
      attByHt.set(r.hallTicketNo, arr);
    }
    arr.push(r);
  }

  let evals = students.map((student) =>
    evaluateStudentPerformance({
      student,
      descriptiveRecords: descByHt.get(student.hallTicketNo) ?? [],
      assignmentRecords: assignByHt.get(student.hallTicketNo) ?? [],
      attendanceRecords: attByHt.get(student.hallTicketNo) ?? [],
      weights: settings.weights,
    })
  );

  if (filters?.subjectCode) {
    const sc = filters.subjectCode.toUpperCase();
    evals = evals.filter((e) => e.subjects.some((s) => s.subjectCode.toUpperCase() === sc));
  }

  return evals;
}

async function commitPreviewToStore(
  preview: ParsedDatasetPreview,
  uploadedBy: string,
  allowOverwrite = false
): Promise<{
  uploadedFileId: string;
  studentsCreated: number;
  studentsMatched: number;
  recordsInserted: number;
  recordsSkipped: number;
}> {
  const existingStudents = await dataStore.listStudents();
  const existingSet = new Set(existingStudents.map((s) => s.hallTicketNo));

  let studentsCreated = 0;
  let studentsMatched = 0;
  const meta = preview.academicMetadata;

  for (const row of preview.rows) {
    const ht = row.hallTicketNo.toUpperCase();
    if (existingSet.has(ht)) {
      studentsMatched++;
    } else {
      await dataStore.upsertStudent({
        hallTicketNo: ht,
        programme: meta.programme || 'B.TECH',
        department: meta.branch || 'COMPUTER SCIENCE AND ENGINEERING',
        year: meta.year || 'III',
        semester: meta.semester || 'I',
        section: meta.section || 'III',
      });
      existingSet.add(ht);
      studentsCreated++;
    }
  }

  const importedAt = new Date().toISOString();
  const uploadedFile = await dataStore.createUploadedFile({
    originalFileName: preview.fileName,
    category: preview.category,
    assessmentName: meta.assessmentName,
    fileFormat: preview.fileFormat,
    academicMetadata: meta,
    recordCount: preview.rows.length,
    matchedStudentCount: studentsMatched,
    unmatchedStudentCount: studentsCreated,
    flaggedCount: preview.summary.discrepancyRows,
    validationStatus:
      preview.summary.discrepancyRows > 0
        ? 'flagged'
        : 'verified',
    uploadedBy,
    uploadedAt: importedAt,
    fileHash: preview.fileHash,
  });

  let recordsInserted = 0;
  let recordsSkipped = 0;

  if (preview.category === 'descriptive' || preview.category === 'assignments') {
    const markDocs: Omit<MarkRecord, 'id'>[] = [];
    for (const row of preview.rows) {
      for (const subj of Object.values(row.subjects)) {
        markDocs.push({
          hallTicketNo: row.hallTicketNo.toUpperCase(),
          assessmentName: meta.assessmentName,
          subjectCode: subj.subjectCode.toUpperCase(),
          subjectName: subj.subjectName,
          marksObtained: subj.numericValue ?? null,
          maxMarks: subj.maxMarks ?? (preview.category === 'descriptive' ? 15 : 5),
          percentage: subj.percentage ?? null,
          status: subj.status,
          rawValue: subj.rawValue,
          suppliedTotalObtained: row.suppliedTotalObtained ?? null,
          suppliedTotalMax: row.suppliedTotalMax ?? null,
          suppliedPercentage: row.suppliedPercentage ?? null,
          programme: meta.programme,
          department: meta.branch,
          year: meta.year,
          semester: meta.semester,
          section: meta.section,
          uploadFileId: uploadedFile.id,
          importedAt,
        });
      }
    }
    const res =
      preview.category === 'descriptive'
        ? await dataStore.insertAcademicRecords(markDocs, allowOverwrite)
        : await dataStore.insertAssignmentRecords(markDocs, allowOverwrite);
    recordsInserted = res.inserted;
    recordsSkipped = res.skippedDuplicates;
  } else if (preview.category === 'attendance') {
    const attDocs: Omit<AttendanceRecord, 'id'>[] = [];
    const period = meta.attendancePeriod || meta.assessmentName;
    for (const row of preview.rows) {
      for (const subj of Object.values(row.subjects)) {
        attDocs.push({
          hallTicketNo: row.hallTicketNo.toUpperCase(),
          attendancePeriod: period,
          subjectCode: subj.subjectCode.toUpperCase(),
          subjectName: subj.subjectName,
          classesAttended: subj.classesAttended ?? null,
          bracketedValue: subj.bracketedValue ?? null,
          totalClasses: subj.totalClasses ?? null,
          percentage: subj.percentage ?? null,
          status: subj.status === 'present' ? 'present' : 'missing',
          rawValue: subj.rawValue,
          hasBracketedValue: Boolean(subj.hasBracketedValue),
          verificationFlagged: Boolean(subj.verificationFlagged),
          suppliedTotalAttended: row.suppliedTotalObtained ?? null,
          suppliedTotalClasses: row.suppliedTotalMax ?? null,
          suppliedPercentage: row.suppliedPercentage ?? null,
          calculatedBaseAttended: row.calculatedObtained ?? null,
          calculatedWithBracketAttended: row.calculatedWithBracketObtained ?? null,
          calculatedTotalClasses: row.calculatedMax ?? null,
          discrepancyFlag: Boolean(row.discrepancyFlag),
          discrepancyNote: row.discrepancyNote,
          programme: meta.programme,
          department: meta.branch,
          year: meta.year,
          semester: meta.semester,
          section: meta.section,
          uploadFileId: uploadedFile.id,
          importedAt,
        });
      }
    }
    const res = await dataStore.insertAttendanceRecords(attDocs, allowOverwrite);
    recordsInserted = res.inserted;
    recordsSkipped = res.skippedDuplicates;
  }

  return {
    uploadedFileId:
      recordsInserted === 0 && recordsSkipped > 0
        ? (await dataStore.deleteUploadedDataset(uploadedFile.id), uploadedFile.id)
        : uploadedFile.id,
    studentsCreated,
    studentsMatched,
    recordsInserted,
    recordsSkipped,
  };
}

function parseAllowedCorsOrigins(raw: string | undefined): Set<string> {
  const origins = new Set<string>();
  if (!raw) return origins;
  for (const part of raw.split(',')) {
    const cleaned = part.trim().replace(/\/+$/, '');
    if (cleaned && cleaned !== '*') {
      origins.add(cleaned);
    }
  }
  return origins;
}

function isAllowedCorsOrigin(origin: string, allowedOrigins: Set<string>): boolean {
  const normalized = origin.trim().replace(/\/+$/, '');
  if (allowedOrigins.has(normalized)) {
    return true;
  }
  if (process.env.NODE_ENV !== 'production' && allowedOrigins.size === 0) {
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized);
  }
  return false;
}

async function startServer() {
  await dataStore.init();

  const app = express();
  const allowedCorsOrigins = parseAllowedCorsOrigins(process.env.CORS_ORIGIN);

  app.use((req, res, next) => {
    const requestOrigin = req.headers.origin;
    const hasOrigin = typeof requestOrigin === 'string' && requestOrigin.trim().length > 0;
    const originAllowed = hasOrigin && isAllowedCorsOrigin(requestOrigin, allowedCorsOrigins);

    if (originAllowed) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Disposition, X-PDF-Cache, X-PDF-Prep-Ms, X-Total-Response-Ms'
      );
      res.setHeader('Access-Control-Max-Age', '86400');
    }

    if (req.method === 'OPTIONS') {
      if (hasOrigin && !originAllowed) {
        res.status(403).end();
        return;
      }
      res.status(204).end();
      return;
    }

    next();
  });

  app.use(express.json({ limit: '5mb' }));

  // =========================================================================
  // AUTHENTICATION & BOOTSTRAP ROUTES
  // =========================================================================

  app.get('/api/auth/bootstrap-status', async (_req, res) => {
    try {
      const [teacherCount, students, uploadedFiles, settings] = await Promise.all([
        dataStore.countTeachers(),
        dataStore.listStudents(),
        dataStore.listUploadedFiles(),
        dataStore.getSettings(),
      ]);
      res.json({
        hasTeacher: teacherCount > 0,
        requiresInviteCodeForNewTeacher: teacherCount > 0 && Boolean(process.env.TEACHER_INVITE_CODE?.trim()),
        studentCount: students.length,
        uploadedFileCount: uploadedFiles.length,
        initialBundleAvailable: getInitialBundleAvailability(),
        collegeName: settings.collegeName,
        dbMode: dataStore.getMode(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load status.' });
    }
  });

  // Dedicated Teacher Registration endpoint (never allows self-elevation by students)
  app.post('/api/auth/register-teacher', async (req, res) => {
    try {
      const fullName = safeString(req.body?.fullName, 120);
      const email = safeString(req.body?.email, 160).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const department = safeString(req.body?.department, 120) || 'COMPUTER SCIENCE AND ENGINEERING';
      const inviteCode = safeString(req.body?.inviteCode, 100);

      if (!fullName || !email || !email.includes('@')) {
        res.status(400).json({ error: 'Valid full name and email address are required.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        return;
      }

      const teacherCount = await dataStore.countTeachers();
      if (teacherCount > 0) {
        // Require either an authenticated teacher token OR valid server-side TEACHER_INVITE_CODE
        const token = extractBearerToken(req);
        const caller = token ? verifyAuthToken(token) : null;
        const envCode = process.env.TEACHER_INVITE_CODE?.trim();
        const codeValid = Boolean(envCode && inviteCode && timingSafeMatch(inviteCode, envCode));

        if (!(caller?.role === 'teacher' || codeValid)) {
          res.status(403).json({
            error:
              'An administrator teacher account already exists. Sign in as a teacher or provide a valid Faculty Invite Code to register another teacher.',
          });
          return;
        }
      }

      const existing = await dataStore.findUserByEmail(email);
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const created = await dataStore.createUser({
        email,
        passwordHash,
        role: 'teacher',
        fullName,
        department,
      });

      const authUser = {
        id: created.id,
        email: created.email,
        role: created.role,
        fullName: created.fullName,
        department: created.department,
      };
      const token = signAuthToken(authUser);
      res.status(201).json({ user: authUser, token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
    }
  });

  // Dedicated Student Registration endpoint (strictly validated against imported student records)
  app.post('/api/auth/register-student', async (req, res) => {
    try {
      const hallTicketNo = safeString(req.body?.hallTicketNo, 30).toUpperCase();
      const email = safeString(req.body?.email, 160).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const fullNameInput = safeString(req.body?.fullName, 120);

      if (!hallTicketNo || !email || !email.includes('@')) {
        res.status(400).json({ error: 'Hall Ticket Number and valid email address are required.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        return;
      }

      const studentRecord = await dataStore.findStudentByHallTicket(hallTicketNo);
      if (!studentRecord) {
        res.status(404).json({
          error:
            'Hall Ticket Number not found in imported college records. Please ask your teacher to import the academic dataset first.',
        });
        return;
      }

      // If teacher already recorded an official email for this student, require exact match
      if (studentRecord.email && studentRecord.email.toLowerCase() !== email) {
        res.status(403).json({
          error:
            'The email provided does not match the registered email on file for this Hall Ticket Number.',
        });
        return;
      }

      const existingEmail = await dataStore.findUserByEmail(email);
      if (existingEmail) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      const existingHt = await dataStore.findUserByHallTicket(hallTicketNo);
      if (existingHt) {
        res.status(409).json({ error: 'This Hall Ticket Number is already registered. Please sign in.' });
        return;
      }

      // Link student email (and optional name if provided by student) back to student profile if missing
      if (!studentRecord.email || (!studentRecord.fullName && fullNameInput)) {
        await dataStore.upsertStudent({
          hallTicketNo,
          email: studentRecord.email || email,
          fullName: studentRecord.fullName || fullNameInput || undefined,
        });
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const created = await dataStore.createUser({
        email,
        passwordHash,
        role: 'student',
        fullName: studentRecord.fullName || fullNameInput || hallTicketNo,
        hallTicketNo,
        department: studentRecord.department,
      });

      const authUser = {
        id: created.id,
        email: created.email,
        role: created.role,
        fullName: created.fullName,
        hallTicketNo: created.hallTicketNo,
        department: created.department,
      };
      const token = signAuthToken(authUser);
      res.status(201).json({ user: authUser, token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Student registration failed.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const identifier = safeString(req.body?.identifier || req.body?.email, 160);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!identifier || !password) {
        res.status(400).json({ error: 'Email (or Hall Ticket Number) and password are required.' });
        return;
      }

      let user = await dataStore.findUserByEmail(identifier.toLowerCase());
      if (!user) {
        user = await dataStore.findUserByHallTicket(identifier.toUpperCase());
      }
      if (!user) {
        res.status(401).json({ error: 'Invalid credentials.' });
        return;
      }

      const ok = await bcrypt.compare(password, user.passwordHash);
      if (!ok) {
        res.status(401).json({ error: 'Invalid credentials.' });
        return;
      }

      const authUser = {
        id: user.id,
        email: user.email,
        role: user.role,
        fullName: user.fullName,
        hallTicketNo: user.hallTicketNo,
        department: user.department,
      };
      const token = signAuthToken(authUser);
      res.json({ user: authUser, token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Sign-in failed.' });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  // =========================================================================
  // SETTINGS & CONFIGURABLE WEIGHTS ROUTES
  // =========================================================================

  app.get('/api/settings', requireAuth, async (_req, res) => {
    try {
      const settings = await dataStore.getSettings();
      res.json(settings);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load settings.' });
    }
  });

  app.put('/api/settings', requireAuth, requireRole('teacher'), async (req, res) => {
    try {
      const patch: Record<string, unknown> = {};
      if (req.body?.weights) {
        const d = Number(req.body.weights.descriptive);
        const a = Number(req.body.weights.assignment);
        const t = Number(req.body.weights.attendance);
        if (
          !Number.isFinite(d) ||
          !Number.isFinite(a) ||
          !Number.isFinite(t) ||
          d < 0 ||
          a < 0 ||
          t < 0
        ) {
          res.status(400).json({ error: 'Weights must be non-negative numbers.' });
          return;
        }
        if (Math.abs(d + a + t - 100) > 0.01) {
          res.status(400).json({ error: 'Weights must total exactly 100%.' });
          return;
        }
        patch.weights = { descriptive: d, assignment: a, attendance: t };
      }
      if (typeof req.body?.collegeName === 'string') {
        patch.collegeName = safeString(req.body.collegeName, 160);
      }
      if (typeof req.body?.collegeLogoDataUrl === 'string') {
        const logo = req.body.collegeLogoDataUrl.trim();
        if (logo === '' || /^data:image\/(png|jpeg|jpg|webp);base64,/.test(logo)) {
          patch.collegeLogoDataUrl = logo;
        } else {
          res.status(400).json({ error: 'College logo must be a valid PNG/JPEG/WebP image.' });
          return;
        }
      }
      const updated = await dataStore.updateSettings(patch);
      invalidatePerformanceCaches();
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save settings.' });
    }
  });

  // =========================================================================
  // INITIAL 3-DATASET WORKFLOW (PREVIEW -> TEACHER CONFIRMATION -> SAVE)
  // =========================================================================

  app.post(
    '/api/imports/initial-bundle/preview',
    requireAuth,
    requireRole('teacher'),
    async (req: AuthenticatedRequest, res) => {
      try {
        pruneStagedPreviews();
        const avail = getInitialBundleAvailability();
        if (!avail.descriptive || !avail.assignments || !avail.attendance) {
          res.status(404).json({
            error:
              'Initial bundled PDF datasets were not found on the server. Use the manual file upload sections to upload descriptive, assignment, and attendance files.',
          });
          return;
        }

        const existingStudents = await dataStore.listStudents();
        const existingSet = new Set(existingStudents.map((s) => s.hallTicketNo));

        const categories: Array<{ key: 'descriptive' | 'assignments' | 'attendance'; filePath: string }> = [
          { key: 'descriptive', filePath: INITIAL_PDF_FILES.descriptive },
          { key: 'assignments', filePath: INITIAL_PDF_FILES.assignments },
          { key: 'attendance', filePath: INITIAL_PDF_FILES.attendance },
        ];

        const previews: Record<string, ParsedDatasetPreview> = {};
        const hallTicketSets: Record<string, Set<string>> = {};

        for (const item of categories) {
          const buffer = fs.readFileSync(item.filePath);
          const fileName = path.basename(item.filePath);
          const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
          const { preview, rawGrid } = await parseUploadedFileBuffer({
            buffer,
            fileName,
            requestedCategory: item.key,
            existingHallTickets: existingSet,
          });
          const dup = await dataStore.findUploadedFileByHashOrAssessment(
            fileHash,
            item.key,
            preview.academicMetadata.assessmentName
          );
          if (dup) {
            preview.summary.duplicateWarning = `Already imported as "${dup.assessmentName}" (${dup.originalFileName}) on ${new Date(
              dup.uploadedAt
            ).toLocaleDateString()}. Confirming will skip duplicate records unless overwrite is checked.`;
            preview.validationMessages.unshift({
              level: 'warning',
              message: preview.summary.duplicateWarning,
            });
          }

          stagedPreviews.set(preview.previewId, {
            preview,
            rawGrid,
            createdAt: Date.now(),
            createdBy: req.user!.email,
          });
          previews[item.key] = preview;
          hallTicketSets[item.key] = new Set(preview.rows.map((r) => r.hallTicketNo));
        }

        // Cross-file Hall Ticket matching summary
        const allIds = new Set<string>([
          ...hallTicketSets.descriptive,
          ...hallTicketSets.assignments,
          ...hallTicketSets.attendance,
        ]);
        const matchedAllThree: string[] = [];
        const unmatchedAny: Array<{ hallTicketNo: string; presentIn: string[] }> = [];

        for (const ht of Array.from(allIds).sort()) {
          const presentIn: string[] = [];
          if (hallTicketSets.descriptive.has(ht)) presentIn.push('Descriptive');
          if (hallTicketSets.assignments.has(ht)) presentIn.push('Assignments');
          if (hallTicketSets.attendance.has(ht)) presentIn.push('Attendance');
          if (presentIn.length === 3) matchedAllThree.push(ht);
          else unmatchedAny.push({ hallTicketNo: ht, presentIn });
        }

        res.json({
          previews,
          crossMatchSummary: {
            totalUniqueStudents: allIds.size,
            matchedAcrossAllThree: matchedAllThree.length,
            unmatchedCount: unmatchedAny.length,
            unmatchedDetails: unmatchedAny,
          },
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to parse initial datasets.',
        });
      }
    }
  );

  app.post(
    '/api/imports/initial-bundle/confirm',
    requireAuth,
    requireRole('teacher'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const previewIds = Array.isArray(req.body?.previewIds) ? req.body.previewIds : [];
        const allowOverwrite = Boolean(req.body?.allowOverwrite);
        if (previewIds.length === 0) {
          res.status(400).json({ error: 'No staged preview IDs provided for import confirmation.' });
          return;
        }

        const results: Array<{
          category: DatasetCategory;
          fileName: string;
          recordsInserted: number;
          recordsSkipped: number;
          studentsCreated: number;
          studentsMatched: number;
        }> = [];

        for (const id of previewIds) {
          const entry = stagedPreviews.get(String(id));
          if (!entry) {
            res.status(404).json({
              error: `Preview session "${id}" expired or was not found. Please re-run the preview step.`,
            });
            return;
          }
          const committed = await commitPreviewToStore(
            entry.preview,
            req.user!.email,
            allowOverwrite
          );
          stagedPreviews.delete(String(id));
          results.push({
            category: entry.preview.category,
            fileName: entry.preview.fileName,
            recordsInserted: committed.recordsInserted,
            recordsSkipped: committed.recordsSkipped,
            studentsCreated: committed.studentsCreated,
            studentsMatched: committed.studentsMatched,
          });
        }

        const totalStudents = (await dataStore.listStudents()).length;
        invalidatePerformanceCaches();
        res.json({ success: true, totalStudents, results });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to confirm initial dataset import.',
        });
      }
    }
  );

  // =========================================================================
  // FLEXIBLE SINGLE FILE UPLOAD -> PREVIEW -> COLUMN REMAP -> CONFIRM
  // =========================================================================

  app.post(
    '/api/imports/upload-preview',
    requireAuth,
    requireRole('teacher'),
    handleSingleFileUpload,
    async (req: AuthenticatedRequest, res) => {
      try {
        pruneStagedPreviews();
        if (!req.file) {
          res.status(400).json({ error: 'Please select a file (XLSX, XLS, CSV, or PDF) to upload.' });
          return;
        }
        if (!req.file.buffer || req.file.buffer.length === 0) {
          res.status(400).json({
            error: 'The uploaded file is empty (0 bytes). Please upload a valid XLSX, XLS, CSV, or PDF file.',
          });
          return;
        }
        const requestedCat = safeString(req.body?.category, 30) as DatasetCategory | '';
        const allowedCats: DatasetCategory[] = ['descriptive', 'assignments', 'attendance', 'students'];
        const category = allowedCats.includes(requestedCat as DatasetCategory)
          ? (requestedCat as DatasetCategory)
          : undefined;

        const existingStudents = await dataStore.listStudents();
        const existingSet = new Set(existingStudents.map((s) => s.hallTicketNo));

        const { preview, rawGrid } = await parseUploadedFileBuffer({
          buffer: req.file.buffer,
          fileName: req.file.originalname,
          requestedCategory: category,
          existingHallTickets: existingSet,
        });

        const dup = await dataStore.findUploadedFileByHashOrAssessment(
          preview.fileHash,
          preview.category,
          preview.academicMetadata.assessmentName
        );
        if (dup) {
          preview.summary.duplicateWarning = `Possible duplicate: "${dup.assessmentName}" (${dup.originalFileName}) was already imported on ${new Date(
            dup.uploadedAt
          ).toLocaleDateString()}. Rename the Assessment Name to preserve history, or duplicates will be skipped.`;
          preview.validationMessages.unshift({
            level: 'warning',
            message: preview.summary.duplicateWarning,
          });
        }

        stagedPreviews.set(preview.previewId, {
          preview,
          rawGrid,
          createdAt: Date.now(),
          createdBy: req.user!.email,
        });

        res.json({ preview });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to parse uploaded file.',
        });
      }
    }
  );

  // Re-evaluate staged preview after teacher edits column mappings or assessment metadata
  app.post(
    '/api/imports/remap-preview',
    requireAuth,
    requireRole('teacher'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const previewId = safeString(req.body?.previewId, 60);
        const entry = stagedPreviews.get(previewId);
        if (!entry) {
          res.status(404).json({ error: 'Preview session expired. Please upload the file again.' });
          return;
        }

        const customColumns = req.body?.columns as ColumnMappingSuggestion[] | undefined;
        const customMetadata = req.body?.academicMetadata as Partial<AcademicMetadata> | undefined;
        const category = (req.body?.category as DatasetCategory) || entry.preview.category;

        const existingStudents = await dataStore.listStudents();
        const existingSet = new Set(existingStudents.map((s) => s.hallTicketNo));

        const updated = buildPreviewFromGrid({
          fileName: entry.preview.fileName,
          fileFormat: entry.preview.fileFormat,
          fileHash: entry.preview.fileHash,
          category,
          headers: entry.rawGrid.headers,
          rows: entry.rawGrid.rows,
          rawMetadataText: entry.rawGrid.rawMetadataText,
          existingHallTickets: existingSet,
          customColumns,
          customMetadata,
        });

        // Keep original previewId so frontend reference stays stable
        updated.previewId = previewId;

        const dup = await dataStore.findUploadedFileByHashOrAssessment(
          updated.fileHash,
          updated.category,
          updated.academicMetadata.assessmentName
        );
        if (dup) {
          updated.summary.duplicateWarning = `Assessment "${dup.assessmentName}" already exists (${dup.originalFileName}). Existing records will not be overwritten unless explicitly enabled.`;
          updated.validationMessages.unshift({
            level: 'warning',
            message: updated.summary.duplicateWarning,
          });
        }

        entry.preview = updated;
        res.json({ preview: updated });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to apply column mapping.',
        });
      }
    }
  );

  app.post(
    '/api/imports/confirm',
    requireAuth,
    requireRole('teacher'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const previewId = safeString(req.body?.previewId, 60);
        const allowOverwrite = Boolean(req.body?.allowOverwrite);
        const entry = stagedPreviews.get(previewId);
        if (!entry) {
          res.status(404).json({ error: 'Preview session expired. Please upload the file again.' });
          return;
        }

        if (entry.preview.rows.length === 0) {
          res.status(400).json({ error: 'Cannot import zero valid student rows.' });
          return;
        }

        const result = await commitPreviewToStore(entry.preview, req.user!.email, allowOverwrite);
        stagedPreviews.delete(previewId);
        invalidatePerformanceCaches();
        res.json({ success: true, ...result });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Import failed.' });
      }
    }
  );

  app.get('/api/imports/history', requireAuth, requireRole('teacher'), async (_req, res) => {
    try {
      const files = await dataStore.listUploadedFiles();
      res.json({ files });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load upload history.' });
    }
  });

  app.delete(
    '/api/imports/history/:id',
    requireAuth,
    requireRole('teacher'),
    async (req: AuthenticatedRequest, res) => {
      const id = safeString(req.params.id, 64);
      if (!id) {
        res.status(400).json({ error: 'Invalid dataset ID.' });
        return;
      }
      if (inFlightDatasetDeletes.has(id)) {
        res.status(409).json({ error: 'Deletion for this dataset is already in progress.' });
        return;
      }

      inFlightDatasetDeletes.add(id);
      try {
        const result = await dataStore.deleteUploadedDataset(id);
        if (!result.deleted || !result.file) {
          res.status(404).json({ error: 'Dataset not found or already removed.' });
          return;
        }
        invalidatePerformanceCaches();
        console.info(
          `[DatasetDelete] teacher=${req.user?.email} id=${id} file="${result.file.originalFileName}" category=${result.file.category} deletedRecords=${result.deletedRecordsCount}`
        );
        res.json({
          success: true,
          deletedFile: result.file,
          deletedRecordsCount: result.deletedRecordsCount,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to remove dataset.',
        });
      } finally {
        inFlightDatasetDeletes.delete(id);
      }
    }
  );

  // =========================================================================
  // STUDENT MANAGEMENT ROUTES
  // =========================================================================

  app.get('/api/students', requireAuth, requireRole('teacher'), async (_req, res) => {
    try {
      const students = await dataStore.listStudents();
      res.json({ students });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch students.' });
    }
  });

  app.post('/api/students', requireAuth, requireRole('teacher'), async (req, res) => {
    try {
      const hallTicketNo = safeString(req.body?.hallTicketNo, 30).toUpperCase();
      if (!hallTicketNo || hallTicketNo.length < 4) {
        res.status(400).json({ error: 'Valid Hall Ticket Number is required.' });
        return;
      }
      const { student, created } = await dataStore.upsertStudent({
        hallTicketNo,
        fullName: safeString(req.body?.fullName, 120) || undefined,
        email: safeString(req.body?.email, 160).toLowerCase() || undefined,
        programme: safeString(req.body?.programme, 40) || 'B.TECH',
        department: safeString(req.body?.department, 120) || 'COMPUTER SCIENCE AND ENGINEERING',
        year: safeString(req.body?.year, 10) || 'III',
        semester: safeString(req.body?.semester, 10) || 'I',
        section: safeString(req.body?.section, 10) || 'III',
        academicBatch: safeString(req.body?.academicBatch, 20) || undefined,
      });
      invalidatePerformanceCaches();
      res.status(created ? 201 : 200).json({ student, created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save student.' });
    }
  });

  app.put('/api/students/:hallTicketNo', requireAuth, requireRole('teacher'), async (req, res) => {
    try {
      const hallTicketNo = safeString(req.params.hallTicketNo, 30).toUpperCase();
      const existing = await dataStore.findStudentByHallTicket(hallTicketNo);
      if (!existing) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }
      const { student } = await dataStore.upsertStudent({
        hallTicketNo,
        fullName: typeof req.body?.fullName === 'string' ? safeString(req.body.fullName, 120) : existing.fullName,
        email: typeof req.body?.email === 'string' ? safeString(req.body.email, 160).toLowerCase() : existing.email,
        programme: safeString(req.body?.programme, 40) || existing.programme,
        department: safeString(req.body?.department, 120) || existing.department,
        year: safeString(req.body?.year, 10) || existing.year,
        semester: safeString(req.body?.semester, 10) || existing.semester,
        section: safeString(req.body?.section, 10) || existing.section,
        academicBatch: safeString(req.body?.academicBatch, 20) || existing.academicBatch,
      });
      invalidatePerformanceCaches();
      res.json({ student });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update student.' });
    }
  });

  app.delete('/api/students/:hallTicketNo', requireAuth, requireRole('teacher'), async (req, res) => {
    try {
      const hallTicketNo = safeString(req.params.hallTicketNo, 30).toUpperCase();
      const ok = await dataStore.deleteStudent(hallTicketNo);
      if (!ok) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }
      invalidatePerformanceCaches();
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete student.' });
    }
  });

  app.post(
    '/api/students/import-master',
    requireAuth,
    requireRole('teacher'),
    handleSingleFileUpload,
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!req.file) {
          res.status(400).json({ error: 'Please upload a student master Excel or CSV file.' });
          return;
        }
        if (!req.file.buffer || req.file.buffer.length === 0) {
          res.status(400).json({ error: 'The uploaded student master file is empty (0 bytes).' });
          return;
        }
        const entries = await parseStudentMasterBuffer(req.file.buffer, req.file.originalname);
        let created = 0;
        let updated = 0;
        for (const item of entries) {
          const r = await dataStore.upsertStudent(item);
          if (r.created) created++;
          else updated++;
        }
        invalidatePerformanceCaches();
        res.json({ success: true, totalProcessed: entries.length, created, updated });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to import student master file.',
        });
      }
    }
  );

  // =========================================================================
  // PERFORMANCE EVALUATION & ANALYTICS ROUTES
  // =========================================================================

  app.get('/api/performance/overview', requireAuth, requireRole('teacher'), async (req, res) => {
    const startedAt = Date.now();
    try {
      const filters = {
        department: safeString(req.query.department, 120) || undefined,
        year: safeString(req.query.year, 10) || undefined,
        semester: safeString(req.query.semester, 10) || undefined,
        section: safeString(req.query.section, 10) || undefined,
        subjectCode: safeString(req.query.subjectCode, 30) || undefined,
      };
      const compact = req.query.compact === '1' || req.query.compact === 'true';
      const summaryOnly = req.query.summaryOnly === '1' || req.query.summaryOnly === 'true';
      const hasFilters = Boolean(
        filters.department || filters.year || filters.semester || filters.section || filters.subjectCode
      );

      const { snapshot: baseSnapshot, cacheHit } = await getUnfilteredOverviewSnapshot();

      let evaluations = baseSnapshot.evaluations;
      let analytics = baseSnapshot.analytics;

      if (hasFilters) {
        const filterKey = JSON.stringify(filters);
        let filteredSnap = filteredOverviewCache.get(filterKey);
        if (!filteredSnap) {
          const filteredEvals = filterEvaluationsInMemory(baseSnapshot.evaluations, filters);
          filteredSnap = {
            evaluations: filteredEvals,
            analytics: buildClassAnalytics(filteredEvals, filters),
            settings: baseSnapshot.settings,
            filterOptions: baseSnapshot.filterOptions,
            builtAt: Date.now(),
          };
          filteredOverviewCache.set(filterKey, filteredSnap);
        }
        evaluations = filteredSnap.evaluations;
        analytics = filteredSnap.analytics;
      }

      const outEvaluations = summaryOnly
        ? []
        : compact
        ? buildCompactEvaluations(evaluations)
        : evaluations;

      const elapsedMs = Date.now() - startedAt;
      res.setHeader('X-Perf-Cache', cacheHit ? 'HIT' : 'MISS');
      res.setHeader('X-Response-Ms', String(elapsedMs));
      res.json({
        evaluations: outEvaluations,
        analytics,
        settings: baseSnapshot.settings,
        filterOptions: baseSnapshot.filterOptions,
        meta: { cacheHit, responseTimeMs: elapsedMs },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to compute performance analytics.',
      });
    }
  });

  app.get('/api/performance/class-analytics', requireAuth, requireRole('teacher'), async (req, res) => {
    const startedAt = Date.now();
    try {
      const filters = {
        department: safeString(req.query.department, 120) || undefined,
        year: safeString(req.query.year, 10) || undefined,
        semester: safeString(req.query.semester, 10) || undefined,
        section: safeString(req.query.section, 10) || undefined,
      };
      const hasFilters = Boolean(
        filters.department || filters.year || filters.semester || filters.section
      );

      const { snapshot: baseSnapshot, cacheHit } = await getUnfilteredOverviewSnapshot();
      let analytics = baseSnapshot.analytics;

      if (hasFilters) {
        const filterKey = JSON.stringify(filters);
        let filteredSnap = filteredOverviewCache.get(filterKey);
        if (!filteredSnap) {
          const filteredEvals = filterEvaluationsInMemory(baseSnapshot.evaluations, filters);
          filteredSnap = {
            evaluations: filteredEvals,
            analytics: buildClassAnalytics(filteredEvals, filters),
            settings: baseSnapshot.settings,
            filterOptions: baseSnapshot.filterOptions,
            builtAt: Date.now(),
          };
          filteredOverviewCache.set(filterKey, filteredSnap);
        }
        analytics = filteredSnap.analytics;
      }

      const elapsedMs = Date.now() - startedAt;
      res.setHeader('X-Perf-Cache', cacheHit ? 'HIT' : 'MISS');
      res.setHeader('X-Response-Ms', String(elapsedMs));
      res.json({
        analytics,
        settings: baseSnapshot.settings,
        filterOptions: baseSnapshot.filterOptions,
        meta: { cacheHit, responseTimeMs: elapsedMs },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to compute class analytics.',
      });
    }
  });

  app.get(
    '/api/performance/student/:hallTicketNo',
    requireAuth,
    requireTeacherOrOwnStudent,
    async (req: AuthenticatedRequest, res) => {
      try {
        const hallTicketNo = safeString(req.params.hallTicketNo, 30).toUpperCase();
        const student = await dataStore.findStudentByHallTicket(hallTicketNo);
        if (!student) {
          res.status(404).json({ error: 'Student record not found.' });
          return;
        }
        const [descRecords, assignRecords, attRecords, settings, reports] = await Promise.all([
          dataStore.listAcademicRecords(hallTicketNo),
          dataStore.listAssignmentRecords(hallTicketNo),
          dataStore.listAttendanceRecords(hallTicketNo),
          dataStore.getSettings(),
          dataStore.listReports(hallTicketNo),
        ]);

        const evaluation = evaluateStudentPerformance({
          student,
          descriptiveRecords: descRecords,
          assignmentRecords: assignRecords,
          attendanceRecords: attRecords,
          weights: settings.weights,
        });

        res.json({
          evaluation,
          rawRecords: {
            descriptive: descRecords,
            assignments: assignRecords,
            attendance: attRecords,
          },
          reports,
          settings,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to load student performance.',
        });
      }
    }
  );

  // =========================================================================
  // GEMINI AI REPORT GENERATION, CACHING & STRICTLY AUTHORIZED HISTORY ROUTES
  // =========================================================================

  // Deduplicate in-flight student Gemini requests per (hallTicketNo, dataFingerprint)
  const inFlightStudentAI = new Map<
    string,
    Promise<GeminiGenerationResult<StudentFastAIInsights>>
  >();

  // Deduplicate in-flight class Gemini requests per (scopeKey, dataFingerprint)
  const inFlightClassAI = new Map<
    string,
    Promise<GeminiGenerationResult<ClassFastAIInsights>>
  >();

  // Maximum time HTTP report endpoints wait for Gemini before returning verified
  // backend calculations immediately (<7s target) and finishing AI enrichment in background.
  const STUDENT_AI_FAST_DEADLINE_MS = 5000;
  const CLASS_AI_FAST_DEADLINE_MS = 5000;

  async function generateFastStudentReport(params: {
    hallTicketNo: string;
    requestedByEmail: string;
    forceRegenerate?: boolean;
    precomputed?: {
      evaluation: StudentPerformanceEvaluation;
      settings: AppSettings;
      dbFetchMs: number;
      calcMs: number;
    };
  }): Promise<
    | { notFound: true }
    | {
        notFound: false;
        report: Awaited<ReturnType<typeof dataStore.createReport>>;
        cached: boolean;
        generationTimeMs: number;
        performanceTimings: ReportPerformanceTimings;
      }
  > {
    const requestStartedAt = Date.now();
    const ht = params.hallTicketNo.trim().toUpperCase();

    let evaluation: StudentPerformanceEvaluation;
    let settings: AppSettings;
    let dbMs: number;
    let calcMs: number;

    if (params.precomputed) {
      evaluation = params.precomputed.evaluation;
      settings = params.precomputed.settings;
      dbMs = params.precomputed.dbFetchMs;
      calcMs = params.precomputed.calcMs;
    } else {
      // 1. Fetch ONLY this student's academic records in one parallel indexed lookup
      const dbStart = Date.now();
      const bundle = await dataStore.getStudentEvaluationBundle(ht);
      dbMs = Date.now() - dbStart;

      if (!bundle.student) {
        return { notFound: true };
      }
      settings = bundle.settings;

      // 2. Calculate marks, attendance, percentages, and overall score in backend JS
      const calcStart = Date.now();
      evaluation = evaluateStudentPerformance({
        student: bundle.student,
        descriptiveRecords: bundle.descriptiveRecords,
        assignmentRecords: bundle.assignmentRecords,
        attendanceRecords: bundle.attendanceRecords,
        weights: settings.weights,
      });
      calcMs = Date.now() - calcStart;
    }

    const student = evaluation.student;
    const fpStart = Date.now();
    const dataFingerprint = computeEvaluationFingerprint(evaluation);
    calcMs += Date.now() - fpStart;

    // 3. Reuse cached student report if underlying academic data & weights have NOT changed
    if (!params.forceRegenerate) {
      const existingCached = await dataStore.findCachedStudentReport(ht, dataFingerprint);
      if (existingCached && existingCached.aiStatus !== 'unavailable') {
        const totalMs = Date.now() - requestStartedAt;
        const timings: ReportPerformanceTimings = {
          dbFetchMs: dbMs,
          calculationMs: calcMs,
          geminiMs: 0,
          totalMs,
          cacheHit: true,
        };
        console.info(
          `[StudentReportTiming] ht=${ht} cache=HIT dbMs=${dbMs} calcMs=${calcMs} aiMs=0 totalMs=${totalMs} aiStatus=${existingCached.aiStatus ?? 'complete'}`
        );
        return {
          notFound: false,
          report: existingCached,
          cached: true,
          generationTimeMs: totalMs,
          performanceTimings: timings,
        };
      }
    }

    // 4. Prepare verified backend base report (and check any prior cached AI recommendations for fallback)
    const previousCompleted = await dataStore.findLatestStudentReportWithAI(ht);
    const prevAiContent =
      previousCompleted && previousCompleted.reportType === 'individual'
        ? (previousCompleted.aiContent as import('./src/types/academic.ts').StudentAIReportContent)
        : null;
    const baseContent = buildVerifiedStudentReportBase(evaluation, prevAiContent);

    // 5. Launch ONE short Gemini request (deduplicated per student+fingerprint) with 5s non-blocking race
    const flightKey = `${ht}:${dataFingerprint}`;
    let aiPromise = inFlightStudentAI.get(flightKey);
    if (!aiPromise) {
      aiPromise = generateStudentFastAIInsights(evaluation).finally(() => {
        inFlightStudentAI.delete(flightKey);
      });
      inFlightStudentAI.set(flightKey, aiPromise);
    }

    const aiStart = Date.now();
    type RaceOutcome =
      | { kind: 'ok'; res: GeminiGenerationResult<StudentFastAIInsights> }
      | { kind: 'err'; err: unknown }
      | { kind: 'timeout' };

    const outcome: RaceOutcome = await Promise.race([
      aiPromise
        .then((res): RaceOutcome => ({ kind: 'ok', res }))
        .catch((err): RaceOutcome => ({ kind: 'err', err })),
      new Promise<RaceOutcome>((resolve) =>
        setTimeout(() => resolve({ kind: 'timeout' }), STUDENT_AI_FAST_DEADLINE_MS)
      ),
    ]);
    const aiWaitMs = Date.now() - aiStart;

    if (outcome.kind === 'ok') {
      const mergedAi = mergeStudentFastAIContent(baseContent, outcome.res.content);
      const totalMs = Date.now() - requestStartedAt;
      const timings: ReportPerformanceTimings = {
        dbFetchMs: dbMs,
        calculationMs: calcMs,
        geminiMs: aiWaitMs,
        totalMs,
        cacheHit: false,
      };
      const saved = await dataStore.createReport({
        reportType: 'individual',
        hallTicketNo: ht,
        scopeLabel: student.fullName ? `${student.fullName} (${ht})` : ht,
        generatedBy: params.requestedByEmail,
        generatedAt: new Date().toISOString(),
        weights: settings.weights,
        isIncomplete: evaluation.isIncomplete,
        modelUsed: outcome.res.modelUsed,
        dataFingerprint,
        generationTimeMs: totalMs,
        performanceTimings: timings,
        aiStatus: 'complete',
        usedCachedRecommendations: false,
        metricsSnapshot: evaluation,
        aiContent: mergedAi,
      });

      console.info(
        `[StudentReportTiming] ht=${ht} cache=MISS dbMs=${dbMs} calcMs=${calcMs} aiMs=${aiWaitMs} totalMs=${totalMs} aiStatus=complete model=${outcome.res.modelUsed}`
      );
      return {
        notFound: false,
        report: saved,
        cached: false,
        generationTimeMs: totalMs,
        performanceTimings: timings,
      };
    }

    if (outcome.kind === 'timeout') {
      const totalMs = Date.now() - requestStartedAt;
      const timings: ReportPerformanceTimings = {
        dbFetchMs: dbMs,
        calculationMs: calcMs,
        geminiMs: aiWaitMs,
        totalMs,
        cacheHit: false,
      };
      const saved = await dataStore.createReport({
        reportType: 'individual',
        hallTicketNo: ht,
        scopeLabel: student.fullName ? `${student.fullName} (${ht})` : ht,
        generatedBy: params.requestedByEmail,
        generatedAt: new Date().toISOString(),
        weights: settings.weights,
        isIncomplete: evaluation.isIncomplete,
        modelUsed: 'pending-gemini',
        dataFingerprint,
        generationTimeMs: totalMs,
        performanceTimings: timings,
        aiStatus: 'pending',
        aiNotice: prevAiContent
          ? 'Verified academic metrics are ready. Showing your previous cached AI recommendations while fresh Gemini recommendations finish in the background.'
          : 'Verified academic metrics are ready. Personalized Gemini recommendations and weekly study plan are finishing in the background.',
        usedCachedRecommendations: Boolean(prevAiContent),
        metricsSnapshot: evaluation,
        aiContent: baseContent,
      });

      aiPromise
        .then(async (res) => {
          const mergedAi = mergeStudentFastAIContent(baseContent, res.content);
          const finalTotalMs = Date.now() - requestStartedAt;
          await dataStore.updateReport(saved.id, {
            aiContent: mergedAi,
            modelUsed: res.modelUsed,
            aiStatus: 'complete',
            aiNotice: undefined,
            usedCachedRecommendations: false,
            generationTimeMs: finalTotalMs,
            performanceTimings: {
              dbFetchMs: dbMs,
              calculationMs: calcMs,
              geminiMs: Date.now() - aiStart,
              totalMs: finalTotalMs,
              cacheHit: false,
            },
          });
          invalidatePdfCacheForReport(saved.id);
          console.info(
            `[StudentReportTiming] ht=${ht} backgroundAI=complete reportId=${saved.id} totalAiMs=${Date.now() - aiStart} model=${res.modelUsed}`
          );
        })
        .catch(async (bgErr) => {
          const msg =
            bgErr instanceof GeminiServiceError
              ? bgErr.message
              : 'Gemini AI recommendations could not be completed right now. Click Retry AI Insights in a moment.';
          await dataStore.updateReport(saved.id, {
            aiStatus: 'unavailable',
            aiNotice: msg,
          });
          invalidatePdfCacheForReport(saved.id);
          console.info(
            `[StudentReportTiming] ht=${ht} backgroundAI=unavailable reportId=${saved.id} msg=${msg}`
          );
        });

      console.info(
        `[StudentReportTiming] ht=${ht} cache=MISS dbMs=${dbMs} calcMs=${calcMs} aiWaitMs=${aiWaitMs} totalMs=${totalMs} aiStatus=pending`
      );
      return {
        notFound: false,
        report: saved,
        cached: false,
        generationTimeMs: totalMs,
        performanceTimings: timings,
      };
    }

    const errMsg =
      outcome.err instanceof GeminiServiceError
        ? outcome.err.message
        : 'AI recommendations are temporarily unavailable. Verified academic calculations are shown below — click Retry AI Insights shortly.';
    const totalMs = Date.now() - requestStartedAt;
    const timings: ReportPerformanceTimings = {
      dbFetchMs: dbMs,
      calculationMs: calcMs,
      geminiMs: aiWaitMs,
      totalMs,
      cacheHit: false,
    };
    const saved = await dataStore.createReport({
      reportType: 'individual',
      hallTicketNo: ht,
      scopeLabel: student.fullName ? `${student.fullName} (${ht})` : ht,
      generatedBy: params.requestedByEmail,
      generatedAt: new Date().toISOString(),
      weights: settings.weights,
      isIncomplete: evaluation.isIncomplete,
      modelUsed: 'verified-backend',
      dataFingerprint,
      generationTimeMs: totalMs,
      performanceTimings: timings,
      aiStatus: 'unavailable',
      aiNotice: errMsg,
      usedCachedRecommendations: Boolean(prevAiContent),
      metricsSnapshot: evaluation,
      aiContent: baseContent,
    });

    console.info(
      `[StudentReportTiming] ht=${ht} cache=MISS dbMs=${dbMs} calcMs=${calcMs} aiWaitMs=${aiWaitMs} totalMs=${totalMs} aiStatus=unavailable`
    );
    return {
      notFound: false,
      report: saved,
      cached: false,
      generationTimeMs: totalMs,
      performanceTimings: timings,
    };
  }

  // Dedicated Student Self-Generation Endpoint (always uses verified JWT hallTicketNo, fast path)
  app.post(
    '/api/reports/generate/my',
    requireAuth,
    requireRole('student'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const jwtHallTicket = req.user!.hallTicketNo?.trim().toUpperCase();
        if (!jwtHallTicket) {
          res.status(403).json({ error: 'Authenticated student Hall Ticket Number is missing.' });
          return;
        }

        const requestedBodyHt = safeString(req.body?.hallTicketNo, 30).toUpperCase();
        if (requestedBodyHt && requestedBodyHt !== jwtHallTicket) {
          res.status(403).json({
            error: 'Students can only generate performance reports for their own Hall Ticket Number.',
          });
          return;
        }

        const forceRegenerate = Boolean(req.body?.forceRegenerate);
        const result = await generateFastStudentReport({
          hallTicketNo: jwtHallTicket,
          requestedByEmail: req.user!.email,
          forceRegenerate,
        });

        if (result.notFound) {
          res.status(404).json({ error: 'Student academic record not found.' });
          return;
        }

        res.status(result.cached ? 200 : 201).json({
          report: result.report,
          cached: result.cached,
          generationTimeMs: result.generationTimeMs,
          performanceTimings: result.performanceTimings,
        });
      } catch (err) {
        if (err instanceof GeminiServiceError) {
          res.status(err.httpStatus).json({
            error: err.message,
            retryable: err.retryable,
            code: err.code,
          });
          return;
        }
        console.error(
          '[Reports] Unexpected error generating own student report:',
          err instanceof Error ? err.message : err
        );
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to generate AI student report.',
          retryable: true,
        });
      }
    }
  );

  // Unified fast individual report generator for both Teacher (any student) & Student (strictly own Hall Ticket)
  app.post(
    '/api/reports/generate/student/:hallTicketNo',
    requireAuth,
    requireTeacherOrOwnStudent,
    async (req: AuthenticatedRequest, res) => {
      try {
        const isStudent = req.user!.role === 'student';
        const hallTicketNo = isStudent
          ? req.user!.hallTicketNo!.trim().toUpperCase()
          : safeString(req.params.hallTicketNo, 30).toUpperCase();
        const forceRegenerate = Boolean(req.body?.forceRegenerate);

        const result = await generateFastStudentReport({
          hallTicketNo,
          requestedByEmail: req.user!.email,
          forceRegenerate,
        });

        if (result.notFound) {
          res.status(404).json({ error: 'Student not found.' });
          return;
        }

        res.status(result.cached ? 200 : 201).json({
          report: result.report,
          cached: result.cached,
          generationTimeMs: result.generationTimeMs,
          performanceTimings: result.performanceTimings,
        });
      } catch (err) {
        if (err instanceof GeminiServiceError) {
          res.status(err.httpStatus).json({
            error: err.message,
            retryable: err.retryable,
            code: err.code,
          });
          return;
        }
        console.error(
          '[Reports] Unexpected error generating student report:',
          err instanceof Error ? err.message : err
        );
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to generate AI student report.',
          retryable: true,
        });
      }
    }
  );

  app.post(
    '/api/reports/generate/class',
    requireAuth,
    requireRole('teacher'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const startedAt = Date.now();
        const filters = {
          department: safeString(req.body?.department, 120) || undefined,
          year: safeString(req.body?.year, 10) || undefined,
          semester: safeString(req.body?.semester, 10) || undefined,
          section: safeString(req.body?.section, 10) || undefined,
        };
        const forceRegenerate = Boolean(req.body?.forceRegenerate);
        const hasFilters = Boolean(
          filters.department || filters.year || filters.semester || filters.section
        );
        const scopeKey = [
          filters.department?.toUpperCase() || 'ALL',
          filters.year?.toUpperCase() || 'ALL',
          filters.semester?.toUpperCase() || 'ALL',
          filters.section?.toUpperCase() || 'ALL',
        ].join('|');

        const dbStart = Date.now();
        let analytics: ClassAnalyticsSummary;
        let settings: AppSettings;
        let calcMs = 0;

        if (!hasFilters) {
          const { snapshot } = await getUnfilteredOverviewSnapshot();
          analytics = snapshot.analytics;
          settings = snapshot.settings;
        } else {
          const [evaluations, loadedSettings] = await Promise.all([
            computeAllEvaluations(filters),
            dataStore.getSettings(),
          ]);
          settings = loadedSettings;
          const cStart = Date.now();
          analytics = buildClassAnalytics(evaluations, filters);
          calcMs += Date.now() - cStart;
        }
        const dbMs = Date.now() - dbStart;

        if (analytics.totalStudents === 0) {
          res.status(400).json({
            error: 'No student records match the selected cohort filter. Import datasets first.',
          });
          return;
        }

        const fpStart = Date.now();
        const dataFingerprint = computeClassAnalyticsFingerprint(analytics, settings.weights);
        calcMs += Date.now() - fpStart;

        if (!forceRegenerate) {
          const existingCached = await dataStore.findCachedClassReport(scopeKey, dataFingerprint);
          if (existingCached && existingCached.aiStatus !== 'unavailable') {
            const totalMs = Date.now() - startedAt;
            const timings: ReportPerformanceTimings = {
              dbFetchMs: dbMs,
              calculationMs: calcMs,
              geminiMs: 0,
              totalMs,
              cacheHit: true,
            };
            console.info(
              `[ClassReportTiming] scope=${scopeKey} cache=HIT dbMs=${dbMs} calcMs=${calcMs} aiMs=0 totalMs=${totalMs}`
            );
            res.status(200).json({
              report: existingCached,
              cached: true,
              generationTimeMs: totalMs,
              performanceTimings: timings,
            });
            return;
          }
        }

        const scopeParts = [
          filters.department || 'All Departments',
          filters.year ? `Year ${filters.year}` : '',
          filters.semester ? `Sem ${filters.semester}` : '',
          filters.section ? `Sec ${filters.section}` : '',
        ].filter(Boolean);
        const scopeLabel = `Class Summary — ${scopeParts.join(' · ')} (${analytics.totalStudents} Students)`;

        const previousClassReport = await dataStore.findLatestClassReport(scopeKey);
        const prevClassAi =
          previousClassReport && previousClassReport.reportType === 'class'
            ? (previousClassReport.aiContent as ClassAIReportContent)
            : null;
        const baseContent = buildVerifiedClassReportBase(analytics, prevClassAi);

        const flightKey = `${scopeKey}:${dataFingerprint}`;
        let aiPromise = inFlightClassAI.get(flightKey);
        if (!aiPromise) {
          aiPromise = generateClassFastAIInsights(analytics).finally(() => {
            inFlightClassAI.delete(flightKey);
          });
          inFlightClassAI.set(flightKey, aiPromise);
        }

        const aiStart = Date.now();
        type ClassRaceOutcome =
          | { kind: 'ok'; res: GeminiGenerationResult<ClassFastAIInsights> }
          | { kind: 'err'; err: unknown }
          | { kind: 'timeout' };

        const outcome: ClassRaceOutcome = await Promise.race([
          aiPromise
            .then((r): ClassRaceOutcome => ({ kind: 'ok', res: r }))
            .catch((err): ClassRaceOutcome => ({ kind: 'err', err })),
          new Promise<ClassRaceOutcome>((resolve) =>
            setTimeout(() => resolve({ kind: 'timeout' }), CLASS_AI_FAST_DEADLINE_MS)
          ),
        ]);
        const aiWaitMs = Date.now() - aiStart;

        if (outcome.kind === 'ok') {
          const mergedAi = mergeClassFastAIContent(baseContent, outcome.res.content);
          const totalMs = Date.now() - startedAt;
          const timings: ReportPerformanceTimings = {
            dbFetchMs: dbMs,
            calculationMs: calcMs,
            geminiMs: aiWaitMs,
            totalMs,
            cacheHit: false,
          };
          const saved = await dataStore.createReport({
            reportType: 'class',
            scopeKey,
            scopeLabel,
            generatedBy: req.user!.email,
            generatedAt: new Date().toISOString(),
            weights: settings.weights,
            isIncomplete: analytics.incompleteCount > 0,
            modelUsed: outcome.res.modelUsed,
            dataFingerprint,
            generationTimeMs: totalMs,
            performanceTimings: timings,
            aiStatus: 'complete',
            usedCachedRecommendations: false,
            metricsSnapshot: analytics,
            aiContent: mergedAi,
          });
          console.info(
            `[ClassReportTiming] scope=${scopeKey} cache=MISS dbMs=${dbMs} calcMs=${calcMs} aiMs=${aiWaitMs} totalMs=${totalMs} aiStatus=complete model=${outcome.res.modelUsed}`
          );
          res.status(201).json({
            report: saved,
            cached: false,
            generationTimeMs: totalMs,
            performanceTimings: timings,
          });
          return;
        }

        if (outcome.kind === 'timeout') {
          const totalMs = Date.now() - startedAt;
          const timings: ReportPerformanceTimings = {
            dbFetchMs: dbMs,
            calculationMs: calcMs,
            geminiMs: aiWaitMs,
            totalMs,
            cacheHit: false,
          };
          const saved = await dataStore.createReport({
            reportType: 'class',
            scopeKey,
            scopeLabel,
            generatedBy: req.user!.email,
            generatedAt: new Date().toISOString(),
            weights: settings.weights,
            isIncomplete: analytics.incompleteCount > 0,
            modelUsed: 'pending-gemini',
            dataFingerprint,
            generationTimeMs: totalMs,
            performanceTimings: timings,
            aiStatus: 'pending',
            aiNotice:
              'Verified cohort statistics are ready. Faculty recommendations are finishing in the background.',
            usedCachedRecommendations: Boolean(prevClassAi),
            metricsSnapshot: analytics,
            aiContent: baseContent,
          });

          aiPromise
            .then(async (resAi) => {
              const mergedAi = mergeClassFastAIContent(baseContent, resAi.content);
              const finalTotalMs = Date.now() - startedAt;
              await dataStore.updateReport(saved.id, {
                aiContent: mergedAi,
                modelUsed: resAi.modelUsed,
                aiStatus: 'complete',
                aiNotice: undefined,
                usedCachedRecommendations: false,
                generationTimeMs: finalTotalMs,
                performanceTimings: {
                  dbFetchMs: dbMs,
                  calculationMs: calcMs,
                  geminiMs: Date.now() - aiStart,
                  totalMs: finalTotalMs,
                  cacheHit: false,
                },
              });
              invalidatePdfCacheForReport(saved.id);
            })
            .catch(async (bgErr) => {
              const msg =
                bgErr instanceof GeminiServiceError
                  ? bgErr.message
                  : 'Gemini AI recommendations could not be completed right now.';
              await dataStore.updateReport(saved.id, {
                aiStatus: 'unavailable',
                aiNotice: msg,
              });
              invalidatePdfCacheForReport(saved.id);
            });

          console.info(
            `[ClassReportTiming] scope=${scopeKey} cache=MISS dbMs=${dbMs} calcMs=${calcMs} aiWaitMs=${aiWaitMs} totalMs=${totalMs} aiStatus=pending`
          );
          res.status(201).json({
            report: saved,
            cached: false,
            generationTimeMs: totalMs,
            performanceTimings: timings,
          });
          return;
        }

        const errMsg =
          outcome.err instanceof GeminiServiceError
            ? outcome.err.message
            : 'Class AI insights are temporarily unavailable. Verified cohort statistics are shown below.';
        const totalMs = Date.now() - startedAt;
        const timings: ReportPerformanceTimings = {
          dbFetchMs: dbMs,
          calculationMs: calcMs,
          geminiMs: aiWaitMs,
          totalMs,
          cacheHit: false,
        };
        const saved = await dataStore.createReport({
          reportType: 'class',
          scopeKey,
          scopeLabel,
          generatedBy: req.user!.email,
          generatedAt: new Date().toISOString(),
          weights: settings.weights,
          isIncomplete: analytics.incompleteCount > 0,
          modelUsed: 'verified-backend',
          dataFingerprint,
          generationTimeMs: totalMs,
          performanceTimings: timings,
          aiStatus: 'unavailable',
          aiNotice: errMsg,
          usedCachedRecommendations: Boolean(prevClassAi),
          metricsSnapshot: analytics,
          aiContent: baseContent,
        });

        console.info(
          `[ClassReportTiming] scope=${scopeKey} cache=MISS dbMs=${dbMs} calcMs=${calcMs} aiWaitMs=${aiWaitMs} totalMs=${totalMs} aiStatus=unavailable`
        );
        res.status(201).json({
          report: saved,
          cached: false,
          generationTimeMs: totalMs,
          performanceTimings: timings,
        });
      } catch (err) {
        if (err instanceof GeminiServiceError) {
          res.status(err.httpStatus).json({
            error: err.message,
            retryable: err.retryable,
            code: err.code,
          });
          return;
        }
        console.error('[Reports] Unexpected error generating class report:', err instanceof Error ? err.message : err);
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to generate class AI report.',
          retryable: true,
        });
      }
    }
  );

  // Batch generate individual reports for a batch of students (uses precomputed snapshot + bounded concurrency)
  app.post(
    '/api/reports/generate/batch',
    requireAuth,
    requireRole('teacher'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const hallTicketNos: string[] = Array.isArray(req.body?.hallTicketNos)
          ? req.body.hallTicketNos.map((h: unknown) => safeString(h, 30).toUpperCase()).filter(Boolean)
          : [];
        const forceRegenerate = Boolean(req.body?.forceRegenerate);

        const { snapshot, dbFetchMs, calcMs } = await getUnfilteredOverviewSnapshot();
        const evalMap = new Map(
          snapshot.evaluations.map((e) => [e.student.hallTicketNo, e])
        );

        const targets =
          hallTicketNos.length > 0
            ? hallTicketNos
            : snapshot.evaluations.map((s) => s.student.hallTicketNo);

        if (targets.length === 0) {
          res.status(400).json({ error: 'No students available to generate reports for.' });
          return;
        }

        const generated: string[] = [];
        const failed: Array<{ hallTicketNo: string; error: string }> = [];

        const slice = targets.slice(0, 10);
        const concurrency = 4;
        for (let i = 0; i < slice.length; i += concurrency) {
          const chunk = slice.slice(i, i + concurrency);
          await Promise.all(
            chunk.map(async (ht) => {
              try {
                const preEval = evalMap.get(ht);
                const result = await generateFastStudentReport({
                  hallTicketNo: ht,
                  requestedByEmail: req.user!.email,
                  forceRegenerate,
                  precomputed: preEval
                    ? {
                        evaluation: preEval,
                        settings: snapshot.settings,
                        dbFetchMs,
                        calcMs,
                      }
                    : undefined,
                });
                if (!result.notFound) {
                  generated.push(ht);
                }
              } catch (err) {
                failed.push({
                  hallTicketNo: ht,
                  error: err instanceof Error ? err.message : 'Generation error',
                });
              }
            })
          );
        }

        res.json({ generated, failed, totalRequested: slice.length });
      } catch (err) {
        console.error('[Reports] Unexpected error in batch generation:', err instanceof Error ? err.message : err);
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Batch generation failed.',
          retryable: true,
        });
      }
    }
  );

  app.get('/api/reports', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const limitNum = req.query.limit ? Number(req.query.limit) : undefined;
      const limit = limitNum && Number.isFinite(limitNum) && limitNum > 0 ? Math.min(limitNum, 200) : undefined;

      if (req.user!.role === 'student') {
        const jwtHt = req.user!.hallTicketNo?.trim().toUpperCase();
        if (!jwtHt) {
          res.status(403).json({ error: 'Authenticated student Hall Ticket Number is missing.' });
          return;
        }
        const requestedFilter = safeString(req.query.hallTicketNo, 30).toUpperCase();
        if (requestedFilter && requestedFilter !== jwtHt) {
          res.status(403).json({
            error: 'Students can only view their own performance reports.',
          });
          return;
        }
        const reports = await dataStore.listReports({ hallTicketNo: jwtHt, limit });
        res.json({ reports });
        return;
      }
      const htFilter = safeString(req.query.hallTicketNo, 30) || undefined;
      const rtRaw = safeString(req.query.reportType, 20);
      const reportType = rtRaw === 'individual' || rtRaw === 'class' ? rtRaw : undefined;
      const reports = await dataStore.listReports({
        hallTicketNo: htFilter,
        reportType,
        limit,
      });
      res.json({ reports });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load reports.' });
    }
  });

  app.get('/api/reports/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = safeString(req.params.id, 60);
      const report = await dataStore.findReportById(id);
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      if (
        req.user!.role === 'student' &&
        (report.reportType !== 'individual' ||
          report.hallTicketNo?.toUpperCase() !== req.user!.hallTicketNo?.toUpperCase())
      ) {
        res.status(403).json({ error: 'You do not have permission to view this report.' });
        return;
      }
      res.json({ report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch report.' });
    }
  });

  // Strictly authorized JSON download payload endpoint
  app.get('/api/reports/:id/download', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = safeString(req.params.id, 60);
      const [report, settings] = await Promise.all([
        dataStore.findReportById(id),
        dataStore.getSettings(),
      ]);
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      if (
        req.user!.role === 'student' &&
        (report.reportType !== 'individual' ||
          report.hallTicketNo?.toUpperCase() !== req.user!.hallTicketNo?.toUpperCase())
      ) {
        res.status(403).json({ error: 'You do not have permission to download this report.' });
        return;
      }
      res.json({ report, settings });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to prepare report download.' });
    }
  });

  // Fast server-cached A4 PDF binary endpoint (zero mark recalculation, zero Gemini calls, strict JWT ownership)
  app.get('/api/reports/:id/pdf', requireAuth, async (req: AuthenticatedRequest, res) => {
    const reqStart = Date.now();
    try {
      const id = safeString(req.params.id, 60);
      const [report, settings] = await Promise.all([
        dataStore.findReportById(id),
        dataStore.getSettings(),
      ]);
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      if (
        req.user!.role === 'student' &&
        (report.reportType !== 'individual' ||
          report.hallTicketNo?.toUpperCase() !== req.user!.hallTicketNo?.toUpperCase())
      ) {
        res.status(403).json({ error: 'You do not have permission to download this PDF report.' });
        return;
      }

      const { buffer, cacheHit, prepTimeMs } = getOrBuildReportPdf(report, settings);
      const safeSlug =
        report.reportType === 'class'
          ? `Class_Performance_Report_${new Date(report.generatedAt).toISOString().slice(0, 10)}`
          : `Performance_Report_${(report.hallTicketNo || 'Student').replace(/[^A-Z0-9_-]/gi, '')}`;
      const totalResponseMs = Date.now() - reqStart;

      console.info(
        `[PdfTiming] type=${report.reportType} reportId=${report.id} cache=${cacheHit ? 'HIT' : 'MISS'} prepMs=${prepTimeMs} totalMs=${totalResponseMs} bytes=${buffer.length}`
      );

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.pdf"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-PDF-Cache', cacheHit ? 'HIT' : 'MISS');
      res.setHeader('X-PDF-Prep-Ms', String(prepTimeMs));
      res.setHeader('X-Total-Response-Ms', String(totalResponseMs));
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Disposition, X-PDF-Cache, X-PDF-Prep-Ms, X-Total-Response-Ms'
      );
      res.send(buffer);
    } catch (err) {
      console.error('[PDF] Failed to generate PDF:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Failed to generate PDF report.' });
    }
  });

  // =========================================================================
  // VITE MIDDLEWARE (DEV) OR STATIC BUNDLE (PROD)
  // =========================================================================

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Server] AcademIQ listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
