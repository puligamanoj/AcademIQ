import crypto from 'crypto';
import ExcelJS from 'exceljs';
import fs from 'fs';
import JSZip from 'jszip';
import path from 'path';
import * as XLSX from 'xlsx';

const xlsxLib = (XLSX as unknown as { default?: typeof XLSX }).default ?? XLSX;
import type {
  AcademicMetadata,
  ColumnMappingSuggestion,
  DatasetCategory,
  ParsedDatasetPreview,
  ParsedPreviewRow,
} from '../../src/types/academic.ts';
import { formatSectionLabel, normalizeSectionValue } from './performanceEngine.ts';

// Known subject dictionary for intelligent recognition across varied templates
const KNOWN_SUBJECTS: Array<{ code: string; shortName: string; aliases: string[] }> = [
  { code: '23CS3501', shortName: 'DWDM', aliases: ['dwdm', 'data warehousing', 'data mining', '23cs3501'] },
  { code: '23CS3502', shortName: 'CN', aliases: ['cn', 'computer networks', '23cs3502'] },
  { code: '23CS3503', shortName: 'FLAT', aliases: ['flat', 'formal languages', 'automata', '23cs3503'] },
  { code: '23EE2501', shortName: 'RES', aliases: ['res', 'renewable energy', '23ee2501'] },
  { code: '23EE2502', shortName: 'CEAM', aliases: ['ceam', '23ee2502'] },
  { code: '23HS1501', shortName: 'EDVC', aliases: ['edvc', '23hs1501'] },
  { code: '23CP31', shortName: 'CPL', aliases: ['cpl', '23cp31'] },
  { code: '23SO8554', shortName: 'FSD2', aliases: ['fsd2', 'full stack', '23so8554'] },
  { code: '23CS3552', shortName: 'CN LAB', aliases: ['cn lab', 'cnlab', '23cs3552'] },
  { code: '23ES1553', shortName: 'USDF', aliases: ['usdf', '23es1553'] },
  { code: '23TNP31', shortName: 'TANDP', aliases: ['tandp', 't&p', 'training', '23tnp31'] },
  { code: '23CS3551', shortName: 'DMLAB', aliases: ['dmlab', 'dm lab', '23cs3551'] },
];

export const INITIAL_PDF_FILES = {
  descriptive: path.resolve(process.cwd(), 'public', 'assets', 'aistudio', 'descriptive_3268f6cb.pdf'),
  assignments: path.resolve(process.cwd(), 'public', 'assets', 'aistudio', 'assignments_105a2c67.pdf'),
  attendance: path.resolve(process.cwd(), 'public', 'assets', 'aistudio', 'attendance_3a24f22d.pdf'),
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function normalizeSubjectHeader(rawHeader: string): {
  subjectCode: string;
  subjectName: string;
} {
  const cleaned = rawHeader.replace(/\s+/g, ' ').trim();
  // Pattern 1: 23CS3501(DWDM) or 23CS350 1(DWDM )
  const compact = cleaned.replace(/(\d{2}[A-Z]{2}\d{3})\s+(\d)/g, '$1$2');
  const parenMatch = compact.match(/^([A-Z0-9]{5,12})\s*\(\s*([^)]+?)\s*\)$/i);
  if (parenMatch) {
    return {
      subjectCode: parenMatch[1].replace(/\s+/g, '').toUpperCase(),
      subjectName: parenMatch[2].replace(/\s+/g, ' ').trim().toUpperCase(),
    };
  }

  // Pattern 2: 23EE2501 RES or 23CS3552 CN LAB
  const spaceMatch = compact.match(/^([0-9]{2}[A-Z]{2,3}[0-9]{2,4})\s+(.+)$/i);
  if (spaceMatch) {
    return {
      subjectCode: spaceMatch[1].toUpperCase(),
      subjectName: spaceMatch[2].replace(/\s+/g, ' ').trim().toUpperCase(),
    };
  }

  // Pattern 3: Lookup by alias (e.g., "DWDM", "Data Warehousing", "Computer Networks")
  const lower = cleaned.toLowerCase();
  for (const known of KNOWN_SUBJECTS) {
    if (known.aliases.some((alias) => lower === alias || lower.includes(alias))) {
      return { subjectCode: known.code, subjectName: known.shortName };
    }
  }

  // Fallback: create deterministic code from header
  const code = cleaned.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12) || 'SUBJ';
  return { subjectCode: code, subjectName: cleaned.toUpperCase() };
}

export function detectColumnRole(
  header: string,
  category: DatasetCategory
): ColumnMappingSuggestion {
  const clean = header.replace(/\s+/g, ' ').trim();
  const lower = clean.toLowerCase();

  if (/^(s\.?\s*no\.?|sl\.?\s*no\.?|sr\.?\s*no\.?|#)$/.test(lower)) {
    return { sourceHeader: clean, detectedRole: 'serial', confidence: 'high' };
  }
  if (
    /hall\s*ticket|roll\s*no|roll\s*number|student\s*id|reg(istration)?\s*(no|number)|ht\s*no|usn/.test(
      lower
    )
  ) {
    return { sourceHeader: clean, detectedRole: 'student_id', confidence: 'high' };
  }
  if (/^(total|toal|grand\s*total|total\s*marks|overall\s*total)$/.test(lower)) {
    return { sourceHeader: clean, detectedRole: 'total', confidence: 'high' };
  }
  if (/^(%|percentage|percent|pct|att\s*%|overall\s*%)$/.test(lower)) {
    return { sourceHeader: clean, detectedRole: 'percentage', confidence: 'high' };
  }
  if (/^(full\s*name|student\s*name|name)$/.test(lower)) {
    return { sourceHeader: clean, detectedRole: 'name', confidence: 'high' };
  }
  if (/^(email|email\s*id|e-?mail|mail)$/.test(lower)) {
    return { sourceHeader: clean, detectedRole: 'email', confidence: 'high' };
  }
  if (/^(sec(tion)?|class\s*sec(tion)?|div(ision)?|batch\s*sec(tion)?)$/.test(lower)) {
    return { sourceHeader: clean, detectedRole: 'section', confidence: 'high' };
  }
  if (/^(sem(ester)?)$/.test(lower)) {
    return { sourceHeader: clean, detectedRole: 'semester', confidence: 'high' };
  }

  if (category === 'students') {
    return { sourceHeader: clean, detectedRole: 'ignore', confidence: 'low' };
  }

  const { subjectCode, subjectName } = normalizeSubjectHeader(clean);
  const defaultMax = category === 'descriptive' ? 15 : category === 'assignments' ? 5 : undefined;
  return {
    sourceHeader: clean,
    detectedRole: 'subject',
    subjectCode,
    subjectName,
    maxMarks: defaultMax,
    confidence: /^[0-9]{2}[A-Z]{2,3}[0-9]{2,4}/.test(subjectCode) ? 'high' : 'medium',
  };
}

export function detectCategoryFromText(text: string, fallback?: DatasetCategory): DatasetCategory {
  const upper = text.toUpperCase();
  if (upper.includes('ASSIGNMENT')) return 'assignments';
  if (upper.includes('DESCRIPTIVE')) return 'descriptive';
  if (
    upper.includes('ATTENDANCE') ||
    upper.includes('23TNP31') ||
    upper.includes('23CP31') ||
    upper.includes('DATE :') ||
    /\d{2}\/\d{2}\/\d{4}\s*-\s*\d{2}\/\d{2}\/\d{4}/.test(upper)
  ) {
    return 'attendance';
  }
  return fallback || 'descriptive';
}

export function extractAcademicMetadata(
  rawText: string,
  category: DatasetCategory,
  fileName: string
): AcademicMetadata {
  const text = rawText.replace(/\s+/g, ' ').trim();
  const progMatch = text.match(/Programme\s*:\s*([A-Z.]+)/i) || text.match(/\b(B\.?TECH|M\.?TECH|MCA|MBA)\b/i);
  const branchMatch =
    text.match(/Branch\s*:\s*([A-Z &]+?)(?=\s+(?:Semester|Section|Year|Date|S\.No)|$)/i) ||
    text.match(/B\.TECH\s*[-–]\s*([A-Z]+),/i);
  const yearMatch =
    text.match(/Year\s*:\s*([IVX]+|\d)/i) || text.match(/\b(I{1,3}|IV)\s*Yr\b/i);
  const semMatch =
    text.match(/Semester\s*:\s*([IVX]+|\d)/i) || text.match(/\b(I{1,2})\s*Sem\b/i);
  const secMatch =
    text.match(/Section\s*:\s*([A-Z0-9]+)/i) || text.match(/SECTION\s*[-–:]\s*([A-Z0-9]+)/i);
  const dateMatch = text.match(
    /(?:Date\s*:\s*)?(\d{2}\/\d{2}\/\d{4}\s*[-–]\s*\d{2}\/\d{2}\/\d{4})/i
  );

  let branch = branchMatch ? branchMatch[1].trim().toUpperCase() : 'COMPUTER SCIENCE AND ENGINEERING';
  if (branch === 'CSE') branch = 'COMPUTER SCIENCE AND ENGINEERING';

  const section = secMatch ? normalizeSectionValue(secMatch[1]) : '';
  const sectionMissing = !section;

  let assessmentName = 'Internal Assessment';
  if (category === 'descriptive') {
    const descMatch = text.match(/DESCRIPTIVE\s*[-–]?\s*([IVX]+|\d+)/i);
    assessmentName = descMatch
      ? `Internal Descriptive-${descMatch[1].toUpperCase()}`
      : 'Internal Descriptive-I';
  } else if (category === 'assignments') {
    const assignMatch = text.match(/ASSIGNMENT\s*[-–]?\s*([IVX]+|\d+)/i);
    assessmentName = assignMatch
      ? `Internal Assignment-${assignMatch[1].toUpperCase()}`
      : 'Internal Assignment-I';
  } else if (category === 'attendance') {
    assessmentName = dateMatch
      ? `Attendance (${dateMatch[1].replace(/\s+/g, ' ')})`
      : `Attendance (${fileName.replace(/\.[^.]+$/, '')})`;
  } else {
    assessmentName = 'Student Master Roster';
  }

  return {
    programme: progMatch ? progMatch[1].toUpperCase() : 'B.TECH',
    branch,
    year: yearMatch ? yearMatch[1].toUpperCase() : 'III',
    semester: semMatch ? semMatch[1].toUpperCase() : 'I',
    section,
    sectionMissing,
    assessmentName,
    attendancePeriod: dateMatch ? dateMatch[1].replace(/\s+/g, ' ') : undefined,
    rawHeaderText: text.slice(0, 300),
  };
}

// Parse a mark cell (Descriptive or Assignment)
function parseMarkCell(rawInput: string, maxMarks: number) {
  const raw = (rawInput ?? '').trim();
  if (!raw || raw === '-' || raw === '–' || raw === '—' || /^n\/?a$/i.test(raw)) {
    return {
      rawValue: raw || '-',
      numericValue: null,
      maxMarks,
      percentage: null,
      status: 'missing' as const,
      exceedsMax: false,
      isNegative: false,
    };
  }
  if (/^(a|ab|abs|absent)$/i.test(raw)) {
    return {
      rawValue: raw.toUpperCase(),
      numericValue: null,
      maxMarks,
      percentage: null,
      status: 'absent' as const,
      exceedsMax: false,
      isNegative: false,
    };
  }
  const fracMatch = raw.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (fracMatch) {
    const num = Number(fracMatch[1]);
    const cellMax = Number(fracMatch[2]);
    const effMax = cellMax > 0 ? cellMax : maxMarks;
    return {
      rawValue: raw,
      numericValue: num,
      maxMarks: effMax,
      percentage: effMax > 0 ? round2((num / effMax) * 100) : null,
      status: 'present' as const,
      exceedsMax: effMax > 0 && num > effMax,
      isNegative: num < 0,
    };
  }
  const num = Number(raw);
  if (Number.isFinite(num)) {
    return {
      rawValue: raw,
      numericValue: num,
      maxMarks,
      percentage: maxMarks > 0 ? round2((num / maxMarks) * 100) : null,
      status: 'present' as const,
      exceedsMax: maxMarks > 0 && num > maxMarks,
      isNegative: num < 0,
    };
  }
  return {
    rawValue: raw,
    numericValue: null,
    maxMarks,
    percentage: null,
    status: 'missing' as const,
    exceedsMax: false,
    isNegative: false,
  };
}

// Parse an attendance cell (e.g., "15 / 18", "9(3) / 18", "-")
// Bracketed numbers represent additional attended classes:
// Effective Attended = Base Attended + Bracketed Value
export function parseAttendanceCell(rawInput: string) {
  const raw = (rawInput ?? '').replace(/\s+/g, ' ').trim();
  if (!raw || raw === '-' || raw === '–' || raw === '—' || /^n\/?a$/i.test(raw)) {
    return {
      rawValue: raw || '-',
      classesAttended: null,
      bracketedValue: null,
      effectiveAttended: null,
      totalClasses: null,
      percentage: null,
      status: 'missing' as const,
      hasBracketedValue: false,
      verificationFlagged: false,
    };
  }

  // Match e.g. "9(3) / 18" or "161(14)/203" or "15 / 18" or "20 / 18"
  const match = raw.match(/^(\d+(?:\.\d+)?)\s*(?:\(\s*(\d+(?:\.\d+)?)\s*\))?\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (match) {
    const attended = Number(match[1]);
    const bracketed = match[2] !== undefined ? Number(match[2]) : null;
    const total = Number(match[3]);
    const hasBracket = bracketed !== null;
    const effectiveAttended = attended + (bracketed ?? 0);
    const pct = total > 0 ? round2((effectiveAttended / total) * 100) : null;
    const exceedsTotal = total > 0 ? effectiveAttended > total : effectiveAttended > 0;
    return {
      rawValue: raw,
      classesAttended: attended,
      bracketedValue: bracketed,
      effectiveAttended,
      totalClasses: total,
      percentage: pct,
      status: 'present' as const,
      hasBracketedValue: hasBracket,
      verificationFlagged: exceedsTotal,
    };
  }

  return {
    rawValue: raw,
    classesAttended: null,
    bracketedValue: null,
    effectiveAttended: null,
    totalClasses: null,
    percentage: null,
    status: 'missing' as const,
    hasBracketedValue: false,
    verificationFlagged: true,
  };
}

function parseFraction(raw: string): { obtained: number | null; max: number | null } {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  const m = clean.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (m) {
    return { obtained: Number(m[1]), max: Number(m[2]) };
  }
  const num = Number(clean);
  if (clean && Number.isFinite(num)) {
    return { obtained: num, max: null };
  }
  return { obtained: null, max: null };
}

// =========================================================================
// PDF TABLE EXTRACTOR USING pdfjs-dist (Coordinate-aware)
// =========================================================================

interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PdfPageExtraction {
  pageNum: number;
  items: PdfTextItem[];
  fullText: string;
}

async function extractPdfPages(buffer: Buffer): Promise<PdfPageExtraction[]> {
  if (!startsWithPdf(buffer)) {
    throw new Error('The uploaded file is not a valid PDF document.');
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const uint8 = new Uint8Array(buffer);
  let doc;
  try {
    const loadingTask = pdfjs.getDocument({
      data: uint8,
      useSystemFonts: true,
      disableFontFace: true,
    });
    doc = await loadingTask.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/password/i.test(msg)) {
      throw new Error('The uploaded PDF file is password-protected. Please remove the password and re-upload.');
    }
    throw new Error('The uploaded PDF file is corrupted or could not be parsed.');
  }
  const pages: PdfPageExtraction[] = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: PdfTextItem[] = [];
    const textParts: string[] = [];

    for (const rawItem of content.items) {
      if (!('str' in rawItem)) continue;
      const str = String(rawItem.str);
      if (!str.trim()) continue;
      const trimmed = str.trim();
      const tx = rawItem.transform as number[];
      const x = tx[4];
      const y = tx[5];
      const w = Number(rawItem.width || 0);
      const h = Number(rawItem.height || Math.abs(tx[3]) || 10);

      // Split fused spans where pdfjs concatenates Roll No + adjacent cell value (e.g. "24501A05G5 15(3) /")
      const fusedHtMatch = trimmed.match(/^(\d{2}[A-Z0-9]{2,3}[A-Z]\d{2}[A-Z0-9]{2})\s+(.+)$/i);
      if (fusedHtMatch) {
        const left = fusedHtMatch[1];
        const right = fusedHtMatch[2].trim();
        const ratio = left.length / Math.max(trimmed.length, 1);
        const leftW = w * ratio;
        items.push({ str: left, x, y, w: leftW, h });
        items.push({ str: right, x: x + leftW + 4, y, w: Math.max(w - leftW - 4, 10), h });
      } else {
        items.push({ str: trimmed, x, y, w, h });
      }
      textParts.push(trimmed);
    }
    pages.push({ pageNum: p, items, fullText: textParts.join(' ') });
  }
  return pages;
}

const HALL_TICKET_REGEX = /^\d{2}[A-Z0-9]{2,3}[A-Z]\d{2}[A-Z0-9]{2}$/i;
const SUBJECT_CODE_REGEX = /^\d{2}[A-Z]{2,3}\d{2,4}$/i;

function isHallTicketLike(str: string): boolean {
  const clean = str.replace(/\s+/g, '').toUpperCase();
  if (SUBJECT_CODE_REGEX.test(clean)) return false;
  if (HALL_TICKET_REGEX.test(clean)) return true;
  // General college roll number (9-14 chars with digits & letters, not a subject code)
  return /^[A-Z0-9]{9,14}$/.test(clean) && /\d/.test(clean) && /[A-Z]/.test(clean);
}

// Reconstruct table rows from a PDF page given column x-centers
interface ColumnSlot {
  header: string;
  xCenter: number;
  xMin: number;
  xMax: number;
}

// Split a PDF text item if pdfjs fused two adjacent subject code headers into one span (e.g. "23CP31 CPL 23EE2501")
function splitFusedHeaderItems(items: PdfTextItem[]): PdfTextItem[] {
  const out: PdfTextItem[] = [];
  const secondCodeRegex = /\s+([0-9]{2}[A-Z]{2,3}[0-9]{2,4}\b)/;

  for (const it of items) {
    const m = it.str.match(secondCodeRegex);
    if (m && m.index !== undefined && m.index > 2) {
      const leftStr = it.str.slice(0, m.index).trim();
      const rightStr = it.str.slice(m.index).trim();
      const ratio = leftStr.length / Math.max(it.str.length, 1);
      const leftW = it.w * ratio;
      out.push({ str: leftStr, x: it.x, y: it.y, w: leftW, h: it.h });
      out.push({ str: rightStr, x: it.x + leftW + 2, y: it.y, w: Math.max(it.w - leftW - 2, 10), h: it.h });
    } else {
      out.push(it);
    }
  }
  return out;
}

function buildColumnSlots(headerItems: PdfTextItem[], yMinHeader: number, yMaxHeader: number): ColumnSlot[] {
  const inBand = splitFusedHeaderItems(
    headerItems.filter((it) => it.y >= yMinHeader && it.y <= yMaxHeader)
  ).sort((a, b) => a.x - b.x || b.y - a.y);

  const clusters: PdfTextItem[][] = [];
  for (const it of inBand) {
    const itStart = it.x;
    const itEnd = it.x + Math.max(it.w, 6);
    const itCenter = (itStart + itEnd) / 2;

    let bestCluster: PdfTextItem[] | null = null;
    let bestOverlap = 0;

    for (const cl of clusters) {
      const clMin = Math.min(...cl.map((c) => c.x));
      const clMax = Math.max(...cl.map((c) => c.x + Math.max(c.w, 6)));
      const overlap = Math.min(itEnd, clMax) - Math.max(itStart, clMin);
      const sameRow = cl.some((c) => Math.abs(c.y - it.y) <= 4);
      // Items on the SAME y line are distinct columns unless practically touching;
      // items on DIFFERENT y lines (multi-line header) belong together if they overlap horizontally.
      if (!sameRow && (overlap > 1 || (itCenter >= clMin && itCenter <= clMax))) {
        if (overlap >= bestOverlap) {
          bestOverlap = Math.max(overlap, 1);
          bestCluster = cl;
        }
      }
    }

    if (bestCluster) {
      bestCluster.push(it);
    } else {
      clusters.push([it]);
    }
  }

  const slots = clusters
    .map((cl) => {
      cl.sort((a, b) => (Math.abs(b.y - a.y) > 4 ? b.y - a.y : a.x - b.x));
      const header = cl.map((c) => c.str).join(' ').replace(/\s+/g, ' ').trim();
      const xMin = Math.min(...cl.map((c) => c.x));
      const xMax = Math.max(...cl.map((c) => c.x + Math.max(c.w, 8)));
      return {
        header,
        xCenter: (xMin + xMax) / 2,
        xMin,
        xMax,
      };
    })
    .sort((a, b) => a.xCenter - b.xCenter);

  return slots.map((slot, idx) => {
    const prev = slots[idx - 1];
    const next = slots[idx + 1];
    return {
      ...slot,
      xMin: prev ? (prev.xMax + slot.xMin) / 2 : -Infinity,
      xMax: next ? (slot.xMax + next.xMin) / 2 : Infinity,
    };
  });
}

function assignItemToColumn(item: PdfTextItem, slots: ColumnSlot[]): number {
  const center = item.x + item.w / 2;
  for (let i = 0; i < slots.length; i++) {
    if (center >= slots[i].xMin && center < slots[i].xMax) {
      return i;
    }
  }
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < slots.length; i++) {
    const dist = Math.abs(center - slots[i].xCenter);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

// Group PDF data items on a page into logical rows, merging wrapped continuation lines (e.g. "9(3) /" + "18")
function extractRowsFromPage(
  items: PdfTextItem[],
  slots: ColumnSlot[],
  yUpperCutoff: number,
  yLowerCutoff = 0,
  anchorColIndex?: number
): string[][] {
  const dataItems = items.filter((it) => it.y < yUpperCutoff && it.y > yLowerCutoff);
  if (dataItems.length === 0) return [];

  const sorted = [...dataItems].sort((a, b) => b.y - a.y || a.x - b.x);
  const visualLines: Array<{ y: number; items: PdfTextItem[] }> = [];
  for (const it of sorted) {
    const last = visualLines[visualLines.length - 1];
    if (last && Math.abs(last.y - it.y) <= 4.5) {
      last.items.push(it);
    } else {
      visualLines.push({ y: it.y, items: [it] });
    }
  }

  const logicalRows: string[][] = [];
  for (const line of visualLines) {
    const rowCells = Array.from({ length: slots.length }, () => '');
    const assignedCols: number[] = [];

    for (const it of line.items.sort((a, b) => a.x - b.x)) {
      const colIdx = assignItemToColumn(it, slots);
      assignedCols.push(colIdx);
      rowCells[colIdx] = rowCells[colIdx] ? `${rowCells[colIdx]} ${it.str}` : it.str;
    }

    const nonEmptyCount = rowCells.filter((c) => c.trim().length > 0).length;

    const anchorEmpty =
      anchorColIndex !== undefined &&
      rowCells[anchorColIndex].trim() === '' &&
      logicalRows.length > 0;

    const continuesSlash =
      logicalRows.length > 0 &&
      assignedCols.length > 0 &&
      assignedCols.every((c) => {
        const prevVal = logicalRows[logicalRows.length - 1][c] || '';
        return prevVal.endsWith('/') || prevVal.endsWith('(') || /^\d+$/.test(rowCells[c].trim());
      }) &&
      nonEmptyCount <= 2 &&
      slots.length >= 4;

    if (anchorEmpty || continuesSlash) {
      const prevRow = logicalRows[logicalRows.length - 1];
      for (let c = 0; c < slots.length; c++) {
        if (rowCells[c].trim()) {
          prevRow[c] = prevRow[c] ? `${prevRow[c]} ${rowCells[c].trim()}` : rowCells[c].trim();
        }
      }
    } else {
      logicalRows.push(rowCells.map((c) => c.trim()));
    }
  }

  return logicalRows;
}

// Parse any PDF into a flat table of { headers, rows, rawMetadataText }
async function parsePdfToGrid(buffer: Buffer): Promise<{
  headers: string[];
  rows: string[][];
  rawMetadataText: string;
}> {
  const pages = await extractPdfPages(buffer);
  if (pages.length === 0) {
    throw new Error('The PDF file contains no readable pages.');
  }

  const allText = pages.map((p) => p.fullText).join('\n');

  const primaryPages: PdfPageExtraction[] = [];
  const overflowPages: PdfPageExtraction[] = [];

  for (const page of pages) {
    const hasHallTickets = page.items.some((it) => isHallTicketLike(it.str));
    if (hasHallTickets) {
      primaryPages.push(page);
    } else {
      overflowPages.push(page);
    }
  }

  if (primaryPages.length === 0) {
    throw new Error(
      'Could not detect student Hall Ticket / Roll Numbers in the PDF. Please verify the file contains readable text.'
    );
  }

  const p0 = primaryPages[0];
  const firstHtItem = p0.items
    .filter((it) => isHallTicketLike(it.str))
    .sort((a, b) => b.y - a.y)[0];

  const titleItems = p0.items.filter(
    (it) =>
      it.y > firstHtItem.y + 8 &&
      /B\.TECH|Programme\s*:|Branch\s*:|Semester\s*:|Section\s*:|INTERNAL\/|DESCRIPTIVE|ASSIGNMENT|SECTION-/i.test(
        it.str
      )
  );
  const lowestTitleY =
    titleItems.length > 0 ? Math.min(...titleItems.map((it) => it.y)) : Infinity;

  const headerCandidates = p0.items.filter(
    (it) => it.y > firstHtItem.y + 5 && it.y < lowestTitleY - 4
  );

  const effectiveHeaderItems =
    headerCandidates.length > 0
      ? headerCandidates
      : p0.items.filter((it) => it.y > firstHtItem.y + 5);

  const yHeaderMin = Math.min(...effectiveHeaderItems.map((i) => i.y)) - 3;
  const yHeaderMax = Math.max(...effectiveHeaderItems.map((i) => i.y)) + 3;

  const primarySlots = buildColumnSlots(effectiveHeaderItems, yHeaderMin, yHeaderMax);
  const htColIdx = primarySlots.findIndex((s) =>
    /hall|ticket|roll|student\s*id|reg/i.test(s.header)
  );

  const primaryRows: string[][] = [];
  for (let i = 0; i < primaryPages.length; i++) {
    const page = primaryPages[i];
    const cutoff = i === 0 ? yHeaderMin : Infinity;
    const rows = extractRowsFromPage(
      page.items,
      primarySlots,
      cutoff,
      0,
      htColIdx >= 0 ? htColIdx : undefined
    ).filter((r) => {
      const htVal = htColIdx >= 0 ? r[htColIdx] : r.find((c) => isHallTicketLike(c));
      return Boolean(htVal && isHallTicketLike(htVal));
    });
    primaryRows.push(...rows);
  }

  let headers = primarySlots.map((s) => s.header);
  let mergedRows = primaryRows.map((r) => [...r]);

  if (overflowPages.length > 0) {
    const op0 = overflowPages[0];
    const opMetaItems = op0.items.filter((it) => /Year\s*:|Date\s*:/i.test(it.str));
    const opLowestMetaY =
      opMetaItems.length > 0 ? Math.min(...opMetaItems.map((it) => it.y)) : Infinity;

    const firstDataItem = op0.items
      .filter(
        (it) =>
          it.y < opLowestMetaY - 4 &&
          (/^\d+(\(\d+\))?\s*\/\s*\d+$/.test(it.str) ||
            /^\d+(\.\d+)?$/.test(it.str) ||
            /^\d+\s*\/$/.test(it.str))
      )
      .sort((a, b) => b.y - a.y)[0];

    if (firstDataItem) {
      const opHeaderCandidates = op0.items.filter(
        (it) => it.y > firstDataItem.y + 5 && it.y < opLowestMetaY - 4
      );

      if (opHeaderCandidates.length > 0) {
        const opYMin = Math.min(...opHeaderCandidates.map((i) => i.y)) - 3;
        const opYMax = Math.max(...opHeaderCandidates.map((i) => i.y)) + 3;
        const overflowSlots = buildColumnSlots(opHeaderCandidates, opYMin, opYMax);

        const anchorIdx = overflowSlots.findIndex((s) => /^(%|TOTAL|TOAL)$/i.test(s.header.trim()));

        const overflowRows: string[][] = [];
        for (let i = 0; i < overflowPages.length; i++) {
          const op = overflowPages[i];
          const cutoff = i === 0 ? opYMin : Infinity;
          const rows = extractRowsFromPage(
            op.items,
            overflowSlots,
            cutoff,
            0,
            anchorIdx >= 0 ? anchorIdx : undefined
          ).filter((r) => r.some((c) => /\d/.test(c)));
          overflowRows.push(...rows);
        }

        if (overflowRows.length === mergedRows.length) {
          headers = [...headers, ...overflowSlots.map((s) => s.header)];
          mergedRows = mergedRows.map((row, idx) => [...row, ...overflowRows[idx]]);
        }
      }
    }
  }

  return { headers, rows: mergedRows, rawMetadataText: allText };
}

// =========================================================================
// EXCEL / CSV GRID EXTRACTOR USING ExcelJS + SheetJS + RFC-4180 CSV Parser
// =========================================================================

const STUDENT_ID_HEADER_REGEX =
  /hall\s*ticket|hallticket|roll\s*no|roll\s*number|student\s*id|reg(?:d|istration)?\.?\s*(?:no|number)|ht\.?\s*no|usn/i;

function startsWithPdf(buffer: Buffer): boolean {
  const head = buffer.subarray(0, Math.min(buffer.length, 32)).toString('latin1').replace(/^\s+/, '');
  return head.startsWith('%PDF-');
}

function startsWithZip(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  return (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    ((buffer[2] === 0x03 && buffer[3] === 0x04) ||
      (buffer[2] === 0x05 && buffer[3] === 0x06) ||
      (buffer[2] === 0x07 && buffer[3] === 0x08))
  );
}

function startsWithOle2(buffer: Buffer): boolean {
  if (buffer.length < 8) return false;
  return (
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  );
}

function isEncryptedOle2(buffer: Buffer): boolean {
  const ascii = buffer.toString('latin1');
  const utf16 = buffer.toString('utf16le');
  return (
    ascii.includes('EncryptedPackage') ||
    ascii.includes('EncryptionInfo') ||
    utf16.includes('EncryptedPackage') ||
    utf16.includes('EncryptionInfo')
  );
}

function isLegacyBiffOrMarkupXls(buffer: Buffer): boolean {
  if (startsWithOle2(buffer)) return true;
  // Legacy BIFF2 / BIFF3 / BIFF4 BOF signatures
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x09 &&
    (buffer[1] === 0x00 || buffer[1] === 0x02 || buffer[1] === 0x04 || buffer[1] === 0x08)
  ) {
    return true;
  }
  const head = buffer
    .subarray(0, Math.min(buffer.length, 1024))
    .toString('utf-8')
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
  if (
    (head.startsWith('<?xml') || head.startsWith('<workbook')) &&
    (head.includes('schemas-microsoft-com:office:spreadsheet') || head.includes('excel.sheet'))
  ) {
    return true;
  }
  if (head.startsWith('<html') || head.startsWith('<!doctype html') || head.startsWith('<table')) {
    return head.includes('<table') || head.includes('<tr') || head.includes('excel');
  }
  return false;
}

function parseDelimitedToMatrix(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows;
}

function parseCsvBufferToMatrix(buffer: Buffer): string[][] {
  if (startsWithPdf(buffer)) {
    throw new Error('The uploaded file is a PDF document, not a CSV file. Please upload it as a .pdf file.');
  }
  if (startsWithZip(buffer) || startsWithOle2(buffer)) {
    throw new Error(
      'The uploaded .csv file appears to be a binary Excel workbook rather than plain-text CSV. Please upload it with its .xlsx or .xls extension.'
    );
  }

  let text: string;
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    text = buffer.subarray(2).toString('utf16le');
  } else {
    if (buffer.includes(0x00)) {
      throw new Error('The uploaded .csv file contains binary data or is corrupted.');
    }
    text = buffer.toString('utf-8');
  }
  text = text.replace(/^\uFEFF/, '');

  const firstNonEmptyLine = text.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  const delimiter = !firstNonEmptyLine.includes(',') && firstNonEmptyLine.includes('\t') ? '\t' : ',';
  const matrix = parseDelimitedToMatrix(text, delimiter);
  if (matrix.length === 0 || matrix.every((r) => r.every((c) => !c.trim()))) {
    throw new Error('The uploaded CSV file is empty and contains no data rows.');
  }
  return matrix;
}

function excelCellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('result' in obj) {
      return obj.result !== undefined && obj.result !== null ? excelCellToString(obj.result) : '';
    }
    if ('formula' in obj || 'sharedFormula' in obj || 'error' in obj) {
      return '';
    }
    if ('text' in obj && typeof obj.text === 'string') return obj.text;
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (typeof part === 'object' && part && 'text' in part ? String((part as { text: unknown }).text) : ''))
        .join('');
    }
  }
  return String(val);
}

function excelJsWorksheetToMatrix(sheet: ExcelJS.Worksheet): string[][] {
  const matrix: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const arr: string[] = [];
    const colCount = Math.max(row.cellCount, sheet.columnCount);
    for (let c = 1; c <= colCount; c++) {
      arr.push(excelCellToString(row.getCell(c).value));
    }
    if (arr.some((cell) => cell.trim() !== '')) {
      matrix.push(arr);
    }
  });
  return matrix;
}

function sheetJsCellToString(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (cell.t === 'e') return '';
  if (cell.t === 'd') {
    if (cell.w) return String(cell.w);
    if (cell.v instanceof Date) return cell.v.toISOString().slice(0, 10);
    return String(cell.v);
  }
  if (cell.t === 'n') {
    if (cell.z && xlsxLib.SSF?.is_date(String(cell.z))) {
      if (cell.w) return String(cell.w);
      const parsed = xlsxLib.SSF.parse_date_code(Number(cell.v));
      if (parsed) {
        const mm = String(parsed.m).padStart(2, '0');
        const dd = String(parsed.d).padStart(2, '0');
        return `${parsed.y}-${mm}-${dd}`;
      }
    }
    return String(cell.v);
  }
  if (cell.t === 'b') {
    return cell.v ? 'TRUE' : 'FALSE';
  }
  if (cell.t === 's') {
    return String(cell.v);
  }
  return cell.w !== undefined ? String(cell.w) : String(cell.v);
}

function sheetJsWorksheetToMatrix(sheet: XLSX.WorkSheet | undefined): string[][] {
  if (!sheet || !sheet['!ref']) return [];
  const range = xlsxLib.utils.decode_range(sheet['!ref']);
  const matrix: string[][] = [];

  for (let r = range.s.r; r <= range.e.r; r++) {
    const row: string[] = [];
    let hasValue = false;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = xlsxLib.utils.encode_cell({ r, c });
      const val = sheetJsCellToString(sheet[addr] as XLSX.CellObject | undefined);
      if (val.trim() !== '') hasValue = true;
      row.push(val);
    }
    if (hasValue) {
      matrix.push(row);
    }
  }
  return matrix;
}

function selectBestWorksheetMatrix(
  sheets: Array<{ name: string; matrix: string[][] }>
): string[][] | null {
  const nonEmpty = sheets.filter((s) => s.matrix.length > 0);
  if (nonEmpty.length === 0) return null;

  const withStudentHeader = nonEmpty.find((s) =>
    s.matrix.slice(0, 25).some((row) => STUDENT_ID_HEADER_REGEX.test(row.join(' ')))
  );
  if (withStudentHeader) return withStudentHeader.matrix;

  const withMultiRow = nonEmpty.find((s) => s.matrix.length >= 2);
  return (withMultiRow || nonEmpty[0]).matrix;
}

function readSheetJsWorkbook(buffer: Buffer, formatLabel: 'XLSX' | 'XLS'): XLSX.WorkBook {
  try {
    return xlsxLib.read(buffer, { type: 'buffer', cellNF: true, cellText: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/password|encrypt/i.test(msg)) {
      throw new Error(
        `The uploaded Excel (.${formatLabel.toLowerCase()}) file is password-protected or encrypted. Please remove password protection and re-upload.`
      );
    }
    throw new Error(
      `The uploaded .${formatLabel.toLowerCase()} file is corrupted or not a valid Excel (.${formatLabel.toLowerCase()}) workbook.`
    );
  }
}

async function parseXlsxToMatrix(buffer: Buffer): Promise<string[][]> {
  if (startsWithPdf(buffer)) {
    throw new Error(
      'The uploaded file is a PDF document, not an Excel (.xlsx) workbook. Please upload it as a .pdf file.'
    );
  }
  if (startsWithOle2(buffer)) {
    if (isEncryptedOle2(buffer)) {
      throw new Error(
        'The uploaded Excel (.xlsx) file is password-protected or encrypted. Please remove password protection and re-upload.'
      );
    }
    throw new Error(
      'The uploaded file uses legacy binary Excel (.xls) format even though it has a .xlsx extension. Please upload it as a .xls file or re-save it as .xlsx.'
    );
  }
  if (!startsWithZip(buffer)) {
    throw new Error(
      'The uploaded .xlsx file is corrupted or not a valid Excel (.xlsx) workbook.'
    );
  }

  let zipEntries: string[] = [];
  let workbookXmlText = '';
  try {
    const zip = await JSZip.loadAsync(buffer);
    zipEntries = Object.values(zip.files)
      .filter((entry) => !entry.dir)
      .map((entry) => entry.name.replace(/\\/g, '/').replace(/^\/+/, ''));
    const workbookEntry = Object.values(zip.files).find(
      (entry) =>
        !entry.dir &&
        entry.name.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase() === 'xl/workbook.xml'
    );
    if (workbookEntry) {
      workbookXmlText = await workbookEntry.async('string');
    }
  } catch {
    throw new Error(
      'The uploaded .xlsx file is corrupted and could not be extracted.'
    );
  }

  const lowerEntries = zipEntries.map((e) => e.toLowerCase());
  const hasWorkbookStructure =
    lowerEntries.includes('xl/workbook.xml') ||
    (lowerEntries.includes('[content_types].xml') && lowerEntries.some((e) => e.startsWith('xl/')));

  if (!hasWorkbookStructure) {
    throw new Error(
      'The uploaded file is not a valid Excel (.xlsx) workbook (missing workbook structure).'
    );
  }

  const xmlSheetTagMatches = workbookXmlText.match(/<(?:\w+:)?sheet\b[^>]*>/gi) || [];
  const worksheetXmlFiles = lowerEntries.filter(
    (e) =>
      (e.startsWith('xl/worksheets/') && e.endsWith('.xml')) ||
      /^xl\/sheet\d+\.xml$/.test(e)
  );

  // Primary attempt with ExcelJS for standard workbooks
  let excelJsSheetCount = 0;
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
    excelJsSheetCount = wb.worksheets.length;
    if (excelJsSheetCount > 0) {
      const candidates = wb.worksheets.map((ws, idx) => ({
        name: ws.name || `Sheet${idx + 1}`,
        matrix: excelJsWorksheetToMatrix(ws),
      }));
      const selected = selectBestWorksheetMatrix(candidates);
      if (selected) {
        return selected;
      }
    }
  } catch {
    // Fall through to SheetJS parser for OOXML variants that ExcelJS cannot load
  }

  // Fallback / compatibility parser via SheetJS (handles non-standard rel targets,
  // capitalized Sheet1.xml, namespace-prefixed <x:workbook>, strict OOXML, etc.)
  const sWb = readSheetJsWorkbook(buffer, 'XLSX');
  const sheetJsNames = sWb.SheetNames || [];

  if (
    sheetJsNames.length === 0 &&
    excelJsSheetCount === 0 &&
    xmlSheetTagMatches.length === 0 &&
    worksheetXmlFiles.length === 0
  ) {
    throw new Error('The uploaded spreadsheet contains no worksheets.');
  }

  if (sheetJsNames.length === 0) {
    throw new Error('The uploaded spreadsheet contains no worksheets.');
  }

  const sheetJsCandidates = sheetJsNames.map((name) => ({
    name,
    matrix: sheetJsWorksheetToMatrix(sWb.Sheets[name]),
  }));
  const selected = selectBestWorksheetMatrix(sheetJsCandidates);
  if (!selected) {
    throw new Error(
      'The uploaded Excel (.xlsx) worksheet is empty and contains no data rows.'
    );
  }
  return selected;
}

function parseXlsToMatrix(buffer: Buffer): string[][] {
  if (startsWithPdf(buffer)) {
    throw new Error(
      'The uploaded file is a PDF document, not an Excel (.xls) workbook. Please upload it as a .pdf file.'
    );
  }
  if (startsWithZip(buffer)) {
    throw new Error(
      'The uploaded file is an OOXML (.xlsx) or ZIP file saved with a .xls extension. Please rename it to .xlsx and re-upload.'
    );
  }
  if (startsWithOle2(buffer) && isEncryptedOle2(buffer)) {
    throw new Error(
      'The uploaded Excel (.xls) file is password-protected or encrypted. Please remove password protection and re-upload.'
    );
  }
  if (!isLegacyBiffOrMarkupXls(buffer)) {
    throw new Error(
      'The uploaded .xls file is corrupted or not a valid legacy Excel (.xls) workbook.'
    );
  }

  const sWb = readSheetJsWorkbook(buffer, 'XLS');
  const sheetNames = sWb.SheetNames || [];
  if (sheetNames.length === 0) {
    throw new Error('The uploaded spreadsheet contains no worksheets.');
  }

  const candidates = sheetNames.map((name) => ({
    name,
    matrix: sheetJsWorksheetToMatrix(sWb.Sheets[name]),
  }));
  const selected = selectBestWorksheetMatrix(candidates);
  if (!selected) {
    throw new Error(
      'The uploaded Excel (.xls) worksheet is empty and contains no data rows.'
    );
  }
  return selected;
}

async function parseSpreadsheetToGrid(
  buffer: Buffer,
  ext: string
): Promise<{
  headers: string[];
  rows: string[][];
  rawMetadataText: string;
}> {
  let matrix: string[][];

  if (ext === 'csv') {
    matrix = parseCsvBufferToMatrix(buffer);
  } else if (ext === 'xls') {
    matrix = parseXlsToMatrix(buffer);
  } else if (ext === 'xlsx') {
    matrix = await parseXlsxToMatrix(buffer);
  } else {
    throw new Error(`Unsupported spreadsheet format ".${ext}". Please upload XLSX, XLS, or CSV.`);
  }

  // Find the header row (row containing Hall Ticket / Roll No / Student ID / HT No / USN)
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(matrix.length, 25); i++) {
    const rowStr = matrix[i].map((c) => String(c ?? '').trim()).join(' ');
    if (STUDENT_ID_HEADER_REGEX.test(rowStr)) {
      headerRowIdx = i;
      break;
    }
  }

  if (headerRowIdx === -1) {
    // Fallback: first row with >= 3 non-empty cells
    headerRowIdx = matrix.findIndex((r) => r.filter((c) => String(c ?? '').trim() !== '').length >= 3);
    if (headerRowIdx === -1) headerRowIdx = 0;
  }

  const metadataRows = matrix.slice(0, headerRowIdx);
  const rawMetadataText = metadataRows
    .map((r) => r.map((c) => String(c ?? '').trim()).filter(Boolean).join(' '))
    .filter(Boolean)
    .join('\n');

  const rawHeaders = (matrix[headerRowIdx] || []).map((c) =>
    String(c ?? '').replace(/\s+/g, ' ').trim()
  );

  // Check if next row is a sub-header (non-student row, e.g. merged multi-line headers)
  let dataStartIdx = headerRowIdx + 1;
  if (dataStartIdx < matrix.length) {
    const nextRow = matrix[dataStartIdx].map((c) => String(c ?? '').trim());
    const looksLikeStudent = nextRow.some((c) => isHallTicketLike(c));
    const hasNumericMarks = nextRow.some((c) => /^\d+(\.\d+)?(\s*\/\s*\d+)?$/.test(c));
    if (!looksLikeStudent && !hasNumericMarks && nextRow.some((c) => c.length > 0)) {
      // Merge multi-row header
      for (let col = 0; col < Math.max(rawHeaders.length, nextRow.length); col++) {
        const top = rawHeaders[col] || '';
        const bot = nextRow[col] || '';
        rawHeaders[col] = [top, bot].filter(Boolean).join(' ').trim();
      }
      dataStartIdx++;
    }
  }

  // Trim trailing empty header columns produced by formatted-but-blank trailing Excel columns
  let effectiveColCount = rawHeaders.length;
  while (effectiveColCount > 0 && rawHeaders[effectiveColCount - 1] === '') {
    effectiveColCount--;
  }
  const trimmedHeaders = rawHeaders.slice(0, effectiveColCount);

  const rows: string[][] = [];
  for (let r = dataStartIdx; r < matrix.length; r++) {
    const row = matrix[r]
      .slice(0, effectiveColCount || matrix[r].length)
      .map((c) => String(c ?? '').replace(/\s+/g, ' ').trim());
    if (row.every((c) => c === '')) continue;
    rows.push(row);
  }

  return { headers: trimmedHeaders, rows, rawMetadataText };
}

// =========================================================================
// BUILD NORMALIZED PREVIEW FROM GRID + COLUMN MAPPINGS
// =========================================================================

export function buildPreviewFromGrid(params: {
  fileName: string;
  fileFormat: string;
  fileHash: string;
  category: DatasetCategory;
  headers: string[];
  rows: string[][];
  rawMetadataText: string;
  existingHallTickets: Set<string>;
  customColumns?: ColumnMappingSuggestion[];
  customMetadata?: Partial<AcademicMetadata>;
  duplicateWarning?: string;
}): ParsedDatasetPreview {
  const {
    fileName,
    fileFormat,
    fileHash,
    category,
    headers,
    rows,
    rawMetadataText,
    existingHallTickets,
    customColumns,
    customMetadata,
    duplicateWarning,
  } = params;

  const extractedMeta = extractAcademicMetadata(rawMetadataText, category, fileName);
  const customSectionNormalized =
    customMetadata?.section !== undefined ? normalizeSectionValue(customMetadata.section) : undefined;
  const academicMetadata: AcademicMetadata = {
    ...extractedMeta,
    ...customMetadata,
    section:
      customSectionNormalized !== undefined ? customSectionNormalized : extractedMeta.section,
  };
  academicMetadata.sectionMissing = !academicMetadata.section;

  const columns: ColumnMappingSuggestion[] =
    customColumns && customColumns.length === headers.length
      ? customColumns
      : headers.map((h) => detectColumnRole(h, category));

  let idColIdx = columns.findIndex((c) => c.detectedRole === 'student_id');
  if (idColIdx === -1) {
    // Fallback: detect column with most Hall Ticket-like values
    let bestCol = 1;
    let bestHits = -1;
    for (let c = 0; c < headers.length; c++) {
      const hits = rows.filter((r) => isHallTicketLike(r[c] || '')).length;
      if (hits > bestHits) {
        bestHits = hits;
        bestCol = c;
      }
    }
    idColIdx = bestCol;
    if (columns[idColIdx]) {
      columns[idColIdx].detectedRole = 'student_id';
    }
  }

  const totalColIdx = columns.findIndex((c) => c.detectedRole === 'total');
  const pctColIdx = columns.findIndex((c) => c.detectedRole === 'percentage');
  const secColIdx = columns.findIndex((c) => c.detectedRole === 'section');
  const semColIdx = columns.findIndex((c) => c.detectedRole === 'semester');

  const parsedRows: ParsedPreviewRow[] = [];
  let matchedStudents = 0;
  let newStudents = 0;
  let missingCells = 0;
  let absentCells = 0;
  let bracketedCells = 0;
  let discrepancyRows = 0;
  let missingSectionRows = 0;
  let exceedingLimitCells = 0;
  const missingHallTicketIssues: NonNullable<AcademicMetadata['missingHallTicketIssues']> = [];
  const detectedSections = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const rawRow = rows[i];
    const htRaw = (rawRow[idColIdx] || '').replace(/\s+/g, '').toUpperCase();
    if (/^(HALL|HALLTICKETNO|ROLL|ROLLNO|TOTAL|AVERAGE|MEAN|MAXMARKS|MAX\s*MARKS|SUBJECT|S\.?NO)$/i.test(htRaw)) {
      continue;
    }
    if (!htRaw || htRaw.length < 4) {
      // Flag rows that carry subject marks/attendance/totals but are missing a Hall Ticket Number
      const sampleValues = columns
        .map((col, cIdx) => {
          if (col.detectedRole !== 'subject' && col.detectedRole !== 'total') return '';
          const val = (rawRow[cIdx] ?? '').trim();
          return val && val !== '-' ? `${col.subjectName || col.sourceHeader}: ${val}` : '';
        })
        .filter(Boolean);
      if (sampleValues.length > 0) {
        const rowSec =
          secColIdx >= 0
            ? normalizeSectionValue(rawRow[secColIdx] || '')
            : normalizeSectionValue(academicMetadata.section);
        missingHallTicketIssues.push({
          rowIndex: i + 1,
          section: rowSec || undefined,
          sampleValues: sampleValues.slice(0, 4),
        });
      }
      continue;
    }

    const rowSectionRaw = secColIdx >= 0 ? rawRow[secColIdx] || '' : '';
    const rowSection =
      secColIdx >= 0
        ? normalizeSectionValue(rowSectionRaw)
        : normalizeSectionValue(academicMetadata.section);
    const rowSemester =
      semColIdx >= 0 && (rawRow[semColIdx] || '').trim()
        ? (rawRow[semColIdx] || '').trim().toUpperCase()
        : academicMetadata.semester;

    if (rowSection) {
      detectedSections.add(rowSection);
    } else {
      missingSectionRows++;
    }

    const matchedExistingStudent = existingHallTickets.has(htRaw);
    if (matchedExistingStudent) matchedStudents++;
    else newStudents++;

    const subjects: ParsedPreviewRow['subjects'] = {};
    let calcObtained = 0;
    let calcWithBracket = 0;
    let calcMax = 0;
    const rowLimitIssues: string[] = [];

    for (let c = 0; c < columns.length; c++) {
      const col = columns[c];
      if (col.detectedRole !== 'subject') continue;

      const subjectCode = (col.subjectCode || normalizeSubjectHeader(col.sourceHeader).subjectCode).toUpperCase();
      const subjectName = col.subjectName || normalizeSubjectHeader(col.sourceHeader).subjectName;
      const rawVal = rawRow[c] ?? '';

      if (category === 'attendance') {
        const parsed = parseAttendanceCell(rawVal);
        if (parsed.status === 'missing') missingCells++;
        if (parsed.hasBracketedValue) {
          bracketedCells++;
        }
        if (parsed.verificationFlagged) {
          exceedingLimitCells++;
          if (parsed.effectiveAttended !== null && parsed.totalClasses !== null && parsed.effectiveAttended > parsed.totalClasses) {
            rowLimitIssues.push(`${subjectName}: attended ${parsed.rawValue} exceeds total classes`);
          } else {
            rowLimitIssues.push(`${subjectName}: invalid attendance format "${parsed.rawValue}"`);
          }
        }
        if (parsed.status === 'present' && parsed.classesAttended !== null && parsed.totalClasses !== null) {
          calcObtained += parsed.classesAttended;
          calcWithBracket += parsed.classesAttended + (parsed.bracketedValue ?? 0);
          calcMax += parsed.totalClasses;
        }
        subjects[subjectCode] = {
          subjectCode,
          subjectName,
          rawValue: parsed.rawValue,
          classesAttended: parsed.classesAttended,
          bracketedValue: parsed.bracketedValue,
          totalClasses: parsed.totalClasses,
          percentage: parsed.percentage,
          status: parsed.status,
          hasBracketedValue: parsed.hasBracketedValue,
          verificationFlagged: parsed.verificationFlagged,
        };
      } else {
        const defaultMax = col.maxMarks ?? (category === 'descriptive' ? 15 : 5);
        const parsed = parseMarkCell(rawVal, defaultMax);
        const effMax = parsed.maxMarks;
        if (parsed.status === 'missing') {
          missingCells++;
        } else if (parsed.status === 'absent') {
          absentCells++;
          // Absent subject counts in maximum applicable marks (e.g., 25505A0515 -> 25.5 / 60)
          calcMax += effMax;
        } else if (parsed.numericValue !== null) {
          if (parsed.exceedsMax) {
            exceedingLimitCells++;
            rowLimitIssues.push(`${subjectName}: marks ${parsed.numericValue}/${effMax} exceed maximum`);
          } else if (parsed.isNegative) {
            exceedingLimitCells++;
            rowLimitIssues.push(`${subjectName}: negative marks (${parsed.numericValue})`);
          }
          calcObtained += parsed.numericValue;
          calcMax += effMax;
        }
        subjects[subjectCode] = {
          subjectCode,
          subjectName,
          rawValue: parsed.rawValue,
          numericValue: parsed.numericValue,
          maxMarks: effMax,
          percentage: parsed.percentage,
          status: parsed.status,
        };
      }
    }

    const suppliedTotalRaw = totalColIdx >= 0 ? rawRow[totalColIdx] || '' : '';
    const { obtained: suppliedTotalObtained, max: suppliedTotalMax } = parseFraction(suppliedTotalRaw);
    const pctStr = pctColIdx >= 0 ? (rawRow[pctColIdx] || '').replace(/%/g, '').trim() : '';
    const suppliedPercentage = pctStr && Number.isFinite(Number(pctStr)) ? Number(pctStr) : null;

    let discrepancyFlag = false;
    let discrepancyNote: string | undefined;

    if (category === 'attendance') {
      if (suppliedTotalObtained !== null && suppliedTotalMax !== null) {
        const effectiveDiff = Math.abs(calcWithBracket - suppliedTotalObtained);
        const maxDiff = Math.abs(calcMax - suppliedTotalMax);

        if (maxDiff > 0.01) {
          discrepancyFlag = true;
          discrepancyNote = `Calculated total classes (${calcMax}) differs from supplied total (${suppliedTotalMax}).`;
        } else if (effectiveDiff > 0.01) {
          discrepancyFlag = true;
          discrepancyNote = `Calculated effective attendance (${calcWithBracket}/${calcMax}) differs from supplied total (${suppliedTotalObtained}/${suppliedTotalMax}).`;
        }
      }
    } else if (suppliedTotalObtained !== null && suppliedTotalMax !== null) {
      if (Math.abs(calcObtained - suppliedTotalObtained) > 0.05 || Math.abs(calcMax - suppliedTotalMax) > 0.05) {
        discrepancyFlag = true;
        discrepancyNote = `Calculated marks (${round2(calcObtained)}/${calcMax}) differ from supplied total (${suppliedTotalObtained}/${suppliedTotalMax}).`;
      }
    }

    if (rowLimitIssues.length > 0) {
      discrepancyFlag = true;
      discrepancyNote = [rowLimitIssues.join('; '), discrepancyNote].filter(Boolean).join(' | ');
    }

    if (discrepancyFlag) discrepancyRows++;

    parsedRows.push({
      rowIndex: i + 1,
      hallTicketNo: htRaw,
      section: rowSection || undefined,
      semester: rowSemester || undefined,
      sectionMissing: !rowSection,
      subjects,
      suppliedTotalRaw: suppliedTotalRaw || undefined,
      suppliedTotalObtained,
      suppliedTotalMax,
      suppliedPercentage,
      calculatedObtained: round2(calcObtained),
      calculatedWithBracketObtained: category === 'attendance' ? round2(calcWithBracket) : undefined,
      calculatedMax: round2(calcMax),
      discrepancyFlag,
      discrepancyNote,
      matchedExistingStudent,
    });
  }

  if (detectedSections.size === 1 && !academicMetadata.section) {
    academicMetadata.section = Array.from(detectedSections)[0];
    academicMetadata.sectionMissing = false;
  }
  if (missingHallTicketIssues.length > 0) {
    academicMetadata.missingHallTicketIssues = missingHallTicketIssues;
  }

  const validationMessages: ParsedDatasetPreview['validationMessages'] = [];
  if (duplicateWarning) {
    validationMessages.push({ level: 'warning', message: duplicateWarning });
  }
  if (missingHallTicketIssues.length > 0) {
    validationMessages.push({
      level: 'warning',
      message: `Missing Hall Ticket Number on ${missingHallTicketIssues.length} row(s) with data (e.g. Row ${missingHallTicketIssues[0].rowIndex}: ${missingHallTicketIssues[0].sampleValues.join(', ')}). Flagged for teacher review.`,
    });
  }
  if (exceedingLimitCells > 0) {
    validationMessages.push({
      level: 'warning',
      message: `Detected ${exceedingLimitCells} cell(s) where marks exceed maximum or attendance exceeds total classes. Preserved raw values and flagged for review.`,
    });
  }
  if (detectedSections.size > 0) {
    validationMessages.push({
      level: 'info',
      message: `Detected section(s): ${Array.from(detectedSections)
        .sort()
        .map(formatSectionLabel)
        .join(', ')}.`,
    });
  }
  if (missingSectionRows > 0) {
    validationMessages.push({
      level: 'warning',
      message: `Section information is missing for ${missingSectionRows} row(s). Review or specify the Section before confirming instead of guessing.`,
    });
  }
  if (parsedRows.length === 0) {
    validationMessages.push({
      level: 'error',
      message: 'No valid student records were detected. Check the Student Identifier column mapping.',
    });
  } else {
    validationMessages.push({
      level: 'info',
      message: `Detected ${parsedRows.length} student records (${matchedStudents} matched existing students, ${newStudents} new student identifiers).`,
    });
  }
  if (missingCells > 0) {
    validationMessages.push({
      level: 'info',
      message: `Preserved ${missingCells} '-' (missing / not enrolled) cells as null rather than zero.`,
    });
  }
  if (absentCells > 0) {
    validationMessages.push({
      level: 'warning',
      message: `Detected ${absentCells} Absent ('A') exam entries. Preserved distinctly from missing ('-') cells.`,
    });
  }
  if (bracketedCells > 0) {
    validationMessages.push({
      level: 'info',
      message: `Parsed ${bracketedCells} bracketed attendance entries (e.g., 9(3)/18) by adding bracketed values to base attended classes while preserving raw, base, and bracketed counts separately.`,
    });
  }
  if (discrepancyRows > 0) {
    validationMessages.push({
      level: 'warning',
      message: `${discrepancyRows} rows show differences between calculated effective totals and supplied totals.`,
    });
  }

  return {
    previewId: crypto.randomBytes(10).toString('hex'),
    fileName,
    fileFormat,
    fileHash,
    category,
    academicMetadata,
    columns,
    rows: parsedRows,
    summary: {
      totalRows: rows.length,
      validStudentRows: parsedRows.length,
      matchedStudents,
      newStudents,
      missingCells,
      absentCells,
      bracketedCells,
      discrepancyRows,
      missingSectionRows,
      missingHallTicketRows: missingHallTicketIssues.length,
      exceedingLimitCells,
      duplicateWarning,
    },
    validationMessages,
  };
}

// High-level entry point to parse an uploaded or bundled file buffer
export async function parseUploadedFileBuffer(params: {
  buffer: Buffer | Uint8Array | ArrayBuffer;
  fileName: string;
  requestedCategory?: DatasetCategory;
  existingHallTickets: Set<string>;
  duplicateWarning?: string;
}): Promise<{
  preview: ParsedDatasetPreview;
  rawGrid: { headers: string[]; rows: string[][]; rawMetadataText: string };
}> {
  const { buffer, fileName, requestedCategory, existingHallTickets, duplicateWarning } = params;
  const fileBuffer = Buffer.isBuffer(buffer)
    ? buffer
    : buffer instanceof ArrayBuffer
    ? Buffer.from(new Uint8Array(buffer))
    : Buffer.from(buffer);

  if (!fileBuffer || fileBuffer.length === 0) {
    throw new Error(
      'The uploaded file is empty (0 bytes). Please upload a valid XLSX, XLS, CSV, or PDF file.'
    );
  }

  let ext = path.extname(fileName || '').toLowerCase().replace('.', '');
  if (!ext) {
    if (startsWithPdf(fileBuffer)) ext = 'pdf';
    else if (startsWithZip(fileBuffer)) ext = 'xlsx';
    else if (startsWithOle2(fileBuffer)) ext = 'xls';
    else {
      throw new Error(
        'Could not determine file format (missing file extension). Please upload XLSX, XLS, CSV, or PDF.'
      );
    }
  }

  const fileHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

  let rawGrid: { headers: string[]; rows: string[][]; rawMetadataText: string };
  if (ext === 'pdf') {
    rawGrid = await parsePdfToGrid(fileBuffer);
  } else if (['xlsx', 'xls', 'csv'].includes(ext)) {
    rawGrid = await parseSpreadsheetToGrid(fileBuffer, ext);
  } else {
    throw new Error(`Unsupported file format ".${ext}". Please upload XLSX, XLS, CSV, or PDF.`);
  }

  const detectedCategory =
    requestedCategory ||
    detectCategoryFromText(
      `${fileName} ${rawGrid.rawMetadataText} ${rawGrid.headers.join(' ')}`
    );

  const preview = buildPreviewFromGrid({
    fileName,
    fileFormat: ext.toUpperCase(),
    fileHash,
    category: detectedCategory,
    headers: rawGrid.headers,
    rows: rawGrid.rows,
    rawMetadataText: rawGrid.rawMetadataText,
    existingHallTickets,
    duplicateWarning,
  });

  return { preview, rawGrid };
}

export async function parseStudentMasterBuffer(
  buffer: Buffer | Uint8Array | ArrayBuffer,
  fileName: string
): Promise<
  Array<{
    hallTicketNo: string;
    fullName?: string;
    email?: string;
    department?: string;
    year?: string;
    semester?: string;
    section?: string;
    academicBatch?: string;
  }>
> {
  const fileBuffer = Buffer.isBuffer(buffer)
    ? buffer
    : buffer instanceof ArrayBuffer
    ? Buffer.from(new Uint8Array(buffer))
    : Buffer.from(buffer);

  if (!fileBuffer || fileBuffer.length === 0) {
    throw new Error('The uploaded student master file is empty (0 bytes).');
  }

  const ext = path.extname(fileName || '').toLowerCase().replace('.', '');
  if (!['xlsx', 'xls', 'csv'].includes(ext)) {
    throw new Error('Student master upload supports XLSX, XLS, or CSV files.');
  }
  const grid = await parseSpreadsheetToGrid(fileBuffer, ext);
  const headersLower = grid.headers.map((h) => h.toLowerCase());

  const findIdx = (re: RegExp) => headersLower.findIndex((h) => re.test(h));
  const htIdx = findIdx(/hall\s*ticket|roll\s*no|student\s*id|reg(istration)?\s*no|ht\s*no/);
  const nameIdx = findIdx(/full\s*name|student\s*name|^name$/);
  const emailIdx = findIdx(/email|e-?mail|mail/);
  const deptIdx = findIdx(/department|branch/);
  const yearIdx = findIdx(/^year$/);
  const semIdx = findIdx(/sem(ester)?/);
  const secIdx = findIdx(/sec(tion)?/);
  const batchIdx = findIdx(/batch/);

  if (htIdx === -1) {
    throw new Error('Could not find a Hall Ticket Number / Roll No column in the student master file.');
  }

  const results: Array<{
    hallTicketNo: string;
    fullName?: string;
    email?: string;
    department?: string;
    year?: string;
    semester?: string;
    section?: string;
    academicBatch?: string;
  }> = [];

  const seenHts = new Set<string>();
  for (const row of grid.rows) {
    const ht = (row[htIdx] || '').replace(/\s+/g, '').toUpperCase();
    if (
      !ht ||
      ht.length < 4 ||
      /^(HALL|HALLTICKETNO|ROLL|ROLLNO|TOTAL|AVERAGE|MEAN|MAXMARKS|MAX\s*MARKS|SUBJECT|S\.?NO)$/i.test(ht)
    ) {
      continue;
    }
    if (seenHts.has(ht)) continue;
    seenHts.add(ht);
    results.push({
      hallTicketNo: ht,
      fullName: nameIdx >= 0 && row[nameIdx] ? row[nameIdx] : undefined,
      email: emailIdx >= 0 && row[emailIdx] ? row[emailIdx].toLowerCase() : undefined,
      department: deptIdx >= 0 && row[deptIdx] ? row[deptIdx] : undefined,
      year: yearIdx >= 0 && row[yearIdx] ? row[yearIdx] : undefined,
      semester: semIdx >= 0 && row[semIdx] ? row[semIdx] : undefined,
      section: secIdx >= 0 && row[secIdx] ? row[secIdx] : undefined,
      academicBatch: batchIdx >= 0 && row[batchIdx] ? row[batchIdx] : undefined,
    });
  }
  return results;
}

export function getInitialBundleAvailability(): {
  descriptive: boolean;
  assignments: boolean;
  attendance: boolean;
} {
  return {
    descriptive: fs.existsSync(INITIAL_PDF_FILES.descriptive),
    assignments: fs.existsSync(INITIAL_PDF_FILES.assignments),
    attendance: fs.existsSync(INITIAL_PDF_FILES.attendance),
  };
}
