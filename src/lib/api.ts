import type {
  AcademicMetadata,
  AppSettings,
  AuthUser,
  ClassAnalyticsSummary,
  ColumnMappingSuggestion,
  DatasetCategory,
  EvaluationWeights,
  ParsedDatasetPreview,
  PerformanceReportRecord,
  ReportPerformanceTimings,
  SectionWiseOverviewResponse,
  SectionWiseReportData,
  StudentPerformanceEvaluation,
  StudentRecord,
  UploadedFileRecord,
} from '../types/academic.ts';

const RAW_API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

function buildApiUrl(path: string): string {
  if (!RAW_API_BASE_URL || /^https?:\/\//i.test(path)) {
    return path;
  }
  if (path === RAW_API_BASE_URL || path.startsWith(`${RAW_API_BASE_URL}/`)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${RAW_API_BASE_URL}${normalizedPath}`;
}

// Keep Bearer JWT exclusively in JS memory (never persisted to localStorage or sessionStorage)
let inMemoryToken: string | null = null;
const inFlightGets = new Map<string, Promise<unknown>>();
const readCache = new Map<string, { data: unknown; expiresAt: number }>();
const DEFAULT_READ_CACHE_TTL_MS = 30_000;

export function clearApiReadCache(): void {
  readCache.clear();
  inFlightGets.clear();
}

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
  clearApiReadCache();
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(buildApiUrl(path), { ...options, headers });
  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

function cachedGet<T>(path: string, ttlMs = DEFAULT_READ_CACHE_TTL_MS): Promise<T> {
  const cacheKey = `${inMemoryToken ? 'auth' : 'anon'}:${path}`;
  const cached = readCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(cached.data as T);
  }
  const existingFlight = inFlightGets.get(cacheKey);
  if (existingFlight) {
    return existingFlight as Promise<T>;
  }
  const promise = apiRequest<T>(path)
    .then((res) => {
      if (ttlMs > 0) {
        readCache.set(cacheKey, { data: res, expiresAt: Date.now() + ttlMs });
      }
      return res;
    })
    .finally(() => {
      inFlightGets.delete(cacheKey);
    });
  inFlightGets.set(cacheKey, promise);
  return promise;
}

export interface BootstrapStatus {
  hasTeacher: boolean;
  requiresInviteCodeForNewTeacher: boolean;
  studentCount: number;
  uploadedFileCount: number;
  initialBundleAvailable: {
    descriptive: boolean;
    assignments: boolean;
    attendance: boolean;
  };
  collegeName: string;
  dbMode: 'mongodb' | 'local';
}

export const api = {
  getBootstrapStatus: () => apiRequest<BootstrapStatus>('/api/auth/bootstrap-status'),

  registerTeacher: (payload: {
    fullName: string;
    email: string;
    password: string;
    department?: string;
    inviteCode?: string;
  }) =>
    apiRequest<{ user: AuthUser; token: string }>('/api/auth/register-teacher', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  registerStudent: (payload: {
    hallTicketNo: string;
    email: string;
    password: string;
    fullName?: string;
  }) =>
    apiRequest<{ user: AuthUser; token: string }>('/api/auth/register-student', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { identifier: string; password: string }) =>
    apiRequest<{ user: AuthUser; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  me: () => apiRequest<{ user: AuthUser }>('/api/auth/me'),

  getSettings: () => cachedGet<AppSettings>('/api/settings'),

  updateSettings: async (payload: {
    weights?: EvaluationWeights;
    collegeName?: string;
    collegeLogoDataUrl?: string;
  }) => {
    const res = await apiRequest<AppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    clearApiReadCache();
    return res;
  },

  previewInitialBundle: () =>
    apiRequest<{
      previews: {
        descriptive: ParsedDatasetPreview;
        assignments: ParsedDatasetPreview;
        attendance: ParsedDatasetPreview;
      };
      crossMatchSummary: {
        totalUniqueStudents: number;
        matchedAcrossAllThree: number;
        unmatchedCount: number;
        unmatchedDetails: Array<{ hallTicketNo: string; presentIn: string[] }>;
      };
    }>('/api/imports/initial-bundle/preview', { method: 'POST' }),

  confirmInitialBundle: async (previewIds: string[], allowOverwrite = false) => {
    const res = await apiRequest<{
      success: boolean;
      totalStudents: number;
      results: Array<{
        category: DatasetCategory;
        fileName: string;
        recordsInserted: number;
        recordsSkipped: number;
        studentsCreated: number;
        studentsMatched: number;
      }>;
    }>('/api/imports/initial-bundle/confirm', {
      method: 'POST',
      body: JSON.stringify({ previewIds, allowOverwrite }),
    });
    clearApiReadCache();
    return res;
  },

  uploadPreview: (file: File, category: DatasetCategory) => {
    const form = new FormData();
    form.append('file', file);
    form.append('category', category);
    return apiRequest<{ preview: ParsedDatasetPreview }>('/api/imports/upload-preview', {
      method: 'POST',
      body: form,
    });
  },

  remapPreview: (payload: {
    previewId: string;
    category: DatasetCategory;
    columns: ColumnMappingSuggestion[];
    academicMetadata: Partial<AcademicMetadata>;
  }) =>
    apiRequest<{ preview: ParsedDatasetPreview }>('/api/imports/remap-preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  confirmImport: async (previewId: string, allowOverwrite = false) => {
    const res = await apiRequest<{
      success: boolean;
      uploadedFileId: string;
      studentsCreated: number;
      studentsMatched: number;
      recordsInserted: number;
      recordsSkipped: number;
      sectionConflictsCount?: number;
      missingSectionCount?: number;
    }>('/api/imports/confirm', {
      method: 'POST',
      body: JSON.stringify({ previewId, allowOverwrite }),
    });
    clearApiReadCache();
    return res;
  },

  getUploadHistory: () => apiRequest<{ files: UploadedFileRecord[] }>('/api/imports/history'),

  deleteUploadedDataset: async (id: string) => {
    const res = await apiRequest<{
      success: boolean;
      deletedFile: UploadedFileRecord;
      deletedRecordsCount: number;
      remainingTotalStudents?: number;
    }>(`/api/imports/history/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    clearApiReadCache();
    return res;
  },

  listStudents: () => apiRequest<{ students: StudentRecord[] }>('/api/students', { cache: 'no-store' }),

  createOrUpdateStudent: async (payload: Partial<StudentRecord> & { hallTicketNo: string }) => {
    const res = await apiRequest<{ student: StudentRecord; created: boolean }>('/api/students', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    clearApiReadCache();
    return res;
  },

  updateStudent: async (hallTicketNo: string, payload: Partial<StudentRecord>) => {
    const res = await apiRequest<{ student: StudentRecord }>(
      `/api/students/${encodeURIComponent(hallTicketNo)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
    clearApiReadCache();
    return res;
  },

  deleteStudent: async (hallTicketNo: string) => {
    const res = await apiRequest<{ success: boolean }>(
      `/api/students/${encodeURIComponent(hallTicketNo)}`,
      {
        method: 'DELETE',
      }
    );
    clearApiReadCache();
    return res;
  },

  importStudentMaster: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await apiRequest<{
      success: boolean;
      totalProcessed: number;
      created: number;
      updated: number;
    }>('/api/students/import-master', {
      method: 'POST',
      body: form,
    });
    clearApiReadCache();
    return res;
  },

  getPerformanceOverview: (filters?: {
    department?: string;
    year?: string;
    semester?: string;
    section?: string;
    subjectCode?: string;
    compact?: boolean;
    summaryOnly?: boolean;
    bypassCache?: boolean;
  }) => {
    const params = new URLSearchParams();
    if (filters?.department) params.set('department', filters.department);
    if (filters?.year) params.set('year', filters.year);
    if (filters?.semester) params.set('semester', filters.semester);
    if (filters?.section) params.set('section', filters.section);
    if (filters?.subjectCode) params.set('subjectCode', filters.subjectCode);
    if (filters?.compact) params.set('compact', '1');
    if (filters?.summaryOnly) params.set('summaryOnly', '1');
    const qs = params.toString() ? `?${params.toString()}` : '';
    const url = `/api/performance/overview${qs}`;
    type OverviewRes = {
      evaluations: StudentPerformanceEvaluation[];
      analytics: ClassAnalyticsSummary;
      settings: AppSettings;
      filterOptions: {
        departments: string[];
        years: string[];
        semesters: string[];
        sections: string[];
        subjects: Array<{ subjectCode: string; subjectName: string }>;
      };
    };
    return filters?.bypassCache ? apiRequest<OverviewRes>(url) : cachedGet<OverviewRes>(url);
  },

  getClassAnalytics: (filters?: {
    department?: string;
    year?: string;
    semester?: string;
    section?: string;
    bypassCache?: boolean;
  }) => {
    const params = new URLSearchParams();
    if (filters?.department) params.set('department', filters.department);
    if (filters?.year) params.set('year', filters.year);
    if (filters?.semester) params.set('semester', filters.semester);
    if (filters?.section) params.set('section', filters.section);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const url = `/api/performance/class-analytics${qs}`;
    type ClassAnalyticsRes = {
      analytics: ClassAnalyticsSummary;
      evaluations?: StudentPerformanceEvaluation[];
      settings: AppSettings;
      filterOptions: {
        departments: string[];
        years: string[];
        semesters: string[];
        sections: string[];
        subjects: Array<{ subjectCode: string; subjectName: string }>;
      };
    };
    return filters?.bypassCache
      ? apiRequest<ClassAnalyticsRes>(url)
      : cachedGet<ClassAnalyticsRes>(url);
  },

  getStudentPerformance: (hallTicketNo: string) =>
    apiRequest<{
      evaluation: StudentPerformanceEvaluation;
      rawRecords: {
        descriptive: unknown[];
        assignments: unknown[];
        attendance: unknown[];
      };
      reports: PerformanceReportRecord[];
      settings: AppSettings;
    }>(`/api/performance/student/${encodeURIComponent(hallTicketNo)}`),

  generateMyReport: async (forceRegenerate = false) => {
    const res = await apiRequest<{
      report: PerformanceReportRecord;
      cached: boolean;
      generationTimeMs: number;
      performanceTimings?: ReportPerformanceTimings;
    }>('/api/reports/generate/my', {
      method: 'POST',
      body: JSON.stringify({ forceRegenerate }),
    });
    clearApiReadCache();
    return res;
  },

  generateStudentReport: async (hallTicketNo: string, forceRegenerate = false) => {
    const res = await apiRequest<{
      report: PerformanceReportRecord;
      cached: boolean;
      generationTimeMs: number;
      performanceTimings?: ReportPerformanceTimings;
    }>(`/api/reports/generate/student/${encodeURIComponent(hallTicketNo)}`, {
      method: 'POST',
      body: JSON.stringify({ forceRegenerate }),
    });
    clearApiReadCache();
    return res;
  },

  generateClassReport: async (filters?: {
    department?: string;
    year?: string;
    semester?: string;
    section?: string;
    forceRegenerate?: boolean;
  }) => {
    const res = await apiRequest<{
      report: PerformanceReportRecord;
      cached?: boolean;
      generationTimeMs?: number;
      performanceTimings?: ReportPerformanceTimings;
    }>('/api/reports/generate/class', {
      method: 'POST',
      body: JSON.stringify(filters || {}),
    });
    clearApiReadCache();
    return res;
  },

  generateBatchReports: async (hallTicketNos: string[], forceRegenerate = false) => {
    const res = await apiRequest<{
      generated: string[];
      failed: Array<{ hallTicketNo: string; error: string }>;
      totalRequested: number;
    }>('/api/reports/generate/batch', {
      method: 'POST',
      body: JSON.stringify({ hallTicketNos, forceRegenerate }),
    });
    clearApiReadCache();
    return res;
  },

  listReports: (
    filterOrHt?:
      | string
      | { hallTicketNo?: string; reportType?: 'individual' | 'class'; limit?: number }
  ) => {
    const params = new URLSearchParams();
    if (typeof filterOrHt === 'string') {
      if (filterOrHt) params.set('hallTicketNo', filterOrHt);
    } else if (filterOrHt) {
      if (filterOrHt.hallTicketNo) params.set('hallTicketNo', filterOrHt.hallTicketNo);
      if (filterOrHt.reportType) params.set('reportType', filterOrHt.reportType);
      if (filterOrHt.limit) params.set('limit', String(filterOrHt.limit));
    }
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiRequest<{ reports: PerformanceReportRecord[] }>(`/api/reports${qs}`);
  },

  getReport: (id: string) =>
    apiRequest<{ report: PerformanceReportRecord }>(`/api/reports/${encodeURIComponent(id)}`),

  downloadReportPayload: (id: string) =>
    apiRequest<{ report: PerformanceReportRecord; settings: AppSettings }>(
      `/api/reports/${encodeURIComponent(id)}/download`
    ),

  downloadStudentReportPdfFile: async (id: string) => {
    const startedAt = performance.now();
    const headers = new Headers();
    if (inMemoryToken) {
      headers.set('Authorization', `Bearer ${inMemoryToken}`);
    }

    const res = await fetch(buildApiUrl(`/api/reports/${encodeURIComponent(id)}/pdf`), {
      method: 'GET',
      headers,
    });

    if (!res.ok) {
      let errMsg = `PDF download failed with status ${res.status}`;
      try {
        const text = await res.text();
        if (text) {
          const parsed = JSON.parse(text) as { error?: string };
          if (parsed.error) errMsg = parsed.error;
        }
      } catch {
        // Ignore parse failure and keep HTTP status message
      }
      throw new Error(errMsg);
    }

    const blob = await res.blob();
    const clientResponseMs = Math.round(performance.now() - startedAt);
    const disposition = res.headers.get('Content-Disposition') || '';
    const filenameMatch = disposition.match(/filename="([^"]+)"/i);
    const fileName = filenameMatch?.[1] || `Performance_Report_${id}.pdf`;

    return {
      blob,
      fileName,
      cacheHit: res.headers.get('X-PDF-Cache') === 'HIT',
      prepTimeMs: Number(res.headers.get('X-PDF-Prep-Ms') || 0),
      serverTotalMs: Number(res.headers.get('X-Total-Response-Ms') || 0),
      clientResponseMs,
    };
  },

  getSectionWiseOverview: (section?: string, semester?: string, bypassCache = false) => {
    const params = new URLSearchParams();
    if (section) params.set('section', section);
    if (semester) params.set('semester', semester);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const url = `/api/reports/sections/overview${qs}`;
    return bypassCache
      ? apiRequest<SectionWiseOverviewResponse>(url)
      : cachedGet<SectionWiseOverviewResponse>(url);
  },

  generateSectionConsolidatedReport: async (payload: {
    section: string;
    semester?: string;
    forceRegenerate?: boolean;
  }) => {
    const res = await apiRequest<{
      report: PerformanceReportRecord;
      selectedSection: SectionWiseReportData;
      cached: boolean;
      generationTimeMs: number;
    }>('/api/reports/sections/consolidated', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    clearApiReadCache();
    return res;
  },

  downloadSectionConsolidatedPdf: async (section: string, semester?: string) => {
    const params = new URLSearchParams({ section });
    if (semester) params.set('semester', semester);
    const headers = new Headers();
    if (inMemoryToken) {
      headers.set('Authorization', `Bearer ${inMemoryToken}`);
    }
    const res = await fetch(buildApiUrl(`/api/reports/sections/pdf?${params.toString()}`), {
      method: 'GET',
      headers,
    });
    if (!res.ok) {
      let errMsg = `Section PDF download failed with status ${res.status}`;
      try {
        const text = await res.text();
        if (text) {
          const parsed = JSON.parse(text) as { error?: string };
          if (parsed.error) errMsg = parsed.error;
        }
      } catch {
        // Keep HTTP error
      }
      throw new Error(errMsg);
    }
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/i);
    const fileName = match?.[1] || `Section_${section}_Consolidated_Report.pdf`;
    return { blob, fileName };
  },
};

export function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

