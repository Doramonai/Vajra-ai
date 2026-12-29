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
}

export interface ProviderSearchResult {
  provider: PaidSearchProviderId;
  status: 'success' | 'error' | 'unconfigured';
  results: NewsArticleRecord[];
  latencyMs: number;
  httpStatus?: number;
  error?: string;
}

export interface FirecrawlScrapeResult {
  status: 'success' | 'error' | 'unconfigured' | 'blocked';
  url: string;
  title?: string;
  markdown?: string;
  latencyMs: number;
  httpStatus?: number;
  error?: string;
}

export function isExaConfigured(): boolean {
  const key = process.env.EXA_API_KEY;
  return Boolean(key && key.trim().length > 5);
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
  if (regionMatch?.[1]) return regionMatch[1].toUpperCase();
  if (/^[A-Za-z]{2}$/.test(trimmed)) return trimmed.toUpperCase();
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

function sanitizeProviderError(providerLabel: string, status?: number, detail?: string): string {
  if (status === 401 || status === 403 || status === 407) {
    return `${providerLabel} authentication failed — check server secret`;
  }
  if (status === 402) {
    return `${providerLabel} monthly free credits exhausted — wait for monthly renewal`;
  }
  if (status === 429) {
    return `${providerLabel} rate limit or credit quota reached — fallback active`;
  }
  const cleanDetail = detail ? redactSecretPatterns(sanitizeErrorMessage(detail)) : '';
  if (cleanDetail && /timeout|timed\s*out|aborted/i.test(cleanDetail)) {
    return `${providerLabel} request timed out`;
  }
  if (typeof status === 'number' && status >= 400) {
    return `${providerLabel} HTTP ${status}${cleanDetail ? `: ${cleanDetail.slice(0, 120)}` : ''}`;
  }
  return cleanDetail ? `${providerLabel} error: ${cleanDetail.slice(0, 120)}` : `${providerLabel} request failed`;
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
  const apiKey = (process.env.EXA_API_KEY || '').trim();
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
      await res.text().catch(() => '');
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
 * - Uses type: 'auto' (never 'lite' with maxAgeHours), userLocation ISO code, contents: { highlights: true, maxAgeHours }
 * - Optional startPublishedDate (ISO 8601) only when caller computed a recency window
 * - Strict 8000ms timeout
 */
export async function searchWithExa(options: ProviderSearchOptions): Promise<ProviderSearchResult> {
  const startedAt = Date.now();
  const apiKey = (process.env.EXA_API_KEY || '').trim();
  if (apiKey.length <= 5) {
    return {
      provider: 'exa',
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
      status: 'error',
      results: [],
      latencyMs: 0,
      error: 'Empty search query',
    };
  }

  const userLocation = resolveIsoCountry(options.userLocation);
  const startPublishedDate = computeStartPublishedDateIso(options.timeRange);
  const requestBody: Record<string, unknown> = {
    query: cleanQuery,
    type: 'auto',
    numResults: 6,
    userLocation,
    contents: {
      highlights: true,
      maxAgeHours: options.strictLive60s ? 0 : 1,
    },
  };
  if (startPublishedDate) {
    requestBody.startPublishedDate = startPublishedDate;
  }

  try {
    const res = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      await res.text().catch(() => '');
      return {
        provider: 'exa',
        status: 'error',
        results: [],
        latencyMs: Date.now() - startedAt,
        httpStatus: res.status,
        error: sanitizeProviderError('Exa AI', res.status),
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
      status: 'success',
      results,
      latencyMs: Date.now() - startedAt,
      httpStatus: res.status,
    };
  } catch (err: unknown) {
    return {
      provider: 'exa',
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
 * - Strict 8000ms timeout
 */
export async function searchWithFirecrawl(options: ProviderSearchOptions): Promise<ProviderSearchResult> {
  const startedAt = Date.now();
  const apiKey = (process.env.FIRECRAWL_API_KEY || '').trim();
  if (apiKey.length <= 5) {
    return {
      provider: 'firecrawl',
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
      status: 'error',
      results: [],
      latencyMs: 0,
      error: 'Empty search query',
    };
  }

  const dateWindow = computeFirecrawlDateWindow(options.timeRange);
  const requestBody: Record<string, unknown> = {
    query: cleanQuery,
    limit: 5,
    sources: options.isNews ? ['web', 'news'] : ['web'],
  };
  if (dateWindow) {
    requestBody.date = dateWindow;
  }

  try {
    const res = await fetch('https://api.firecrawl.dev/v2/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      await res.text().catch(() => '');
      return {
        provider: 'firecrawl',
        status: 'error',
        results: [],
        latencyMs: Date.now() - startedAt,
        httpStatus: res.status,
        error: sanitizeProviderError('Firecrawl v2', res.status),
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

      const title = String(item?.title || '').trim() || extractCleanHostname(safeUrl);
      const rawSnippet =
        typeof item?.description === 'string' && item.description.trim()
          ? item.description
          : typeof item?.snippet === 'string' && item.snippet.trim()
          ? item.snippet
          : typeof item?.markdown === 'string' && item.markdown.trim()
          ? item.markdown
          : title;
      const snippet = rawSnippet.replace(/\s+/g, ' ').trim().slice(0, 420);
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

    return {
      provider: 'firecrawl',
      status: 'success',
      results,
      latencyMs: Date.now() - startedAt,
      httpStatus: res.status,
    };
  } catch (err: unknown) {
    return {
      provider: 'firecrawl',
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

async function acquireFirecrawlScrapeSlot(): Promise<void> {
  if (activeFirecrawlScrapes < 2) {
    activeFirecrawlScrapes += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    firecrawlScrapeWaiters.push(() => {
      activeFirecrawlScrapes += 1;
      resolve();
    });
  });
}

function releaseFirecrawlScrapeSlot(): void {
  activeFirecrawlScrapes = Math.max(0, activeFirecrawlScrapes - 1);
  const next = firecrawlScrapeWaiters.shift();
  if (next) next();
}

/**
 * Selective Firecrawl v2 Single-URL Markdown Scrape (POST https://api.firecrawl.dev/v2/scrape)
 * - Bounded concurrency max 2
 * - Strict 5500ms timeout
 * - SSRF-validated public http(s) URL only
 */
export async function scrapeUrlWithFirecrawl(rawUrl: string): Promise<FirecrawlScrapeResult> {
  const startedAt = Date.now();
  const apiKey = (process.env.FIRECRAWL_API_KEY || '').trim();
  if (apiKey.length <= 5) {
    return {
      status: 'unconfigured',
      url: String(rawUrl || ''),
      latencyMs: 0,
      error: 'FIRECRAWL_API_KEY not configured',
    };
  }

  const urlCheck = isSafePublicHttpUrl(rawUrl);
  if (!urlCheck.safe || !urlCheck.url) {
    return {
      status: 'blocked',
      url: String(rawUrl || ''),
      latencyMs: 0,
      error: urlCheck.reason || 'Blocked unsafe URL',
    };
  }
  const safeTargetUrl = urlCheck.url.toString();

  await acquireFirecrawlScrapeSlot();
  try {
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
      signal: AbortSignal.timeout(5500),
    });

    if (!res.ok) {
      await res.text().catch(() => '');
      return {
        status: 'error',
        url: safeTargetUrl,
        latencyMs: Date.now() - startedAt,
        httpStatus: res.status,
        error: sanitizeProviderError('Firecrawl scrape', res.status),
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

    return {
      status: markdown ? 'success' : 'error',
      url: safeTargetUrl,
      title,
      markdown: markdown.slice(0, 6000),
      latencyMs: Date.now() - startedAt,
      httpStatus: res.status,
      ...(markdown ? {} : { error: 'Firecrawl scrape returned empty markdown' }),
    };
  } catch (err: unknown) {
    return {
      status: 'error',
      url: safeTargetUrl,
      latencyMs: Date.now() - startedAt,
      error: isAbortOrTimeoutError(err)
        ? 'Firecrawl scrape request timed out'
        : sanitizeProviderError('Firecrawl scrape', undefined, err instanceof Error ? err.message : 'Network error'),
    };
  } finally {
    releaseFirecrawlScrapeSlot();
  }
}

/**
 * Bright Data SERP API (POST https://api.brightdata.com/request)
 * - Free tier: 5,000 free SERP credits/month (renewed on the 1st, no rollover, failed requests not billed)
 * - Checks BOTH !res.ok AND x-brd-error response header
 * - Parses organic, news, news_results defensively
 * - Strict 9000ms timeout
 */
export async function searchWithBrightDataSerp(options: ProviderSearchOptions): Promise<ProviderSearchResult> {
  const startedAt = Date.now();
  const apiKey = (process.env.BRIGHTDATA_API_KEY || '').trim();
  const zone = (process.env.BRIGHTDATA_SERP_ZONE || '').trim();
  if (apiKey.length <= 5 || !zone) {
    return {
      provider: 'brightdata',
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
        data_format: 'parsed_light',
      }),
      signal: AbortSignal.timeout(9000),
    });

    const brdError = res.headers?.get?.('x-brd-error')?.trim() || '';
    if (!res.ok || brdError) {
      await res.text().catch(() => '');
      return {
        provider: 'brightdata',
        status: 'error',
        results: [],
        latencyMs: Date.now() - startedAt,
        httpStatus: res.status,
        error: sanitizeProviderError('Bright Data SERP', res.status, brdError || undefined),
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
      status: 'success',
      results: results.slice(0, 8),
      latencyMs: Date.now() - startedAt,
      httpStatus: res.status,
    };
  } catch (err: unknown) {
    return {
      provider: 'brightdata',
      status: 'error',
      results: [],
      latencyMs: Date.now() - startedAt,
      error: isAbortOrTimeoutError(err)
        ? 'Bright Data SERP request timed out'
        : sanitizeProviderError('Bright Data SERP', undefined, err instanceof Error ? err.message : 'Network error'),
    };
  }
}
