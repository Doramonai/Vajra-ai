/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Server-Side Live Search Providers: Exa AI, Firecrawl v2, Bright Data SERP API
 * Strictly server-only. Reads credentials exclusively from process.env and never
 * logs, returns, or exposes API keys or raw upstream error payloads.
 */

import type { NewsArticleRecord } from '../lib/tools/webMarketSearchTools.ts';
import type { SemanticSearchTimeRange } from '../lib/intentDetection.ts';
import {
  isSafePublicHttpUrl,
  redactSecretPatterns,
  sanitizeErrorMessage,
} from '../lib/securityShield.ts';

export type PaidSearchProviderId = 'exa' | 'firecrawl' | 'brightdata';

export interface ProviderSearchOptions {
  query: string;
  isNews?: boolean;
  strictLive60s?: boolean;
  language?: string;
  userLocation?: string;
  timeRange?: SemanticSearchTimeRange;
  targetEntity?: string;
  targetEntityLatin?: string;
}

export type FirecrawlOperationType = 'search' | 'scrape';

export interface ProviderSearchResult {
  provider: PaidSearchProviderId;
  operation?: 'search';
  billingTier?: 'free' | 'opt-in';
  errorSource?: 'search' | 'scrape' | 'network';
  status: 'success' | 'error' | 'unconfigured';
  results: NewsArticleRecord[];
  latencyMs: number;
  httpStatus?: number;
  error?: string;
}

export interface FirecrawlScrapeResult {
  provider?: 'firecrawl';
  operation?: 'scrape';
  billingTier?: 'free' | 'opt-in';
  errorSource?: 'search' | 'scrape' | 'network';
  status: 'success' | 'error' | 'unconfigured' | 'blocked';
  url: string;
  title?: string;
  markdown?: string;
  latencyMs: number;
  httpStatus?: number;
  error?: string;
}

export interface FirecrawlTelemetrySnapshot {
  search: {
    attempts: number;
    successes: number;
    errors: number;
    lastStatus: 'success' | 'error' | null;
  };
  scrape: {
    attempts: number;
    successes: number;
    errors: number;
    blocked: number;
    activeSlots: number;
    queuedWaiters: number;
    lastStatus: 'success' | 'error' | 'blocked' | null;
  };
}

const firecrawlTelemetryState: {
  search: { attempts: number; successes: number; errors: number; lastStatus: 'success' | 'error' | null };
  scrape: { attempts: number; successes: number; errors: number; blocked: number; lastStatus: 'success' | 'error' | 'blocked' | null };
} = {
  search: { attempts: 0, successes: 0, errors: 0, lastStatus: null },
  scrape: { attempts: 0, successes: 0, errors: 0, blocked: 0, lastStatus: null },
};

export function getExaApiKey(): string {
  return (process.env.EXA_API_KEY_NEW || '').trim() || (process.env.EXA_API_KEY || '').trim();
}

export function isExaConfigured(): boolean {
  const key = getExaApiKey();
  return key.length > 5;
}

export function isFirecrawlConfigured(): boolean {
  const key = process.env.FIRECRAWL_API_KEY;
  return Boolean(key && key.trim().length > 5);
}

export function isBrightDataConfigured(): boolean {
  const key = process.env.BRIGHTDATA_API_KEY;
  const zone = process.env.BRIGHTDATA_SERP_ZONE;
  return Boolean(key && key.trim().length > 5 && zone && zone.trim().length > 0);
}

function resolveIsoCountry(rawLocation?: string): string {
  const trimmed = String(rawLocation || '').trim();
  const regionMatch = /^[a-z]{2}-([A-Z]{2})$/i.exec(trimmed);
  if (regionMatch?.[1]) {
    const regionCode = regionMatch[1].toUpperCase();
    if (ISO_COUNTRY_NAMES.has(regionCode)) return regionCode;
  }
  if (/^[A-Za-z]{2}$/.test(trimmed)) {
    const candidate = trimmed.toUpperCase();
    if (ISO_COUNTRY_NAMES.has(candidate)) return candidate;
  }
  return 'IN';
}

function computeStartPublishedDateIso(timeRange?: SemanticSearchTimeRange): string | undefined {
  if (!timeRange || timeRange === 'any') return undefined;
  const hours = timeRange === '24h' ? 24 : timeRange === '7d' ? 24 * 7 : 24 * 30;
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function computeFirecrawlDateWindow(
  timeRange?: SemanticSearchTimeRange
): { from: string; to: string } | undefined {
  if (!timeRange || timeRange === 'any') return undefined;
  const now = new Date();
  const days = timeRange === '24h' ? 1 : timeRange === '7d' ? 7 : 30;
  const fromDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return {
    from: fromDate.toISOString().slice(0, 10),
    to: now.toISOString().slice(0, 10),
  };
}

function extractCleanHostname(rawUrl: string): string {
  const check = isSafePublicHttpUrl(rawUrl);
  if (!check.safe || !check.url) return 'Web Source';
  return check.url.hostname.replace(/^www\./i, '') || 'Web Source';
}

function toSafeHttpString(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const check = isSafePublicHttpUrl(rawUrl.trim());
  if (!check.safe || !check.url) return null;
  return check.url.toString();
}

const SEARCH_PROVIDER_TIMEOUT_MS = 4500;

const ISO_COUNTRY_NAMES: ReadonlyMap<string, string> = new Map([
  ['IN', 'India'],
  ['US', 'United States'],
  ['GB', 'United Kingdom'],
  ['CA', 'Canada'],
  ['AU', 'Australia'],
  ['SG', 'Singapore'],
  ['AE', 'United Arab Emirates'],
  ['DE', 'Germany'],
  ['FR', 'France'],
  ['JP', 'Japan'],
]);

function scrubSecretTokens(raw: string): string {
  return redactSecretPatterns(sanitizeErrorMessage(raw))
    .replace(/\b(?:exa_sk_[A-Za-z0-9_-]+|fc-[A-Za-z0-9_-]{8,}|tvly-[A-Za-z0-9_-]{8,})\b/gi, '[REDACTED_KEY]')
    .replace(/\b(?:x-api-key|authorization)[:= ]+Bearer\s+[^\s,;}"']+/gi, '[REDACTED_HEADER]')
    .replace(/\b(?:x-api-key|authorization)[:= ]+[^\s,;}"']+/gi, '[REDACTED_HEADER]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED_KEY]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[REDACTED_TOKEN]')
    .replace(/\s+/g, ' ')
    .trim();
}

async function extractSanitizedUpstreamError(res: Response, fallbackDetail?: string): Promise<string> {
  const rawBody = await res.text().catch(() => '');
  let detail = '';
  if (rawBody && rawBody.trim()) {
    try {
      const parsed = JSON.parse(rawBody) as Record<string, unknown>;
      const candidate =
        parsed?.error ??
        parsed?.message ??
        parsed?.detail ??
        (parsed?.errors && Array.isArray(parsed.errors) ? parsed.errors[0] : undefined);
      if (typeof candidate === 'string') {
        detail = candidate;
      } else if (candidate && typeof candidate === 'object') {
        const nestedMsg = (candidate as Record<string, unknown>).message ?? (candidate as Record<string, unknown>).detail;
        detail = typeof nestedMsg === 'string' ? nestedMsg : JSON.stringify(candidate);
      } else {
        detail = rawBody;
      }
    } catch {
      detail = rawBody;
    }
  }
  const combined = [fallbackDetail, detail].filter(Boolean).join(' — ');
  return scrubSecretTokens(combined).slice(0, 160);
}

function sanitizeProviderError(providerLabel: string, status?: number, detail?: string): string {
  const cleanDetail = detail ? scrubSecretTokens(detail).slice(0, 160) : '';
  if (status === 401 || status === 403 || status === 407) {
    if (providerLabel === 'Exa AI' && (status === 401 || status === 403)) {
      return `Exa AI HTTP ${status}: active EXA_API_KEY_NEW / EXA_API_KEY secret was rejected (revoked, invalid, or stale duplicate in Secrets)${cleanDetail ? ` — ${cleanDetail}` : ''}`;
    }
    if (cleanDetail && /zone|whitelist|allowlist|ip|permission|plan|not\s*found/i.test(cleanDetail)) {
      return `${providerLabel} HTTP ${status} access/zone error: ${cleanDetail}`;
    }
    return `${providerLabel} authentication failed (HTTP ${status}) — check server secret`;
  }
  if (status === 402) {
    return `${providerLabel} monthly free credits exhausted — wait for monthly renewal`;
  }
  if (status === 429) {
    return `${providerLabel} rate limit or credit quota reached — fallback active`;
  }
  if (cleanDetail && /timeout|timed\s*out|aborted/i.test(cleanDetail)) {
    return `${providerLabel} request timed out`;
  }
  if (typeof status === 'number' && status >= 400) {
    return `${providerLabel} HTTP ${status}${cleanDetail ? `: ${cleanDetail}` : ''}`;
  }
  return cleanDetail ? `${providerLabel} error: ${cleanDetail}` : `${providerLabel} request failed`;
}

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === 'AbortError' ||
    e.name === 'TimeoutError' ||
    /timeout|timed\s*out|aborted/i.test(String(e.message || ''))
  );
}

/**
 * Exa AI Strict Live-Article Enrichment (POST https://api.exa.ai/contents)
 * - Uses maxAgeHours: 0 and livecrawlTimeout: 5000 with <= 5500ms AbortSignal timeout
 * - Trusts freshly fetched highlights ONLY where statuses reports crawled/live status
 */
export async function enrichExaLiveContents(
  rawUrls: string[]
): Promise<Map<string, { highlights?: string; publishedDate?: string }>> {
  const enriched = new Map<string, { highlights?: string; publishedDate?: string }>();
  const apiKey = getExaApiKey();
  if (apiKey.length <= 5) return enriched;

  const safeUrls = rawUrls
    .map((u) => toSafeHttpString(u))
    .filter((u): u is string => Boolean(u))
    .slice(0, 3);
  if (safeUrls.length === 0) return enriched;

  try {
    const res = await fetch('https://api.exa.ai/contents', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        urls: safeUrls,
        maxAgeHours: 0,
        livecrawlTimeout: 5000,
        highlights: true,
      }),
      signal: AbortSignal.timeout(5500),
    });

    if (!res.ok) {
      const errDetail = await extractSanitizedUpstreamError(res);
      console.warn(
        '[Exa AI Contents Warning]:',
        sanitizeProviderError('Exa AI', res.status, errDetail || undefined)
      );
      return enriched;
    }

    const json = (await res.json().catch(() => null)) as {
      results?: Array<{
        url?: unknown;
        publishedDate?: unknown;
        highlights?: unknown;
        text?: unknown;
      }>;
      statuses?: Array<{
        id?: unknown;
        url?: unknown;
        status?: unknown;
      }>;
    } | null;

    const liveStatusUrls = new Set<string>();
    if (Array.isArray(json?.statuses)) {
      for (const entry of json.statuses) {
        const statusStr = String(entry?.status || '').toLowerCase();
        const entryUrl = toSafeHttpString(entry?.url ?? entry?.id);
        if (entryUrl && (statusStr === 'success' || statusStr === 'crawled' || statusStr === 'live')) {
          liveStatusUrls.add(entryUrl);
        }
      }
    }

    if (Array.isArray(json?.results)) {
      for (const item of json.results) {
        const itemUrl = toSafeHttpString(item?.url);
        if (!itemUrl) continue;
        // Require explicit live/crawled status when statuses array is present
        if (Array.isArray(json?.statuses) && !liveStatusUrls.has(itemUrl)) continue;

        const highlightText = Array.isArray(item?.highlights)
          ? item.highlights.map((h) => String(h || '').trim()).filter(Boolean).join(' ... ')
          : typeof item?.highlights === 'string'
          ? item.highlights.trim()
          : typeof item?.text === 'string'
          ? item.text.trim()
          : '';

        if (highlightText) {
          enriched.set(itemUrl, {
            highlights: highlightText.replace(/\s+/g, ' ').trim().slice(0, 420),
            publishedDate:
              typeof item?.publishedDate === 'string' && item.publishedDate.trim()
                ? item.publishedDate.trim()
                : undefined,
          });
        }
      }
    }
  } catch {
    // Cleanly fall back to search highlights on timeout or error
  }

  return enriched;
}

/**
 * Exa AI Search (POST https://api.exa.ai/search)
 * - Uses canonical minimal shape: { query, type: 'auto', numResults: 5, contents: { highlights: true } }
 * - Includes userLocation / startPublishedDate only when valid
 * - Retries ONCE immediately with minimal safe body on HTTP 400
 * - Strict 4500ms timeout
 */
export async function searchWithExa(options: ProviderSearchOptions): Promise<ProviderSearchResult> {
  const startedAt = Date.now();
  const apiKey = getExaApiKey();
  if (apiKey.length <= 5) {
    return {
      provider: 'exa',
      operation: 'search',
      status: 'unconfigured',
      results: [],
      latencyMs: 0,
      error: 'EXA_API_KEY not configured',
    };
  }

  const cleanQuery = String(options.query || '').trim().slice(0, 400);
  if (!cleanQuery) {
    return {
      provider: 'exa',
      operation: 'search',
      status: 'error',
      results: [],
      latencyMs: 0,
      error: 'Empty search query',
    };
  }

  const targetEntity = String(options.targetEntity || '').trim();
  const targetEntityLatin = String(options.targetEntityLatin || '').trim();
  let effectiveExaQuery = cleanQuery;
  let includeTextConstraint: string | undefined;

  if (targetEntity.length >= 2) {
    const cleanEntity = targetEntity.replace(/"+/g, '').replace(/\s+/g, ' ').trim();
    if (cleanEntity.length >= 2) {
      const quotedEntity = `"${cleanEntity}"`;
      const queryWithoutEntity = cleanQuery
        .split(cleanEntity)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      let composed = queryWithoutEntity ? `${quotedEntity} ${queryWithoutEntity}` : quotedEntity;
      if (
        targetEntityLatin.length >= 2 &&
        targetEntityLatin.toLowerCase() !== cleanEntity.toLowerCase() &&
        !composed.toLowerCase().includes(targetEntityLatin.toLowerCase())
      ) {
        const candidateWithLatin = `${composed} ${targetEntityLatin.replace(/"+/g, '').trim()}`;
        if (candidateWithLatin.length <= 400) {
          composed = candidateWithLatin;
        }
      }
      effectiveExaQuery = composed.slice(0, 400);
      if (cleanEntity.split(/\s+/).length <= 5) {
        includeTextConstraint = cleanEntity;
      }
    }
  }

  const userLocation = resolveIsoCountry(options.userLocation);
  const startPublishedDate = computeStartPublishedDateIso(options.timeRange);
  const minimalBody: Record<string, unknown> = {
    query: effectiveExaQuery,
    type: 'auto',
    numResults: 5,
    contents: {
      highlights: true,
    },
  };
  const primaryBody: Record<string, unknown> = {
    ...minimalBody,
  };
  if (includeTextConstraint) {
    primaryBody.includeText = [includeTextConstraint];
  }
  if (/^[A-Z]{2}$/.test(userLocation)) {
    primaryBody.userLocation = userLocation;
  }
  if (startPublishedDate && !Number.isNaN(Date.parse(startPublishedDate))) {
    primaryBody.startPublishedDate = startPublishedDate;
  }
  const hasOptionalFields =
    'includeText' in primaryBody ||
    'userLocation' in primaryBody ||
    'startPublishedDate' in primaryBody;

  const callExa = (body: Record<string, unknown>, timeoutMs: number) =>
    fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.max(1200, timeoutMs)),
    });

  try {
    let res = await callExa(primaryBody, SEARCH_PROVIDER_TIMEOUT_MS);
    let consumedErrDetail: string | null = null;

    if (res.status === 400 && hasOptionalFields) {
      const firstErrDetail = await extractSanitizedUpstreamError(res);
      consumedErrDetail = firstErrDetail;
      console.warn(
        '[Exa AI Search Warning]:',
        sanitizeProviderError('Exa AI', 400, firstErrDetail || 'Retrying minimal body')
      );
      const remainingMs = SEARCH_PROVIDER_TIMEOUT_MS - (Date.now() - startedAt);
      if (remainingMs > 800) {
        res = await callExa(minimalBody, remainingMs);
        consumedErrDetail = null;
      }
    }

    if (!res.ok) {
      const errDetail = consumedErrDetail !== null ? consumedErrDetail : await extractSanitizedUpstreamError(res);
      const safeErr = sanitizeProviderError('Exa AI', res.status, errDetail || undefined);
      console.warn('[Exa AI Search Warning]:', safeErr);
      return {
        provider: 'exa',
        operation: 'search',
        status: 'error',
        results: [],
        latencyMs: Date.now() - startedAt,
        httpStatus: res.status,
        error: safeErr,
      };
    }

    const json = (await res.json().catch(() => null)) as {
      results?: Array<{
        title?: unknown;
        url?: unknown;
        publishedDate?: unknown;
        highlights?: unknown;
        text?: unknown;
      }>;
    } | null;

    const rawItems = Array.isArray(json?.results) ? json.results : [];
    const results: NewsArticleRecord[] = [];
    const urlsNeedingLiveEnrichment: string[] = [];

    for (const item of rawItems) {
      const safeUrl = toSafeHttpString(item?.url);
      if (!safeUrl) continue;

      const highlightText = Array.isArray(item?.highlights)
        ? item.highlights.map((h) => String(h || '').trim()).filter(Boolean).join(' ... ')
        : typeof item?.highlights === 'string'
        ? item.highlights.trim()
        : '';
      const fallbackText = typeof item?.text === 'string' ? item.text.trim() : '';
      if (!highlightText && !fallbackText && urlsNeedingLiveEnrichment.length < 2) {
        urlsNeedingLiveEnrichment.push(safeUrl);
      }
      const snippet = (highlightText || fallbackText || String(item?.title || '')).replace(/\s+/g, ' ').trim().slice(0, 420);
      const title = String(item?.title || '').trim() || extractCleanHostname(safeUrl);
      const pubDate =
        typeof item?.publishedDate === 'string' && item.publishedDate.trim()
          ? item.publishedDate.trim()
          : '';

      results.push({
        title,
        snippet: snippet || title,
        url: safeUrl,
        link: safeUrl,
        source: extractCleanHostname(safeUrl),
        date: pubDate,
        pubDate,
        engine: 'exa',
      });
    }

    if (options.strictLive60s && options.isNews && urlsNeedingLiveEnrichment.length > 0) {
      const liveMap = await enrichExaLiveContents(urlsNeedingLiveEnrichment);
      if (liveMap.size > 0) {
        for (const record of results) {
          const update = liveMap.get(record.url);
          if (update?.highlights) {
            record.snippet = update.highlights;
          }
          if (update?.publishedDate && !record.pubDate) {
            record.date = update.publishedDate;
            record.pubDate = update.publishedDate;
          }
        }
      }
    }

    return {
      provider: 'exa',
      operation: 'search',
      status: 'success',
      results,
      latencyMs: Date.now() - startedAt,
      httpStatus: res.status,
    };
  } catch (err: unknown) {
    return {
      provider: 'exa',
      operation: 'search',
      status: 'error',
      results: [],
      latencyMs: Date.now() - startedAt,
      error: isAbortOrTimeoutError(err)
        ? 'Exa AI request timed out'
        : sanitizeProviderError('Exa AI', undefined, err instanceof Error ? err.message : 'Network error'),
    };
  }
}

/**
 * Firecrawl v2 Search (POST https://api.firecrawl.dev/v2/search)
 * - Free tier: 1,000 credits/month (renewed monthly, no rollover, HTTP 402 on exhaustion until next cycle)
 * - Omits scrapeOptions by default to preserve monthly credits (2 credits per 10 results; limit applies per source type)
 * - Optional date: { from, to } ONLY when caller computed timeRange (never combined with tbs)
 * - Parses both json.data array and json.data.web / json.data.news objects
 * - Strict 4500ms timeout
 */
export async function searchWithFirecrawl(options: ProviderSearchOptions): Promise<ProviderSearchResult> {
  const startedAt = Date.now();
  const apiKey = (process.env.FIRECRAWL_API_KEY || '').trim();
  if (apiKey.length <= 5) {
    return {
      provider: 'firecrawl',
      operation: 'search',
      status: 'unconfigured',
      results: [],
      latencyMs: 0,
      error: 'FIRECRAWL_API_KEY not configured',
    };
  }

  const cleanQuery = String(options.query || '').trim().slice(0, 400);
  if (!cleanQuery) {
    return {
      provider: 'firecrawl',
      operation: 'search',
      status: 'error',
      results: [],
      latencyMs: 0,
      error: 'Empty search query',
    };
  }

  const countryIso = resolveIsoCountry(options.userLocation);
  const locationName = ISO_COUNTRY_NAMES.get(countryIso);
  const dateWindow = computeFirecrawlDateWindow(options.timeRange);
  const requestBody: Record<string, unknown> = {
    query: cleanQuery,
    limit: 5,
    sources: options.isNews ? ['web', 'news'] : ['web'],
  };
  if (/^[A-Z]{2}$/.test(countryIso)) {
    requestBody.country = countryIso;
  }
  if (locationName) {
    requestBody.location = locationName;
  }
  if (dateWindow) {
    requestBody.date = dateWindow;
  }

  firecrawlTelemetryState.search.attempts += 1;
  try {
    const res = await fetch('https://api.firecrawl.dev/v2/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(SEARCH_PROVIDER_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errDetail = await extractSanitizedUpstreamError(res);
      const safeErr = sanitizeProviderError('Firecrawl v2', res.status, errDetail || undefined);
      console.warn('[Firecrawl v2 Search Warning]:', safeErr);
      firecrawlTelemetryState.search.errors += 1;
      firecrawlTelemetryState.search.lastStatus = 'error';
      return {
        provider: 'firecrawl',
        operation: 'search',
        status: 'error',
        results: [],
        latencyMs: Date.now() - startedAt,
        httpStatus: res.status,
        error: safeErr,
      };
    }

    const json = (await res.json().catch(() => null)) as {
      data?:
        | Array<Record<string, unknown>>
        | {
            web?: Array<Record<string, unknown>>;
            news?: Array<Record<string, unknown>>;
          };
    } | null;

    const bucketItems: Array<Record<string, unknown>> = [];
    if (Array.isArray(json?.data)) {
      bucketItems.push(...json.data);
    } else if (json?.data && typeof json.data === 'object') {
      if (Array.isArray(json.data.news)) bucketItems.push(...json.data.news);
      if (Array.isArray(json.data.web)) bucketItems.push(...json.data.web);
    }

    const results: NewsArticleRecord[] = [];
    for (const item of bucketItems) {
      const safeUrl = toSafeHttpString(item?.url ?? item?.link);
      if (!safeUrl) continue;

      const rawTitle = typeof item?.title === 'string' ? item.title.replace(/\s+/g, ' ').trim() : '';
      if (!rawTitle || rawTitle.length < 3) continue;

      const rawSnippet =
        typeof item?.description === 'string' && item.description.trim()
          ? item.description
          : typeof item?.snippet === 'string' && item.snippet.trim()
          ? item.snippet
          : typeof item?.markdown === 'string' && item.markdown.trim()
          ? item.markdown
          : '';
      const cleanedSnippet = rawSnippet.replace(/\s+/g, ' ').trim().slice(0, 420);
      if (!cleanedSnippet && rawTitle.length < 8) continue;
      const title = rawTitle;
      const snippet = cleanedSnippet || title;
      const rawPubDate =
        item?.publishedTime ??
        item?.publishedDate ??
        item?.published_date ??
        item?.date ??
        (item?.metadata && typeof item.metadata === 'object'
          ? (item.metadata as Record<string, unknown>).publishedTime
          : undefined);
      const pubDate = typeof rawPubDate === 'string' && rawPubDate.trim() ? rawPubDate.trim() : '';

      results.push({
        title,
        snippet,
        url: safeUrl,
        link: safeUrl,
        source: extractCleanHostname(safeUrl),
        date: pubDate,
        pubDate,
        engine: 'firecrawl',
      });
    }

    firecrawlTelemetryState.search.successes += 1;
    firecrawlTelemetryState.search.lastStatus = 'success';
    return {
      provider: 'firecrawl',
      operation: 'search',
      status: 'success',
      results,
      latencyMs: Date.now() - startedAt,
      httpStatus: res.status,
    };
  } catch (err: unknown) {
    firecrawlTelemetryState.search.errors += 1;
    firecrawlTelemetryState.search.lastStatus = 'error';
    return {
      provider: 'firecrawl',
      operation: 'search',
      status: 'error',
      results: [],
      latencyMs: Date.now() - startedAt,
      error: isAbortOrTimeoutError(err)
        ? 'Firecrawl v2 request timed out'
        : sanitizeProviderError('Firecrawl v2', undefined, err instanceof Error ? err.message : 'Network error'),
    };
  }
}

// Bounded concurrency limiter (max 2 concurrent scrapes for Firecrawl Free tier)
let activeFirecrawlScrapes = 0;
const firecrawlScrapeWaiters: Array<() => void> = [];

export function getFirecrawlTelemetry(): FirecrawlTelemetrySnapshot {
  return {
    search: { ...firecrawlTelemetryState.search },
    scrape: {
      ...firecrawlTelemetryState.scrape,
      activeSlots: activeFirecrawlScrapes,
      queuedWaiters: firecrawlScrapeWaiters.length,
    },
  };
}

export function resetFirecrawlTelemetryForTests(): void {
  firecrawlTelemetryState.search = { attempts: 0, successes: 0, errors: 0, lastStatus: null };
  firecrawlTelemetryState.scrape = { attempts: 0, successes: 0, errors: 0, blocked: 0, lastStatus: null };
}

async function acquireFirecrawlScrapeSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error('Aborted before acquiring Firecrawl scrape slot');
  }
  if (activeFirecrawlScrapes < 2) {
    activeFirecrawlScrapes += 1;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const grantSlot = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      activeFirecrawlScrapes += 1;
      resolve();
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      const idx = firecrawlScrapeWaiters.indexOf(grantSlot);
      if (idx >= 0) firecrawlScrapeWaiters.splice(idx, 1);
      reject(signal?.reason instanceof Error ? signal.reason : new Error('Firecrawl scrape slot wait aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    firecrawlScrapeWaiters.push(grantSlot);
  });
}

function releaseFirecrawlScrapeSlot(): void {
  activeFirecrawlScrapes = Math.max(0, activeFirecrawlScrapes - 1);
  if (activeFirecrawlScrapes < 2) {
    const next = firecrawlScrapeWaiters.shift();
    if (next) next();
  }
}

/**
 * Selective Firecrawl v2 Single-URL Markdown Scrape (POST https://api.firecrawl.dev/v2/scrape)
 * - Bounded concurrency max 2
 * - Strict 5500ms timeout (combined with optional caller AbortSignal)
 * - Guaranteed concurrency slot release in finally on timeout, abort, or error
 * - SSRF-validated public http(s) URL only
 */
export async function scrapeUrlWithFirecrawl(
  rawUrl: string,
  options?: { signal?: AbortSignal }
): Promise<FirecrawlScrapeResult> {
  const startedAt = Date.now();
  const apiKey = (process.env.FIRECRAWL_API_KEY || '').trim();
  if (apiKey.length <= 5) {
    return {
      provider: 'firecrawl',
      operation: 'scrape',
      billingTier: 'opt-in',
      errorSource: 'scrape',
      status: 'unconfigured',
      url: String(rawUrl || ''),
      latencyMs: 0,
      error: 'FIRECRAWL_API_KEY not configured',
    };
  }

  const urlCheck = isSafePublicHttpUrl(rawUrl);
  if (!urlCheck.safe || !urlCheck.url) {
    firecrawlTelemetryState.scrape.blocked += 1;
    firecrawlTelemetryState.scrape.lastStatus = 'blocked';
    return {
      provider: 'firecrawl',
      operation: 'scrape',
      billingTier: 'opt-in',
      errorSource: 'scrape',
      status: 'blocked',
      url: String(rawUrl || ''),
      latencyMs: 0,
      error: urlCheck.reason || 'Blocked unsafe URL',
    };
  }
  const safeTargetUrl = urlCheck.url.toString();

  let slotAcquired = false;
  try {
    await acquireFirecrawlScrapeSlot(options?.signal);
    slotAcquired = true;
    firecrawlTelemetryState.scrape.attempts += 1;

    const timeoutSignal = AbortSignal.timeout(5500);
    const abortAny = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
    const reqSignal =
      options?.signal && typeof abortAny === 'function'
        ? abortAny([options.signal, timeoutSignal])
        : options?.signal ?? timeoutSignal;

    const res = await fetch('https://api.firecrawl.dev/v2/scrape', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        url: safeTargetUrl,
        formats: ['markdown'],
      }),
      signal: reqSignal,
    });

    if (!res.ok) {
      const errDetail = await extractSanitizedUpstreamError(res);
      const safeErr = sanitizeProviderError('Firecrawl scrape', res.status, errDetail || undefined);
      console.warn('[Firecrawl Scrape Warning]:', safeErr);
      firecrawlTelemetryState.scrape.errors += 1;
      firecrawlTelemetryState.scrape.lastStatus = 'error';
      return {
        provider: 'firecrawl',
        operation: 'scrape',
        status: 'error',
        url: safeTargetUrl,
        latencyMs: Date.now() - startedAt,
        httpStatus: res.status,
        error: safeErr,
      };
    }

    const json = (await res.json().catch(() => null)) as {
      data?: {
        markdown?: unknown;
        metadata?: { title?: unknown };
      };
    } | null;

    const markdown = typeof json?.data?.markdown === 'string' ? json.data.markdown.trim() : '';
    const title =
      typeof json?.data?.metadata?.title === 'string' ? json.data.metadata.title.trim() : undefined;

    if (markdown) {
      firecrawlTelemetryState.scrape.successes += 1;
      firecrawlTelemetryState.scrape.lastStatus = 'success';
    } else {
      firecrawlTelemetryState.scrape.errors += 1;
      firecrawlTelemetryState.scrape.lastStatus = 'error';
    }

    return {
      provider: 'firecrawl',
      operation: 'scrape',
      status: markdown ? 'success' : 'error',
      url: safeTargetUrl,
      title,
      markdown: markdown.slice(0, 6000),
      latencyMs: Date.now() - startedAt,
      httpStatus: res.status,
      ...(markdown ? {} : { error: 'Firecrawl scrape returned empty markdown' }),
    };
  } catch (err: unknown) {
    firecrawlTelemetryState.scrape.errors += 1;
    firecrawlTelemetryState.scrape.lastStatus = 'error';
    return {
      provider: 'firecrawl',
      operation: 'scrape',
      status: 'error',
      url: safeTargetUrl,
      latencyMs: Date.now() - startedAt,
      error: isAbortOrTimeoutError(err)
        ? 'Firecrawl scrape request timed out'
        : sanitizeProviderError('Firecrawl scrape', undefined, err instanceof Error ? err.message : 'Network error'),
    };
  } finally {
    if (slotAcquired) {
      releaseFirecrawlScrapeSlot();
    }
  }
}

/**
 * Bright Data SERP API (POST https://api.brightdata.com/request)
 * - Free tier: 5,000 free SERP credits/month (renewed on the 1st, no rollover, failed requests not billed)
 * - Checks BOTH !res.ok AND x-brd-error response header
 * - Parses organic, news, news_results defensively
 * - Strict 4500ms timeout
 */
export async function searchWithBrightDataSerp(options: ProviderSearchOptions): Promise<ProviderSearchResult> {
  const startedAt = Date.now();
  const apiKey = (process.env.BRIGHTDATA_API_KEY || '').trim();
  const zone = (process.env.BRIGHTDATA_SERP_ZONE || '').trim();
  if (apiKey.length <= 5 || !zone) {
    return {
      provider: 'brightdata',
      operation: 'search',
      status: 'unconfigured',
      results: [],
      latencyMs: 0,
      error: 'BRIGHTDATA_API_KEY or BRIGHTDATA_SERP_ZONE not configured',
    };
  }

  const cleanQuery = String(options.query || '').trim().slice(0, 400);
  if (!cleanQuery) {
    return {
      provider: 'brightdata',
      operation: 'search',
      status: 'error',
      results: [],
      latencyMs: 0,
      error: 'Empty search query',
    };
  }

  const isHindi = options.language === 'hi' || /[\u0900-\u097F]/.test(cleanQuery);
  const countryCode = resolveIsoCountry(options.userLocation).toLowerCase();
  const searchParams = new URLSearchParams({
    q: cleanQuery,
    gl: countryCode,
    hl: isHindi ? 'hi' : 'en',
    brd_json: '1',
  });
  if (options.isNews) {
    searchParams.set('tbm', 'nws');
  }
  const targetUrl = `https://www.google.com/search?${searchParams.toString()}`;

  try {
    // Use brd_json=1 in URL only — omit conflicting data_format from JSON body
    const res = await fetch('https://api.brightdata.com/request', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        zone,
        url: targetUrl,
        format: 'raw',
      }),
      signal: AbortSignal.timeout(SEARCH_PROVIDER_TIMEOUT_MS),
    });

    const brdError = res.headers?.get?.('x-brd-error')?.trim() || '';
    if (!res.ok || brdError) {
      const errDetail = await extractSanitizedUpstreamError(res, brdError || undefined);
      const safeErr = sanitizeProviderError('Bright Data SERP', res.status, errDetail || undefined);
      console.warn('[Bright Data SERP Search Warning]:', safeErr);
      return {
        provider: 'brightdata',
        operation: 'search',
        status: 'error',
        results: [],
        latencyMs: Date.now() - startedAt,
        httpStatus: res.status,
        error: safeErr,
      };
    }

    let parsedPayload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (parsedPayload && typeof parsedPayload.body === 'string') {
      try {
        parsedPayload = JSON.parse(parsedPayload.body) as Record<string, unknown>;
      } catch {
        // leave as outer payload
      }
    }

    const rawRecords: Array<Record<string, unknown>> = [];
    if (parsedPayload) {
      for (const list of [
        parsedPayload.news,
        parsedPayload.news_results,
        parsedPayload.organic,
      ]) {
        if (Array.isArray(list)) {
          for (const entry of list) {
            if (entry && typeof entry === 'object') {
              rawRecords.push(entry as Record<string, unknown>);
            }
          }
        }
      }
    }

    const results: NewsArticleRecord[] = [];

    for (const item of rawRecords) {
      const safeUrl = toSafeHttpString(item?.link ?? item?.url);
      if (!safeUrl) continue;

      const title = String(item?.title || '').trim() || extractCleanHostname(safeUrl);
      const rawSnippet =
        typeof item?.description === 'string' && item.description.trim()
          ? item.description
          : typeof item?.snippet === 'string' && item.snippet.trim()
          ? item.snippet
          : title;
      const snippet = rawSnippet.replace(/\s+/g, ' ').trim().slice(0, 420);
      const rawSource = typeof item?.source === 'string' && item.source.trim()
        ? item.source.trim()
        : extractCleanHostname(safeUrl);
      const rawDate = item?.date ?? item?.published_date ?? item?.publishedDate;
      const pubDate = typeof rawDate === 'string' && rawDate.trim() ? rawDate.trim() : '';

      results.push({
        title,
        snippet,
        url: safeUrl,
        link: safeUrl,
        source: rawSource,
        date: pubDate,
        pubDate,
        engine: 'brightdata',
      });
    }

    return {
      provider: 'brightdata',
      operation: 'search',
      status: 'success',
      results: results.slice(0, 8),
      latencyMs: Date.now() - startedAt,
      httpStatus: res.status,
    };
  } catch (err: unknown) {
    return {
      provider: 'brightdata',
      operation: 'search',
      status: 'error',
      results: [],
      latencyMs: Date.now() - startedAt,
      error: isAbortOrTimeoutError(err)
        ? 'Bright Data SERP request timed out'
        : sanitizeProviderError('Bright Data SERP', undefined, err instanceof Error ? err.message : 'Network error'),
    };
  }
}
