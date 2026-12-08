import crypto from 'crypto';
import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';
import type {
  ClassAIReportContent,
  ClassAnalyticsSummary,
  EvaluationWeights,
  StudentAIReportContent,
  StudentPerformanceEvaluation,
} from '../../src/types/academic.ts';

// Models verified against live ai.models.list() and generateContent() for this API key.
// Primary uses the fastest verified healthy Flash-Lite model with minimal thinking latency,
// with automatic retry and immediate failover across healthy fallback models.
export const GEMINI_PRIMARY_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_FALLBACK_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
] as const;
export const GEMINI_MODEL = GEMINI_PRIMARY_MODEL;
export const GEMINI_MODEL_CHAIN: readonly string[] = [
  GEMINI_PRIMARY_MODEL,
  ...GEMINI_FALLBACK_MODELS,
];

const MAX_RETRY_ATTEMPTS = 2;
const BASE_BACKOFF_MS = 600;
const MODEL_COOLDOWN_MS = 10 * 60 * 1000; // 10-minute cooldown after 429 quota or sustained 503s

function getThinkingLevelForModel(model: string): ThinkingLevel {
  // gemini-4-* does NOT support ThinkingLevel.MINIMAL (only LOW / MEDIUM / HIGH)
  if (model.startsWith('gemini-4')) {
    return ThinkingLevel.LOW;
  }
  return ThinkingLevel.MINIMAL;
}

/**
 * Deterministic SHA-256 fingerprint of a student's verified academic evaluation + weights.
 * Used exclusively to avoid redundant Gemini calls when underlying marks, attendance,
 * student details, and configured weights have NOT changed.
 */
export function computeEvaluationFingerprint(evaluation: StudentPerformanceEvaluation): string {
  const canonical = {
    v: 2,
    student: {
      ht: evaluation.student.hallTicketNo,
      name: evaluation.student.fullName ?? null,
      prog: evaluation.student.programme,
      dept: evaluation.student.department,
      yr: evaluation.student.year,
      sem: evaluation.student.semester,
      sec: evaluation.student.section,
    },
    weights: evaluation.configuredWeights,
    overall: evaluation.overallScore,
    cat: evaluation.category,
    incomplete: evaluation.isIncomplete,
    missing: evaluation.missingComponents,
    desc: {
      avail: evaluation.descriptive.available,
      obt: evaluation.descriptive.obtained,
      max: evaluation.descriptive.max,
      pct: evaluation.descriptive.percentage,
      assessments: evaluation.descriptive.assessments,
      absent: evaluation.descriptive.absentSubjects,
    },
    asgn: {
      avail: evaluation.assignment.available,
      obt: evaluation.assignment.obtained,
      max: evaluation.assignment.max,
      pct: evaluation.assignment.percentage,
      assessments: evaluation.assignment.assessments,
    },
    att: {
      avail: evaluation.attendance.available,
      base: evaluation.attendance.baseAttended,
      eff: evaluation.attendance.withBracketAttended,
      tot: evaluation.attendance.totalClasses,
      pct: evaluation.attendance.percentage,
      periods: evaluation.attendance.periods,
    },
    subjects: evaluation.subjects.map((s) => ({
      code: s.subjectCode,
      name: s.subjectName,
      d: s.descriptive
        ? [s.descriptive.obtained, s.descriptive.max, s.descriptive.status, s.descriptive.assessmentName]
        : null,
      a: s.assignment
        ? [s.assignment.obtained, s.assignment.max, s.assignment.status, s.assignment.assessmentName]
        : null,
      t: s.attendance
        ? [
            s.attendance.attended,
            s.attendance.bracketedValue,
            s.attendance.total,
            s.attendance.percentage,
            s.attendance.period,
          ]
        : null,
    })),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

// Tracks models experiencing sustained 503 spikes so subsequent requests route straight to healthy models
const modelCooldownUntil = new Map<string, number>();

function getOrderedModelChain(baseModels: readonly string[]): string[] {
  const now = Date.now();
  const healthy: string[] = [];
  const coolingDown: string[] = [];
  for (const model of baseModels) {
    const until = modelCooldownUntil.get(model);
    if (until && until > now) {
      coolingDown.push(model);
    } else {
      if (until) modelCooldownUntil.delete(model);
      healthy.push(model);
    }
  }
  return [...healthy, ...coolingDown];
}

export type GeminiErrorCode =
  | 'SERVICE_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'AUTH_ERROR'
  | 'MODEL_UNAVAILABLE'
  | 'CONFIG_ERROR'
  | 'GENERATION_ERROR';

export class GeminiServiceError extends Error {
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly code: GeminiErrorCode;
  readonly attemptedModels: string[];

  constructor(params: {
    message: string;
    httpStatus: number;
    retryable: boolean;
    code: GeminiErrorCode;
    attemptedModels?: string[];
  }) {
    super(params.message);
    this.name = 'GeminiServiceError';
    this.httpStatus = params.httpStatus;
    this.retryable = params.retryable;
    this.code = params.code;
    this.attemptedModels = params.attemptedModels ?? [];
  }
}

export interface GeminiGenerationResult<T> {
  content: T;
  modelUsed: string;
  attemptsUsed: number;
  usedFallback: boolean;
  generationTimeMs: number;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiServiceError({
      message:
        'GEMINI_API_KEY is not configured. Please check your API key in the Settings > Secrets panel.',
      httpStatus: 500,
      retryable: false,
      code: 'CONFIG_ERROR',
    });
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Redact any API keys or bearer tokens before writing backend diagnostic logs
function sanitizeForLog(raw: string): string {
  let clean = raw;
  const liveKey = process.env.GEMINI_API_KEY?.trim();
  if (liveKey && liveKey.length >= 8) {
    clean = clean.split(liveKey).join('[REDACTED_API_KEY]');
  }
  clean = clean
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]');
  return clean;
}

interface ParsedApiError {
  status?: number;
  apiStatus?: string;
  message: string;
  isUnavailable: boolean;
  isRateLimited: boolean;
  isModelNotFound: boolean;
  isAuthError: boolean;
  isNetworkTransient: boolean;
}

function parseGeminiError(err: unknown): ParsedApiError {
  const rawMsg = err instanceof Error ? err.message : String(err);
  let status: number | undefined;
  let apiStatus: string | undefined;
  let message = rawMsg;

  if (typeof err === 'object' && err !== null) {
    const obj = err as Record<string, unknown>;
    if (typeof obj.status === 'number') status = obj.status;
    else if (typeof obj.statusCode === 'number') status = obj.statusCode;
    else if (typeof obj.code === 'number') status = obj.code;
  }

  // @google/genai often embeds JSON error payload inside Error.message
  const jsonStart = rawMsg.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(rawMsg.slice(jsonStart)) as {
        error?: { code?: number; status?: string; message?: string };
      };
      if (parsed?.error) {
        if (typeof parsed.error.code === 'number') status = status ?? parsed.error.code;
        if (typeof parsed.error.status === 'string') apiStatus = parsed.error.status;
        if (typeof parsed.error.message === 'string') message = parsed.error.message;
      }
    } catch {
      // Keep rawMsg if not valid JSON
    }
  }

  const combined = `${status ?? ''} ${apiStatus ?? ''} ${message}`;
  const isUnavailable =
    status === 503 ||
    apiStatus === 'UNAVAILABLE' ||
    /\b503\b|UNAVAILABLE|high demand|overloaded|temporarily unavailable/i.test(combined);
  const isRateLimited =
    status === 429 ||
    apiStatus === 'RESOURCE_EXHAUSTED' ||
    /\b429\b|RESOURCE_EXHAUSTED|rate limit|quota/i.test(combined);
  const isModelNotFound =
    status === 404 ||
    apiStatus === 'NOT_FOUND' ||
    /\b404\b|NOT_FOUND|no longer available|model .* not found/i.test(combined);
  const isAuthError =
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|PERMISSION_DENIED|invalid api key/i.test(combined);
  const isNetworkTransient =
    status === 502 ||
    status === 504 ||
    /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up/i.test(combined);

  return {
    status,
    apiStatus,
    message: sanitizeForLog(message),
    isUnavailable,
    isRateLimited,
    isModelNotFound,
    isAuthError,
    isNetworkTransient,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateStructuredJsonWithFallback<T>(params: {
  operation: 'student_report' | 'class_report';
  contextId: string;
  contents: string;
  systemInstruction: string;
  responseSchema: Schema;
  models?: readonly string[];
}): Promise<GeminiGenerationResult<T>> {
  const ai = getGeminiClient();
  const baseModels = params.models && params.models.length > 0 ? params.models : GEMINI_MODEL_CHAIN;
  const modelChain = getOrderedModelChain(baseModels);
  const attemptedModels: string[] = [];
  let totalAttempts = 0;
  let lastParsedError: ParsedApiError | null = null;

  const startedAt = Date.now();

  for (let mIdx = 0; mIdx < modelChain.length; mIdx++) {
    const model = modelChain[mIdx];
    attemptedModels.push(model);

    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
      totalAttempts++;
      try {
        const response = await ai.models.generateContent({
          model,
          contents: params.contents,
          config: {
            systemInstruction: params.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema,
            temperature: 0.2,
            thinkingConfig: {
              thinkingLevel: getThinkingLevelForModel(model),
            },
          },
        });

        const text = (response.text ?? '').trim();
        if (!text) {
          throw new Error(`Empty response returned from Gemini model ${model}.`);
        }

        const parsed = JSON.parse(text) as T;
        modelCooldownUntil.delete(model);
        const generationTimeMs = Date.now() - startedAt;

        if (mIdx > 0 || attempt > 1) {
          console.info(
            `[Gemini] ${params.operation} succeeded for "${params.contextId}" using model=${model} on attempt=${attempt}/${MAX_RETRY_ATTEMPTS} in ${generationTimeMs}ms (fallback=${mIdx > 0})`
          );
        }

        return {
          content: parsed,
          modelUsed: model,
          attemptsUsed: totalAttempts,
          usedFallback: mIdx > 0,
          generationTimeMs,
        };
      } catch (err) {
        const info = parseGeminiError(err);
        lastParsedError = info;

        const hasMoreModels = mIdx < modelChain.length - 1;
        const isTransient = info.isUnavailable || info.isRateLimited || info.isNetworkTransient;
        const willRetryOrFallback =
          !info.isAuthError &&
          ((isTransient && attempt < MAX_RETRY_ATTEMPTS) || hasMoreModels);

        const logPayload = JSON.stringify({
          service: 'gemini',
          timestamp: new Date().toISOString(),
          operation: params.operation,
          contextId: params.contextId,
          model,
          attempt,
          maxAttempts: MAX_RETRY_ATTEMPTS,
          httpStatus: info.status ?? null,
          apiStatus: info.apiStatus ?? null,
          retryable: isTransient,
          recovering: willRetryOrFallback,
          message: info.message,
        });

        // Log recoverable retries to stdout diagnostics; log unrecoverable failures to stderr
        if (willRetryOrFallback) {
          console.log(`[Gemini:Retry] ${logPayload}`);
        } else {
          console.error(`[Gemini:Error] ${logPayload}`);
        }

        // Authentication / permission issues cannot be solved by retries or model fallback
        if (info.isAuthError) {
          throw new GeminiServiceError({
            message:
              'Gemini API authentication failed. Please check your GEMINI_API_KEY in the Settings > Secrets panel.',
            httpStatus: info.status === 401 ? 401 : 403,
            retryable: false,
            code: 'AUTH_ERROR',
            attemptedModels,
          });
        }

        // Unsupported / 404 model: skip remaining retries on this model and try fallback immediately
        if (info.isModelNotFound) {
          modelCooldownUntil.set(model, Date.now() + MODEL_COOLDOWN_MS);
          console.log(
            `[Gemini] Model ${model} returned 404 NOT_FOUND for "${params.contextId}". Trying next fallback model if available.`
          );
          break;
        }

        // 429 Quota / Rate Limit: immediately cool down and fail over to another model without sleeping
        if (info.isRateLimited) {
          modelCooldownUntil.set(model, Date.now() + MODEL_COOLDOWN_MS);
          if (hasMoreModels) {
            console.log(
              `[Gemini] Model ${model} rate-limited/quota-exhausted (429) for "${params.contextId}". Switching immediately to fallback model=${modelChain[mIdx + 1]}.`
            );
            break;
          }
        }

        if (isTransient && attempt < MAX_RETRY_ATTEMPTS) {
          const jitterMs = Math.floor(Math.random() * 150);
          const delayMs = BASE_BACKOFF_MS * Math.pow(2, attempt - 1) + jitterMs;
          console.log(
            `[Gemini] Transient error (${info.status ?? 'network'}) on model=${model} for "${params.contextId}". Retrying attempt ${attempt + 1}/${MAX_RETRY_ATTEMPTS} in ${delayMs}ms...`
          );
          await sleep(delayMs);
          continue;
        }

        // Exhausted retries on an unavailable model -> place on cooldown so subsequent requests skip it
        if (info.isUnavailable) {
          modelCooldownUntil.set(model, Date.now() + MODEL_COOLDOWN_MS);
        }

        if (hasMoreModels) {
          console.log(
            `[Gemini] Exhausted model=${model} for "${params.contextId}" after ${attempt} attempt(s). Switching to fallback model=${modelChain[mIdx + 1]}.`
          );
        }
        break;
      }
    }
  }

  // All primary and fallback models failed — return a clear, honest, friendly error without masking 503/429
  if (lastParsedError?.isUnavailable) {
    throw new GeminiServiceError({
      message:
        'Gemini AI models are currently experiencing a temporary spike in demand (HTTP 503). Your student data and previously generated reports are safe — please click Retry in a moment.',
      httpStatus: 503,
      retryable: true,
      code: 'SERVICE_UNAVAILABLE',
      attemptedModels,
    });
  }

  if (lastParsedError?.isRateLimited) {
    throw new GeminiServiceError({
      message:
        'Gemini AI reached a temporary rate limit (HTTP 429). Your student data and existing reports are safe — please wait a few seconds and click Retry.',
      httpStatus: 429,
      retryable: true,
      code: 'RATE_LIMITED',
      attemptedModels,
    });
  }

  if (lastParsedError?.isModelNotFound) {
    throw new GeminiServiceError({
      message:
        'Configured Gemini models were unavailable for this API key (HTTP 404). Please retry or verify your Gemini API configuration in Settings > Secrets.',
      httpStatus: 503,
      retryable: true,
      code: 'MODEL_UNAVAILABLE',
      attemptedModels,
    });
  }

  throw new GeminiServiceError({
    message:
      'AI report generation could not be completed due to a temporary service issue. Your student performance scores and saved reports are unaffected — please click Retry.',
    httpStatus: 502,
    retryable: true,
    code: 'GENERATION_ERROR',
    attemptedModels,
  });
}

const STUDENT_REPORT_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    academicOverview: { type: Type.STRING, description: '1 concise sentence (max 25 words).' },
    descriptiveAnalysis: { type: Type.STRING, description: '1 concise sentence (max 22 words).' },
    assignmentAnalysis: { type: Type.STRING, description: '1 concise sentence (max 20 words).' },
    attendanceAnalysis: { type: Type.STRING, description: '1 concise sentence (max 22 words).' },
    subjectWiseEvaluation: {
      type: Type.ARRAY,
      description: 'Max 5 key subjects (exam subjects + any subject with attendance <75%).',
      items: {
        type: Type.OBJECT,
        properties: {
          subjectCode: { type: Type.STRING },
          subjectName: { type: Type.STRING },
          assessment: { type: Type.STRING, description: 'Max 12 words.' },
        },
        required: ['subjectCode', 'subjectName', 'assessment'],
      },
    },
    strengths: { type: Type.ARRAY, items: { type: Type.STRING }, description: '2-3 short items (max 10 words each).' },
    weaknesses: { type: Type.ARRAY, items: { type: Type.STRING }, description: '1-3 short items (max 10 words each).' },
    possibleLearningGaps: { type: Type.ARRAY, items: { type: Type.STRING }, description: '1-3 short items (max 12 words each).' },
    academicRiskIndicators: { type: Type.ARRAY, items: { type: Type.STRING }, description: '1-2 short items (max 10 words each).' },
    personalizedRecommendations: { type: Type.ARRAY, items: { type: Type.STRING }, description: '3 actionable items (max 12 words each).' },
    weeklyStudyPlan: {
      type: Type.ARRAY,
      description: '5 entries (Mon-Fri) or 6 entries (Mon-Sat).',
      items: {
        type: Type.OBJECT,
        properties: {
          day: { type: Type.STRING },
          focus: { type: Type.STRING, description: 'Short subject/topic (max 4 words).' },
          activities: { type: Type.STRING, description: '1 brief action (max 10 words).' },
        },
        required: ['day', 'focus', 'activities'],
      },
    },
    finalSummary: { type: Type.STRING, description: '1 concise sentence (max 22 words).' },
    unavailableDataNotice: { type: Type.STRING, description: 'Empty string unless missing component or Absent(A).' },
  },
  required: [
    'academicOverview',
    'descriptiveAnalysis',
    'assignmentAnalysis',
    'attendanceAnalysis',
    'subjectWiseEvaluation',
    'strengths',
    'weaknesses',
    'possibleLearningGaps',
    'academicRiskIndicators',
    'personalizedRecommendations',
    'weeklyStudyPlan',
    'finalSummary',
  ],
};

const CLASS_REPORT_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    executiveOverview: { type: Type.STRING },
    descriptiveSummary: { type: Type.STRING },
    assignmentSummary: { type: Type.STRING },
    attendanceSummary: { type: Type.STRING },
    commonWeakSubjects: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          subjectCode: { type: Type.STRING },
          subjectName: { type: Type.STRING },
          observation: { type: Type.STRING },
        },
        required: ['subjectCode', 'subjectName', 'observation'],
      },
    },
    cohortStrengths: { type: Type.ARRAY, items: { type: Type.STRING } },
    interventionPriorities: { type: Type.ARRAY, items: { type: Type.STRING } },
    facultyRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
    dataVerificationNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'executiveOverview',
    'descriptiveSummary',
    'assignmentSummary',
    'attendanceSummary',
    'commonWeakSubjects',
    'cohortStrengths',
    'interventionPriorities',
    'facultyRecommendations',
    'dataVerificationNotes',
  ],
};

export async function generateStudentAIReport(
  evaluation: StudentPerformanceEvaluation
): Promise<GeminiGenerationResult<StudentAIReportContent>> {
  // Compact verified payload — send evaluated exam subjects + any low-attendance subjects to minimize tokens
  const keySubjects = evaluation.subjects
    .filter(
      (s) =>
        Boolean(s.descriptive) ||
        Boolean(s.assignment) ||
        (s.attendance?.percentage !== null &&
          s.attendance?.percentage !== undefined &&
          s.attendance.percentage < 75)
    )
    .map((s) => ({
      c: s.subjectCode,
      n: s.subjectName,
      d: s.descriptive
        ? s.descriptive.status === 'absent'
          ? 'Absent(A)'
          : `${s.descriptive.obtained}/${s.descriptive.max}(${s.descriptive.percentage}%)`
        : 'NA',
      a: s.assignment
        ? `${s.assignment.obtained}/${s.assignment.max}(${s.assignment.percentage}%)`
        : 'NA',
      t: s.attendance
        ? `${s.attendance.effectiveAttended ?? s.attendance.attended}/${s.attendance.total}(${s.attendance.percentage}%)`
        : 'NA',
    }));

  const payload = {
    ht: evaluation.student.hallTicketNo,
    name: evaluation.student.fullName || null,
    prog: `${evaluation.student.programme} ${evaluation.student.department} Yr-${evaluation.student.year} Sem-${evaluation.student.semester} Sec-${evaluation.student.section}`,
    overall: evaluation.overallScore,
    cat: evaluation.category,
    w: `${evaluation.effectiveWeights.descriptive}/${evaluation.effectiveWeights.assignment}/${evaluation.effectiveWeights.attendance}`,
    missing: evaluation.isIncomplete ? evaluation.missingComponents : undefined,
    desc: evaluation.descriptive.available
      ? `${evaluation.descriptive.obtained}/${evaluation.descriptive.max}(${evaluation.descriptive.percentage}%)`
      : 'Unavailable',
    absent:
      evaluation.descriptive.absentSubjects.length > 0
        ? evaluation.descriptive.absentSubjects
        : undefined,
    asgn: evaluation.assignment.available
      ? `${evaluation.assignment.obtained}/${evaluation.assignment.max}(${evaluation.assignment.percentage}%)`
      : 'Unavailable',
    att: evaluation.attendance.available
      ? `${evaluation.attendance.withBracketAttended}/${evaluation.attendance.totalClasses}(${evaluation.attendance.percentage}%)`
      : 'Unavailable',
    subjs: keySubjects,
    strong: evaluation.insights.strongSubjects,
    weak: evaluation.insights.weakSubjects,
    lowAtt: evaluation.insights.lowAttendanceSubjects,
  };

  return generateStructuredJsonWithFallback<StudentAIReportContent>({
    operation: 'student_report',
    contextId: evaluation.student.hallTicketNo,
    contents: `Verified student metrics:\n${JSON.stringify(payload)}`,
    systemInstruction:
      'Academic advisor writing an ultra-concise, factual college internal evaluation report in plain English. ' +
      'Rules: 1) Use ONLY provided numbers; never invent names, marks, or attendance. If name is null, use Hall Ticket No only. ' +
      '2) Do not claim marks alone prove conceptual failure; suggest practice/review. ' +
      '3) Note NA/missing items or Absent(A). Leave unavailableDataNotice empty unless missing component or Absent(A). Never emit attendance verification warnings. ' +
      '4) Note category is an internal evaluation category, not a university grade. ' +
      '5) Keep every string crisp and brief per schema word limits.',
    responseSchema: STUDENT_REPORT_SCHEMA,
  });
}

export async function generateClassAIReport(
  analytics: ClassAnalyticsSummary
): Promise<GeminiGenerationResult<ClassAIReportContent>> {
  return generateStructuredJsonWithFallback<ClassAIReportContent>({
    operation: 'class_report',
    contextId: `${analytics.filtersApplied.department || 'ALL'}-${analytics.totalStudents}`,
    contents: `Verified aggregated cohort statistics JSON (no individual student IDs):\n${JSON.stringify(
      analytics
    )}`,
    systemInstruction:
      'Academic dean advisor writing a concise class-level briefing in plain English. ' +
      'Rules: 1) Use ONLY provided aggregated metrics; never invent numbers or expose student IDs/names. ' +
      '2) Highlight weak descriptive or low-attendance subjects and recommend cohort interventions. ' +
      '3) Note incomplete datasets in dataVerificationNotes if any; never flag bracketed attendance as discrepancies.',
    responseSchema: CLASS_REPORT_SCHEMA,
  });
}

// =============================================================================
// FAST STUDENT-ONLY AI PIPELINE (Sub-5s Target, Single Short Request)
// =============================================================================

export interface StudentFastAIInsights {
  possibleLearningGaps: string[];
  personalizedRecommendations: string[];
  weeklyStudyPlan: Array<{
    day: string;
    focus: string;
    activities: string;
  }>;
  finalSummary: string;
}

const STUDENT_FAST_AI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    possibleLearningGaps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '1-2 concise practice/review areas supported by the numbers (max 12 words each).',
    },
    personalizedRecommendations: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3 practical, actionable recommendations (max 12 words each).',
    },
    weeklyStudyPlan: {
      type: Type.ARRAY,
      description: '5 concise entries (Monday to Friday).',
      items: {
        type: Type.OBJECT,
        properties: {
          day: { type: Type.STRING },
          focus: { type: Type.STRING, description: 'Max 4 words.' },
          activities: { type: Type.STRING, description: 'Max 9 words.' },
        },
        required: ['day', 'focus', 'activities'],
      },
    },
    finalSummary: {
      type: Type.STRING,
      description: '1 concise summary sentence noting category is an internal evaluation (max 20 words).',
    },
  },
  required: [
    'possibleLearningGaps',
    'personalizedRecommendations',
    'weeklyStudyPlan',
    'finalSummary',
  ],
};

/**
 * Deterministically builds all verified factual report sections in <2ms using backend JS math.
 * Never fabricates marks, names, attendance, or fake AI recommendations.
 * If previously cached Gemini recommendations exist for this student, they may be attached
 * transparently while fresh AI insights complete or if Gemini is temporarily unavailable.
 */
export function buildVerifiedStudentReportBase(
  evaluation: StudentPerformanceEvaluation,
  previousCachedAi?: StudentAIReportContent | null
): StudentAIReportContent {
  const idLabel = evaluation.student.fullName
    ? `${evaluation.student.fullName} (${evaluation.student.hallTicketNo})`
    : evaluation.student.hallTicketNo;

  const overallStr =
    evaluation.overallScore !== null ? `${evaluation.overallScore}%` : 'unavailable';

  const academicOverview = `${idLabel} (${evaluation.student.programme} ${evaluation.student.department}, Year ${evaluation.student.year} Sem ${evaluation.student.semester} Sec ${evaluation.student.section}) has a combined internal performance score of ${overallStr}, placed in the "${evaluation.category}" internal evaluation category (not an official university grade).`;

  const descriptiveAnalysis = evaluation.descriptive.available
    ? `Scored ${evaluation.descriptive.obtained} out of ${evaluation.descriptive.max} (${evaluation.descriptive.percentage}%) across ${evaluation.descriptive.subjectCount} evaluated descriptive subject(s)${
        evaluation.descriptive.absentSubjects.length > 0
          ? `; marked Absent (A) in ${evaluation.descriptive.absentSubjects.join(', ')}.`
          : '.'
      }`
    : 'Descriptive examination records are currently unavailable for this student.';

  const assignmentAnalysis = evaluation.assignment.available
    ? `Scored ${evaluation.assignment.obtained} out of ${evaluation.assignment.max} (${evaluation.assignment.percentage}%) across ${evaluation.assignment.subjectCount} recorded assignment subject(s).`
    : 'Assignment records are currently unavailable for this student.';

  const attendanceAnalysis = evaluation.attendance.available
    ? `Recorded ${evaluation.attendance.withBracketAttended} effective attended classes out of ${evaluation.attendance.totalClasses} total classes (${evaluation.attendance.percentage}%)${
        evaluation.insights.lowAttendanceSubjects.length > 0
          ? `, with below-75% attendance in ${evaluation.insights.lowAttendanceSubjects.join(', ')}.`
          : ', meeting the 75% attendance threshold across tracked subjects.'
      }`
    : 'Attendance records are currently unavailable for this student.';

  const subjectWiseEvaluation = evaluation.subjects
    .filter(
      (s) =>
        Boolean(s.descriptive) ||
        Boolean(s.assignment) ||
        (s.attendance?.percentage !== null &&
          s.attendance?.percentage !== undefined &&
          s.attendance.percentage < 75)
    )
    .map((s) => {
      const parts: string[] = [];
      if (s.descriptive) {
        parts.push(
          s.descriptive.status === 'absent'
            ? 'Descriptive: Absent (A)'
            : `Descriptive: ${s.descriptive.obtained}/${s.descriptive.max} (${s.descriptive.percentage}%)`
        );
      } else {
        parts.push('Descriptive: Missing');
      }
      if (s.assignment) {
        parts.push(
          `Assignment: ${s.assignment.obtained}/${s.assignment.max} (${s.assignment.percentage}%)`
        );
      }
      if (s.attendance) {
        parts.push(
          `Attendance: ${s.attendance.effectiveAttended ?? s.attendance.attended}/${s.attendance.total} (${s.attendance.percentage}%)`
        );
      }
      return {
        subjectCode: s.subjectCode,
        subjectName: s.subjectName,
        assessment: parts.join(' · '),
      };
    });

  const strengths: string[] = [];
  if (evaluation.insights.strongSubjects.length > 0) {
    strengths.push(`Strong descriptive performance (>=80%) in ${evaluation.insights.strongSubjects.join(', ')}.`);
  }
  if (evaluation.assignment.available && (evaluation.assignment.percentage ?? 0) >= 85) {
    strengths.push(`Consistent assignment completion at ${evaluation.assignment.percentage}% (${evaluation.assignment.obtained}/${evaluation.assignment.max}).`);
  }
  if (evaluation.attendance.available && (evaluation.attendance.percentage ?? 0) >= 80) {
    strengths.push(`Solid overall attendance at ${evaluation.attendance.percentage}% (${evaluation.attendance.withBracketAttended}/${evaluation.attendance.totalClasses} classes).`);
  }
  if (strengths.length === 0) {
    strengths.push('Academic records are actively tracked across available evaluation components.');
  }

  const weaknesses: string[] = [];
  if (evaluation.insights.weakSubjects.length > 0) {
    weaknesses.push(`Descriptive marks below 60% in ${evaluation.insights.weakSubjects.join(', ')}.`);
  }
  if (evaluation.insights.lowAttendanceSubjects.length > 0) {
    weaknesses.push(`Subject attendance below 75% in ${evaluation.insights.lowAttendanceSubjects.join(', ')}.`);
  }
  if (evaluation.descriptive.absentSubjects.length > 0) {
    weaknesses.push(`Recorded Absent (A) in descriptive exam for ${evaluation.descriptive.absentSubjects.join(', ')}.`);
  }
  if (weaknesses.length === 0) {
    weaknesses.push('No subjects currently fall below the 60% descriptive or 75% attendance thresholds.');
  }

  const academicRiskIndicators: string[] = [];
  if (evaluation.attendance.available && (evaluation.attendance.percentage ?? 100) < 75) {
    academicRiskIndicators.push(`Overall attendance (${evaluation.attendance.percentage}%) is below the 75% minimum requirement.`);
  }
  if (evaluation.insights.lowAttendanceSubjects.length > 0) {
    academicRiskIndicators.push(`Low subject-level attendance (<75%) in ${evaluation.insights.lowAttendanceSubjects.join(', ')}.`);
  }
  if (evaluation.insights.descriptiveVsAssignmentGaps.length > 0) {
    const gapText = evaluation.insights.descriptiveVsAssignmentGaps
      .map((g) => `${g.subject} (Assign ${g.assignmentPct}% vs Desc ${g.descriptivePct}%)`)
      .join(', ');
    academicRiskIndicators.push(`Exam-to-assignment gap noted in ${gapText}.`);
  }
  if (academicRiskIndicators.length === 0) {
    academicRiskIndicators.push('No immediate attendance or internal threshold risk indicators flagged.');
  }

  const noticeParts: string[] = [];
  if (evaluation.isIncomplete && evaluation.missingComponents.length > 0) {
    noticeParts.push(`Missing component(s): ${evaluation.missingComponents.join(', ')}.`);
  }
  if (evaluation.descriptive.absentSubjects.length > 0) {
    noticeParts.push(`Absent (A) recorded in ${evaluation.descriptive.absentSubjects.join(', ')}.`);
  }

  return {
    academicOverview,
    descriptiveAnalysis,
    assignmentAnalysis,
    attendanceAnalysis,
    subjectWiseEvaluation,
    strengths,
    weaknesses,
    possibleLearningGaps: previousCachedAi?.possibleLearningGaps ?? [],
    academicRiskIndicators,
    personalizedRecommendations: previousCachedAi?.personalizedRecommendations ?? [],
    weeklyStudyPlan: previousCachedAi?.weeklyStudyPlan ?? [],
    finalSummary:
      previousCachedAi?.finalSummary ||
      `${idLabel} holds an overall internal score of ${overallStr} (${evaluation.category} internal evaluation category).`,
    unavailableDataNotice: noticeParts.length > 0 ? noticeParts.join(' ') : '',
  };
}

export function mergeStudentFastAIContent(
  base: StudentAIReportContent,
  ai: StudentFastAIInsights
): StudentAIReportContent {
  return {
    ...base,
    possibleLearningGaps:
      Array.isArray(ai.possibleLearningGaps) && ai.possibleLearningGaps.length > 0
        ? ai.possibleLearningGaps
        : base.possibleLearningGaps,
    personalizedRecommendations:
      Array.isArray(ai.personalizedRecommendations) && ai.personalizedRecommendations.length > 0
        ? ai.personalizedRecommendations
        : base.personalizedRecommendations,
    weeklyStudyPlan:
      Array.isArray(ai.weeklyStudyPlan) && ai.weeklyStudyPlan.length > 0
        ? ai.weeklyStudyPlan
        : base.weeklyStudyPlan,
    finalSummary: ai.finalSummary?.trim() || base.finalSummary,
  };
}

/**
 * Single ultra-short Gemini request dedicated to the student fast-path (<3s typical).
 * Does NOT retry across 4 models synchronously; if the primary fast model is slow or 503,
 * the student route remains non-blocking and falls back cleanly without holding the request.
 */
export async function generateStudentFastAIInsights(
  evaluation: StudentPerformanceEvaluation
): Promise<GeminiGenerationResult<StudentFastAIInsights>> {
  const ai = getGeminiClient();
  const startedAt = Date.now();

  // Prioritize fastest verified Flash-Lite / Flash models on this API key, skipping models on cooldown.
  const ordered = getOrderedModelChain([
    GEMINI_PRIMARY_MODEL,
    ...GEMINI_FALLBACK_MODELS,
  ]);

  const compactSubjs = evaluation.subjects
    .filter(
      (s) =>
        Boolean(s.descriptive) ||
        Boolean(s.assignment) ||
        (s.attendance?.percentage !== null &&
          s.attendance?.percentage !== undefined &&
          s.attendance.percentage < 75)
    )
    .map((s) => {
      const d = s.descriptive
        ? s.descriptive.status === 'absent'
          ? 'A'
          : `${s.descriptive.obtained}/${s.descriptive.max}`
        : 'NA';
      const a = s.assignment ? `${s.assignment.obtained}/${s.assignment.max}` : 'NA';
      const t = s.attendance ? `${s.attendance.percentage}%` : 'NA';
      return `${s.subjectName}(D:${d},A:${a},Att:${t})`;
    });

  const compactPayload = JSON.stringify({
    ht: evaluation.student.hallTicketNo,
    score: evaluation.overallScore,
    cat: evaluation.category,
    desc: evaluation.descriptive.percentage,
    asgn: evaluation.assignment.percentage,
    att: evaluation.attendance.percentage,
    absent: evaluation.descriptive.absentSubjects.length > 0 ? evaluation.descriptive.absentSubjects : undefined,
    incomplete: evaluation.isIncomplete ? evaluation.missingComponents : undefined,
    strong: evaluation.insights.strongSubjects,
    weak: evaluation.insights.weakSubjects,
    lowAtt: evaluation.insights.lowAttendanceSubjects,
    gaps: evaluation.insights.descriptiveVsAssignmentGaps.map(
      (g) => `${g.subject}:D=${g.descriptivePct}%,A=${g.assignmentPct}%`
    ),
    subjs: compactSubjs,
  });

  const attemptedModels: string[] = [];
  let lastInfo: ReturnType<typeof parseGeminiError> | null = null;

  for (let i = 0; i < ordered.length; i++) {
    const model = ordered[i];
    const attemptStart = Date.now();
    attemptedModels.push(model);

    try {
      const response = await ai.models.generateContent({
        model,
        contents: compactPayload,
        config: {
          systemInstruction:
            'Concise college academic advisor. Use ONLY given metrics; never invent marks, names, or attendance. ' +
            'Phrase lower scores as areas for practice/review. Return brief JSON strictly matching schema word limits.',
          responseMimeType: 'application/json',
          responseSchema: STUDENT_FAST_AI_SCHEMA,
          thinkingConfig: {
            thinkingLevel: getThinkingLevelForModel(model),
          },
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        throw new Error(`Empty response from ${model}`);
      }
      const parsed = JSON.parse(text) as StudentFastAIInsights;
      modelCooldownUntil.delete(model);
      const generationTimeMs = Date.now() - startedAt;

      return {
        content: parsed,
        modelUsed: model,
        attemptsUsed: attemptedModels.length,
        usedFallback: i > 0,
        generationTimeMs,
      };
    } catch (err) {
      const info = parseGeminiError(err);
      lastInfo = info;
      const attemptMs = Date.now() - attemptStart;
      console.log(
        `[Gemini:StudentFast] model=${model} ht=${evaluation.student.hallTicketNo} status=${info.status ?? 'err'} ms=${attemptMs} msg=${info.message}`
      );

      if (info.isUnavailable || info.isRateLimited || info.isModelNotFound) {
        modelCooldownUntil.set(model, Date.now() + MODEL_COOLDOWN_MS);
      }

      if (info.isAuthError) {
        throw new GeminiServiceError({
          message: 'Gemini API authentication failed. Please check GEMINI_API_KEY in Settings > Secrets.',
          httpStatus: info.status === 401 ? 401 : 403,
          retryable: false,
          code: 'AUTH_ERROR',
          attemptedModels,
        });
      }

      // Fail over quickly across remaining models within our latency budget. Never stall in a slow loop.
      const elapsedTotal = Date.now() - startedAt;
      const canFastFailover =
        (info.isRateLimited || info.isModelNotFound || info.isUnavailable || info.isNetworkTransient) &&
        elapsedTotal < 4000 &&
        i + 1 < ordered.length;

      if (canFastFailover) {
        continue;
      }
      break;
    }
  }

  throw new GeminiServiceError({
    message: lastInfo?.isUnavailable
      ? 'Gemini AI is currently experiencing temporary high demand (HTTP 503). Verified academic calculations are ready below — click Retry AI Insights in a moment.'
      : lastInfo?.isRateLimited
      ? 'Gemini AI reached a temporary rate limit (HTTP 429). Verified academic calculations are ready below — click Retry AI Insights shortly.'
      : 'AI recommendations could not be fetched right now. Verified academic calculations are ready below — click Retry AI Insights.',
    httpStatus: lastInfo?.isRateLimited ? 429 : 503,
    retryable: true,
    code: lastInfo?.isRateLimited ? 'RATE_LIMITED' : 'SERVICE_UNAVAILABLE',
    attemptedModels,
  });
}

// =============================================================================
// FAST CLASS-LEVEL AI PIPELINE & FINGERPRINTING (<5s Target, Single Compact Call)
// =============================================================================

export interface ClassFastAIInsights {
  cohortStrengths: string[];
  interventionPriorities: string[];
  facultyRecommendations: string[];
}

const CLASS_FAST_AI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    cohortStrengths: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '2-3 concise cohort strengths grounded in the provided averages (max 14 words each).',
    },
    interventionPriorities: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '2-3 prioritized academic or attendance interventions (max 14 words each).',
    },
    facultyRecommendations: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3 actionable teaching or review recommendations (max 14 words each).',
    },
  },
  required: ['cohortStrengths', 'interventionPriorities', 'facultyRecommendations'],
};

export function computeClassAnalyticsFingerprint(
  analytics: ClassAnalyticsSummary,
  weights: EvaluationWeights
): string {
  const canonical = {
    v: 1,
    weights,
    totalStudents: analytics.totalStudents,
    avgDesc: analytics.averageDescriptive,
    avgAssign: analytics.averageAssignment,
    avgAtt: analytics.averageAttendance,
    avgOverall: analytics.averageOverall,
    categories: analytics.categoryBreakdown,
    lowAttCount: analytics.lowAttendanceCount,
    weakAcadCount: analytics.weakAcademicCount,
    incompleteCount: analytics.incompleteCount,
    filters: analytics.filtersApplied,
    subjects: analytics.subjectAverages.map((s) => [
      s.subjectCode,
      s.descriptiveAvg,
      s.descriptiveCount,
      s.assignmentAvg,
      s.assignmentCount,
      s.attendanceAvg,
      s.attendanceCount,
    ]),
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function buildVerifiedClassReportBase(
  analytics: ClassAnalyticsSummary,
  previousCachedAi?: ClassAIReportContent | null
): ClassAIReportContent {
  const scopeParts = [
    analytics.filtersApplied.department || 'All Departments',
    analytics.filtersApplied.year ? `Year ${analytics.filtersApplied.year}` : null,
    analytics.filtersApplied.semester ? `Semester ${analytics.filtersApplied.semester}` : null,
    analytics.filtersApplied.section ? `Section ${analytics.filtersApplied.section}` : null,
  ].filter(Boolean);

  const executiveOverview = `Cohort evaluation across ${analytics.totalStudents} students (${scopeParts.join(', ')}) shows an average overall internal score of ${
    analytics.averageOverall !== null ? `${analytics.averageOverall}%` : 'N/A'
  }, with ${analytics.outstandingCount} Outstanding and ${analytics.requiresAttentionCount} students requiring academic support.`;

  const descriptiveSummary =
    analytics.averageDescriptive !== null
      ? `Class descriptive average is ${analytics.averageDescriptive}%, with ${analytics.weakAcademicCount} student(s) scoring below 60%.`
      : 'Descriptive examination data is unavailable for this cohort.';

  const assignmentSummary =
    analytics.averageAssignment !== null
      ? `Class assignment average stands at ${analytics.averageAssignment}% across recorded submissions (missing cells excluded).`
      : 'Assignment records are unavailable for this cohort.';

  const attendanceSummary =
    analytics.averageAttendance !== null
      ? `Class attendance averages ${analytics.averageAttendance}%, with ${analytics.lowAttendanceCount} student(s) below the 75% attendance threshold.`
      : 'Attendance records are unavailable for this cohort.';

  const commonWeakSubjects = analytics.commonWeakSubjects.map((s) => {
    const reasons: string[] = [];
    if (s.descriptiveAvg !== null && s.descriptiveAvg < 70) {
      reasons.push(`Descriptive avg ${s.descriptiveAvg}%`);
    }
    if (s.attendanceAvg !== null && s.attendanceAvg < 75) {
      reasons.push(`Attendance avg ${s.attendanceAvg}%`);
    }
    return {
      subjectCode: s.subjectCode,
      subjectName: s.subjectName,
      observation: reasons.join(' · ') || 'Below cohort target benchmark.',
    };
  });

  const dataVerificationNotes: string[] = [];
  if (analytics.incompleteCount > 0) {
    dataVerificationNotes.push(
      `${analytics.incompleteCount} student record(s) have incomplete dataset components; weights were renormalized automatically.`
    );
  } else {
    dataVerificationNotes.push('All three dataset components (Descriptive, Assignment, Attendance) are present across evaluated students.');
  }
  if (analytics.bracketedAttendanceStudentCount > 0) {
    dataVerificationNotes.push(
      `${analytics.bracketedAttendanceStudentCount} student(s) include additional bracketed attendance counted toward effective attendance.`
    );
  }

  return {
    executiveOverview,
    descriptiveSummary,
    assignmentSummary,
    attendanceSummary,
    commonWeakSubjects,
    cohortStrengths: previousCachedAi?.cohortStrengths ?? [],
    interventionPriorities: previousCachedAi?.interventionPriorities ?? [],
    facultyRecommendations: previousCachedAi?.facultyRecommendations ?? [],
    dataVerificationNotes,
  };
}

export function mergeClassFastAIContent(
  base: ClassAIReportContent,
  ai: ClassFastAIInsights
): ClassAIReportContent {
  return {
    ...base,
    cohortStrengths:
      Array.isArray(ai.cohortStrengths) && ai.cohortStrengths.length > 0
        ? ai.cohortStrengths
        : base.cohortStrengths,
    interventionPriorities:
      Array.isArray(ai.interventionPriorities) && ai.interventionPriorities.length > 0
        ? ai.interventionPriorities
        : base.interventionPriorities,
    facultyRecommendations:
      Array.isArray(ai.facultyRecommendations) && ai.facultyRecommendations.length > 0
        ? ai.facultyRecommendations
        : base.facultyRecommendations,
  };
}

export async function generateClassFastAIInsights(
  analytics: ClassAnalyticsSummary
): Promise<GeminiGenerationResult<ClassFastAIInsights>> {
  const compactCohort = {
    n: analytics.totalStudents,
    overall: analytics.averageOverall,
    desc: analytics.averageDescriptive,
    asgn: analytics.averageAssignment,
    att: analytics.averageAttendance,
    lowAttCount: analytics.lowAttendanceCount,
    weakAcadCount: analytics.weakAcademicCount,
    outstanding: analytics.outstandingCount,
    risk: analytics.requiresAttentionCount,
    subjects: analytics.subjectAverages.map((s) => ({
      code: s.subjectCode,
      name: s.subjectName,
      d: s.descriptiveAvg,
      a: s.assignmentAvg,
      t: s.attendanceAvg,
    })),
    weakSubjs: analytics.commonWeakSubjects.map((s) => `${s.subjectName}(D:${s.descriptiveAvg}%,Att:${s.attendanceAvg}%)`),
  };

  return generateStructuredJsonWithFallback<ClassFastAIInsights>({
    operation: 'class_report',
    contextId: `${analytics.filtersApplied.department || 'ALL'}-${analytics.totalStudents}`,
    contents: `Aggregated cohort metrics (no PII):\n${JSON.stringify(compactCohort)}`,
    systemInstruction:
      'Academic dean advisor. Use ONLY provided aggregated metrics; never invent numbers or student names/IDs. ' +
      'Return ultra-concise JSON matching schema word limits.',
    responseSchema: CLASS_FAST_AI_SCHEMA,
  });
}

