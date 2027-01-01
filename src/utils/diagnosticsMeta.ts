/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared exhibition-trial diagnostics metadata helpers:
 * - Structured errorSource normalization & localized Activity row labels
 * - Safe public error sanitization (strips stack traces and secret patterns)
 * - Search vs scrape operation telemetry & free vs opt-in credit-tier metadata
 *
 * Rules: Zero keyword lists, zero stop-word lists, zero regex word-matching for intent routing.
 */

export type CanonicalErrorSource =
  | 'provider'
  | 'search'
  | 'scrape'
  | 'governor'
  | 'safety'
  | 'network'
  | 'client';

export type DiagnosticErrorSource =
  | CanonicalErrorSource
  | 'UPSTREAM_GOVERNOR'
  | 'PROVIDER'
  | 'INTERNAL';

export type SearchBillingTier = 'free' | 'opt-in';

export interface ErrorSourceBadgeInfo {
  code: CanonicalErrorSource;
  label: string;
}

export interface SearchEngineBillingMeta {
  engine: string;
  billingTier: SearchBillingTier;
}

export interface SearchTelemetryRecord {
  operation: 'search' | 'scrape';
  engine: string;
  billingTier: SearchBillingTier;
  status: 'running' | 'done' | 'fallback' | 'error';
  resultCount?: number;
  latencyMs?: number;
  errorSource?: CanonicalErrorSource;
}

export function normalizeCanonicalErrorSource(
  rawSource?: string | null
): CanonicalErrorSource | null {
  const val = String(rawSource || '').trim().toLowerCase();
  switch (val) {
    case 'upstream_governor':
    case 'governor':
      return 'governor';
    case 'provider':
      return 'provider';
    case 'search':
      return 'search';
    case 'scrape':
      return 'scrape';
    case 'safety':
      return 'safety';
    case 'network':
      return 'network';
    case 'client':
      return 'client';
    case 'internal':
      return 'provider';
    default:
      return null;
  }
}

export function getLocalizedErrorSourceLabel(
  code: CanonicalErrorSource,
  uiLanguage?: string
): string {
  const lang = String(uiLanguage || 'en').toLowerCase();
  if (lang === 'hi') {
    switch (code) {
      case 'governor':
        return 'गवर्नर';
      case 'provider':
        return 'प्रोवाइडर';
      case 'search':
        return 'खोज';
      case 'scrape':
        return 'स्क्रैप';
      case 'safety':
        return 'सुरक्षा';
      case 'network':
        return 'नेटवर्क';
      case 'client':
        return 'क्लाइंट';
    }
  }
  if (lang === 'hi-latn' || lang === 'hinglish') {
    switch (code) {
      case 'governor':
        return 'governor';
      case 'provider':
        return 'provider';
      case 'search':
        return 'search';
      case 'scrape':
        return 'scrape';
      case 'safety':
        return 'safety';
      case 'network':
        return 'network';
      case 'client':
        return 'client';
    }
  }
  return code;
}

export function normalizeErrorSourceBadge(
  rawSource?: string | null,
  uiLanguage?: string
): ErrorSourceBadgeInfo | null {
  const code = normalizeCanonicalErrorSource(rawSource);
  if (!code) return null;
  return {
    code,
    label: getLocalizedErrorSourceLabel(code, uiLanguage),
  };
}

/**
 * Strip stack traces, Bearer tokens, and common API-key literals from public error payloads.
 */
export function sanitizePublicErrorMessage(raw: unknown): string {
  const rawStr =
    raw instanceof Error
      ? raw.message
      : typeof raw === 'string'
      ? raw
      : raw && typeof raw === 'object' && 'message' in raw
      ? String((raw as { message?: unknown }).message ?? '')
      : String(raw ?? '');

  // Strip stack trace lines (starting with "at " after newline)
  const firstLines = rawStr
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('at '))
    .join(' ')
    .trim();

  const redacted = firstLines
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk|gsk|nvapi|fc|exa|tvly|AIza)[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]');

  return redacted.slice(0, 260) || 'Request failed';
}

const OPT_IN_SEARCH_ENGINE_IDS = new Set([
  'tavily',
  'exa',
  'exa ai',
  'firecrawl',
  'firecrawl v2',
  'brightdata',
  'bright data',
  'bright data serp',
]);

const FREE_SEARCH_ENGINE_LABELS = new Map<string, string>([
  ['google_news_rss', 'Google News RSS'],
  ['google news rss', 'Google News RSS'],
  ['bing_news_rss', 'Bing News RSS'],
  ['bing news rss', 'Bing News RSS'],
  ['bing_rss', 'Bing RSS'],
  ['bing rss', 'Bing RSS'],
  ['rss_fallback', 'Google/Bing News RSS'],
  ['duckduckgo', 'DuckDuckGo'],
  ['ddg', 'DuckDuckGo'],
  ['wikipedia', 'Wikipedia'],
]);

export function resolveSearchEngineBillingMeta(engineName: string): SearchEngineBillingMeta {
  const clean = String(engineName || '').trim();
  const baseName = clean.replace(/\s*\([^)]{0,60}\)\s*$/g, '').trim();
  const key = baseName.toLowerCase();

  if (
    OPT_IN_SEARCH_ENGINE_IDS.has(key) ||
    key.startsWith('tavily') ||
    key.startsWith('exa') ||
    key.startsWith('firecrawl') ||
    key.startsWith('brightdata') ||
    key.startsWith('bright data')
  ) {
    const label = key.startsWith('tavily')
      ? 'Tavily'
      : key.startsWith('exa')
      ? 'Exa AI'
      : key.startsWith('firecrawl')
      ? 'Firecrawl v2'
      : 'Bright Data SERP';
    return { engine: label, billingTier: 'opt-in' };
  }

  const freeLabel = FREE_SEARCH_ENGINE_LABELS.get(key);
  if (freeLabel) {
    return { engine: freeLabel, billingTier: 'free' };
  }

  return {
    engine: baseName || clean || 'Web Search',
    billingTier: 'free',
  };
}

export function buildSearchOperationTelemetry(params: {
  operation: 'search' | 'scrape';
  engineName: string;
  status: 'running' | 'done' | 'fallback' | 'error';
  resultCount?: number;
  latencyMs?: number;
  errorSource?: CanonicalErrorSource;
}): SearchTelemetryRecord {
  const meta = resolveSearchEngineBillingMeta(params.engineName);
  return {
    operation: params.operation,
    engine: meta.engine,
    billingTier: meta.billingTier,
    status: params.status,
    ...(typeof params.resultCount === 'number' ? { resultCount: params.resultCount } : {}),
    ...(typeof params.latencyMs === 'number' ? { latencyMs: params.latencyMs } : {}),
    ...(params.errorSource ? { errorSource: params.errorSource } : {}),
  };
}
