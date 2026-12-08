import type {
  AttendanceRecord,
  ClassAnalyticsSummary,
  ClassSubjectAverage,
  EvaluationWeights,
  MarkRecord,
  PerformanceCategory,
  StudentPerformanceEvaluation,
  StudentRecord,
  SubjectComparison,
} from '../../src/types/academic.ts';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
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
}): StudentPerformanceEvaluation {
  const { student, descriptiveRecords, assignmentRecords, attendanceRecords, weights } = params;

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
    effectiveWeights,
    configuredWeights: weights,
    subjects,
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

  const descPcts = evaluations
    .map((e) => e.descriptive.percentage)
    .filter((v): v is number => v !== null);
  const assignPcts = evaluations
    .map((e) => e.assignment.percentage)
    .filter((v): v is number => v !== null);
  const attPcts = evaluations
    .map((e) => e.attendance.percentage)
    .filter((v): v is number => v !== null);
  const overallScores = evaluations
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

  for (const ev of evaluations) {
    categoryBreakdown[ev.category]++;
    if (ev.attendance.percentage !== null && ev.attendance.percentage < 75) {
      lowAttendanceCount++;
    }
    if (ev.descriptive.percentage !== null && ev.descriptive.percentage < 60) {
      weakAcademicCount++;
    }
    if (ev.isIncomplete) incompleteCount++;
    if (ev.attendance.hasBracketedCells) bracketedAttendanceStudentCount++;
    if (ev.attendance.discrepancyFlag) discrepancyStudentCount++;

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

  return {
    totalStudents: evaluations.length,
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
    bracketedAttendanceStudentCount,
    discrepancyStudentCount,
    subjectAverages,
    commonWeakSubjects,
    filtersApplied,
  };
}
