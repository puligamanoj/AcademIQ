import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import ExcelJS from 'exceljs';
import { parseUploadedFileBuffer } from '../services/datasetParser.ts';
import { buildSectionConsolidatedPdfBuffer } from '../services/pdfService.ts';
import {
  buildClassAnalytics,
  detectSectionConflicts,
  evaluateStudentPerformance,
  formatSectionLabel,
  normalizeSectionValue,
} from '../services/performanceEngine.ts';
import { buildVerifiedClassReportBase } from '../services/geminiService.ts';
import type { AttendanceRecord, MarkRecord, StudentRecord } from '../../src/types/academic.ts';

async function buildMultiSectionXlsxBuffer(opts: {
  headers: string[];
  rows: Array<Array<string | number>>;
  metaRow?: string[];
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  if (opts.metaRow) {
    ws.addRow(opts.metaRow);
  }
  ws.addRow(opts.headers);
  for (const r of opts.rows) {
    ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Section-Wise Parsing, Conflict Detection, Isolation & PDF Generation', () => {
  it('detects existing Section and Semester columns from Excel and extracts actual section values without inventing sections', async () => {
    const buf = await buildMultiSectionXlsxBuffer({
      metaRow: ['Programme: B.TECH', 'Branch: CSE', 'Year: III', 'DESCRIPTIVE - I'],
      headers: [
        'S.No',
        'Hall Ticket No',
        'Section',
        'Semester',
        '23CS3501(DWDM)',
        '23CS3502(CN)',
        'TOTAL',
      ],
      rows: [
        [1, '24501A0501', 'Section 1', 'I', 13, 14, '27 / 30'],
        [2, '24501A0502', '1', 'I', 11, 12, '23 / 30'],
        [3, '24501A05D3', 'Section 3', 'I', 14, 15, '29 / 30'],
        [4, '24501A05D4', '', 'I', 10, 10, '20 / 30'],
      ],
    });

    const parsed = await parseUploadedFileBuffer({
      buffer: buf,
      fileName: 'multi-section-descriptive.xlsx',
      requestedCategory: 'descriptive',
      existingHallTickets: new Set(),
    });

    const secCol = parsed.preview.columns.find((c) => c.sourceHeader === 'Section');
    const semCol = parsed.preview.columns.find((c) => c.sourceHeader === 'Semester');
    assert.equal(secCol?.detectedRole, 'section');
    assert.equal(semCol?.detectedRole, 'semester');

    const row1 = parsed.preview.rows.find((r) => r.hallTicketNo === '24501A0501');
    const row2 = parsed.preview.rows.find((r) => r.hallTicketNo === '24501A0502');
    const row3 = parsed.preview.rows.find((r) => r.hallTicketNo === '24501A05D3');
    const row4 = parsed.preview.rows.find((r) => r.hallTicketNo === '24501A05D4');

    assert.equal(row1?.section, 'I');
    assert.equal(row2?.section, 'I');
    assert.equal(row3?.section, 'III');
    assert.equal(row4?.section, undefined);
    assert.equal(row4?.sectionMissing, true);
    assert.equal(parsed.preview.summary.missingSectionRows, 1);

    // Ensure missing section triggers a teacher review warning instead of guessing 'III'
    assert.ok(
      parsed.preview.validationMessages.some(
        (m) => m.level === 'warning' && /missing/i.test(m.message)
      )
    );
  });

  it('normalizes Section 1 / 3 consistently and formats labels accurately', () => {
    assert.equal(normalizeSectionValue('Section 1'), 'I');
    assert.equal(normalizeSectionValue('SECTION-1'), 'I');
    assert.equal(normalizeSectionValue('1'), 'I');
    assert.equal(normalizeSectionValue('I'), 'I');
    assert.equal(normalizeSectionValue('Section 3'), 'III');
    assert.equal(normalizeSectionValue('3'), 'III');
    assert.equal(normalizeSectionValue('III'), 'III');
    assert.equal(normalizeSectionValue(''), '');
    assert.equal(formatSectionLabel('I'), 'Section 1');
    assert.equal(formatSectionLabel('III'), 'Section 3');
  });

  it('flags missing or conflicting section information across datasets by Hall Ticket Number', () => {
    const students: StudentRecord[] = [
      {
        id: 's1',
        studentId: 'STU-24501A0501',
        hallTicketNo: '24501A0501',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        academicBatch: '2024-2028',
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 's2',
        studentId: 'STU-24501A05D3',
        hallTicketNo: '24501A05D3',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: '',
        academicBatch: '2024-2028',
        createdAt: '',
        updatedAt: '',
      },
    ];

    const desc: MarkRecord[] = [
      {
        id: 'd1',
        hallTicketNo: '24501A0501',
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
        uploadFileId: 'f1',
        importedAt: '',
      },
    ];

    const assign: MarkRecord[] = [
      {
        id: 'a1',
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
        section: 'III', // Conflict with Section I!
        uploadFileId: 'f2',
        importedAt: '',
      },
    ];

    const att: AttendanceRecord[] = [];
    const issues = detectSectionConflicts({
      students,
      descriptiveRecords: desc,
      assignmentRecords: assign,
      attendanceRecords: att,
    });

    assert.equal(issues.length, 2);
    const conflictIssue = issues.find((i) => i.hallTicketNo === '24501A0501');
    const missingIssue = issues.find((i) => i.hallTicketNo === '24501A05D3');
    assert.equal(conflictIssue?.issueType, 'conflict');
    assert.equal(missingIssue?.issueType, 'missing');
  });

  it('keeps semester-wise and subject-wise marks separate and builds consolidated section PDF without mixing sections', () => {
    const sec1Student: StudentRecord = {
      id: 's1',
      studentId: 'STU-24501A0501',
      hallTicketNo: '24501A0501',
      fullName: 'Student One',
      programme: 'B.TECH',
      department: 'CSE',
      year: 'III',
      semester: 'I',
      section: 'I',
      academicBatch: '2024-2028',
      createdAt: '',
      updatedAt: '',
    };

    const descRecs: MarkRecord[] = [
      {
        id: 'd1',
        hallTicketNo: '24501A0501',
        assessmentName: 'Internal Descriptive-I',
        subjectCode: '23CS3501',
        subjectName: 'DWDM',
        marksObtained: 13.5,
        maxMarks: 15,
        percentage: 90,
        status: 'present',
        rawValue: '13.5',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        uploadFileId: 'f1',
        importedAt: '',
      },
      {
        id: 'd2',
        hallTicketNo: '24501A0501',
        assessmentName: 'Internal Descriptive-I Sem II',
        subjectCode: '23CS3601',
        subjectName: 'ML',
        marksObtained: 12,
        maxMarks: 15,
        percentage: 80,
        status: 'present',
        rawValue: '12',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'II',
        section: 'I',
        uploadFileId: 'f1b',
        importedAt: '',
      },
    ];

    const weights = { descriptive: 50, assignment: 20, attendance: 30 };
    const ev = evaluateStudentPerformance({
      student: sec1Student,
      descriptiveRecords: descRecs,
      assignmentRecords: [],
      attendanceRecords: [],
      weights,
    });

    assert.equal(ev.semesterBreakdown?.length, 2);
    assert.equal(ev.semesterBreakdown?.[0].semester, 'I');
    assert.equal(ev.semesterBreakdown?.[0].subjects.length, 1);
    assert.equal(ev.semesterBreakdown?.[0].subjects[0].subjectCode, '23CS3501');
    assert.equal(ev.semesterBreakdown?.[1].semester, 'II');
    assert.equal(ev.semesterBreakdown?.[1].subjects.length, 1);
    assert.equal(ev.semesterBreakdown?.[1].subjects[0].subjectCode, '23CS3601');

    const analytics = buildClassAnalytics([ev], { section: 'I' });
    const recs = buildVerifiedClassReportBase(analytics);
    const pdfBuf = buildSectionConsolidatedPdfBuffer({
      sectionLabel: 'Section 1',
      analytics,
      evaluations: [ev],
      semesterSummaries: [{ semester: 'I', analytics }],
      recommendations: recs,
      sectionIssues: [],
      weights,
      generatedAt: new Date().toISOString(),
    });

    assert.ok(pdfBuf.length > 1000);
    assert.equal(pdfBuf.subarray(0, 5).toString('latin1'), '%PDF-');
  });
});
