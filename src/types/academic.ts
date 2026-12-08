export type UserRole = 'teacher' | 'student';

export type DatasetCategory = 'descriptive' | 'assignments' | 'attendance' | 'students';

export type PerformanceCategory =
  | 'Outstanding'
  | 'Excellent'
  | 'Good'
  | 'Satisfactory'
  | 'Needs Improvement'
  | 'Requires Attention'
  | 'Insufficient Data';

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  fullName: string;
  hallTicketNo?: string;
  department?: string;
}

export interface StudentRecord {
  id: string;
  studentId: string;
  hallTicketNo: string;
  fullName?: string;
  email?: string;
  programme: string;
  department: string;
  year: string;
  semester: string;
  section: string;
  academicBatch: string;
  source?: 'dataset' | 'master' | 'manual';
  createdAt: string;
  updatedAt: string;
}

export interface AcademicMetadata {
  programme: string;
  branch: string;
  year: string;
  semester: string;
  section: string;
  sectionMissing?: boolean;
  assessmentName: string;
  attendancePeriod?: string;
  rawHeaderText?: string;
  missingHallTicketIssues?: Array<{
    rowIndex: number;
    section?: string;
    sampleValues: string[];
  }>;
}

export interface MarkRecord {
  id: string;
  hallTicketNo: string;
  assessmentName: string;
  subjectCode: string;
  subjectName: string;
  marksObtained: number | null;
  maxMarks: number;
  percentage: number | null;
  status: 'present' | 'absent' | 'missing';
  rawValue: string;
  suppliedTotalObtained?: number | null;
  suppliedTotalMax?: number | null;
  suppliedPercentage?: number | null;
  programme: string;
  department: string;
  year: string;
  semester: string;
  section: string;
  uploadFileId: string;
  importedAt: string;
}

export interface AttendanceRecord {
  id: string;
  hallTicketNo: string;
  attendancePeriod: string;
  subjectCode: string;
  subjectName: string;
  classesAttended: number | null;
  bracketedValue: number | null;
  totalClasses: number | null;
  percentage: number | null;
  status: 'present' | 'missing';
  rawValue: string;
  hasBracketedValue: boolean;
  verificationFlagged: boolean;
  suppliedTotalAttended?: number | null;
  suppliedTotalClasses?: number | null;
  suppliedPercentage?: number | null;
  calculatedBaseAttended?: number | null;
  calculatedWithBracketAttended?: number | null;
  calculatedTotalClasses?: number | null;
  discrepancyFlag: boolean;
  discrepancyNote?: string;
  programme: string;
  department: string;
  year: string;
  semester: string;
  section: string;
  uploadFileId: string;
  importedAt: string;
}

export interface UploadedFileRecord {
  id: string;
  originalFileName: string;
  category: DatasetCategory;
  assessmentName: string;
  fileFormat: string;
  academicMetadata: AcademicMetadata;
  recordCount: number;
  matchedStudentCount: number;
  unmatchedStudentCount: number;
  flaggedCount: number;
  validationStatus: 'verified' | 'flagged';
  uploadedBy: string;
  uploadedAt: string;
  fileHash: string;
}

export interface EvaluationWeights {
  descriptive: number;
  assignment: number;
  attendance: number;
}

export interface AppSettings {
  weights: EvaluationWeights;
  collegeName: string;
  collegeLogoDataUrl?: string;
  departmentDefault: string;
  updatedAt: string;
}

export interface SubjectComparison {
  subjectCode: string;
  subjectName: string;
  descriptive?: {
    obtained: number | null;
    max: number;
    percentage: number | null;
    status: 'present' | 'absent' | 'missing';
    rawValue: string;
    assessmentName: string;
  };
  assignment?: {
    obtained: number | null;
    max: number;
    percentage: number | null;
    status: 'present' | 'absent' | 'missing';
    rawValue: string;
    assessmentName: string;
  };
  attendance?: {
    attended: number | null;
    bracketedValue: number | null;
    effectiveAttended?: number | null;
    total: number | null;
    percentage: number | null;
    status: 'present' | 'missing';
    rawValue: string;
    hasBracketedValue: boolean;
    verificationFlagged: boolean;
    period: string;
  };
  flags: string[];
  descriptorGap: number | null;
}

export interface SemesterEvaluation {
  semester: string;
  year?: string;
  descriptive: {
    available: boolean;
    obtained: number;
    max: number;
    percentage: number | null;
    assessments: string[];
    subjectCount: number;
    absentSubjects: string[];
  };
  assignment: {
    available: boolean;
    obtained: number;
    max: number;
    percentage: number | null;
    assessments: string[];
    subjectCount: number;
  };
  attendance: {
    available: boolean;
    baseAttended: number;
    withBracketAttended: number;
    totalClasses: number;
    percentage: number | null;
    periods: string[];
  };
  overallScore: number | null;
  category: PerformanceCategory;
  isIncomplete: boolean;
  missingComponents: string[];
  subjects: SubjectComparison[];
}

export type ValidationStatus = 'Valid' | 'Incomplete' | 'Flagged';

export interface StudentValidationIssue {
  code:
    | 'MARKS_EXCEED_MAX'
    | 'MARKS_NEGATIVE'
    | 'ATTENDANCE_EXCEEDS_TOTAL'
    | 'ATTENDANCE_DISCREPANCY'
    | 'MARKS_DISCREPANCY'
    | 'MISSING_HALL_TICKET'
    | 'SECTION_MISMATCH'
    | 'MISSING_SECTION'
    | 'CONFLICTING_RECORDS'
    | 'MISSING_DESCRIPTIVE'
    | 'MISSING_ASSIGNMENT'
    | 'MISSING_ATTENDANCE'
    | 'INVALID_CELL_FORMAT';
  severity: 'flagged' | 'incomplete';
  shortReason: string;
  explanation: string;
  datasetCategory: DatasetCategory | 'cross-dataset';
  datasetName?: string;
  uploadFileId?: string;
  subjectCode?: string;
  subjectName?: string;
  originalValue?: string;
}

export interface StudentPerformanceEvaluation {
  student: StudentRecord;
  descriptive: {
    available: boolean;
    obtained: number;
    max: number;
    percentage: number | null;
    suppliedPercentage: number | null;
    assessmentCount: number;
    assessments: string[];
    subjectCount: number;
    absentSubjects: string[];
  };
  assignment: {
    available: boolean;
    obtained: number;
    max: number;
    percentage: number | null;
    suppliedPercentage: number | null;
    assessmentCount: number;
    assessments: string[];
    subjectCount: number;
  };
  attendance: {
    available: boolean;
    baseAttended: number;
    additionalAttended?: number;
    effectiveAttended?: number;
    withBracketAttended: number;
    totalClasses: number;
    suppliedAttended: number | null;
    suppliedTotal: number | null;
    percentage: number | null;
    suppliedPercentage: number | null;
    hasBracketedCells: boolean;
    bracketedCellCount: number;
    discrepancyFlag: boolean;
    discrepancyNote?: string;
    periods: string[];
  };
  overallScore: number | null;
  category: PerformanceCategory;
  isIncomplete: boolean;
  missingComponents: string[];
  validationStatus?: ValidationStatus;
  validationIssues?: StudentValidationIssue[];
  effectiveWeights: EvaluationWeights;
  configuredWeights: EvaluationWeights;
  subjects: SubjectComparison[];
  semesterBreakdown?: SemesterEvaluation[];
  insights: {
    strongSubjects: string[];
    weakSubjects: string[];
    goodAssignmentSubjects: string[];
    poorAssignmentSubjects: string[];
    lowAttendanceSubjects: string[];
    practiceRequiredSubjects: string[];
    descriptiveVsAssignmentGaps: Array<{
      subject: string;
      descriptivePct: number;
      assignmentPct: number;
      gap: number;
    }>;
  };
}

export interface StudentAIReportContent {
  academicOverview: string;
  descriptiveAnalysis: string;
  assignmentAnalysis: string;
  attendanceAnalysis: string;
  subjectWiseEvaluation: Array<{
    subjectCode: string;
    subjectName: string;
    assessment: string;
  }>;
  strengths: string[];
  weaknesses: string[];
  possibleLearningGaps: string[];
  academicRiskIndicators: string[];
  personalizedRecommendations: string[];
  weeklyStudyPlan: Array<{
    day: string;
    focus: string;
    activities: string;
  }>;
  finalSummary: string;
  unavailableDataNotice?: string;
}

export interface ClassAIReportContent {
  executiveOverview: string;
  descriptiveSummary: string;
  assignmentSummary: string;
  attendanceSummary: string;
  commonWeakSubjects: Array<{
    subjectCode: string;
    subjectName: string;
    observation: string;
  }>;
  cohortStrengths: string[];
  interventionPriorities: string[];
  facultyRecommendations: string[];
  dataVerificationNotes: string[];
}

export interface ReportPerformanceTimings {
  dbFetchMs: number;
  calculationMs: number;
  geminiMs: number;
  pdfGenerationMs?: number;
  totalMs: number;
  cacheHit: boolean;
}

export interface PerformanceReportRecord {
  id: string;
  reportType: 'individual' | 'class';
  hallTicketNo?: string;
  scopeKey?: string;
  scopeLabel: string;
  generatedBy: string;
  generatedAt: string;
  weights: EvaluationWeights;
  isIncomplete: boolean;
  modelUsed: string;
  dataFingerprint?: string;
  generationTimeMs?: number;
  performanceTimings?: ReportPerformanceTimings;
  aiStatus?: 'complete' | 'pending' | 'unavailable';
  aiNotice?: string;
  usedCachedRecommendations?: boolean;
  metricsSnapshot: StudentPerformanceEvaluation | ClassAnalyticsSummary;
  aiContent: StudentAIReportContent | ClassAIReportContent;
}

export interface ClassSubjectAverage {
  subjectCode: string;
  subjectName: string;
  descriptiveAvg: number | null;
  descriptiveCount: number;
  assignmentAvg: number | null;
  assignmentCount: number;
  attendanceAvg: number | null;
  attendanceCount: number;
  bracketedCount: number;
}

export interface ClassAnalyticsSummary {
  totalStudents: number;
  averageDescriptive: number | null;
  averageAssignment: number | null;
  averageAttendance: number | null;
  averageOverall: number | null;
  categoryBreakdown: Record<PerformanceCategory, number>;
  outstandingCount: number;
  requiresAttentionCount: number;
  lowAttendanceCount: number;
  weakAcademicCount: number;
  incompleteCount: number;
  flaggedStudentCount?: number;
  validStudentCount?: number;
  bracketedAttendanceStudentCount: number;
  discrepancyStudentCount: number;
  subjectAverages: ClassSubjectAverage[];
  commonWeakSubjects: ClassSubjectAverage[];
  filtersApplied: {
    department?: string;
    year?: string;
    semester?: string;
    section?: string;
  };
}

export interface ParsedPreviewRow {
  rowIndex: number;
  hallTicketNo: string;
  section?: string;
  semester?: string;
  sectionMissing?: boolean;
  subjects: Record<
    string,
    {
      subjectCode: string;
      subjectName: string;
      rawValue: string;
      numericValue?: number | null;
      maxMarks?: number;
      classesAttended?: number | null;
      bracketedValue?: number | null;
      totalClasses?: number | null;
      percentage?: number | null;
      status: 'present' | 'absent' | 'missing';
      hasBracketedValue?: boolean;
      verificationFlagged?: boolean;
    }
  >;
  suppliedTotalRaw?: string;
  suppliedTotalObtained?: number | null;
  suppliedTotalMax?: number | null;
  suppliedPercentage?: number | null;
  calculatedObtained?: number | null;
  calculatedWithBracketObtained?: number | null;
  calculatedMax?: number | null;
  discrepancyFlag?: boolean;
  discrepancyNote?: string;
  matchedExistingStudent?: boolean;
}

export interface ColumnMappingSuggestion {
  sourceHeader: string;
  detectedRole: 'serial' | 'student_id' | 'section' | 'semester' | 'subject' | 'total' | 'percentage' | 'name' | 'email' | 'ignore';
  subjectCode?: string;
  subjectName?: string;
  maxMarks?: number;
  confidence: 'high' | 'medium' | 'low';
}

export interface ParsedDatasetPreview {
  previewId: string;
  fileName: string;
  fileFormat: string;
  fileHash: string;
  category: DatasetCategory;
  academicMetadata: AcademicMetadata;
  columns: ColumnMappingSuggestion[];
  rows: ParsedPreviewRow[];
  summary: {
    totalRows: number;
    validStudentRows: number;
    matchedStudents: number;
    newStudents: number;
    missingCells: number;
    absentCells: number;
    bracketedCells: number;
    discrepancyRows: number;
    missingSectionRows?: number;
    missingHallTicketRows?: number;
    exceedingLimitCells?: number;
    duplicateWarning?: string;
  };
  validationMessages: Array<{
    level: 'info' | 'warning' | 'error';
    message: string;
  }>;
}

export interface AvailableSectionInfo {
  sectionKey: string;
  label: string;
  studentCount: number;
  semesters: string[];
  departments: string[];
  years: string[];
  validCount?: number;
  incompleteCount?: number;
  flaggedCount?: number;
}

export interface SectionReviewIssue {
  hallTicketNo: string;
  fullName?: string;
  issueType: 'missing' | 'conflict';
  studentSection: string;
  descriptiveSections: string[];
  assignmentSections: string[];
  attendanceSections: string[];
  message: string;
}

export interface SectionSemesterSummary {
  semester: string;
  analytics: ClassAnalyticsSummary;
}

export interface SectionWiseReportData {
  sectionKey: string;
  label: string;
  analytics: ClassAnalyticsSummary;
  evaluations: StudentPerformanceEvaluation[];
  semesterSummaries: SectionSemesterSummary[];
  recommendations: ClassAIReportContent;
  cachedReportId?: string;
}

export interface SectionWiseOverviewResponse {
  availableSections: AvailableSectionInfo[];
  sectionIssues: SectionReviewIssue[];
  selectedSection: SectionWiseReportData | null;
  settings: AppSettings;
}
