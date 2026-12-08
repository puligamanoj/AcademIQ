import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { parseUploadedFileBuffer } from '../services/datasetParser.ts';

const WORKSPACE_ROOT = process.cwd();
const DESCRIPTIVE_PDF_PATH = path.resolve(
  WORKSPACE_ROOT,
  'public',
  'assets',
  'aistudio',
  'descriptive_3268f6cb.pdf'
);

interface SampleTable {
  headers: string[];
  rows: string[][];
}

let sampleTable: SampleTable;
let existing72HallTickets: Set<string>;

function findSuppliedDescriptiveXlsx(): string | null {
  const candidates = [
    process.env.DESCRIPTIVE_XLSX_PATH,
    path.resolve(WORKSPACE_ROOT, 'descriptive.xlsx'),
    path.resolve(WORKSPACE_ROOT, 'public', 'assets', 'descriptive.xlsx'),
    path.resolve(WORKSPACE_ROOT, 'public', 'assets', 'aistudio', 'descriptive.xlsx'),
    path.resolve(WORKSPACE_ROOT, 'server', 'tests', 'fixtures', 'descriptive.xlsx'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function buildDescriptiveXlsxBuffer(opts?: {
  sheetName?: string;
  includeMetadata?: boolean;
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(opts?.sheetName || 'Descriptive Marks');
  if (opts?.includeMetadata !== false) {
    ws.addRow([
      'Programme: B.TECH',
      'Branch: COMPUTER SCIENCE AND ENGINEERING',
      'Year: III',
      'Semester: I',
      'Section: III',
      'DESCRIPTIVE - II',
    ]);
  }
  ws.addRow(sampleTable.headers);
  for (const row of sampleTable.rows) {
    // Preserve numeric decimal marks as numbers while keeping '-' / 'A' / totals as strings
    const typedRow = row.map((cell, idx) => {
      if (idx === 0 && /^\d+$/.test(cell)) return Number(cell);
      if (idx >= 2 && idx < sampleTable.headers.length - 2 && /^\d+(\.\d+)?$/.test(cell)) {
        return Number(cell);
      }
      return cell;
    });
    ws.addRow(typedRow);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function buildDescriptiveXlsBuffer(): Buffer {
  const aoa: Array<Array<string | number>> = [
    [
      'Programme: B.TECH',
      'Branch: COMPUTER SCIENCE AND ENGINEERING',
      'Year: III',
      'Semester: I',
      'Section: III',
      'DESCRIPTIVE - II',
    ],
    sampleTable.headers,
    ...sampleTable.rows.map((row) =>
      row.map((cell, idx) => {
        if (idx === 0 && /^\d+$/.test(cell)) return Number(cell);
        if (idx >= 2 && idx < sampleTable.headers.length - 2 && /^\d+(\.\d+)?$/.test(cell)) {
          return Number(cell);
        }
        return cell;
      })
    ),
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, 'Descriptive');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'biff8' }));
}

function buildDescriptiveCsvBuffer(withUtf8Bom = false): Buffer {
  const escapeCsv = (val: string) =>
    /[",\r\n]/.test(val) ? `"${val.replace(/"/g, '""')}"` : val;
  const lines = [
    'Programme: B.TECH,Branch: CSE,Year: III,Semester: I,Section: III,DESCRIPTIVE - II',
    sampleTable.headers.map(escapeCsv).join(','),
    ...sampleTable.rows.map((r) => r.map(escapeCsv).join(',')),
  ];
  const content = (withUtf8Bom ? '\uFEFF' : '') + lines.join('\r\n');
  return Buffer.from(content, 'utf-8');
}

describe('Descriptive Marks Upload Parser & Validation', () => {
  before(async () => {
    const pdfBuf = fs.readFileSync(DESCRIPTIVE_PDF_PATH);
    const parsedPdf = await parseUploadedFileBuffer({
      buffer: pdfBuf,
      fileName: 'descriptive_3268f6cb.pdf',
      requestedCategory: 'descriptive',
      existingHallTickets: new Set(),
    });
    sampleTable = {
      headers: parsedPdf.rawGrid.headers,
      rows: parsedPdf.rawGrid.rows,
    };
    existing72HallTickets = new Set(parsedPdf.preview.rows.map((r) => r.hallTicketNo));
    assert.equal(parsedPdf.preview.rows.length, 72);
  });

  it('parses supplied descriptive.xlsx if present on disk', async (t) => {
    const suppliedPath = findSuppliedDescriptiveXlsx();
    if (!suppliedPath) {
      t.skip('descriptive.xlsx was not present in the workspace root or fixtures directory');
      return;
    }
    const buf = fs.readFileSync(suppliedPath);
    const res = await parseUploadedFileBuffer({
      buffer: buf,
      fileName: path.basename(suppliedPath),
      requestedCategory: 'descriptive',
      existingHallTickets: existing72HallTickets,
    });
    assert.ok(res.preview.rows.length > 0, 'Expected at least 1 student row from descriptive.xlsx');
    assert.equal(res.preview.fileFormat, 'XLSX');
  });

  it('parses a valid 72-row descriptive XLSX with decimal marks, absent, missing values, and matching', async () => {
    const xlsxBuf = await buildDescriptiveXlsxBuffer();
    const res = await parseUploadedFileBuffer({
      buffer: xlsxBuf,
      fileName: 'descriptive.xlsx',
      requestedCategory: 'descriptive',
      existingHallTickets: existing72HallTickets,
    });

    assert.equal(res.preview.fileFormat, 'XLSX');
    assert.equal(res.preview.category, 'descriptive');
    assert.equal(res.preview.academicMetadata.assessmentName, 'Internal Descriptive-II');
    assert.equal(res.preview.rows.length, 72);
    assert.equal(res.preview.summary.matchedStudents, 72);
    assert.equal(res.preview.summary.newStudents, 0);
    assert.equal(res.preview.summary.discrepancyRows, 0);

    const first = res.preview.rows.find((r) => r.hallTicketNo === '24501A05D3');
    assert.ok(first);
    assert.equal(first.subjects['23CS3501']?.numericValue, 13.5);
    assert.equal(first.subjects['23CS3503']?.numericValue, 10.75);
    assert.equal(first.subjects['23EE2502']?.status, 'missing');
    assert.equal(first.subjects['23EE2502']?.numericValue, null);
  });

  it('handles OOXML XLSX variants where ExcelJS previously reported no worksheets', async () => {
    const baseBuf = await buildDescriptiveXlsxBuffer();

    // Variant 1: Target="xl/worksheets/sheet1.xml" without leading slash
    const zip1 = await JSZip.loadAsync(baseBuf);
    const rels1 = await zip1.file('xl/_rels/workbook.xml.rels')!.async('string');
    zip1.file(
      'xl/_rels/workbook.xml.rels',
      rels1.replace('worksheets/sheet1.xml', 'xl/worksheets/sheet1.xml')
    );
    const buf1 = await zip1.generateAsync({ type: 'nodebuffer' });

    const res1 = await parseUploadedFileBuffer({
      buffer: buf1,
      fileName: 'descriptive-rel-target.xlsx',
      requestedCategory: 'descriptive',
      existingHallTickets: existing72HallTickets,
    });
    assert.equal(res1.preview.rows.length, 72);
    assert.equal(res1.preview.summary.matchedStudents, 72);

    // Variant 2: Namespace-prefixed <x:workbook> / <x:sheets> / <x:sheet>
    const zip2 = await JSZip.loadAsync(baseBuf);
    let wbXml2 = await zip2.file('xl/workbook.xml')!.async('string');
    wbXml2 = wbXml2
      .replace(
        /<(\/?)(workbook|sheets|sheet|workbookPr|bookViews|workbookView|calcPr|fileVersion|definedNames)\b/g,
        '<$1x:$2'
      )
      .replace(
        'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"',
        'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
      );
    zip2.file('xl/workbook.xml', wbXml2);
    const buf2 = await zip2.generateAsync({ type: 'nodebuffer' });

    const res2 = await parseUploadedFileBuffer({
      buffer: buf2,
      fileName: 'descriptive-prefixed.xlsx',
      requestedCategory: 'descriptive',
      existingHallTickets: existing72HallTickets,
    });
    assert.equal(res2.preview.rows.length, 72);

    // Variant 3: Uppercase worksheet filename xl/worksheets/Sheet1.xml
    const zip3 = await JSZip.loadAsync(baseBuf);
    const sheetXml = await zip3.file('xl/worksheets/sheet1.xml')!.async('string');
    zip3.remove('xl/worksheets/sheet1.xml');
    zip3.file('xl/worksheets/Sheet1.xml', sheetXml);
    const rels3 = await zip3.file('xl/_rels/workbook.xml.rels')!.async('string');
    zip3.file(
      'xl/_rels/workbook.xml.rels',
      rels3.replace('worksheets/sheet1.xml', 'worksheets/Sheet1.xml')
    );
    const buf3 = await zip3.generateAsync({ type: 'nodebuffer' });

    const res3 = await parseUploadedFileBuffer({
      buffer: buf3,
      fileName: 'descriptive-capital-sheet.xlsx',
      requestedCategory: 'descriptive',
      existingHallTickets: existing72HallTickets,
    });
    assert.equal(res3.preview.rows.length, 72);
  });

  it('selects the populated marks worksheet when an earlier worksheet is blank', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Cover'); // Empty first sheet
    const ws2 = wb.addWorksheet('Descriptive Marks');
    ws2.addRow(['Programme: B.TECH', 'DESCRIPTIVE - II']);
    ws2.addRow(sampleTable.headers);
    ws2.addRow(sampleTable.rows[0]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const res = await parseUploadedFileBuffer({
      buffer: buf,
      fileName: 'multi-sheet-descriptive.xlsx',
      requestedCategory: 'descriptive',
      existingHallTickets: existing72HallTickets,
    });
    assert.equal(res.preview.rows.length, 1);
    assert.equal(res.preview.rows[0].hallTicketNo, '24501A05D3');
  });

  it('parses legacy binary .xls (BIFF8) and SpreadsheetML XML .xls separately using the XLS parser', async () => {
    const xlsBuf = buildDescriptiveXlsBuffer();
    const res = await parseUploadedFileBuffer({
      buffer: xlsBuf,
      fileName: 'descriptive.xls',
      requestedCategory: 'descriptive',
      existingHallTickets: existing72HallTickets,
    });

    assert.equal(res.preview.fileFormat, 'XLS');
    assert.equal(res.preview.rows.length, 72);
    assert.equal(res.preview.summary.matchedStudents, 72);
    assert.equal(res.preview.rows[0].subjects['23CS3501']?.numericValue, 13.5);

    const htmlXls = Buffer.from(
      `<html><body><table>
        <tr><td colspan="4">Programme: B.TECH Branch: CSE DESCRIPTIVE - II</td></tr>
        <tr><th>S.NO</th><th>Hall Ticket No</th><th>23CS3501(DWDM)</th><th>23CS3502(CN)</th></tr>
        <tr><td>1</td><td>24501A05D3</td><td>13.5</td><td>-</td></tr>
      </table></body></html>`,
      'utf-8'
    );
    const htmlRes = await parseUploadedFileBuffer({
      buffer: htmlXls,
      fileName: 'erp-export.xls',
      requestedCategory: 'descriptive',
      existingHallTickets: existing72HallTickets,
    });
    assert.equal(htmlRes.preview.fileFormat, 'XLS');
    assert.equal(htmlRes.preview.rows.length, 1);
    assert.equal(htmlRes.preview.rows[0].subjects['23CS3501']?.numericValue, 13.5);
    assert.equal(htmlRes.preview.rows[0].subjects['23CS3502']?.status, 'missing');
  });

  it('parses CSV (with UTF-8 BOM) and PDF separately without Excel parsing', async () => {
    const csvBuf = buildDescriptiveCsvBuffer(true);
    const csvRes = await parseUploadedFileBuffer({
      buffer: csvBuf,
      fileName: 'descriptive.csv',
      requestedCategory: 'descriptive',
      existingHallTickets: existing72HallTickets,
    });
    assert.equal(csvRes.preview.fileFormat, 'CSV');
    assert.equal(csvRes.preview.rows.length, 72);

    const pdfBuf = fs.readFileSync(DESCRIPTIVE_PDF_PATH);
    const pdfRes = await parseUploadedFileBuffer({
      buffer: pdfBuf,
      fileName: 'descriptive_3268f6cb.pdf',
      requestedCategory: 'descriptive',
      existingHallTickets: existing72HallTickets,
    });
    assert.equal(pdfRes.preview.fileFormat, 'PDF');
    assert.equal(pdfRes.preview.rows.length, 72);
  });

  it('reports clear errors for genuine 0-worksheet workbooks and empty worksheets', async () => {
    const baseBuf = await buildDescriptiveXlsxBuffer();
    const zip0 = await JSZip.loadAsync(baseBuf);
    const wbXml = await zip0.file('xl/workbook.xml')!.async('string');
    zip0.file('xl/workbook.xml', wbXml.replace(/<sheets>[\s\S]*?<\/sheets>/, '<sheets/>'));
    zip0.remove('xl/worksheets/sheet1.xml');
    const zeroSheetBuf = await zip0.generateAsync({ type: 'nodebuffer' });

    await assert.rejects(
      () =>
        parseUploadedFileBuffer({
          buffer: zeroSheetBuf,
          fileName: 'no-sheets.xlsx',
          requestedCategory: 'descriptive',
          existingHallTickets: existing72HallTickets,
        }),
      /contains no worksheets/i
    );

    const emptySheetWb = new ExcelJS.Workbook();
    emptySheetWb.addWorksheet('Sheet1');
    const emptySheetBuf = Buffer.from(await emptySheetWb.xlsx.writeBuffer());
    await assert.rejects(
      () =>
        parseUploadedFileBuffer({
          buffer: emptySheetBuf,
          fileName: 'empty-sheet.xlsx',
          requestedCategory: 'descriptive',
          existingHallTickets: existing72HallTickets,
        }),
      /empty and contains no data rows/i
    );
  });

  it('validates empty, corrupted, mismatched, and unsupported files', async () => {
    await assert.rejects(
      () =>
        parseUploadedFileBuffer({
          buffer: Buffer.alloc(0),
          fileName: 'empty.xlsx',
          requestedCategory: 'descriptive',
          existingHallTickets: new Set(),
        }),
      /empty \(0 bytes\)/i
    );

    await assert.rejects(
      () =>
        parseUploadedFileBuffer({
          buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x99]),
          fileName: 'corrupted.xlsx',
          requestedCategory: 'descriptive',
          existingHallTickets: new Set(),
        }),
      /corrupted/i
    );

    await assert.rejects(
      () =>
        parseUploadedFileBuffer({
          buffer: Buffer.from([0x00, 0x01, 0xff, 0xfe, 0xde, 0xad, 0xbe, 0xef]),
          fileName: 'corrupted.xls',
          requestedCategory: 'descriptive',
          existingHallTickets: new Set(),
        }),
      /corrupted or not a valid legacy Excel/i
    );

    const pdfBuf = fs.readFileSync(DESCRIPTIVE_PDF_PATH);
    await assert.rejects(
      () =>
        parseUploadedFileBuffer({
          buffer: pdfBuf,
          fileName: 'renamed.xlsx',
          requestedCategory: 'descriptive',
          existingHallTickets: new Set(),
        }),
      /PDF document/i
    );

    await assert.rejects(
      () =>
        parseUploadedFileBuffer({
          buffer: Buffer.from('hello world'),
          fileName: 'notes.txt',
          requestedCategory: 'descriptive',
          existingHallTickets: new Set(),
        }),
      /Unsupported file format/i
    );
  });
});

describe('Duplicate & Non-Mutation Guard on Local Store', () => {
  const originalCwd = process.cwd();
  const originalMongoUri = process.env.MONGODB_URI;
  let tempDir = '';

  before(() => {
    delete process.env.MONGODB_URI;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'academiq-store-test-'));
    const dataDir = path.join(tempDir, 'server', 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.copyFileSync(
      path.join(WORKSPACE_ROOT, 'server', 'data', 'academiq-store.json'),
      path.join(dataDir, 'academiq-store.json')
    );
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

  it('does not modify previously imported records or create duplicate academic records', async () => {
    const { dataStore } = await import('../db/store.ts');
    await dataStore.init();

    const beforeRecords = await dataStore.listAcademicRecords();
    const beforeCount = beforeRecords.length;
    assert.ok(beforeCount > 0, 'Expected pre-existing descriptive records');

    const firstRecord = beforeRecords[0];
    const duplicatePayload = [
      {
        hallTicketNo: firstRecord.hallTicketNo,
        assessmentName: firstRecord.assessmentName,
        subjectCode: firstRecord.subjectCode,
        subjectName: firstRecord.subjectName,
        marksObtained: 99,
        maxMarks: firstRecord.maxMarks,
        percentage: 100,
        status: 'present' as const,
        rawValue: '99',
        programme: firstRecord.programme,
        department: firstRecord.department,
        year: firstRecord.year,
        semester: firstRecord.semester,
        section: firstRecord.section,
        uploadFileId: 'test-upload-id',
        importedAt: new Date().toISOString(),
      },
    ];

    const res = await dataStore.insertAcademicRecords(duplicatePayload, false);
    assert.equal(res.inserted, 0);
    assert.equal(res.skippedDuplicates, 1);

    const afterRecords = await dataStore.listAcademicRecords();
    assert.equal(afterRecords.length, beforeCount);
    const untouched = afterRecords.find(
      (r) =>
        r.hallTicketNo === firstRecord.hallTicketNo &&
        r.assessmentName === firstRecord.assessmentName &&
        r.subjectCode === firstRecord.subjectCode
    );
    assert.equal(untouched?.marksObtained, firstRecord.marksObtained);
  });
});
