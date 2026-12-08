import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import ExcelJS from 'exceljs';
import { parseUploadedFileBuffer } from '../services/datasetParser.ts';
import {
  buildClassAnalytics,
  detectSectionConflicts,
  evaluateStudentPerformance,
  normalizeSectionValue,
} from '../services/performanceEngine.ts';
import type { AttendanceRecord, MarkRecord, StudentRecord } from '../../src/types/academic.ts';

async function buildXlsx(headers: string[], rows: Array<Array<string | number>>, meta?: string[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  if (meta) ws.addRow(meta);
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Flagged Student Validation Rules & Edge Cases', () => {
  it('flags marks exceeding maximum (55/50), attendance exceeding total classes (20/18), and missing Hall Ticket Numbers without mutating raw values', async () => {
    const descBuf = await buildXlsx(
      ['S.No', 'Hall Ticket No', 'Section', '23CS3501(DWDM)', 'TOTAL'],
      [
        [1, '24501A0501', 'Section 1', '55/50', '55 / 50'],
        [2, '', 'Section 1', '12', '12 / 15'], // Missing Hall Ticket Number
      ],
      ['Programme: B.TECH', 'Branch: CSE', 'Year: III', 'Semester: I', 'DESCRIPTIVE - I']
    );

    const parsedDesc = await parseUploadedFileBuffer({
      buffer: descBuf,
      fileName: 'desc-flagged.xlsx',
      requestedCategory: 'descriptive',
      existingHallTickets: new Set(),
    });

    assert.equal(parsedDesc.preview.rows.length, 1);
    assert.equal(parsedDesc.preview.rows[0].subjects['23CS3501']?.numericValue, 55);
    assert.equal(parsedDesc.preview.rows[0].subjects['23CS3501']?.maxMarks, 50);
    assert.equal(parsedDesc.preview.summary.exceedingLimitCells, 1);
    assert.equal(parsedDesc.preview.summary.missingHallTicketRows, 1);
    assert.equal(parsedDesc.preview.academicMetadata.missingHallTicketIssues?.length, 1);

    const attBuf = await buildXlsx(
      ['S.No', 'Roll No', 'Section', '23CP31 CPL', 'TOTAL'],
      [[1, '24501A0501', 'Section 1', '20 / 18', '20 / 18']],
      ['Programme: B.TECH', 'Branch: CSE', 'Year: III', 'Semester: I', 'ATTENDANCE']
    );

    const parsedAtt = await parseUploadedFileBuffer({
      buffer: attBuf,
      fileName: 'att-flagged.xlsx',
      requestedCategory: 'attendance',
      existingHallTickets: new Set(['24501A0501']),
    });

    assert.equal(parsedAtt.preview.rows[0].subjects['23CP31']?.classesAttended, 20);
    assert.equal(parsedAtt.preview.rows[0].subjects['23CP31']?.totalClasses, 18);
    assert.equal(parsedAtt.preview.rows[0].subjects['23CP31']?.verificationFlagged, true);
    assert.equal(parsedAtt.preview.summary.exceedingLimitCells, 1);
  });

  it('produces Valid status for low-performing valid students and surfaces multiple issues when present', () => {
    const weights = { descriptive: 50, assignment: 20, attendance: 30 };
    const lowPerfStudent: StudentRecord = {
      id: 'stu-low',
      studentId: 'STU-24501A0599',
      hallTicketNo: '24501A0599',
      programme: 'B.TECH',
      department: 'CSE',
      year: 'III',
      semester: 'I',
      section: 'I',
      academicBatch: '2024-2028',
      createdAt: '',
      updatedAt: '',
    };

    const validLowEv = evaluateStudentPerformance({
      student: lowPerfStudent,
      descriptiveRecords: [
        {
          id: 'd1',
          hallTicketNo: '24501A0599',
          assessmentName: 'Internal Descriptive-I',
          subjectCode: '23CS3501',
          subjectName: 'DWDM',
          marksObtained: 5,
          maxMarks: 15,
          percentage: 33.33,
          status: 'present',
          rawValue: '5',
          programme: 'B.TECH',
          department: 'CSE',
          year: 'III',
          semester: 'I',
          section: 'I',
          uploadFileId: 'f1',
          importedAt: '',
        },
      ],
      assignmentRecords: [
        {
          id: 'a1',
          hallTicketNo: '24501A0599',
          assessmentName: 'Internal Assignment-I',
          subjectCode: '23CS3501',
          subjectName: 'DWDM',
          marksObtained: 2,
          maxMarks: 5,
          percentage: 40,
          status: 'present',
          rawValue: '2',
          programme: 'B.TECH',
          department: 'CSE',
          year: 'III',
          semester: 'I',
          section: 'I',
          uploadFileId: 'f2',
          importedAt: '',
        },
      ],
      attendanceRecords: [
        {
          id: 't1',
          hallTicketNo: '24501A0599',
          attendancePeriod: 'P1',
          subjectCode: '23CS3501',
          subjectName: 'DWDM',
          classesAttended: 10,
          bracketedValue: null,
          totalClasses: 18,
          percentage: 55.56,
          status: 'present',
          rawValue: '10 / 18',
          hasBracketedValue: false,
          verificationFlagged: false,
          discrepancyFlag: false,
          programme: 'B.TECH',
          department: 'CSE',
          year: 'III',
          semester: 'I',
          section: 'I',
          uploadFileId: 'f3',
          importedAt: '',
        },
      ],
      weights,
    });

    assert.equal(validLowEv.validationStatus, 'Valid');
    assert.equal(validLowEv.validationIssues?.length, 0);

    // Multi-issue flagged student: marks > max + attendance > total + section mismatch + missing assignment
    const descOver: MarkRecord[] = [
      {
        id: 'd2',
        hallTicketNo: '24501A0501',
        assessmentName: 'Internal Descriptive-I',
        subjectCode: '23CS3501',
        subjectName: 'DWDM',
        marksObtained: 55,
        maxMarks: 50,
        percentage: 110,
        status: 'present',
        rawValue: '55/50',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        uploadFileId: 'f-desc',
        importedAt: '',
      },
    ];
    const attOver: AttendanceRecord[] = [
      {
        id: 't2',
        hallTicketNo: '24501A0501',
        attendancePeriod: 'P1',
        subjectCode: '23CP31',
        subjectName: 'CPL',
        classesAttended: 20,
        bracketedValue: null,
        totalClasses: 18,
        percentage: 111.11,
        status: 'present',
        rawValue: '20 / 18',
        hasBracketedValue: false,
        verificationFlagged: true,
        discrepancyFlag: false,
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'III', // Mismatch!
        uploadFileId: 'f-att',
        importedAt: '',
      },
    ];
    const stuMulti: StudentRecord = { ...lowPerfStudent, hallTicketNo: '24501A0501' };
    const conflicts = detectSectionConflicts({
      students: [stuMulti],
      descriptiveRecords: descOver,
      assignmentRecords: [],
      attendanceRecords: attOver,
    });
    const fileNamesById = new Map([
      ['f-desc', 'desc.xlsx'],
      ['f-att', 'att.xlsx'],
    ]);

    const multiEv = evaluateStudentPerformance({
      student: stuMulti,
      descriptiveRecords: descOver,
      assignmentRecords: [],
      attendanceRecords: attOver,
      weights,
      fileNamesById,
      sectionIssue: conflicts[0],
    });

    assert.equal(multiEv.validationStatus, 'Flagged');
    assert.ok((multiEv.validationIssues?.length ?? 0) >= 4);
    const codes = new Set(multiEv.validationIssues?.map((i) => i.code));
    assert.ok(codes.has('MARKS_EXCEED_MAX'));
    assert.ok(codes.has('ATTENDANCE_EXCEEDS_TOTAL'));
    assert.ok(codes.has('SECTION_MISMATCH'));
    assert.ok(codes.has('MISSING_ASSIGNMENT'));
    // Verify datasetName and originalValue are populated
    const marksIssue = multiEv.validationIssues?.find((i) => i.code === 'MARKS_EXCEED_MAX');
    assert.equal(marksIssue?.datasetName, 'desc.xlsx');
    assert.ok(marksIssue?.originalValue?.includes('55/50'));
  });
});

describe('Sequential Dataset Deletion & Active Student Count Synchronization', () => {
  const originalCwd = process.cwd();
  const originalMongoUri = process.env.MONGODB_URI;
  let tempDir = '';

  before(() => {
    delete process.env.MONGODB_URI;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'academiq-del-test-'));
    fs.mkdirSync(path.join(tempDir, 'server', 'data'), { recursive: true });
    process.chdir(tempDir);
  });

  after(() => {
    process.chdir(originalCwd);
    if (originalMongoUri !== undefined) {
      process.env.MONGODB_URI = originalMongoUri;
    }
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('recalculates unique active student counts, section counts, and validation warnings as datasets are deleted down to zero while preserving student login accounts', async () => {
    const { dataStore } = await import('../db/store.ts');
    await dataStore.init();

    // Create student login account (must remain untouched after all dataset deletions)
    await dataStore.createUser({
      email: 'student1@college.edu',
      passwordHash: 'hashed-pw',
      role: 'student',
      fullName: 'Student One',
      hallTicketNo: '24501A0501',
      department: 'CSE',
    });

    // Seed students: 501 (in all 3), 502 (only in desc), 503 (in assign+att, Section 3)
    await dataStore.upsertStudent({ hallTicketNo: '24501A0501', section: 'I', semester: 'I' });
    await dataStore.upsertStudent({ hallTicketNo: '24501A0502', section: 'I', semester: 'I' });
    await dataStore.upsertStudent({ hallTicketNo: '24501A05D3', section: 'III', semester: 'I' });

    const fDesc = await dataStore.createUploadedFile({
      originalFileName: 'desc.xlsx',
      category: 'descriptive',
      assessmentName: 'Internal Descriptive-I',
      fileFormat: 'XLSX',
      academicMetadata: {
        programme: 'B.TECH',
        branch: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        assessmentName: 'Internal Descriptive-I',
      },
      recordCount: 2,
      matchedStudentCount: 2,
      unmatchedStudentCount: 0,
      flaggedCount: 1,
      validationStatus: 'flagged',
      uploadedBy: 'teacher@college.edu',
      uploadedAt: new Date().toISOString(),
      fileHash: 'h-desc',
    });

    await dataStore.insertAcademicRecords([
      {
        hallTicketNo: '24501A0501',
        assessmentName: 'Internal Descriptive-I',
        subjectCode: '23CS3501',
        subjectName: 'DWDM',
        marksObtained: 55, // Flagged > 50 ONLY in descriptive dataset!
        maxMarks: 50,
        percentage: 110,
        status: 'present',
        rawValue: '55',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        uploadFileId: fDesc.id,
        importedAt: new Date().toISOString(),
      },
      {
        hallTicketNo: '24501A0502',
        assessmentName: 'Internal Descriptive-I',
        subjectCode: '23CS3501',
        subjectName: 'DWDM',
        marksObtained: 14,
        maxMarks: 15,
        percentage: 93.33,
        status: 'present',
        rawValue: '14',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        uploadFileId: fDesc.id,
        importedAt: new Date().toISOString(),
      },
    ]);

    const fAssign = await dataStore.createUploadedFile({
      originalFileName: 'assign.xlsx',
      category: 'assignments',
      assessmentName: 'Internal Assignment-I',
      fileFormat: 'XLSX',
      academicMetadata: {
        programme: 'B.TECH',
        branch: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        assessmentName: 'Internal Assignment-I',
      },
      recordCount: 2,
      matchedStudentCount: 2,
      unmatchedStudentCount: 0,
      flaggedCount: 0,
      validationStatus: 'verified',
      uploadedBy: 'teacher@college.edu',
      uploadedAt: new Date().toISOString(),
      fileHash: 'h-assign',
    });

    await dataStore.insertAssignmentRecords([
      {
        hallTicketNo: '24501A0501',
        assessmentName: 'Internal Assignment-I',
        subjectCode: '23CS3501',
        subjectName: 'DWDM',
        marksObtained: 5,
        maxMarks: 5,
        percentage: 100,
        status: 'present',
        rawValue: '5',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        uploadFileId: fAssign.id,
        importedAt: new Date().toISOString(),
      },
      {
        hallTicketNo: '24501A05D3',
        assessmentName: 'Internal Assignment-I',
        subjectCode: '23CS3501',
        subjectName: 'DWDM',
        marksObtained: 4,
        maxMarks: 5,
        percentage: 80,
        status: 'present',
        rawValue: '4',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'III',
        uploadFileId: fAssign.id,
        importedAt: new Date().toISOString(),
      },
    ]);

    const fAtt = await dataStore.createUploadedFile({
      originalFileName: 'att.xlsx',
      category: 'attendance',
      assessmentName: 'Attendance P1',
      fileFormat: 'XLSX',
      academicMetadata: {
        programme: 'B.TECH',
        branch: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'III',
        assessmentName: 'Attendance P1',
      },
      recordCount: 1,
      matchedStudentCount: 1,
      unmatchedStudentCount: 0,
      flaggedCount: 1,
      validationStatus: 'flagged',
      uploadedBy: 'teacher@college.edu',
      uploadedAt: new Date().toISOString(),
      fileHash: 'h-att',
    });

    await dataStore.insertAttendanceRecords([
      {
        hallTicketNo: '24501A05D3',
        attendancePeriod: 'P1',
        subjectCode: '23CP31',
        subjectName: 'CPL',
        classesAttended: 20, // Flagged > 18 ONLY in attendance dataset!
        bracketedValue: null,
        totalClasses: 18,
        percentage: 111.11,
        status: 'present',
        rawValue: '20 / 18',
        hasBracketedValue: false,
        verificationFlagged: true,
        discrepancyFlag: false,
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'III',
        uploadFileId: fAtt.id,
        importedAt: new Date().toISOString(),
      },
    ]);

    const computeActiveSnapshot = async () => {
      const [allStus, desc, assign, att, settings] = await Promise.all([
        dataStore.listStudents(),
        dataStore.listAcademicRecords(),
        dataStore.listAssignmentRecords(),
        dataStore.listAttendanceRecords(),
        dataStore.getSettings(),
      ]);
      const activeHts = new Set([
        ...desc.map((r) => r.hallTicketNo),
        ...assign.map((r) => r.hallTicketNo),
        ...att.map((r) => r.hallTicketNo),
      ]);
      const activeStudents = allStus.filter((s) => activeHts.has(s.hallTicketNo));
      const evals = activeStudents.map((st) =>
        evaluateStudentPerformance({
          student: st,
          descriptiveRecords: desc.filter((r) => r.hallTicketNo === st.hallTicketNo),
          assignmentRecords: assign.filter((r) => r.hallTicketNo === st.hallTicketNo),
          attendanceRecords: att.filter((r) => r.hallTicketNo === st.hallTicketNo),
          weights: settings.weights,
        })
      );
      return {
        totalStudents: buildClassAnalytics(evals, {}).totalStudents,
        evals,
        sec1Count: activeStudents.filter((s) => normalizeSectionValue(s.section) === 'I').length,
        sec3Count: activeStudents.filter((s) => normalizeSectionValue(s.section) === 'III').length,
      };
    };

    // Initially all 3 datasets active: 3 unique active students (501, 502, 5D3)
    const snap0 = await computeActiveSnapshot();
    assert.equal(snap0.totalStudents, 3);
    assert.equal(snap0.sec1Count, 2);
    assert.equal(snap0.sec3Count, 1);
    assert.equal(
      snap0.evals.find((e) => e.student.hallTicketNo === '24501A0501')?.validationStatus,
      'Flagged'
    );

    // 1. Delete Descriptive dataset -> 502 has no other records so drops out! 501 remains (in Assign) and its MARKS_EXCEED_MAX warning disappears!
    await dataStore.deleteUploadedDataset(fDesc.id);
    const snap1 = await computeActiveSnapshot();
    assert.equal(snap1.totalStudents, 2);
    assert.equal(snap1.sec1Count, 1);
    assert.equal(snap1.sec3Count, 1);
    const stu501AfterDescDelete = snap1.evals.find((e) => e.student.hallTicketNo === '24501A0501');
    assert.ok(stu501AfterDescDelete);
    assert.equal(
      stu501AfterDescDelete.validationIssues?.some((i) => i.code === 'MARKS_EXCEED_MAX'),
      false
    );
    // 5D3 attendance warning MUST remain!
    assert.equal(
      snap1.evals.find((e) => e.student.hallTicketNo === '24501A05D3')?.validationStatus,
      'Flagged'
    );

    // 2. Delete Assignments dataset -> 501 drops out (0 remaining records); 5D3 remains (in Attendance)
    await dataStore.deleteUploadedDataset(fAssign.id);
    const snap2 = await computeActiveSnapshot();
    assert.equal(snap2.totalStudents, 1);
    assert.equal(snap2.sec1Count, 0);
    assert.equal(snap2.sec3Count, 1);

    // 3. Delete Attendance dataset -> Total Students becomes 0!
    await dataStore.deleteUploadedDataset(fAtt.id);
    const snap3 = await computeActiveSnapshot();
    assert.equal(snap3.totalStudents, 0);
    assert.equal(snap3.sec1Count, 0);
    assert.equal(snap3.sec3Count, 0);

    // Student login account MUST still exist!
    const preservedLogin = await dataStore.findUserByHallTicket('24501A0501');
    assert.ok(preservedLogin);
    assert.equal(preservedLogin.email, 'student1@college.edu');
  });
});
