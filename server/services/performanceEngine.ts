import type {
  AttendanceRecord,
  ClassAnalyticsSummary,
  ClassSubjectAverage,
  EvaluationWeights,
  MarkRecord,
  PerformanceCategory,
  SectionReviewIssue,
  SemesterEvaluation,
  StudentPerformanceEvaluation,
  StudentRecord,
  StudentValidationIssue,
  SubjectComparison,
  ValidationStatus,
} from '../../src/types/academic.ts';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Normalizes section identifiers across spreadsheets/PDFs without inventing missing values.
 * Maps numeric/Roman equivalents (1<->I, 2<->II, 3<->III, 4<->IV) to canonical keys
 * matching existing records ('I', 'III', etc.) while preserving alphanumeric sections (e.g. 'A', 'CSE-A').
 */
export function normalizeSectionValue(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  if (!cleaned || cleaned === '-' || cleaned === '–' || cleaned === 'N/A' || cleaned === 'NONE') {
    return '';
  }
  const stripped = cleaned.replace(/^SEC(?:TION)?[\s:-]*/i, '').trim();
  if (!stripped || stripped === '-' || stripped === 'N/A') return '';
  if (stripped === '1' || stripped === 'I') return 'I';
  if (stripped === '2' || stripped === 'II') return 'II';
  if (stripped === '3' || stripped === 'III') return 'III';
  if (stripped === '4' || stripped === 'IV') return 'IV';
  return stripped;
}

export function formatSectionLabel(rawOrNormalized: string): string {
  const norm = normalizeSectionValue(rawOrNormalized);
  if (!norm) return 'Unassigned Section';
  if (norm === 'I') return 'Section 1';
  if (norm === 'II') return 'Section 2';
  if (norm === 'III') return 'Section 3';
  if (norm === 'IV') return 'Section 4';
  return `Section ${norm}`;
}

export function classifyPerformance(score: number | null): PerformanceCategory {
  if (score === null || !Number.isFinite(score)) return 'Insufficient Data';
  if (score >= 90) return 'Outstanding';
  if (score >= 80) return 'Excellent';
  if (score >= 70) return 'Good';
  if (score >= 60) return 'Satisfactory';
  if (score >= 50) return 'Needs Improvement';
  return 'Requires Attention';
}

export function evaluateStudentPerformance(params: {
  student: StudentRecord;
  descriptiveRecords: MarkRecord[];
  assignmentRecords: MarkRecord[];
  attendanceRecords: AttendanceRecord[];
  weights: EvaluationWeights;
  fileNamesById?: Map<string, string>;
  sectionIssue?: SectionReviewIssue;
  extraValidationIssues?: StudentValidationIssue[];
}): StudentPerformanceEvaluation {
  const {
    student,
    descriptiveRecords,
    assignmentRecords,
    attendanceRecords,
    weights,
    fileNamesById,
    sectionIssue,
    extraValidationIssues,
  } = params;

  // 1. DESCRIPTIVE EVALUATION
  const validDesc = descriptiveRecords.filter((r) => r.status !== 'missing');
  const descAssessments = Array.from(new Set(descriptiveRecords.map((r) => r.assessmentName)));
  const absentDescSubjects = validDesc
    .filter((r) => r.status === 'absent')
    .map((r) => `${r.subjectName} (${r.subjectCode})`);

  let descObtained = 0;
  let descMax = 0;
  for (const rec of validDesc) {
    descMax += rec.maxMarks;
    if (rec.status === 'present' && rec.marksObtained !== null) {
      descObtained += rec.marksObtained;
    }
  }
  const descAvailable = descMax > 0;
  const descPct = descAvailable ? round2((descObtained / descMax) * 100) : null;
  const descSuppliedPct =
    descriptiveRecords.find((r) => r.suppliedPercentage !== null && r.suppliedPercentage !== undefined)
      ?.suppliedPercentage ?? null;

  // 2. ASSIGNMENT EVALUATION
  const validAssign = assignmentRecords.filter((r) => r.status !== 'missing');
  const assignAssessments = Array.from(new Set(assignmentRecords.map((r) => r.assessmentName)));

  let assignObtained = 0;
  let assignMax = 0;
  for (const rec of validAssign) {
    assignMax += rec.maxMarks;
    if (rec.status === 'present' && rec.marksObtained !== null) {
      assignObtained += rec.marksObtained;
    }
  }
  const assignAvailable = assignMax > 0;
  const assignPct = assignAvailable ? round2((assignObtained / assignMax) * 100) : null;
  const assignSuppliedPct =
    assignmentRecords.find((r) => r.suppliedPercentage !== null && r.suppliedPercentage !== undefined)
      ?.suppliedPercentage ?? null;

  // 3. ATTENDANCE EVALUATION
  // Effective Attended Classes = Base Attended Classes + Bracketed Value (additional attended classes)
  // Base and bracketed values are stored separately to prevent double counting.
  const validAtt = attendanceRecords.filter(
    (r) => r.status === 'present' && r.classesAttended !== null && r.totalClasses !== null
  );
  const attPeriods = Array.from(new Set(attendanceRecords.map((r) => r.attendancePeriod)));

  let baseAttended = 0;
  let additionalAttended = 0;
  let withBracketAttended = 0;
  let totalClasses = 0;
  let bracketedCellCount = 0;

  for (const rec of validAtt) {
    const base = rec.classesAttended ?? 0;
    const extra = rec.bracketedValue ?? 0;
    baseAttended += base;
    additionalAttended += extra;
    withBracketAttended += base + extra;
    totalClasses += rec.totalClasses ?? 0;
    if (rec.hasBracketedValue || extra > 0) bracketedCellCount++;
  }

  const attAvailable = totalClasses > 0;
  const attPct = attAvailable ? round2((withBracketAttended / totalClasses) * 100) : null;
  const sampleAtt = attendanceRecords.find(
    (r) => r.suppliedTotalAttended !== null && r.suppliedTotalClasses !== null
  );
  const suppliedAttended = sampleAtt?.suppliedTotalAttended ?? null;
  const suppliedTotal = sampleAtt?.suppliedTotalClasses ?? null;
  const suppliedAttPct = sampleAtt?.suppliedPercentage ?? null;

  let discrepancyFlag = false;
  let discrepancyNote: string | undefined;
  if (attAvailable && attPeriods.length <= 1 && suppliedAttended !== null && suppliedTotal !== null) {
    if (
      Math.abs(withBracketAttended - suppliedAttended) > 0.01 ||
      Math.abs(totalClasses - suppliedTotal) > 0.01
    ) {
      discrepancyFlag = true;
      discrepancyNote = `Calculated effective attendance (${withBracketAttended}/${totalClasses}) differs from supplied total (${suppliedAttended}/${suppliedTotal}).`;
    }
  }

  // 4. OVERALL WEIGHTED SCORE (Renormalize if any component is unavailable; NEVER treat missing as zero)
  const missingComponents: string[] = [];
  if (!descAvailable) missingComponents.push('Descriptive Marks');
  if (!assignAvailable) missingComponents.push('Assignment Marks');
  if (!attAvailable) missingComponents.push('Attendance');

  const activeWeightSum =
    (descAvailable ? weights.descriptive : 0) +
    (assignAvailable ? weights.assignment : 0) +
    (attAvailable ? weights.attendance : 0);

  const effectiveWeights: EvaluationWeights =
    activeWeightSum > 0
      ? {
          descriptive: descAvailable ? round2((weights.descriptive / activeWeightSum) * 100) : 0,
          assignment: assignAvailable ? round2((weights.assignment / activeWeightSum) * 100) : 0,
          attendance: attAvailable ? round2((weights.attendance / activeWeightSum) * 100) : 0,
        }
      : { descriptive: 0, assignment: 0, attendance: 0 };

  let overallScore: number | null = null;
  if (activeWeightSum > 0) {
    let weightedSum = 0;
    if (descAvailable && descPct !== null) {
      weightedSum += descPct * (weights.descriptive / activeWeightSum);
    }
    if (assignAvailable && assignPct !== null) {
      weightedSum += assignPct * (weights.assignment / activeWeightSum);
    }
    if (attAvailable && attPct !== null) {
      weightedSum += attPct * (weights.attendance / activeWeightSum);
    }
    overallScore = round2(weightedSum);
  }

  const isIncomplete = missingComponents.length > 0;
  const category = classifyPerformance(overallScore);

  // 5. SUBJECT-WISE COMPARISON (Match strictly by subjectCode; compare percentages, never raw marks)
  const subjectMap = new Map<string, SubjectComparison>();

  const ensureSubject = (code: string, name: string): SubjectComparison => {
    const key = code.toUpperCase();
    let entry = subjectMap.get(key);
    if (!entry) {
      entry = {
        subjectCode: key,
        subjectName: name,
        flags: [],
        descriptorGap: null,
      };
      subjectMap.set(key, entry);
    }
    return entry;
  };

  // Aggregate per subject (supports multiple historical assessments by summing obtained/max)
  const descBySubj = new Map<string, MarkRecord[]>();
  for (const r of descriptiveRecords) {
    const k = r.subjectCode.toUpperCase();
    if (!descBySubj.has(k)) descBySubj.set(k, []);
    descBySubj.get(k)!.push(r);
  }
  for (const [code, recs] of descBySubj.entries()) {
    const valid = recs.filter((r) => r.status !== 'missing');
    if (valid.length === 0) continue; // Do not pollute subject list with '-' un-enrolled electives
    const subj = ensureSubject(code, recs[0].subjectName);
    const hasAbsent = valid.some((r) => r.status === 'absent');
    const obt = valid.reduce((s, r) => s + (r.status === 'present' && r.marksObtained !== null ? r.marksObtained : 0), 0);
    const max = valid.reduce((s, r) => s + r.maxMarks, 0);
    subj.descriptive = {
      obtained: valid.every((r) => r.status === 'absent') ? null : round2(obt),
      max: round2(max),
      percentage: max > 0 ? round2((obt / max) * 100) : null,
      status: hasAbsent && valid.every((r) => r.status === 'absent') ? 'absent' : 'present',
      rawValue: recs.map((r) => r.rawValue).join(', '),
      assessmentName: Array.from(new Set(recs.map((r) => r.assessmentName))).join(', '),
    };
  }

  const assignBySubj = new Map<string, MarkRecord[]>();
  for (const r of assignmentRecords) {
    const k = r.subjectCode.toUpperCase();
    if (!assignBySubj.has(k)) assignBySubj.set(k, []);
    assignBySubj.get(k)!.push(r);
  }
  for (const [code, recs] of assignBySubj.entries()) {
    const valid = recs.filter((r) => r.status !== 'missing');
    if (valid.length === 0) continue;
    const subj = ensureSubject(code, recs[0].subjectName);
    const obt = valid.reduce((s, r) => s + (r.status === 'present' && r.marksObtained !== null ? r.marksObtained : 0), 0);
    const max = valid.reduce((s, r) => s + r.maxMarks, 0);
    subj.assignment = {
      obtained: round2(obt),
      max: round2(max),
      percentage: max > 0 ? round2((obt / max) * 100) : null,
      status: 'present',
      rawValue: recs.map((r) => r.rawValue).join(', '),
      assessmentName: Array.from(new Set(recs.map((r) => r.assessmentName))).join(', '),
    };
  }

  const attBySubj = new Map<string, AttendanceRecord[]>();
  for (const r of attendanceRecords) {
    const k = r.subjectCode.toUpperCase();
    if (!attBySubj.has(k)) attBySubj.set(k, []);
    attBySubj.get(k)!.push(r);
  }
  for (const [code, recs] of attBySubj.entries()) {
    const valid = recs.filter((r) => r.status === 'present' && r.classesAttended !== null && r.totalClasses !== null);
    if (valid.length === 0) continue;
    const subj = ensureSubject(code, recs[0].subjectName);
    const att = valid.reduce((s, r) => s + (r.classesAttended ?? 0), 0);
    const brk = valid.reduce((s, r) => s + (r.bracketedValue ?? 0), 0);
    const effectiveAtt = att + brk;
    const tot = valid.reduce((s, r) => s + (r.totalClasses ?? 0), 0);
    const hasBrk = valid.some((r) => r.hasBracketedValue || (r.bracketedValue ?? 0) > 0);
    subj.attendance = {
      attended: att,
      bracketedValue: hasBrk ? brk : null,
      effectiveAttended: effectiveAtt,
      total: tot,
      percentage: tot > 0 ? round2((effectiveAtt / tot) * 100) : null,
      status: 'present',
      rawValue: valid.map((r) => r.rawValue).join(', '),
      hasBracketedValue: hasBrk,
      verificationFlagged: false,
      period: Array.from(new Set(valid.map((r) => r.attendancePeriod))).join(', '),
    };
  }

  const strongSubjects: string[] = [];
  const weakSubjects: string[] = [];
  const goodAssignmentSubjects: string[] = [];
  const poorAssignmentSubjects: string[] = [];
  const lowAttendanceSubjects: string[] = [];
  const practiceRequiredSubjects: string[] = [];
  const descriptiveVsAssignmentGaps: StudentPerformanceEvaluation['insights']['descriptiveVsAssignmentGaps'] =
    [];

  const subjects = Array.from(subjectMap.values()).sort((a, b) =>
    a.subjectCode.localeCompare(b.subjectCode)
  );

  for (const subj of subjects) {
    const label = `${subj.subjectName} (${subj.subjectCode})`;
    const dPct = subj.descriptive?.percentage ?? null;
    const aPct = subj.assignment?.percentage ?? null;
    const tPct = subj.attendance?.percentage ?? null;

    if (subj.descriptive?.status === 'absent') {
      subj.flags.push('Absent in Descriptive Exam');
      weakSubjects.push(label);
      practiceRequiredSubjects.push(label);
    } else if (dPct !== null) {
      if (dPct >= 80) {
        strongSubjects.push(label);
      } else if (dPct < 60) {
        weakSubjects.push(label);
        practiceRequiredSubjects.push(label);
        subj.flags.push('Weak Descriptive Performance');
      } else if (dPct < 70) {
        practiceRequiredSubjects.push(label);
      }
    }

    if (aPct !== null) {
      if (aPct >= 80) goodAssignmentSubjects.push(label);
      else if (aPct < 60) {
        poorAssignmentSubjects.push(label);
        subj.flags.push('Low Assignment Score');
      }
    }

    if (tPct !== null && tPct < 75) {
      lowAttendanceSubjects.push(label);
      subj.flags.push('Low Attendance (<75%)');
    }

    if (dPct !== null && aPct !== null) {
      const gap = round2(aPct - dPct);
      subj.descriptorGap = gap;
      if (Math.abs(gap) >= 20) {
        descriptiveVsAssignmentGaps.push({
          subject: label,
          descriptivePct: dPct,
          assignmentPct: aPct,
          gap,
        });
        subj.flags.push(
          gap > 0
            ? `Assignment (${aPct}%) exceeds Descriptive (${dPct}%) by ${gap}%`
            : `Descriptive (${dPct}%) exceeds Assignment (${aPct}%) by ${Math.abs(gap)}%`
        );
      }
    }
  }

  // 6. SEMESTER-WISE SEPARATE BREAKDOWN (keep semester-wise & subject-wise marks separate)
  const semesterKeys = new Set<string>();
  for (const r of descriptiveRecords) semesterKeys.add((r.semester || student.semester || 'I').trim().toUpperCase());
  for (const r of assignmentRecords) semesterKeys.add((r.semester || student.semester || 'I').trim().toUpperCase());
  for (const r of attendanceRecords) semesterKeys.add((r.semester || student.semester || 'I').trim().toUpperCase());
  if (semesterKeys.size === 0 && student.semester) {
    semesterKeys.add(student.semester.trim().toUpperCase());
  }

  const semesterBreakdown: SemesterEvaluation[] = Array.from(semesterKeys)
    .sort()
    .map((semKey) => {
      const semDesc = descriptiveRecords.filter(
        (r) => (r.semester || student.semester || 'I').trim().toUpperCase() === semKey
      );
      const semAssign = assignmentRecords.filter(
        (r) => (r.semester || student.semester || 'I').trim().toUpperCase() === semKey
      );
      const semAtt = attendanceRecords.filter(
        (r) => (r.semester || student.semester || 'I').trim().toUpperCase() === semKey
      );
      const semYear =
        semDesc[0]?.year || semAssign[0]?.year || semAtt[0]?.year || student.year || undefined;

      // Evaluate this semester independently so semester-wise & subject-wise marks never mix
      const semEval =
        semesterKeys.size === 1 &&
        semDesc.length === descriptiveRecords.length &&
        semAssign.length === assignmentRecords.length &&
        semAtt.length === attendanceRecords.length
          ? null
          : evaluateSemesterSubset({
              semester: semKey,
              year: semYear,
              descriptiveRecords: semDesc,
              assignmentRecords: semAssign,
              attendanceRecords: semAtt,
              weights,
            });

      if (semEval) return semEval;
      return {
        semester: semKey,
        year: semYear,
        descriptive: {
          available: descAvailable,
          obtained: round2(descObtained),
          max: round2(descMax),
          percentage: descPct,
          assessments: descAssessments,
          subjectCount: validDesc.length,
          absentSubjects: absentDescSubjects,
        },
        assignment: {
          available: assignAvailable,
          obtained: round2(assignObtained),
          max: round2(assignMax),
          percentage: assignPct,
          assessments: assignAssessments,
          subjectCount: validAssign.length,
        },
        attendance: {
          available: attAvailable,
          baseAttended,
          withBracketAttended,
          totalClasses,
          percentage: attPct,
          periods: attPeriods,
        },
        overallScore,
        category,
        isIncomplete,
        missingComponents,
        subjects,
      };
    });

  // 7. DATA VALIDATION STATUS & ISSUES (derived strictly from actual validation/completeness checks)
  const validationIssues: StudentValidationIssue[] = [];

  if (
    !student.hallTicketNo ||
    /^MISSING[_-]/i.test(student.hallTicketNo) ||
    /^(HALLTICKETNO|MAXMARKS)$/i.test(student.hallTicketNo)
  ) {
    validationIssues.push({
      code: 'MISSING_HALL_TICKET',
      severity: 'flagged',
      shortReason: 'Missing Hall Ticket Number',
      explanation:
        'A dataset row contained academic marks or attendance data without a valid Hall Ticket / Roll Number.',
      datasetCategory: 'cross-dataset',
      originalValue: student.hallTicketNo || '(blank)',
    });
  }

  for (const rec of descriptiveRecords) {
    if (rec.status === 'present' && rec.marksObtained !== null) {
      const dsName = (rec.uploadFileId && fileNamesById?.get(rec.uploadFileId)) || rec.assessmentName;
      if (rec.marksObtained > rec.maxMarks) {
        validationIssues.push({
          code: 'MARKS_EXCEED_MAX',
          severity: 'flagged',
          shortReason: 'Marks exceed maximum',
          explanation: `Descriptive marks (${rec.marksObtained}) exceed maximum marks (${rec.maxMarks}) in ${rec.subjectName} (${rec.subjectCode}).`,
          datasetCategory: 'descriptive',
          datasetName: dsName,
          uploadFileId: rec.uploadFileId,
          subjectCode: rec.subjectCode,
          subjectName: rec.subjectName,
          originalValue: `${rec.rawValue} (max ${rec.maxMarks})`,
        });
      } else if (rec.marksObtained < 0) {
        validationIssues.push({
          code: 'MARKS_NEGATIVE',
          severity: 'flagged',
          shortReason: 'Negative marks value',
          explanation: `Descriptive marks (${rec.marksObtained}) are negative in ${rec.subjectName} (${rec.subjectCode}).`,
          datasetCategory: 'descriptive',
          datasetName: dsName,
          uploadFileId: rec.uploadFileId,
          subjectCode: rec.subjectCode,
          subjectName: rec.subjectName,
          originalValue: rec.rawValue,
        });
      }
    }
  }

  for (const rec of assignmentRecords) {
    if (rec.status === 'present' && rec.marksObtained !== null) {
      const dsName = (rec.uploadFileId && fileNamesById?.get(rec.uploadFileId)) || rec.assessmentName;
      if (rec.marksObtained > rec.maxMarks) {
        validationIssues.push({
          code: 'MARKS_EXCEED_MAX',
          severity: 'flagged',
          shortReason: 'Marks exceed maximum',
          explanation: `Assignment marks (${rec.marksObtained}) exceed maximum marks (${rec.maxMarks}) in ${rec.subjectName} (${rec.subjectCode}).`,
          datasetCategory: 'assignments',
          datasetName: dsName,
          uploadFileId: rec.uploadFileId,
          subjectCode: rec.subjectCode,
          subjectName: rec.subjectName,
          originalValue: `${rec.rawValue} (max ${rec.maxMarks})`,
        });
      } else if (rec.marksObtained < 0) {
        validationIssues.push({
          code: 'MARKS_NEGATIVE',
          severity: 'flagged',
          shortReason: 'Negative marks value',
          explanation: `Assignment marks (${rec.marksObtained}) are negative in ${rec.subjectName} (${rec.subjectCode}).`,
          datasetCategory: 'assignments',
          datasetName: dsName,
          uploadFileId: rec.uploadFileId,
          subjectCode: rec.subjectCode,
          subjectName: rec.subjectName,
          originalValue: rec.rawValue,
        });
      }
    }
  }

  // Per-assessment supplied-total checks for Descriptive & Assignment
  const checkSuppliedMarkTotals = (
    recs: MarkRecord[],
    cat: 'descriptive' | 'assignments'
  ) => {
    const byAssess = new Map<string, MarkRecord[]>();
    for (const r of recs) {
      const k = r.uploadFileId || r.assessmentName;
      const list = byAssess.get(k);
      if (list) list.push(r);
      else byAssess.set(k, [r]);
    }
    for (const list of byAssess.values()) {
      const sample = list.find(
        (r) => r.suppliedTotalObtained !== null && r.suppliedTotalObtained !== undefined &&
               r.suppliedTotalMax !== null && r.suppliedTotalMax !== undefined
      );
      if (!sample) continue;
      let obt = 0;
      let max = 0;
      for (const r of list) {
        if (r.status === 'missing') continue;
        max += r.maxMarks;
        if (r.status === 'present' && r.marksObtained !== null) obt += r.marksObtained;
      }
      if (
        Math.abs(obt - (sample.suppliedTotalObtained ?? 0)) > 0.05 ||
        Math.abs(max - (sample.suppliedTotalMax ?? 0)) > 0.05
      ) {
        const dsName =
          (sample.uploadFileId && fileNamesById?.get(sample.uploadFileId)) || sample.assessmentName;
        validationIssues.push({
          code: 'MARKS_DISCREPANCY',
          severity: 'flagged',
          shortReason:
            cat === 'descriptive' ? 'Descriptive total mismatch' : 'Assignment total mismatch',
          explanation: `Calculated ${cat} marks (${round2(obt)}/${round2(max)}) differ from supplied sheet total (${sample.suppliedTotalObtained}/${sample.suppliedTotalMax}).`,
          datasetCategory: cat,
          datasetName: dsName,
          uploadFileId: sample.uploadFileId,
          originalValue: `${sample.suppliedTotalObtained}/${sample.suppliedTotalMax}`,
        });
      }
    }
  };
  checkSuppliedMarkTotals(descriptiveRecords, 'descriptive');
  checkSuppliedMarkTotals(assignmentRecords, 'assignments');

  // Attendance cell-level & period-level validation
  const seenAttDiscrepancyPeriods = new Set<string>();
  for (const rec of attendanceRecords) {
    const dsName = (rec.uploadFileId && fileNamesById?.get(rec.uploadFileId)) || rec.attendancePeriod;
    if (rec.status === 'present' && rec.classesAttended !== null && rec.totalClasses !== null) {
      const eff = rec.classesAttended + (rec.bracketedValue ?? 0);
      if (eff > rec.totalClasses || rec.classesAttended > rec.totalClasses) {
        validationIssues.push({
          code: 'ATTENDANCE_EXCEEDS_TOTAL',
          severity: 'flagged',
          shortReason: 'Attendance exceeds total classes',
          explanation: `Attended classes (${eff}) exceed total classes (${rec.totalClasses}) in ${rec.subjectName} (${rec.subjectCode}).`,
          datasetCategory: 'attendance',
          datasetName: dsName,
          uploadFileId: rec.uploadFileId,
          subjectCode: rec.subjectCode,
          subjectName: rec.subjectName,
          originalValue: rec.rawValue,
        });
      }
    } else if (rec.verificationFlagged) {
      validationIssues.push({
        code: 'INVALID_CELL_FORMAT',
        severity: 'flagged',
        shortReason: 'Invalid attendance value',
        explanation: `Unrecognized attendance value "${rec.rawValue}" in ${rec.subjectName} (${rec.subjectCode}).`,
        datasetCategory: 'attendance',
        datasetName: dsName,
        uploadFileId: rec.uploadFileId,
        subjectCode: rec.subjectCode,
        subjectName: rec.subjectName,
        originalValue: rec.rawValue,
      });
    }

    if (rec.discrepancyFlag && !seenAttDiscrepancyPeriods.has(rec.uploadFileId || rec.attendancePeriod)) {
      seenAttDiscrepancyPeriods.add(rec.uploadFileId || rec.attendancePeriod);
      validationIssues.push({
        code: 'ATTENDANCE_DISCREPANCY',
        severity: 'flagged',
        shortReason: 'Attendance total mismatch',
        explanation:
          rec.discrepancyNote ||
          `Calculated attendance differs from supplied sheet total (${rec.suppliedTotalAttended ?? '?'}/${rec.suppliedTotalClasses ?? '?'}).`,
        datasetCategory: 'attendance',
        datasetName: dsName,
        uploadFileId: rec.uploadFileId,
        originalValue:
          rec.suppliedTotalAttended !== null && rec.suppliedTotalAttended !== undefined &&
          rec.suppliedTotalClasses !== null && rec.suppliedTotalClasses !== undefined
            ? `${rec.suppliedTotalAttended}/${rec.suppliedTotalClasses}`
            : rec.rawValue,
      });
    }
  }

  if (discrepancyFlag && seenAttDiscrepancyPeriods.size === 0 && discrepancyNote) {
    const sampleRec = attendanceRecords[0];
    validationIssues.push({
      code: 'ATTENDANCE_DISCREPANCY',
      severity: 'flagged',
      shortReason: 'Attendance total mismatch',
      explanation: discrepancyNote,
      datasetCategory: 'attendance',
      datasetName:
        (sampleRec?.uploadFileId && fileNamesById?.get(sampleRec.uploadFileId)) ||
        sampleRec?.attendancePeriod,
      uploadFileId: sampleRec?.uploadFileId,
      originalValue:
        suppliedAttended !== null && suppliedTotal !== null
          ? `${suppliedAttended}/${suppliedTotal}`
          : undefined,
    });
  }

  if (sectionIssue) {
    validationIssues.push({
      code: sectionIssue.issueType === 'conflict' ? 'SECTION_MISMATCH' : 'MISSING_SECTION',
      severity: 'flagged',
      shortReason:
        sectionIssue.issueType === 'conflict' ? 'Section mismatch' : 'Missing section',
      explanation: sectionIssue.message,
      datasetCategory: 'cross-dataset',
      originalValue: [
        sectionIssue.studentSection ? `Profile: ${sectionIssue.studentSection}` : '',
        sectionIssue.descriptiveSections.length
          ? `Desc: ${sectionIssue.descriptiveSections.join(',')}`
          : '',
        sectionIssue.assignmentSections.length
          ? `Assign: ${sectionIssue.assignmentSections.join(',')}`
          : '',
        sectionIssue.attendanceSections.length
          ? `Att: ${sectionIssue.attendanceSections.join(',')}`
          : '',
      ]
        .filter(Boolean)
        .join(' | '),
    });
  }

  if (extraValidationIssues && extraValidationIssues.length > 0) {
    validationIssues.push(...extraValidationIssues);
  }

  // Incomplete dataset component checks (flagged as 'incomplete', never treated as zero)
  if (!descAvailable) {
    validationIssues.push({
      code: 'MISSING_DESCRIPTIVE',
      severity: 'incomplete',
      shortReason: 'Missing descriptive data',
      explanation: 'Descriptive examination marks are missing for this student across active datasets.',
      datasetCategory: 'descriptive',
    });
  }
  if (!assignAvailable) {
    validationIssues.push({
      code: 'MISSING_ASSIGNMENT',
      severity: 'incomplete',
      shortReason: 'Missing assignment data',
      explanation: 'Assignment marks are missing for this student across active datasets.',
      datasetCategory: 'assignments',
    });
  }
  if (!attAvailable) {
    validationIssues.push({
      code: 'MISSING_ATTENDANCE',
      severity: 'incomplete',
      shortReason: 'Missing attendance data',
      explanation: 'Attendance records are missing for this student across active datasets.',
      datasetCategory: 'attendance',
    });
  }

  // Order critical validation flags ahead of missing-component notices
  validationIssues.sort((a, b) => {
    if (a.severity === b.severity) return 0;
    return a.severity === 'flagged' ? -1 : 1;
  });

  const hasFlaggedIssue = validationIssues.some((i) => i.severity === 'flagged');
  const validationStatus: ValidationStatus = hasFlaggedIssue
    ? 'Flagged'
    : isIncomplete
    ? 'Incomplete'
    : 'Valid';

  return {
    student,
    descriptive: {
      available: descAvailable,
      obtained: round2(descObtained),
      max: round2(descMax),
      percentage: descPct,
      suppliedPercentage: descSuppliedPct,
      assessmentCount: descAssessments.length,
      assessments: descAssessments,
      subjectCount: validDesc.length,
      absentSubjects: absentDescSubjects,
    },
    assignment: {
      available: assignAvailable,
      obtained: round2(assignObtained),
      max: round2(assignMax),
      percentage: assignPct,
      suppliedPercentage: assignSuppliedPct,
      assessmentCount: assignAssessments.length,
      assessments: assignAssessments,
      subjectCount: validAssign.length,
    },
    attendance: {
      available: attAvailable,
      baseAttended,
      additionalAttended,
      effectiveAttended: withBracketAttended,
      withBracketAttended,
      totalClasses,
      suppliedAttended,
      suppliedTotal,
      percentage: attPct,
      suppliedPercentage: suppliedAttPct,
      hasBracketedCells: bracketedCellCount > 0,
      bracketedCellCount,
      discrepancyFlag,
      discrepancyNote,
      periods: attPeriods,
    },
    overallScore,
    category,
    isIncomplete,
    missingComponents,
    validationStatus,
    validationIssues,
    effectiveWeights,
    configuredWeights: weights,
    subjects,
    semesterBreakdown,
    insights: {
      strongSubjects,
      weakSubjects,
      goodAssignmentSubjects,
      poorAssignmentSubjects,
      lowAttendanceSubjects,
      practiceRequiredSubjects,
      descriptiveVsAssignmentGaps,
    },
  };
}

export function buildClassAnalytics(
  evaluations: StudentPerformanceEvaluation[],
  filtersApplied: ClassAnalyticsSummary['filtersApplied'] = {}
): ClassAnalyticsSummary {
  const avg = (nums: number[]) =>
    nums.length > 0 ? round2(nums.reduce((a, b) => a + b, 0) / nums.length) : null;

  const realEvaluations = evaluations.filter(
    (e) => !/^MISSING-ROW-/i.test(e.student.hallTicketNo)
  );
  const missingHtCount = evaluations.length - realEvaluations.length;

  const descPcts = realEvaluations
    .map((e) => e.descriptive.percentage)
    .filter((v): v is number => v !== null);
  const assignPcts = realEvaluations
    .map((e) => e.assignment.percentage)
    .filter((v): v is number => v !== null);
  const attPcts = realEvaluations
    .map((e) => e.attendance.percentage)
    .filter((v): v is number => v !== null);
  const overallScores = realEvaluations
    .map((e) => e.overallScore)
    .filter((v): v is number => v !== null);

  const categoryBreakdown: Record<PerformanceCategory, number> = {
    Outstanding: 0,
    Excellent: 0,
    Good: 0,
    Satisfactory: 0,
    'Needs Improvement': 0,
    'Requires Attention': 0,
    'Insufficient Data': 0,
  };

  let lowAttendanceCount = 0;
  let weakAcademicCount = 0;
  let incompleteCount = 0;
  let flaggedStudentCount = 0;
  let validStudentCount = 0;
  let bracketedAttendanceStudentCount = 0;
  let discrepancyStudentCount = 0;

  const subjectAcc = new Map<
    string,
    {
      subjectCode: string;
      subjectName: string;
      desc: number[];
      assign: number[];
      att: number[];
      bracketedCount: number;
    }
  >();

  for (const ev of realEvaluations) {
    categoryBreakdown[ev.category]++;
    if (ev.attendance.percentage !== null && ev.attendance.percentage < 75) {
      lowAttendanceCount++;
    }
    if (ev.descriptive.percentage !== null && ev.descriptive.percentage < 60) {
      weakAcademicCount++;
    }
    if (ev.isIncomplete) incompleteCount++;
    if (ev.validationStatus === 'Flagged') flaggedStudentCount++;
    else if (ev.validationStatus === 'Valid') validStudentCount++;
    if (ev.attendance.hasBracketedCells) bracketedAttendanceStudentCount++;
    if (ev.attendance.discrepancyFlag || ev.validationStatus === 'Flagged') discrepancyStudentCount++;

    for (const s of ev.subjects) {
      let acc = subjectAcc.get(s.subjectCode);
      if (!acc) {
        acc = {
          subjectCode: s.subjectCode,
          subjectName: s.subjectName,
          desc: [],
          assign: [],
          att: [],
          bracketedCount: 0,
        };
        subjectAcc.set(s.subjectCode, acc);
      }
      if (s.descriptive?.percentage !== null && s.descriptive?.percentage !== undefined) {
        acc.desc.push(s.descriptive.percentage);
      }
      if (s.assignment?.percentage !== null && s.assignment?.percentage !== undefined) {
        acc.assign.push(s.assignment.percentage);
      }
      if (s.attendance?.percentage !== null && s.attendance?.percentage !== undefined) {
        acc.att.push(s.attendance.percentage);
      }
      if (s.attendance?.hasBracketedValue) {
        acc.bracketedCount++;
      }
    }
  }

  const subjectAverages: ClassSubjectAverage[] = Array.from(subjectAcc.values())
    .map((acc) => ({
      subjectCode: acc.subjectCode,
      subjectName: acc.subjectName,
      descriptiveAvg: avg(acc.desc),
      descriptiveCount: acc.desc.length,
      assignmentAvg: avg(acc.assign),
      assignmentCount: acc.assign.length,
      attendanceAvg: avg(acc.att),
      attendanceCount: acc.att.length,
      bracketedCount: acc.bracketedCount,
    }))
    .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));

  const commonWeakSubjects = subjectAverages
    .filter(
      (s) =>
        (s.descriptiveAvg !== null && s.descriptiveAvg < 70) ||
        (s.attendanceAvg !== null && s.attendanceAvg < 75)
    )
    .sort((a, b) => (a.descriptiveAvg ?? 100) - (b.descriptiveAvg ?? 100));

  flaggedStudentCount += missingHtCount;
  discrepancyStudentCount += missingHtCount;

  return {
    totalStudents: realEvaluations.length,
    averageDescriptive: avg(descPcts),
    averageAssignment: avg(assignPcts),
    averageAttendance: avg(attPcts),
    averageOverall: avg(overallScores),
    categoryBreakdown,
    outstandingCount: categoryBreakdown.Outstanding,
    requiresAttentionCount:
      categoryBreakdown['Requires Attention'] + categoryBreakdown['Needs Improvement'],
    lowAttendanceCount,
    weakAcademicCount,
    incompleteCount,
    flaggedStudentCount,
    validStudentCount,
    bracketedAttendanceStudentCount,
    discrepancyStudentCount,
    subjectAverages,
    commonWeakSubjects,
    filtersApplied,
  };
}

function evaluateSemesterSubset(params: {
  semester: string;
  year?: string;
  descriptiveRecords: MarkRecord[];
  assignmentRecords: MarkRecord[];
  attendanceRecords: AttendanceRecord[];
  weights: EvaluationWeights;
}): SemesterEvaluation {
  const dummyStudent: StudentRecord = {
    id: 'sem-eval',
    studentId: 'sem-eval',
    hallTicketNo: params.descriptiveRecords[0]?.hallTicketNo || params.assignmentRecords[0]?.hallTicketNo || params.attendanceRecords[0]?.hallTicketNo || '',
    programme: 'B.TECH',
    department: '',
    year: params.year || '',
    semester: params.semester,
    section: '',
    academicBatch: '',
    createdAt: '',
    updatedAt: '',
  };
  const validDesc = params.descriptiveRecords.filter((r) => r.status !== 'missing');
  const descAssessments = Array.from(new Set(params.descriptiveRecords.map((r) => r.assessmentName)));
  const absentDescSubjects = validDesc
    .filter((r) => r.status === 'absent')
    .map((r) => `${r.subjectName} (${r.subjectCode})`);
  let descObtained = 0;
  let descMax = 0;
  for (const rec of validDesc) {
    descMax += rec.maxMarks;
    if (rec.status === 'present' && rec.marksObtained !== null) descObtained += rec.marksObtained;
  }
  const descAvailable = descMax > 0;
  const descPct = descAvailable ? round2((descObtained / descMax) * 100) : null;

  const validAssign = params.assignmentRecords.filter((r) => r.status !== 'missing');
  const assignAssessments = Array.from(new Set(params.assignmentRecords.map((r) => r.assessmentName)));
  let assignObtained = 0;
  let assignMax = 0;
  for (const rec of validAssign) {
    assignMax += rec.maxMarks;
    if (rec.status === 'present' && rec.marksObtained !== null) assignObtained += rec.marksObtained;
  }
  const assignAvailable = assignMax > 0;
  const assignPct = assignAvailable ? round2((assignObtained / assignMax) * 100) : null;

  const validAtt = params.attendanceRecords.filter(
    (r) => r.status === 'present' && r.classesAttended !== null && r.totalClasses !== null
  );
  const attPeriods = Array.from(new Set(params.attendanceRecords.map((r) => r.attendancePeriod)));
  let baseAttended = 0;
  let withBracketAttended = 0;
  let totalClasses = 0;
  for (const rec of validAtt) {
    const base = rec.classesAttended ?? 0;
    const extra = rec.bracketedValue ?? 0;
    baseAttended += base;
    withBracketAttended += base + extra;
    totalClasses += rec.totalClasses ?? 0;
  }
  const attAvailable = totalClasses > 0;
  const attPct = attAvailable ? round2((withBracketAttended / totalClasses) * 100) : null;

  const missingComponents: string[] = [];
  if (!descAvailable) missingComponents.push('Descriptive Marks');
  if (!assignAvailable) missingComponents.push('Assignment Marks');
  if (!attAvailable) missingComponents.push('Attendance');

  const activeWeightSum =
    (descAvailable ? params.weights.descriptive : 0) +
    (assignAvailable ? params.weights.assignment : 0) +
    (attAvailable ? params.weights.attendance : 0);

  let overallScore: number | null = null;
  if (activeWeightSum > 0) {
    let weightedSum = 0;
    if (descAvailable && descPct !== null) weightedSum += descPct * (params.weights.descriptive / activeWeightSum);
    if (assignAvailable && assignPct !== null) weightedSum += assignPct * (params.weights.assignment / activeWeightSum);
    if (attAvailable && attPct !== null) weightedSum += attPct * (params.weights.attendance / activeWeightSum);
    overallScore = round2(weightedSum);
  }

  // Reuse subject grouping logic cleanly via evaluateStudentPerformance only if needed,
  // or build SubjectComparison directly without recursion
  const subjectMap = new Map<string, SubjectComparison>();
  const ensureSubject = (code: string, name: string): SubjectComparison => {
    const key = code.toUpperCase();
    let entry = subjectMap.get(key);
    if (!entry) {
      entry = { subjectCode: key, subjectName: name, flags: [], descriptorGap: null };
      subjectMap.set(key, entry);
    }
    return entry;
  };

  const groupByCode = <T extends { subjectCode: string }>(arr: T[]) => {
    const m = new Map<string, T[]>();
    for (const item of arr) {
      const k = item.subjectCode.toUpperCase();
      const list = m.get(k);
      if (list) list.push(item);
      else m.set(k, [item]);
    }
    return m;
  };

  for (const [code, recs] of groupByCode(params.descriptiveRecords)) {
    const valid = recs.filter((r) => r.status !== 'missing');
    if (valid.length === 0) continue;
    const subj = ensureSubject(code, recs[0].subjectName);
    const hasAbsent = valid.some((r) => r.status === 'absent');
    const obt = valid.reduce((s, r) => s + (r.status === 'present' && r.marksObtained !== null ? r.marksObtained : 0), 0);
    const max = valid.reduce((s, r) => s + r.maxMarks, 0);
    subj.descriptive = {
      obtained: valid.every((r) => r.status === 'absent') ? null : round2(obt),
      max: round2(max),
      percentage: max > 0 ? round2((obt / max) * 100) : null,
      status: hasAbsent && valid.every((r) => r.status === 'absent') ? 'absent' : 'present',
      rawValue: recs.map((r) => r.rawValue).join(', '),
      assessmentName: Array.from(new Set(recs.map((r) => r.assessmentName))).join(', '),
    };
  }
  for (const [code, recs] of groupByCode(params.assignmentRecords)) {
    const valid = recs.filter((r) => r.status !== 'missing');
    if (valid.length === 0) continue;
    const subj = ensureSubject(code, recs[0].subjectName);
    const obt = valid.reduce((s, r) => s + (r.status === 'present' && r.marksObtained !== null ? r.marksObtained : 0), 0);
    const max = valid.reduce((s, r) => s + r.maxMarks, 0);
    subj.assignment = {
      obtained: round2(obt),
      max: round2(max),
      percentage: max > 0 ? round2((obt / max) * 100) : null,
      status: 'present',
      rawValue: recs.map((r) => r.rawValue).join(', '),
      assessmentName: Array.from(new Set(recs.map((r) => r.assessmentName))).join(', '),
    };
  }
  for (const [code, recs] of groupByCode(params.attendanceRecords)) {
    const valid = recs.filter((r) => r.status === 'present' && r.classesAttended !== null && r.totalClasses !== null);
    if (valid.length === 0) continue;
    const subj = ensureSubject(code, recs[0].subjectName);
    const att = valid.reduce((s, r) => s + (r.classesAttended ?? 0), 0);
    const brk = valid.reduce((s, r) => s + (r.bracketedValue ?? 0), 0);
    const eff = att + brk;
    const tot = valid.reduce((s, r) => s + (r.totalClasses ?? 0), 0);
    const hasBrk = valid.some((r) => r.hasBracketedValue || (r.bracketedValue ?? 0) > 0);
    subj.attendance = {
      attended: att,
      bracketedValue: hasBrk ? brk : null,
      effectiveAttended: eff,
      total: tot,
      percentage: tot > 0 ? round2((eff / tot) * 100) : null,
      status: 'present',
      rawValue: valid.map((r) => r.rawValue).join(', '),
      hasBracketedValue: hasBrk,
      verificationFlagged: false,
      period: Array.from(new Set(valid.map((r) => r.attendancePeriod))).join(', '),
    };
  }

  const subjects = Array.from(subjectMap.values()).sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
  for (const subj of subjects) {
    const dPct = subj.descriptive?.percentage ?? null;
    const aPct = subj.assignment?.percentage ?? null;
    const tPct = subj.attendance?.percentage ?? null;
    if (subj.descriptive?.status === 'absent') subj.flags.push('Absent in Descriptive Exam');
    else if (dPct !== null && dPct < 60) subj.flags.push('Weak Descriptive Performance');
    if (aPct !== null && aPct < 60) subj.flags.push('Low Assignment Score');
    if (tPct !== null && tPct < 75) subj.flags.push('Low Attendance (<75%)');
    if (dPct !== null && aPct !== null) {
      subj.descriptorGap = round2(aPct - dPct);
    }
  }
  void dummyStudent;

  return {
    semester: params.semester,
    year: params.year,
    descriptive: {
      available: descAvailable,
      obtained: round2(descObtained),
      max: round2(descMax),
      percentage: descPct,
      assessments: descAssessments,
      subjectCount: validDesc.length,
      absentSubjects: absentDescSubjects,
    },
    assignment: {
      available: assignAvailable,
      obtained: round2(assignObtained),
      max: round2(assignMax),
      percentage: assignPct,
      assessments: assignAssessments,
      subjectCount: validAssign.length,
    },
    attendance: {
      available: attAvailable,
      baseAttended,
      withBracketAttended,
      totalClasses,
      percentage: attPct,
      periods: attPeriods,
    },
    overallScore,
    category: classifyPerformance(overallScore),
    isIncomplete: missingComponents.length > 0,
    missingComponents,
    subjects,
  };
}

/**
 * Detects missing or conflicting section information across Student master records,
 * Descriptive Marks, Assignment Marks, and Attendance datasets by Hall Ticket Number.
 */
export function detectSectionConflicts(params: {
  students: StudentRecord[];
  descriptiveRecords: MarkRecord[];
  assignmentRecords: MarkRecord[];
  attendanceRecords: AttendanceRecord[];
}): SectionReviewIssue[] {
  const stuMap = new Map<string, StudentRecord>();
  for (const s of params.students) stuMap.set(s.hallTicketNo.toUpperCase(), s);

  const collectByHt = <T extends { hallTicketNo: string; section?: string }>(records: T[]) => {
    const m = new Map<string, Set<string>>();
    const missingHts = new Set<string>();
    for (const r of records) {
      const ht = r.hallTicketNo.toUpperCase();
      const sec = normalizeSectionValue(r.section);
      if (!sec) {
        missingHts.add(ht);
      } else {
        let s = m.get(ht);
        if (!s) {
          s = new Set();
          m.set(ht, s);
        }
        s.add(sec);
      }
    }
    return { present: m, missing: missingHts };
  };

  const desc = collectByHt(params.descriptiveRecords);
  const assign = collectByHt(params.assignmentRecords);
  const att = collectByHt(params.attendanceRecords);

  const allHts = new Set<string>([
    ...stuMap.keys(),
    ...desc.present.keys(),
    ...desc.missing,
    ...assign.present.keys(),
    ...assign.missing,
    ...att.present.keys(),
    ...att.missing,
  ]);

  const issues: SectionReviewIssue[] = [];

  for (const ht of Array.from(allHts).sort()) {
    const stu = stuMap.get(ht);
    const stuSec = normalizeSectionValue(stu?.section);
    const dSecs = Array.from(desc.present.get(ht) ?? []).sort();
    const aSecs = Array.from(assign.present.get(ht) ?? []).sort();
    const tSecs = Array.from(att.present.get(ht) ?? []).sort();

    const hasMissing =
      (stu && !stuSec) ||
      desc.missing.has(ht) ||
      assign.missing.has(ht) ||
      att.missing.has(ht);

    const distinctNonEmpty = new Set<string>([
      ...(stuSec ? [stuSec] : []),
      ...dSecs,
      ...aSecs,
      ...tSecs,
    ]);

    if (distinctNonEmpty.size > 1) {
      const details: string[] = [];
      if (stuSec) details.push(`Student Profile: ${formatSectionLabel(stuSec)}`);
      if (dSecs.length > 0) details.push(`Descriptive: ${dSecs.map(formatSectionLabel).join(', ')}`);
      if (aSecs.length > 0) details.push(`Assignments: ${aSecs.map(formatSectionLabel).join(', ')}`);
      if (tSecs.length > 0) details.push(`Attendance: ${tSecs.map(formatSectionLabel).join(', ')}`);
      issues.push({
        hallTicketNo: ht,
        fullName: stu?.fullName,
        issueType: 'conflict',
        studentSection: stuSec,
        descriptiveSections: dSecs,
        assignmentSections: aSecs,
        attendanceSections: tSecs,
        message: `Conflicting section assignments across datasets (${details.join(' | ')}). Review before merging.`,
      });
    } else if (hasMissing) {
      const missingIn: string[] = [];
      if (stu && !stuSec) missingIn.push('Student Profile');
      if (desc.missing.has(ht)) missingIn.push('Descriptive');
      if (assign.missing.has(ht)) missingIn.push('Assignments');
      if (att.missing.has(ht)) missingIn.push('Attendance');
      issues.push({
        hallTicketNo: ht,
        fullName: stu?.fullName,
        issueType: 'missing',
        studentSection: stuSec,
        descriptiveSections: dSecs,
        assignmentSections: aSecs,
        attendanceSections: tSecs,
        message: `Section information is missing in ${missingIn.join(', ')}. Flagged for teacher review instead of guessing.`,
      });
    }
  }

  return issues;
}
