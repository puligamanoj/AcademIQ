import mongoose, { Schema } from 'mongoose';

const UserSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['teacher', 'student'], required: true },
    fullName: { type: String, required: true, trim: true },
    hallTicketNo: { type: String, uppercase: true, trim: true, sparse: true, index: true },
    department: { type: String, trim: true },
  },
  { timestamps: true }
);

const StudentSchema = new Schema(
  {
    studentId: { type: String, required: true, unique: true, trim: true },
    hallTicketNo: { type: String, required: true, unique: true, uppercase: true, trim: true },
    fullName: { type: String, trim: true },
    email: { type: String, lowercase: true, trim: true },
    programme: { type: String, default: 'B.TECH', trim: true },
    department: { type: String, default: 'COMPUTER SCIENCE AND ENGINEERING', trim: true },
    year: { type: String, default: 'III', trim: true },
    semester: { type: String, default: 'I', trim: true },
    section: { type: String, default: 'III', trim: true },
    academicBatch: { type: String, default: '2024-2028', trim: true },
    source: { type: String, enum: ['dataset', 'master', 'manual'], default: 'dataset' },
  },
  { timestamps: true }
);
StudentSchema.index({ department: 1, year: 1, semester: 1, section: 1 });

const AcademicRecordSchema = new Schema(
  {
    hallTicketNo: { type: String, required: true, uppercase: true, trim: true, index: true },
    studentRef: { type: Schema.Types.ObjectId, ref: 'Student' },
    assessmentName: { type: String, required: true, trim: true },
    subjectCode: { type: String, required: true, uppercase: true, trim: true },
    subjectName: { type: String, required: true, trim: true },
    marksObtained: { type: Number, default: null },
    maxMarks: { type: Number, required: true },
    percentage: { type: Number, default: null },
    status: { type: String, enum: ['present', 'absent', 'missing'], required: true },
    rawValue: { type: String, required: true },
    suppliedTotalObtained: { type: Number, default: null },
    suppliedTotalMax: { type: Number, default: null },
    suppliedPercentage: { type: Number, default: null },
    programme: { type: String, default: 'B.TECH' },
    department: { type: String, default: 'COMPUTER SCIENCE AND ENGINEERING' },
    year: { type: String, default: 'III' },
    semester: { type: String, default: 'I' },
    section: { type: String, default: 'III' },
    uploadFileId: { type: String, required: true, index: true },
    importedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
AcademicRecordSchema.index(
  { hallTicketNo: 1, assessmentName: 1, subjectCode: 1 },
  { unique: true }
);

const AssignmentRecordSchema = new Schema(
  {
    hallTicketNo: { type: String, required: true, uppercase: true, trim: true, index: true },
    studentRef: { type: Schema.Types.ObjectId, ref: 'Student' },
    assessmentName: { type: String, required: true, trim: true },
    subjectCode: { type: String, required: true, uppercase: true, trim: true },
    subjectName: { type: String, required: true, trim: true },
    marksObtained: { type: Number, default: null },
    maxMarks: { type: Number, required: true },
    percentage: { type: Number, default: null },
    status: { type: String, enum: ['present', 'absent', 'missing'], required: true },
    rawValue: { type: String, required: true },
    suppliedTotalObtained: { type: Number, default: null },
    suppliedTotalMax: { type: Number, default: null },
    suppliedPercentage: { type: Number, default: null },
    programme: { type: String, default: 'B.TECH' },
    department: { type: String, default: 'COMPUTER SCIENCE AND ENGINEERING' },
    year: { type: String, default: 'III' },
    semester: { type: String, default: 'I' },
    section: { type: String, default: 'III' },
    uploadFileId: { type: String, required: true, index: true },
    importedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
AssignmentRecordSchema.index(
  { hallTicketNo: 1, assessmentName: 1, subjectCode: 1 },
  { unique: true }
);

const AttendanceRecordSchema = new Schema(
  {
    hallTicketNo: { type: String, required: true, uppercase: true, trim: true, index: true },
    studentRef: { type: Schema.Types.ObjectId, ref: 'Student' },
    attendancePeriod: { type: String, required: true, trim: true },
    subjectCode: { type: String, required: true, uppercase: true, trim: true },
    subjectName: { type: String, required: true, trim: true },
    classesAttended: { type: Number, default: null },
    bracketedValue: { type: Number, default: null },
    totalClasses: { type: Number, default: null },
    percentage: { type: Number, default: null },
    status: { type: String, enum: ['present', 'missing'], required: true },
    rawValue: { type: String, required: true },
    hasBracketedValue: { type: Boolean, default: false },
    verificationFlagged: { type: Boolean, default: false },
    suppliedTotalAttended: { type: Number, default: null },
    suppliedTotalClasses: { type: Number, default: null },
    suppliedPercentage: { type: Number, default: null },
    calculatedBaseAttended: { type: Number, default: null },
    calculatedWithBracketAttended: { type: Number, default: null },
    calculatedTotalClasses: { type: Number, default: null },
    discrepancyFlag: { type: Boolean, default: false },
    discrepancyNote: { type: String },
    programme: { type: String, default: 'B.TECH' },
    department: { type: String, default: 'COMPUTER SCIENCE AND ENGINEERING' },
    year: { type: String, default: 'III' },
    semester: { type: String, default: 'I' },
    section: { type: String, default: 'III' },
    uploadFileId: { type: String, required: true, index: true },
    importedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
AttendanceRecordSchema.index(
  { hallTicketNo: 1, attendancePeriod: 1, subjectCode: 1 },
  { unique: true }
);

const UploadedFileSchema = new Schema(
  {
    originalFileName: { type: String, required: true },
    category: {
      type: String,
      enum: ['descriptive', 'assignments', 'attendance', 'students'],
      required: true,
    },
    assessmentName: { type: String, required: true },
    fileFormat: { type: String, required: true },
    academicMetadata: { type: Schema.Types.Mixed, required: true },
    recordCount: { type: Number, required: true },
    matchedStudentCount: { type: Number, required: true },
    unmatchedStudentCount: { type: Number, required: true },
    flaggedCount: { type: Number, default: 0 },
    validationStatus: { type: String, enum: ['verified', 'flagged'], default: 'verified' },
    uploadedBy: { type: String, required: true },
    uploadedAt: { type: Date, default: Date.now, index: true },
    fileHash: { type: String, required: true, index: true },
  },
  { timestamps: true }
);
UploadedFileSchema.index({ uploadedAt: -1 });

const PerformanceReportSchema = new Schema(
  {
    reportType: { type: String, enum: ['individual', 'class'], required: true },
    hallTicketNo: { type: String, uppercase: true, trim: true, index: true },
    scopeKey: { type: String, trim: true, index: true },
    scopeLabel: { type: String, required: true },
    generatedBy: { type: String, required: true },
    generatedAt: { type: Date, default: Date.now },
    weights: { type: Schema.Types.Mixed, required: true },
    isIncomplete: { type: Boolean, default: false },
    modelUsed: { type: String, required: true },
    dataFingerprint: { type: String, index: true },
    generationTimeMs: { type: Number },
    performanceTimings: { type: Schema.Types.Mixed },
    aiStatus: { type: String, enum: ['complete', 'pending', 'unavailable'], default: 'complete' },
    aiNotice: { type: String },
    usedCachedRecommendations: { type: Boolean, default: false },
    metricsSnapshot: { type: Schema.Types.Mixed, required: true },
    aiContent: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);
PerformanceReportSchema.index({ reportType: 1, hallTicketNo: 1, generatedAt: -1 });
PerformanceReportSchema.index({ reportType: 1, hallTicketNo: 1, dataFingerprint: 1 });
PerformanceReportSchema.index({ reportType: 1, generatedAt: -1 });
PerformanceReportSchema.index({ reportType: 1, scopeKey: 1, dataFingerprint: 1, generatedAt: -1 });

const AppSettingsSchema = new Schema(
  {
    key: { type: String, default: 'default', unique: true },
    weights: {
      descriptive: { type: Number, default: 50 },
      assignment: { type: Number, default: 20 },
      attendance: { type: Number, default: 30 },
    },
    collegeName: { type: String, default: 'Department of Computer Science & Engineering' },
    collegeLogoDataUrl: { type: String },
    departmentDefault: { type: String, default: 'COMPUTER SCIENCE AND ENGINEERING' },
  },
  { timestamps: true }
);

export const UserModel = mongoose.models.User || mongoose.model('User', UserSchema);
export const StudentModel = mongoose.models.Student || mongoose.model('Student', StudentSchema);
export const AcademicRecordModel =
  mongoose.models.AcademicRecord || mongoose.model('AcademicRecord', AcademicRecordSchema);
export const AssignmentRecordModel =
  mongoose.models.AssignmentRecord || mongoose.model('AssignmentRecord', AssignmentRecordSchema);
export const AttendanceRecordModel =
  mongoose.models.AttendanceRecord || mongoose.model('AttendanceRecord', AttendanceRecordSchema);
export const UploadedFileModel =
  mongoose.models.UploadedFile || mongoose.model('UploadedFile', UploadedFileSchema);
export const PerformanceReportModel =
  mongoose.models.PerformanceReport ||
  mongoose.model('PerformanceReport', PerformanceReportSchema);
export const AppSettingsModel =
  mongoose.models.AppSettings || mongoose.model('AppSettings', AppSettingsSchema);
