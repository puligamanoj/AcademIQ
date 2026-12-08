import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  AppSettings,
  ClassAIReportContent,
  ClassAnalyticsSummary,
  EvaluationWeights,
  PerformanceReportRecord,
  SectionReviewIssue,
  SectionSemesterSummary,
  StudentAIReportContent,
  StudentPerformanceEvaluation,
} from '../../src/types/academic.ts';

interface CachedPdfEntry {
  buffer: Buffer;
  createdAt: number;
}

const MAX_CACHED_PDFS = 150;
const pdfBufferCache = new Map<string, CachedPdfEntry>();

function buildPdfCacheKey(report: PerformanceReportRecord, settings: AppSettings): string {
  return [
    report.id,
    report.dataFingerprint || report.generatedAt,
    report.aiStatus || 'complete',
    settings.updatedAt || '',
    settings.collegeName || '',
  ].join('::');
}

export function invalidatePdfCacheForReport(reportId: string): void {
  const prefix = `${reportId}::`;
  for (const key of pdfBufferCache.keys()) {
    if (key.startsWith(prefix)) {
      pdfBufferCache.delete(key);
    }
  }
}

function ensureSpace(doc: jsPDF, currentY: number, needed: number): number {
  if (currentY + needed > 276) {
    doc.addPage();
    return 18;
  }
  return currentY;
}

function addSectionBlock(doc: jsPDF, y: number, title: string, body: string): number {
  let cursor = ensureSpace(doc, y, 22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(12, 27, 58);
  doc.text(title, 14, cursor);
  cursor += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.setTextColor(30, 41, 59);
  const lines = doc.splitTextToSize(body || 'Not available.', 182);
  for (const line of lines) {
    cursor = ensureSpace(doc, cursor, 5);
    doc.text(line, 14, cursor);
    cursor += 4.5;
  }
  return cursor + 4;
}

function addBulletList(doc: jsPDF, y: number, title: string, items: string[]): number {
  let cursor = ensureSpace(doc, y, 18);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(12, 27, 58);
  doc.text(title, 14, cursor);
  cursor += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.setTextColor(30, 41, 59);

  const safeItems = items && items.length > 0 ? items : ['None recorded based on current data.'];
  for (const item of safeItems) {
    const wrapped = doc.splitTextToSize(`• ${item}`, 180);
    for (const line of wrapped) {
      cursor = ensureSpace(doc, cursor, 5);
      doc.text(line, 16, cursor);
      cursor += 4.5;
    }
  }
  return cursor + 4;
}

/**
 * Generates an A4 PDF Buffer directly from an already-computed PerformanceReportRecord.
 * Zero mark recalculation and zero Gemini API calls.
 */
export function buildStudentReportPdfBuffer(
  report: PerformanceReportRecord,
  settings?: AppSettings
): Buffer {
  const evaluation = report.metricsSnapshot as StudentPerformanceEvaluation;
  const ai = report.aiContent as StudentAIReportContent;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  // Institutional Dark Navy Banner
  doc.setFillColor(12, 27, 58);
  doc.rect(0, 0, 210, 30, 'F');

  let textStartX = 14;
  if (settings?.collegeLogoDataUrl) {
    try {
      doc.addImage(settings.collegeLogoDataUrl, 'PNG', 14, 5, 18, 18);
      textStartX = 36;
    } catch {
      // Ignore logo decode failure gracefully
    }
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(255, 255, 255);
  doc.text(settings?.collegeName || 'Academic Performance Evaluation Cell', textStartX, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text('Student Performance Evaluation Report (Internal Academic Review)', textStartX, 20);
  doc.setFontSize(8);
  doc.text(
    `Generated: ${new Date(report.generatedAt).toLocaleString()}   |   Weights: Desc ${report.weights.descriptive}% / Assign ${report.weights.assignment}% / Att ${report.weights.attendance}%`,
    textStartX,
    26
  );

  let y = 38;
  const student = evaluation.student;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    styles: { fontSize: 8.8, cellPadding: 2.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [12, 27, 58], fontStyle: 'bold' },
    head: [['Student Information', 'Academic Details', 'Overall Evaluation']],
    body: [
      [
        `Hall Ticket No: ${student.hallTicketNo}\nName: ${student.fullName || 'Not provided'}\nEmail: ${student.email || 'Not provided'}`,
        `Programme: ${student.programme}\nDepartment: ${student.department}\nYear ${student.year} · Sem ${student.semester} · Sec ${student.section}`,
        `Overall Score: ${evaluation.overallScore !== null ? `${evaluation.overallScore}%` : 'N/A'}\nInternal Category: ${evaluation.category}\nStatus: ${evaluation.isIncomplete ? `Incomplete (Missing: ${evaluation.missingComponents.join(', ')})` : 'Complete (All 3 Datasets)'}`,
      ],
    ],
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 32;
  y += 6;

  autoTable(doc, {
    startY: y,
    theme: 'striped',
    styles: { fontSize: 8.5, cellPadding: 2.4 },
    headStyles: { fillColor: [19, 41, 82], textColor: [255, 255, 255] },
    head: [['Component', 'Obtained / Attended', 'Max / Total', 'Calculated %', 'Configured / Effective Weight']],
    body: [
      [
        `Descriptive (${evaluation.descriptive.assessments.join(', ') || 'None'})`,
        evaluation.descriptive.available ? String(evaluation.descriptive.obtained) : 'Unavailable',
        evaluation.descriptive.available ? String(evaluation.descriptive.max) : '-',
        evaluation.descriptive.percentage !== null ? `${evaluation.descriptive.percentage}%` : 'N/A',
        `${evaluation.configuredWeights.descriptive}% / ${evaluation.effectiveWeights.descriptive}%`,
      ],
      [
        `Assignments (${evaluation.assignment.assessments.join(', ') || 'None'})`,
        evaluation.assignment.available ? String(evaluation.assignment.obtained) : 'Unavailable',
        evaluation.assignment.available ? String(evaluation.assignment.max) : '-',
        evaluation.assignment.percentage !== null ? `${evaluation.assignment.percentage}%` : 'N/A',
        `${evaluation.configuredWeights.assignment}% / ${evaluation.effectiveWeights.assignment}%`,
      ],
      [
        `Attendance (${evaluation.attendance.periods.join(', ') || 'None'})`,
        evaluation.attendance.available
          ? String(evaluation.attendance.withBracketAttended ?? evaluation.attendance.baseAttended)
          : 'Unavailable',
        evaluation.attendance.available ? String(evaluation.attendance.totalClasses) : '-',
        evaluation.attendance.percentage !== null ? `${evaluation.attendance.percentage}%` : 'N/A',
        `${evaluation.configuredWeights.attendance}% / ${evaluation.effectiveWeights.attendance}%`,
      ],
    ],
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 36;
  y += 7;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(12, 27, 58);
  doc.text('Subject-Wise Combined Evaluation', 14, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    styles: { fontSize: 8.2, cellPadding: 2.2 },
    headStyles: { fillColor: [19, 41, 82], textColor: [255, 255, 255] },
    head: [['Code', 'Subject', 'Descriptive', 'Assignment', 'Attendance', 'Flags / Notes']],
    body: evaluation.subjects.map((s) => [
      s.subjectCode,
      s.subjectName,
      s.descriptive
        ? s.descriptive.status === 'absent'
          ? 'Absent (A)'
          : `${s.descriptive.obtained}/${s.descriptive.max} (${s.descriptive.percentage}%)`
        : 'Missing (-)',
      s.assignment
        ? `${s.assignment.obtained}/${s.assignment.max} (${s.assignment.percentage}%)`
        : 'Missing (-)',
      s.attendance ? `${s.attendance.rawValue} (${s.attendance.percentage}%)` : 'Missing (-)',
      s.flags.join('; ') || 'Nominal',
    ]),
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 40;
  y += 8;

  if (evaluation.semesterBreakdown && evaluation.semesterBreakdown.length > 0) {
    for (const sem of evaluation.semesterBreakdown) {
      y = ensureSpace(doc, y, 28);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(12, 27, 58);
      doc.text(
        `Semester ${sem.semester}${sem.year ? ` (Year ${sem.year})` : ''} — Subject-Wise Marks & Attendance`,
        14,
        y
      );
      y += 3;
      autoTable(doc, {
        startY: y,
        theme: 'striped',
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255] },
        head: [['Code', 'Subject', 'Descriptive', 'Assignment', 'Attendance', 'Flags']],
        body: sem.subjects.map((s) => [
          s.subjectCode,
          s.subjectName,
          s.descriptive
            ? s.descriptive.status === 'absent'
              ? 'Absent (A)'
              : `${s.descriptive.obtained}/${s.descriptive.max} (${s.descriptive.percentage}%)`
            : 'Missing (-)',
          s.assignment
            ? `${s.assignment.obtained}/${s.assignment.max} (${s.assignment.percentage}%)`
            : 'Missing (-)',
          s.attendance ? `${s.attendance.rawValue} (${s.attendance.percentage}%)` : 'Missing (-)',
          s.flags.join('; ') || 'Nominal',
        ]),
      });
      y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 26;
      y += 6;
    }
  }

  y = addSectionBlock(doc, y, '1. Student Academic Overview', ai.academicOverview);
  y = addSectionBlock(doc, y, '2. Descriptive Examination Analysis', ai.descriptiveAnalysis);
  y = addSectionBlock(doc, y, '3. Assignment Performance Analysis', ai.assignmentAnalysis);
  y = addSectionBlock(doc, y, '4. Attendance Analysis', ai.attendanceAnalysis);

  if (ai.subjectWiseEvaluation && ai.subjectWiseEvaluation.length > 0) {
    y = ensureSpace(doc, y, 24);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(12, 27, 58);
    doc.text('5. Subject-Wise Evaluation Notes', 14, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      theme: 'striped',
      styles: { fontSize: 8.4, cellPadding: 2.2 },
      headStyles: { fillColor: [241, 245, 249], textColor: [12, 27, 58] },
      head: [['Subject', 'Evaluation Summary']],
      body: ai.subjectWiseEvaluation.map((item) => [
        `${item.subjectName} (${item.subjectCode})`,
        item.assessment,
      ]),
    });
    y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30;
    y += 6;
  }

  y = addBulletList(doc, y, '6. Academic Strengths', ai.strengths);
  y = addBulletList(doc, y, '7. Academic Weaknesses', ai.weaknesses);
  y = addBulletList(
    doc,
    y,
    '8. Possible Learning Gaps',
    ai.possibleLearningGaps && ai.possibleLearningGaps.length > 0
      ? ai.possibleLearningGaps
      : ['Personalized AI learning gap notes are not yet attached to this report.']
  );
  y = addBulletList(doc, y, '9. Academic Risk Indicators', ai.academicRiskIndicators);
  y = addBulletList(
    doc,
    y,
    '10. Personalized Recommendations',
    ai.personalizedRecommendations && ai.personalizedRecommendations.length > 0
      ? ai.personalizedRecommendations
      : ['Personalized AI recommendations are not yet attached to this report.']
  );

  if (ai.weeklyStudyPlan && ai.weeklyStudyPlan.length > 0) {
    y = ensureSpace(doc, y, 28);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(12, 27, 58);
    doc.text('11. Suggested Weekly Study Plan', 14, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      theme: 'grid',
      styles: { fontSize: 8.3, cellPadding: 2.2 },
      headStyles: { fillColor: [19, 41, 82], textColor: [255, 255, 255] },
      head: [['Day', 'Focus Area', 'Recommended Activities']],
      body: ai.weeklyStudyPlan.map((d) => [d.day, d.focus, d.activities]),
    });
    y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30;
    y += 6;
  }

  y = addSectionBlock(doc, y, '12. Final Performance Summary', ai.finalSummary);

  if (
    ai.unavailableDataNotice &&
    (evaluation.isIncomplete || evaluation.descriptive.absentSubjects.length > 0)
  ) {
    y = addSectionBlock(doc, y, 'Data Completeness Note', ai.unavailableDataNotice);
  }

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Internal Evaluation Report — Performance categories are configurable internal indicators, not official university grades.   Page ${p} of ${pageCount}`,
      14,
      290
    );
  }

  return Buffer.from(doc.output('arraybuffer'));
}

/**
 * Generates an A4 PDF Buffer for a Class Performance Report directly from an already-computed PerformanceReportRecord.
 */
export function buildClassReportPdfBuffer(
  report: PerformanceReportRecord,
  settings?: AppSettings
): Buffer {
  const analytics = report.metricsSnapshot as ClassAnalyticsSummary;
  const ai = report.aiContent as ClassAIReportContent;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.setFillColor(12, 27, 58);
  doc.rect(0, 0, 210, 30, 'F');

  let textStartX = 14;
  if (settings?.collegeLogoDataUrl) {
    try {
      doc.addImage(settings.collegeLogoDataUrl, 'PNG', 14, 5, 18, 18);
      textStartX = 36;
    } catch {
      // Ignore logo decode failure gracefully
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(255, 255, 255);
  doc.text(settings?.collegeName || 'Academic Performance Evaluation Cell', textStartX, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text(report.scopeLabel, textStartX, 20);
  doc.setFontSize(8);
  doc.text(
    `Generated: ${new Date(report.generatedAt).toLocaleString()}   |   Weights: Desc ${report.weights.descriptive}% / Assign ${report.weights.assignment}% / Att ${report.weights.attendance}%`,
    textStartX,
    26
  );

  let y = 38;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    styles: { fontSize: 8.8, cellPadding: 2.5 },
    headStyles: { fillColor: [241, 245, 249], textColor: [12, 27, 58], fontStyle: 'bold' },
    head: [['Metric', 'Value', 'Metric', 'Value']],
    body: [
      ['Total Students', String(analytics.totalStudents), 'Avg Overall Score', analytics.averageOverall !== null ? `${analytics.averageOverall}%` : 'N/A'],
      ['Avg Descriptive %', analytics.averageDescriptive !== null ? `${analytics.averageDescriptive}%` : 'N/A', 'Outstanding Students', String(analytics.outstandingCount)],
      ['Avg Assignment %', analytics.averageAssignment !== null ? `${analytics.averageAssignment}%` : 'N/A', 'Needs Attention / Risk', String(analytics.requiresAttentionCount)],
      ['Avg Attendance %', analytics.averageAttendance !== null ? `${analytics.averageAttendance}%` : 'N/A', 'Low Attendance (<75%)', String(analytics.lowAttendanceCount)],
    ],
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 36;
  y += 7;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(12, 27, 58);
  doc.text('Subject-Wise Cohort Averages', 14, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    theme: 'striped',
    styles: { fontSize: 8.3, cellPadding: 2.2 },
    headStyles: { fillColor: [19, 41, 82], textColor: [255, 255, 255] },
    head: [['Code', 'Subject', 'Descriptive Avg', 'Assignment Avg', 'Attendance Avg', 'Addl. Attendance']],
    body: analytics.subjectAverages.map((s) => [
      s.subjectCode,
      s.subjectName,
      s.descriptiveAvg !== null ? `${s.descriptiveAvg}% (n=${s.descriptiveCount})` : '-',
      s.assignmentAvg !== null ? `${s.assignmentAvg}% (n=${s.assignmentCount})` : '-',
      s.attendanceAvg !== null ? `${s.attendanceAvg}% (n=${s.attendanceCount})` : '-',
      String(s.bracketedCount),
    ]),
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 40;
  y += 8;

  y = addSectionBlock(doc, y, 'Executive Cohort Overview', ai.executiveOverview);
  y = addSectionBlock(doc, y, 'Descriptive Assessment Summary', ai.descriptiveSummary);
  y = addSectionBlock(doc, y, 'Assignment Completion Summary', ai.assignmentSummary);
  y = addSectionBlock(doc, y, 'Attendance Overview', ai.attendanceSummary);
  y = addBulletList(doc, y, 'Cohort Strengths', ai.cohortStrengths);
  y = addBulletList(doc, y, 'Intervention Priorities', ai.interventionPriorities);
  y = addBulletList(doc, y, 'Faculty Recommendations', ai.facultyRecommendations);
  y = addBulletList(doc, y, 'Data Verification Notes', ai.dataVerificationNotes);

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Aggregated Class Performance Briefing — No individual personal records exposed.   Page ${p} of ${pageCount}`,
      14,
      290
    );
  }

  return Buffer.from(doc.output('arraybuffer'));
}

/**
 * Returns a cached PDF Buffer when underlying academic data and settings have not changed,
 * or builds and caches it directly from the saved report in ~20-50ms without recalculating marks or calling Gemini.
 */
export function getOrBuildReportPdf(
  report: PerformanceReportRecord,
  settings: AppSettings
): { buffer: Buffer; cacheHit: boolean; prepTimeMs: number } {
  const startedAt = Date.now();
  const key = buildPdfCacheKey(report, settings);
  const existing = pdfBufferCache.get(key);
  if (existing) {
    pdfBufferCache.delete(key);
    pdfBufferCache.set(key, existing);
    return {
      buffer: existing.buffer,
      cacheHit: true,
      prepTimeMs: Date.now() - startedAt,
    };
  }

  const buffer =
    report.reportType === 'class'
      ? buildClassReportPdfBuffer(report, settings)
      : buildStudentReportPdfBuffer(report, settings);

  if (pdfBufferCache.size >= MAX_CACHED_PDFS) {
    const oldestKey = pdfBufferCache.keys().next().value;
    if (oldestKey) pdfBufferCache.delete(oldestKey);
  }
  pdfBufferCache.set(key, { buffer, createdAt: Date.now() });

  return {
    buffer,
    cacheHit: false,
    prepTimeMs: Date.now() - startedAt,
  };
}

export function getOrBuildStudentReportPdf(
  report: PerformanceReportRecord,
  settings: AppSettings
): { buffer: Buffer; cacheHit: boolean; prepTimeMs: number } {
  return getOrBuildReportPdf(report, settings);
}

function buildStudentShortRecommendation(ev: StudentPerformanceEvaluation): string {
  const notes: string[] = [];
  if (ev.descriptive.absentSubjects.length > 0) {
    notes.push(`Absent: ${ev.descriptive.absentSubjects.join(', ')}`);
  }
  if (ev.insights.weakSubjects.length > 0) {
    notes.push(`Review desc: ${ev.insights.weakSubjects.slice(0, 2).join(', ')}`);
  }
  if (ev.insights.lowAttendanceSubjects.length > 0) {
    notes.push(`Low att (<75%): ${ev.insights.lowAttendanceSubjects.slice(0, 2).join(', ')}`);
  } else if (ev.attendance.percentage !== null && ev.attendance.percentage < 75) {
    notes.push(`Overall att ${ev.attendance.percentage}% (<75%)`);
  }
  if (ev.isIncomplete) {
    notes.push(`Missing: ${ev.missingComponents.join(', ')}`);
  }
  if (notes.length === 0) {
    return ev.overallScore !== null && ev.overallScore >= 80
      ? 'Maintain strong performance'
      : 'Continue regular revision & attendance';
  }
  return notes.join('; ');
}

/**
 * Generates a consolidated A4 PDF Buffer strictly for a single selected section,
 * containing section KPIs, semester-wise & subject-wise averages, academic analysis &
 * recommendations, and individual student records strictly within that section.
 */
export function buildSectionConsolidatedPdfBuffer(params: {
  sectionLabel: string;
  analytics: ClassAnalyticsSummary;
  evaluations: StudentPerformanceEvaluation[];
  semesterSummaries: SectionSemesterSummary[];
  recommendations: ClassAIReportContent;
  sectionIssues: SectionReviewIssue[];
  weights: EvaluationWeights;
  generatedAt: string;
  settings?: AppSettings;
}): Buffer {
  const {
    sectionLabel,
    analytics,
    evaluations,
    semesterSummaries,
    recommendations,
    sectionIssues,
    weights,
    generatedAt,
    settings,
  } = params;

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.setFillColor(12, 27, 58);
  doc.rect(0, 0, 210, 30, 'F');

  let textStartX = 14;
  if (settings?.collegeLogoDataUrl) {
    try {
      doc.addImage(settings.collegeLogoDataUrl, 'PNG', 14, 5, 18, 18);
      textStartX = 36;
    } catch {
      // Ignore logo decode failure
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(255, 255, 255);
  doc.text(settings?.collegeName || 'Academic Performance Evaluation Cell', textStartX, 12.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `${sectionLabel} — Consolidated Section Performance Report (${evaluations.length} Students)`,
    textStartX,
    19.5
  );
  doc.setFontSize(8);
  doc.text(
    `Generated: ${new Date(generatedAt).toLocaleString()}   |   Weights: Desc ${weights.descriptive}% / Assign ${weights.assignment}% / Att ${weights.attendance}%`,
    textStartX,
    25.5
  );

  let y = 37;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.3 },
    headStyles: { fillColor: [241, 245, 249], textColor: [12, 27, 58], fontStyle: 'bold' },
    head: [['Section Metric', 'Value', 'Cohort Distribution / Risk', 'Value']],
    body: [
      ['Section', sectionLabel, 'Total Section Students', String(analytics.totalStudents)],
      [
        'Avg Descriptive %',
        analytics.averageDescriptive !== null ? `${analytics.averageDescriptive}%` : 'N/A',
        'Outstanding (>=90%)',
        String(analytics.outstandingCount),
      ],
      [
        'Avg Assignment %',
        analytics.averageAssignment !== null ? `${analytics.averageAssignment}%` : 'N/A',
        'Needs Support (<60%)',
        String(analytics.requiresAttentionCount),
      ],
      [
        'Avg Attendance %',
        analytics.averageAttendance !== null ? `${analytics.averageAttendance}%` : 'N/A',
        'Low Attendance (<75%)',
        String(analytics.lowAttendanceCount),
      ],
      [
        'Avg Overall Score',
        analytics.averageOverall !== null ? `${analytics.averageOverall}%` : 'N/A',
        'Incomplete Component Records',
        String(analytics.incompleteCount),
      ],
    ],
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 40;
  y += 7;

  if (sectionIssues.length > 0) {
    y = addBulletList(
      doc,
      y,
      'Section Data Verification Alerts (Requires Teacher Review)',
      sectionIssues.slice(0, 15).map((iss) => `${iss.hallTicketNo}: ${iss.message}`)
    );
  }

  for (const semItem of semesterSummaries) {
    y = ensureSpace(doc, y, 28);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(12, 27, 58);
    doc.text(
      `Semester ${semItem.semester} — Subject-Wise Section Averages (${semItem.analytics.totalStudents} Students)`,
      14,
      y
    );
    y += 3;

    autoTable(doc, {
      startY: y,
      theme: 'striped',
      styles: { fontSize: 8.1, cellPadding: 2.1 },
      headStyles: { fillColor: [19, 41, 82], textColor: [255, 255, 255] },
      head: [['Code', 'Subject', 'Descriptive Avg', 'Assignment Avg', 'Attendance Avg', 'Addl. Att.']],
      body: semItem.analytics.subjectAverages.map((s) => [
        s.subjectCode,
        s.subjectName,
        s.descriptiveAvg !== null ? `${s.descriptiveAvg}% (n=${s.descriptiveCount})` : '-',
        s.assignmentAvg !== null ? `${s.assignmentAvg}% (n=${s.assignmentCount})` : '-',
        s.attendanceAvg !== null ? `${s.attendanceAvg}% (n=${s.attendanceCount})` : '-',
        String(s.bracketedCount),
      ]),
    });
    y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 32;
    y += 7;
  }

  y = addSectionBlock(doc, y, 'Academic Performance Analysis — Executive Overview', recommendations.executiveOverview);
  y = addSectionBlock(doc, y, 'Descriptive Marks Analysis', recommendations.descriptiveSummary);
  y = addSectionBlock(doc, y, 'Assignment Marks Analysis', recommendations.assignmentSummary);
  y = addSectionBlock(doc, y, 'Attendance Analysis', recommendations.attendanceSummary);
  y = addBulletList(doc, y, 'Section Strengths', recommendations.cohortStrengths);
  y = addBulletList(doc, y, 'Intervention Priorities', recommendations.interventionPriorities);
  y = addBulletList(doc, y, 'Faculty Recommendations', recommendations.facultyRecommendations);

  y = ensureSpace(doc, y, 30);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(12, 27, 58);
  doc.text(`${sectionLabel} — Consolidated Student Performance & Recommendations`, 14, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    styles: { fontSize: 7.4, cellPadding: 1.8, overflow: 'linebreak' },
    headStyles: { fillColor: [19, 41, 82], textColor: [255, 255, 255] },
    columnStyles: {
      0: { cellWidth: 8 },
      1: { cellWidth: 24 },
      2: { cellWidth: 10 },
      3: { cellWidth: 23 },
      4: { cellWidth: 23 },
      5: { cellWidth: 25 },
      6: { cellWidth: 15 },
      7: { cellWidth: 22 },
      8: { cellWidth: 31 },
    },
    head: [[
      '#',
      'Hall Ticket',
      'Sem',
      'Descriptive',
      'Assignment',
      'Attendance',
      'Overall',
      'Category',
      'Analysis / Recommendation',
    ]],
    body: evaluations.map((ev, idx) => [
      String(idx + 1),
      ev.student.fullName ? `${ev.student.hallTicketNo}\n${ev.student.fullName}` : ev.student.hallTicketNo,
      ev.student.semester || '-',
      ev.descriptive.available
        ? `${ev.descriptive.obtained}/${ev.descriptive.max} (${ev.descriptive.percentage}%)`
        : 'Missing',
      ev.assignment.available
        ? `${ev.assignment.obtained}/${ev.assignment.max} (${ev.assignment.percentage}%)`
        : 'Missing',
      ev.attendance.available
        ? `${ev.attendance.withBracketAttended}/${ev.attendance.totalClasses} (${ev.attendance.percentage}%)`
        : 'Missing',
      ev.overallScore !== null ? `${ev.overallScore}%` : 'N/A',
      ev.category,
      buildStudentShortRecommendation(ev),
    ]),
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 40;
  y += 8;

  y = ensureSpace(doc, y, 28);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(12, 27, 58);
  doc.text(`${sectionLabel} — Semester-Wise & Subject-Wise Student Breakdown`, 14, y);
  y += 4;

  const subjectRows: string[][] = [];
  for (const ev of evaluations) {
    const sems =
      ev.semesterBreakdown && ev.semesterBreakdown.length > 0
        ? ev.semesterBreakdown
        : [{ semester: ev.student.semester || 'I', subjects: ev.subjects }];
    for (const sem of sems) {
      for (const subj of sem.subjects) {
        subjectRows.push([
          ev.student.hallTicketNo,
          `Sem ${sem.semester}`,
          `${subj.subjectName} (${subj.subjectCode})`,
          subj.descriptive
            ? subj.descriptive.status === 'absent'
              ? 'Absent (A)'
              : `${subj.descriptive.obtained}/${subj.descriptive.max} (${subj.descriptive.percentage}%)`
            : '-',
          subj.assignment
            ? `${subj.assignment.obtained}/${subj.assignment.max} (${subj.assignment.percentage}%)`
            : '-',
          subj.attendance ? `${subj.attendance.rawValue} (${subj.attendance.percentage}%)` : '-',
        ]);
      }
    }
  }

  if (subjectRows.length > 0) {
    autoTable(doc, {
      startY: y,
      theme: 'striped',
      styles: { fontSize: 7.2, cellPadding: 1.6 },
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255] },
      head: [['Hall Ticket', 'Sem', 'Subject', 'Descriptive', 'Assignment', 'Attendance']],
      body: subjectRows,
    });
  }

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${sectionLabel} Consolidated Report — Strictly isolated to ${sectionLabel} records.   Page ${p} of ${pageCount}`,
      14,
      290
    );
  }

  return Buffer.from(doc.output('arraybuffer'));
}
