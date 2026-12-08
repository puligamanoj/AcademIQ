import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  AppSettings,
  ClassAIReportContent,
  ClassAnalyticsSummary,
  PerformanceReportRecord,
  StudentAIReportContent,
  StudentPerformanceEvaluation,
} from '../types/academic.ts';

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

export function downloadStudentReportPdf(
  report: PerformanceReportRecord,
  settings?: AppSettings
): void {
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

  // Student Details Summary Grid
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

  // Component Summary Table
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
        evaluation.attendance.percentage !== null
          ? `${evaluation.attendance.percentage}%`
          : 'N/A',
        `${evaluation.configuredWeights.attendance}% / ${evaluation.effectiveWeights.attendance}%`,
      ],
    ],
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 36;
  y += 7;

  // Subject-wise Combined Table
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
      s.attendance
        ? `${s.attendance.rawValue} (${s.attendance.percentage}%)`
        : 'Missing (-)',
      s.flags.join('; ') || 'Nominal',
    ]),
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 40;
  y += 8;

  // Narrative AI Sections (all 12 required items)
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
      head: [['Subject', 'AI Evaluation']],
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
  y = addBulletList(doc, y, '8. Possible Learning Gaps', ai.possibleLearningGaps);
  y = addBulletList(doc, y, '9. Academic Risk Indicators', ai.academicRiskIndicators);
  y = addBulletList(doc, y, '10. Personalized Recommendations', ai.personalizedRecommendations);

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

  // Footer note on every page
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

  doc.save(`Performance_Report_${student.hallTicketNo}.pdf`);
}

export function downloadClassReportPdf(
  report: PerformanceReportRecord,
  settings?: AppSettings
): void {
  const analytics = report.metricsSnapshot as ClassAnalyticsSummary;
  const ai = report.aiContent as ClassAIReportContent;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.setFillColor(12, 27, 58);
  doc.rect(0, 0, 210, 30, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(255, 255, 255);
  doc.text(settings?.collegeName || 'Academic Performance Evaluation Cell', 14, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text(report.scopeLabel, 14, 20);
  doc.setFontSize(8);
  doc.text(`Generated: ${new Date(report.generatedAt).toLocaleString()}`, 14, 26);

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

  doc.save(`Class_Performance_Report_${new Date().toISOString().slice(0, 10)}.pdf`);
}
