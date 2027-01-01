/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { redactSecretPatterns, safeFetchPublicUrl, sanitizeErrorMessage } from '../securityShield.ts';
import { executeWikipediaTool } from './geoWeatherTools.ts';
import {
  deriveQueryLanguagesFromScript,
  type SemanticSearchTimeRange,
  type SemanticSearchType,
} from '../intentDetection.ts';
import { fetchPublicUrl } from '../../server/urlReader.ts';

export interface NewsArticleRecord {
  title: string;
  snippet: string;
  url: string;
  link: string;
  source: string;
  date: string;
  pubDate: string;
  engine: 'duckduckgo' | 'google_news_rss' | 'bing_news_rss' | 'tavily' | 'exa' | 'firecrawl' | 'brightdata' | 'market' | 'web';
}

export interface WebSearchResult {
  status: 'success' | 'error';
  query: string;
  results: Array<{ title: string; snippet: string; url: string; source?: string; date?: string; pubDate?: string }>;
  verifiedArticles?: NewsArticleRecord[];
  currentDate?: string;
  source: string;
  error?: string;
}

export interface SemanticQueryPlan {
  primaryEntity: string;
  primaryEntityLatin: string;
  queries: string[];
}

export interface EntityMatchEvaluation {
  primaryEntity: string;
  primaryEntityLatin: string;
  matchedArticles: NewsArticleRecord[];
  unrelatedArticles: NewsArticleRecord[];
  orderedArticles: NewsArticleRecord[];
  hasExactEntityMatch: boolean;
  usedSemanticAiCheck: boolean;
}

function normalizeForEntityCheck(value: string): string {
  return String(value || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, ' ')
    .trim();
}

function matchesEntityTextStructurally(haystackNorm: string, entityNorm: string): boolean {
  if (!haystackNorm || !entityNorm) return false;
  if (haystackNorm.includes(entityNorm)) return true;
  const parts = entityNorm.split(' ').filter((p) => p.length >= 2);
  if (parts.length >= 2) {
    return parts.every((p) => haystackNorm.includes(p));
  }
  return false;
}

/**
 * Structural entity-match partitioner (zero keyword/stop-word lists).
 * Used as a deterministic fallback when semantic LLM verification is unavailable,
 * and to keep exact-entity results cleanly separated from same-area drift.
 */
export function partitionArticlesByEntityMatch(
  articles: NewsArticleRecord[],
  primaryEntity?: string,
  primaryEntityLatin?: string
): EntityMatchEvaluation {
  const cleanPrimary = String(primaryEntity || '').trim();
  const cleanLatin = String(primaryEntityLatin || '').trim();
  const primaryNorm = normalizeForEntityCheck(cleanPrimary);
  const latinNorm = normalizeForEntityCheck(cleanLatin);

  if (!primaryNorm && !latinNorm) {
    return {
      primaryEntity: '',
      primaryEntityLatin: '',
      matchedArticles: [...articles],
      unrelatedArticles: [],
      orderedArticles: [...articles],
      hasExactEntityMatch: articles.length > 0,
      usedSemanticAiCheck: false,
    };
  }

  const matchedArticles: NewsArticleRecord[] = [];
  const unrelatedArticles: NewsArticleRecord[] = [];
  for (const article of articles) {
    const haystackNorm = normalizeForEntityCheck(`${article.title || ''} ${article.snippet || ''}`);
    const isMatch =
      (primaryNorm.length >= 2 && matchesEntityTextStructurally(haystackNorm, primaryNorm)) ||
      (latinNorm.length >= 2 && matchesEntityTextStructurally(haystackNorm, latinNorm));
    if (isMatch) {
      matchedArticles.push(article);
    } else {
      unrelatedArticles.push(article);
    }
  }

  return {
    primaryEntity: cleanPrimary,
    primaryEntityLatin: cleanLatin,
    matchedArticles,
    unrelatedArticles,
    orderedArticles: [...matchedArticles, ...unrelatedArticles],
    hasExactEntityMatch: matchedArticles.length > 0,
    usedSemanticAiCheck: false,
  };
}

/**
 * Builds an explicit grounding directive telling the synthesis model whether
 * retrieved sources actually cover the user's primary target entity.
 */
export function buildEntityVerificationDirective(
  evaluation: Pick<EntityMatchEvaluation, 'primaryEntity' | 'primaryEntityLatin' | 'hasExactEntityMatch'>
): string {
  const entityLabel = [evaluation.primaryEntity, evaluation.primaryEntityLatin]
    .map((s) => String(s || '').trim())
    .filter((s, idx, arr) => s.length > 0 && arr.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === idx)
    .join(' / ');
  if (!entityLabel) return '';

  if (evaluation.hasExactEntityMatch) {
    return (
      `\n🎯 STRICT ENTITY LOCK (${entityLabel}):\n` +
      `Only use the verified sources above that actually cover "${entityLabel}". Do NOT blend details from unrelated incidents that only share the same city, district, or date.`
    );
  }

  return (
    `\n🚫 ENTITY NOT FOUND IN VERIFIED SOURCES (${entityLabel}):\n` +
    `NONE of the retrieved verified sources confirm information or news about "${entityLabel}".\n` +
    `You MUST explicitly state in the user's language that no verified live source confirms news or details about "${entityLabel}".\n` +
    `NEVER substitute, merge, or present a different person's or unrelated same-city/same-date incident as the answer to "${entityLabel}".`
  );
}

export interface EntityLockedAnglesValidationResult {
  queries: string[];
  droppedCount: number;
  usedFallback: boolean;
}

function normalizeQueryAngleKey(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Post-generation validation guard for generate3AngleSearchQueries().
 * Ensures returned query angles are non-empty, deduplicated, and preserve the
 * primary target entity verbatim (both original script and Latin transliteration
 * when present). Falls back cleanly to exact entity-anchored angles if the planner
 * drops the entity or emits empty/malformed angles.
 */
export function validateEntityLockedQueryAngles(params: {
  originalQuery: string;
  primaryEntity?: string;
  primaryEntityLatin?: string;
  candidateAngles: ReadonlyArray<unknown>;
  maxAngles?: number;
}): EntityLockedAnglesValidationResult {
  const cleanOriginal = String(params.originalQuery || '').trim().replace(/\s+/g, ' ');
  const cleanEntity = String(params.primaryEntity || '').trim().replace(/\s+/g, ' ');
  const cleanLatin = String(params.primaryEntityLatin || '').trim().replace(/\s+/g, ' ');
  const maxAngles = Math.max(1, Math.min(5, Math.floor(params.maxAngles ?? 3)));

  if (!cleanOriginal) {
    return { queries: [], droppedCount: params.candidateAngles.length, usedFallback: true };
  }

  const originalKey = normalizeQueryAngleKey(cleanOriginal);
  const entityKey = normalizeQueryAngleKey(cleanEntity);
  const latinKey = normalizeQueryAngleKey(cleanLatin);
  const entityHasNonLatin = Boolean(
    cleanEntity && /[^\u0000-\u024F\s\d\p{P}\p{S}]/u.test(cleanEntity)
  );

  const seen = new Set<string>([originalKey]);
  const kept: string[] = [];
  let droppedCount = 0;

  for (const raw of params.candidateAngles) {
    if (typeof raw !== 'string') {
      droppedCount++;
      continue;
    }
    const candidate = raw.trim().replace(/\s+/g, ' ');
    if (!candidate || candidate.length < 2) {
      droppedCount++;
      continue;
    }
    const candKey = normalizeQueryAngleKey(candidate);
    if (!candKey || seen.has(candKey)) {
      droppedCount++;
      continue;
    }

    if (entityKey) {
      const hasOriginalEntity = candKey.includes(entityKey);
      const hasLatinEntity = Boolean(latinKey && candKey.includes(latinKey));
      if (!hasOriginalEntity && !hasLatinEntity) {
        droppedCount++;
        continue;
      }
    }

    seen.add(candKey);
    kept.push(candidate);
    if (kept.length >= maxAngles - 1) break;
  }

  const result = [cleanOriginal, ...kept];
  let usedFallback = kept.length === 0;

  // Guarantee original-script entity appears in at least one angle
  if (cleanEntity && entityKey) {
    const hasOrig = result.some((q) => normalizeQueryAngleKey(q).includes(entityKey));
    if (!hasOrig && !seen.has(entityKey)) {
      if (result.length >= maxAngles) result[result.length - 1] = cleanEntity;
      else result.push(cleanEntity);
      seen.add(entityKey);
      usedFallback = true;
    }
  }

  // Guarantee Latin transliteration appears when target entity uses non-Latin script
  if (entityHasNonLatin && cleanLatin && latinKey) {
    const hasLat = result.some((q) => normalizeQueryAngleKey(q).includes(latinKey));
    if (!hasLat && !seen.has(latinKey)) {
      if (result.length >= maxAngles) result[result.length - 1] = cleanLatin;
      else result.push(cleanLatin);
      seen.add(latinKey);
      usedFallback = true;
    }
  }

  return {
    queries: result.slice(0, maxAngles),
    droppedCount,
    usedFallback,
  };
}

export function getRuntimeCurrentDateString(now: Date = new Date()): string {
  return now.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function extractSourceDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return 'Web Source';
  }
}

export function isWithinTimeRange(
  rawDateStr?: string | null,
  timeRange: SemanticSearchTimeRange = 'any',
  nowMs: number = Date.now()
): boolean {
  if (timeRange === 'any') return true;
  if (!rawDateStr || typeof rawDateStr !== 'string') return false;
  const trimmed = rawDateStr.trim();
  if (!trimmed) return false;
  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) return false;
  const maxAgeMs =
    timeRange === '24h'
      ? 24 * 60 * 60 * 1000
      : timeRange === '7d'
      ? 7 * 24 * 60 * 60 * 1000
      : 30 * 24 * 60 * 60 * 1000;
  const maxFutureSkewMs = 6 * 60 * 60 * 1000;
  return nowMs - parsedMs <= maxAgeMs && parsedMs - nowMs <= maxFutureSkewMs;
}

export function isWithinLast24Hours(rawDateStr?: string | null, nowMs: number = Date.now()): boolean {
  return isWithinTimeRange(rawDateStr, '24h', nowMs);
}

export function canonicalizeSearchUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return trimmed;
    const hostLower = parsed.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, '');
    if (hostLower === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      if (/^[a-zA-Z0-9_-]{11}$/.test(seg)) return `yt:${seg}`;
    } else if (
      hostLower === 'youtube.com' ||
      hostLower === 'youtube-nocookie.com' ||
      hostLower === 'music.youtube.com'
    ) {
      const vParam = (parsed.searchParams.get('v') || '').trim();
      if (/^[a-zA-Z0-9_-]{11}$/.test(vParam)) return `yt:${vParam}`;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (
        parts.length >= 2 &&
        (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'v') &&
        /^[a-zA-Z0-9_-]{11}$/.test(parts[1])
      ) {
        return `yt:${parts[1]}`;
      }
    }
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      const lk = key.toLowerCase();
      if (
        lk.startsWith('utm_') ||
        lk === 'fbclid' ||
        lk === 'gclid' ||
        lk === 'mc_cid' ||
        lk === 'mc_eid' ||
        lk === 'ocid' ||
        lk === 'cmpid' ||
        lk === 'ref' ||
        lk === 'ref_src' ||
        lk === 'si'
      ) {
        parsed.searchParams.delete(key);
      }
    }
    const normalizedPath = (parsed.pathname.toLowerCase().replace(/\/+$/, '') || '/');
    parsed.pathname = normalizedPath;
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

function scoreArticleRelevanceAndRecency(
  article: NewsArticleRecord,
  queryTokens: string[],
  nowMs: number,
  targetEntity?: string,
  targetEntityLatin?: string
): number {
  const titleLower = String(article.title || '').toLowerCase();
  const snippetLower = String(article.snippet || '').toLowerCase();
  let matchScore = 0;
  for (const tok of queryTokens) {
    if (titleLower.includes(tok)) matchScore += 3;
    else if (snippetLower.includes(tok)) matchScore += 1;
  }
  const primaryNorm = normalizeForEntityCheck(targetEntity || '');
  const latinNorm = normalizeForEntityCheck(targetEntityLatin || '');
  if (primaryNorm.length >= 2 || latinNorm.length >= 2) {
    const titleNorm = normalizeForEntityCheck(article.title || '');
    const snippetNorm = normalizeForEntityCheck(article.snippet || '');
    const entityInTitle =
      (primaryNorm.length >= 2 && matchesEntityTextStructurally(titleNorm, primaryNorm)) ||
      (latinNorm.length >= 2 && matchesEntityTextStructurally(titleNorm, latinNorm));
    const entityInSnippet =
      (primaryNorm.length >= 2 && matchesEntityTextStructurally(snippetNorm, primaryNorm)) ||
      (latinNorm.length >= 2 && matchesEntityTextStructurally(snippetNorm, latinNorm));
    if (entityInTitle) matchScore += 25;
    else if (entityInSnippet) matchScore += 15;
  }
  const parsedMs = article.pubDate ? Date.parse(article.pubDate) : NaN;
  const recencyBonus = Number.isNaN(parsedMs)
    ? 0
    : Math.max(0, 1 - Math.max(0, nowMs - parsedMs) / (30 * 24 * 60 * 60 * 1000)) * 2;
  return matchScore + recencyBonus;
}

function decodeHtmlEntities(input: string): string {
  return (input || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function unwrapDuckDuckGoUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  let candidate = rawUrl.trim();
  if (candidate.startsWith('//')) candidate = `https:${candidate}`;
  if (candidate.startsWith('/l/?') || candidate.includes('duckduckgo.com/l/?')) {
    try {
      const full = candidate.startsWith('http') ? candidate : `https://duckduckgo.com${candidate}`;
      const u = new URL(full);
      const uddg = u.searchParams.get('uddg');
      if (uddg) return decodeURIComponent(uddg);
    } catch {
      // fall through
    }
  }
  return candidate;
}

function parseDuckDuckGoHtmlResults(html: string): NewsArticleRecord[] {
  const results: NewsArticleRecord[] = [];
  if (!html || /anomaly|g-recaptcha|bots use/i.test(html)) return results;

  const linkRegex = /<a[^>]*class=["'][^"']*result__a[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<(?:a|div|span)[^>]*class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/gi;
  const timestampRegex = /<(?:span|div)[^>]*class=["'][^"']*result__timestamp[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|div)>/gi;

  const links: Array<{ url: string; title: string; idx: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null && links.length < 10) {
    const url = unwrapDuckDuckGoUrl(decodeHtmlEntities(m[1]));
    const title = decodeHtmlEntities(m[2]);
    if (url && title && url.startsWith('http') && !url.includes('duckduckgo.com/y.js')) {
      links.push({ url, title, idx: m.index });
    }
  }

  const snippets: Array<{ snippet: string; idx: number }> = [];
  while ((m = snippetRegex.exec(html)) !== null) {
    const snippet = decodeHtmlEntities(m[1]);
    if (snippet) snippets.push({ snippet, idx: m.index });
  }

  const timestamps: Array<{ date: string; idx: number }> = [];
  while ((m = timestampRegex.exec(html)) !== null) {
    const date = decodeHtmlEntities(m[1]);
    if (date) timestamps.push({ date, idx: m.index });
  }

  const fallbackRecentIso = new Date().toISOString();
  for (let i = 0; i < links.length && results.length < 8; i++) {
    const l = links.at(i);
    if (!l) continue;
    const nextIdx = links.at(i + 1)?.idx ?? html.length;
    const matchedSnippet = snippets.find((s) => s.idx > l.idx && s.idx < nextIdx)?.snippet || '';
    const matchedDate = timestamps.find((t) => t.idx > l.idx && t.idx < nextIdx)?.date || fallbackRecentIso;
    const source = extractSourceDomain(l.url);
    results.push({
      title: l.title,
      snippet: matchedSnippet || l.title,
      url: l.url,
      link: l.url,
      source,
      date: matchedDate,
      pubDate: matchedDate,
      engine: 'duckduckgo',
    });
  }

  return results;
}

function parseDuckDuckGoLiteResults(html: string): NewsArticleRecord[] {
  const results: NewsArticleRecord[] = [];
  if (!html || /anomaly|g-recaptcha/i.test(html)) return results;

  const linkRegex = /<a[^>]*class=["'][^"']*result-link[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<td[^>]*class=["'][^"']*result-snippet[^"']*["'][^>]*>([\s\S]*?)<\/td>/gi;

  const links: Array<{ url: string; title: string; idx: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null && links.length < 10) {
    const url = unwrapDuckDuckGoUrl(decodeHtmlEntities(m[1]));
    const title = decodeHtmlEntities(m[2]);
    if (url && title && url.startsWith('http') && !url.includes('duckduckgo.com/y.js')) {
      links.push({ url, title, idx: m.index });
    }
  }

  const snippets: Array<{ snippet: string; idx: number }> = [];
  while ((m = snippetRegex.exec(html)) !== null) {
    const snippet = decodeHtmlEntities(m[1]);
    if (snippet) snippets.push({ snippet, idx: m.index });
  }

  const fallbackRecentIso = new Date().toISOString();
  for (let i = 0; i < links.length && results.length < 6; i++) {
    const l = links.at(i);
    if (!l) continue;
    const nextIdx = links.at(i + 1)?.idx ?? html.length;
    const matchedSnippet = snippets.find((s) => s.idx > l.idx && s.idx < nextIdx)?.snippet || '';
    const source = extractSourceDomain(l.url);
    results.push({
      title: l.title,
      snippet: matchedSnippet || l.title,
      url: l.url,
      link: l.url,
      source,
      date: fallbackRecentIso,
      pubDate: fallbackRecentIso,
      engine: 'duckduckgo',
    });
  }

  return results;
}

export function parseGoogleNewsRss(
  xml: string,
  options: { strict24h?: boolean; timeRange?: SemanticSearchTimeRange; nowMs?: number } = {}
): NewsArticleRecord[] {
  const effectiveTimeRange: SemanticSearchTimeRange =
    options.timeRange ?? (options.strict24h === true ? '24h' : 'any');
  const nowMs = options.nowMs ?? Date.now();
  const results: NewsArticleRecord[] = [];
  if (!xml || !xml.includes('<item>')) return results;

  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRegex.exec(xml)) !== null && results.length < 10) {
    const block = m[1];
    const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
    const rawLink = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '';
    const rawDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '';
    const rawSource = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || '';
    const rawDesc = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || '';

    const title = decodeHtmlEntities(rawTitle.replace(/<!\[CDATA\[|\]\]>/g, ''));
    const url = decodeHtmlEntities(rawLink.replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
    const dateStr = decodeHtmlEntities(rawDate.replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
    const sourceStr = decodeHtmlEntities(rawSource.replace(/<!\[CDATA\[|\]\]>/g, '')).trim() || extractSourceDomain(url);
    const descStr = decodeHtmlEntities(rawDesc.replace(/<!\[CDATA\[|\]\]>/g, ''));

    if (!title || !url.startsWith('http')) continue;
    if (effectiveTimeRange !== 'any' && !isWithinTimeRange(dateStr, effectiveTimeRange, nowMs)) {
      continue;
    }

    results.push({
      title,
      snippet: descStr && descStr.length > 20 ? descStr.slice(0, 320) : `${sourceStr} [${dateStr || 'Today'}]: ${title}`,
      url,
      link: url,
      source: sourceStr,
      date: dateStr,
      pubDate: dateStr,
      engine: 'google_news_rss',
    });
  }
  return results;
}

export function parseBingRssResults(
  xml: string,
  query: string,
  options: { strict24h?: boolean; timeRange?: SemanticSearchTimeRange; nowMs?: number } = {}
): NewsArticleRecord[] {
  const effectiveTimeRange: SemanticSearchTimeRange =
    options.timeRange ?? (options.strict24h === true ? '24h' : 'any');
  const nowMs = options.nowMs ?? Date.now();
  const results: NewsArticleRecord[] = [];
  if (!xml || !xml.includes('<item>')) return results;
  const queryTerms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && /[\p{L}\p{N}]/u.test(w));

  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRegex.exec(xml)) !== null && results.length < 8) {
    const block = m[1];
    const title = decodeHtmlEntities((block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, ''));
    const url = decodeHtmlEntities((block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
    const snippet = decodeHtmlEntities((block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, ''));
    const dateStr = decodeHtmlEntities((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
    const sourceStr =
      decodeHtmlEntities((block.match(/<(?:News:Source|source)[^>]*>([\s\S]*?)<\/(?:News:Source|source)>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '')).trim() ||
      extractSourceDomain(url);

    if (!title || !url.startsWith('http')) continue;
    if (effectiveTimeRange !== 'any' && !isWithinTimeRange(dateStr, effectiveTimeRange, nowMs)) {
      continue;
    }

    const combined = `${title} ${snippet}`.toLowerCase();
    if (queryTerms.length > 0 && !queryTerms.some((t) => combined.includes(t))) continue;

    results.push({
      title,
      snippet: snippet || title,
      url,
      link: url,
      source: sourceStr,
      date: dateStr,
      pubDate: dateStr,
      engine: 'bing_news_rss',
    });
  }
  return results;
}

export function isConsumerEdibleOilQuery(query: string): boolean {
  const q = (query || '').trim();
  if (!q) return false;
  if (/\b(?:crude|brent|wti|opec|barrel|mcx)\b|कच्चा\s*तेल|क्रूड/i.test(q)) {
    return false;
  }
  return /\b(?:fortune|saffola|dhara|sundrop|patanjali|emami|figaro|borges|mustard|sarso|sarson|soyabean|soybean|sunflower|groundnut|peanut|coconut|olive|sesame|til|rice\s*bran|palm\s*oil|castor|almond|amla|hair\s*oil|cooking\s*oil|edible\s*oil|refined\s*oil|parachute|indulekha|navratna|bajaj\s*almond)\b|फॉर्च्यून|सफोला|धारा|सरसों|रिफाइंड|मूंगफली|नारियल|तिल|खाना|खाने\s*का\s*तेल|बालों\s*का\s*तेल/i.test(
    q
  );
}

const HINDI_SEARCH_GLOSSARY: Array<[RegExp, string]> = [
  [/फॉर्च्यून/g, 'Fortune'],
  [/सफोला/g, 'Saffola'],
  [/धारा/g, 'Dhara'],
  [/पतंजलि/g, 'Patanjali'],
  [/अमूल/g, 'Amul'],
  [/टाटा/g, 'Tata'],
  [/डाबर/g, 'Dabur'],
  [/आशीर्वाद/g, 'Aashirvaad'],
  [/मैगी/g, 'Maggi'],
  [/पारले/g, 'Parle'],
  [/बिटानिया|ब्रिटानिया/g, 'Britannia'],
  [/हल्दीराम/g, 'Haldiram'],
  [/सैमसंग/g, 'Samsung'],
  [/आईफोन|आइफोन/g, 'iPhone'],
  [/पैरासिटामोल/g, 'Paracetamol'],
  [/डोलो/g, 'Dolo'],
  [/सरसों/g, 'mustard'],
  [/रिफाइंड/g, 'refined'],
  [/सोयाबीन/g, 'soyabean'],
  [/सूरजमुखी/g, 'sunflower'],
  [/मूंगफली/g, 'groundnut'],
  [/नारियल/g, 'coconut'],
  [/तेल/g, 'oil'],
  [/घी/g, 'ghee'],
  [/दूध/g, 'milk'],
  [/मक्खन|बटर/g, 'butter'],
  [/नमक/g, 'salt'],
  [/चीनी|शक्कर/g, 'sugar'],
  [/चावल/g, 'rice'],
  [/आटा/g, 'atta flour'],
  [/दाल/g, 'dal'],
  [/चाय/g, 'tea'],
  [/कॉफी/g, 'coffee'],
  [/दवाई|दवा|गोली/g, 'medicine tablet'],
  [/किताब|पुस्तक/g, 'book'],
  [/मोबाइल|फ़ोन|फोन/g, 'mobile phone'],
  [/बाइक/g, 'bike'],
  [/कार/g, 'car'],
  [/पेट्रोल/g, 'petrol'],
  [/डीजल|डीज़ल/g, 'diesel'],
  [/सिलेंडर/g, 'lpg gas cylinder'],
  [/लीटर/g, 'litre'],
  [/किलो|किग्रा/g, 'kg'],
  [/ग्राम/g, 'gram'],
  [/प्राइस|कीमत|दाम|भाव|रेट|कितने|कितना|मोल/g, 'price'],
  [/रुपये|रुपए|रुपया/g, 'INR'],
  [/भारत|इंडिया/g, 'India'],
  [/आज/g, 'today'],
  [/ताज़ा|ताजा|लेटेस्ट/g, 'latest'],
  [/खबरें|खबर|समाचार/g, 'news'],
  [/रिव्यू/g, 'review'],
  [/फीचर्स|स्पेसिफिकेशन/g, 'specifications'],
  [/(?:^|\s)(?:का|की|के|को|में|से|पर|है|हैं|था|थी|थे|क्या|कौन|कहाँ|कहां|कब|कैसे|बताओ|बताइए|बताएं|दो|दीजिए|अभी|वाला|वाली|वाले)(?=\s|$|[?।!])/g, ' '],
];

const DEVANAGARI_CONSONANTS = new Map<string, string>([
  ['क', 'k'], ['ख़', 'kh'], ['ख', 'kh'], ['ग़', 'g'], ['ग', 'g'], ['घ', 'gh'], ['ङ', 'n'],
  ['च', 'ch'], ['छ', 'chh'], ['ज़', 'z'], ['ज', 'j'], ['झ', 'jh'], ['ञ', 'n'],
  ['ट', 't'], ['ठ', 'th'], ['ड', 'd'], ['ड़', 'r'], ['ढ', 'dh'], ['ढ़', 'rh'], ['ण', 'n'],
  ['त', 't'], ['थ', 'th'], ['द', 'd'], ['ध', 'dh'], ['न', 'n'],
  ['प', 'p'], ['फ़', 'f'], ['फ', 'ph'], ['ब', 'b'], ['भ', 'bh'], ['म', 'm'],
  ['य', 'y'], ['र', 'r'], ['ल', 'l'], ['व', 'v'], ['श', 'sh'], ['ष', 'sh'], ['स', 's'], ['ह', 'h'],
]);

const DEVANAGARI_VOWELS = new Map<string, string>([
  ['अ', 'a'], ['आ', 'aa'], ['इ', 'i'], ['ई', 'ee'], ['उ', 'u'], ['ऊ', 'oo'], ['ऋ', 'ri'],
  ['ए', 'e'], ['ऐ', 'ai'], ['ओ', 'o'], ['औ', 'au'], ['ऑ', 'o'],
]);

const DEVANAGARI_MATRAS = new Map<string, string>([
  ['ा', 'a'], ['ि', 'i'], ['ी', 'ee'], ['ु', 'u'], ['ू', 'oo'], ['ृ', 'ri'],
  ['े', 'e'], ['ै', 'ai'], ['ो', 'o'], ['ौ', 'au'], ['ॉ', 'o'], ['ं', 'n'], ['ँ', 'n'], ['ः', 'h'],
]);

export function transliterateDevanagariToLatin(input: string): string {
  let out = '';
  const chars = Array.from(input);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars.at(i) || '';
    const next = chars.at(i + 1) || '';
    if (ch === '्' || ch === '़') continue;
    const vowel = DEVANAGARI_VOWELS.get(ch);
    if (vowel) {
      out += vowel;
      continue;
    }
    const matra = DEVANAGARI_MATRAS.get(ch);
    if (matra) {
      out += matra;
      continue;
    }
    const nuktaBase = next === '़' ? DEVANAGARI_CONSONANTS.get(ch + next) : undefined;
    if (nuktaBase) {
      const after = chars.at(i + 2) || '';
      out += nuktaBase;
      if (after !== '्' && !DEVANAGARI_MATRAS.has(after)) {
        out += after && /[\u0900-\u097F]/.test(after) ? 'a' : '';
      }
      i++;
      continue;
    }
    const consonant = DEVANAGARI_CONSONANTS.get(ch);
    if (consonant) {
      out += consonant;
      if (next !== '्' && !DEVANAGARI_MATRAS.has(next)) {
        out += next && /[\u0900-\u097F]/.test(next) ? 'a' : '';
      }
      continue;
    }
    if (/[\u0966-\u096F]/.test(ch)) {
      out += String(ch.charCodeAt(0) - 0x0966);
      continue;
    }
    out += ch;
  }
  return out;
}

export function normalizeLiveSearchQuery(rawQuery: string): {
  searchQuery: string;
  wasTranslated: boolean;
  isPriceOrProductQuery: boolean;
} {
  const original = (rawQuery || '').trim();
  const isPriceOrProductQuery =
    /\b(?:price|cost|mrp|rate|buy|rs|inr|rupees|specs|review|pack|litre|liter|ml|kg|gm|gram|tablet|medicine|mobile|phone|laptop|oil|ghee|atta|rice|salt|sugar|butter|milk|petrol|diesel|lpg|cylinder|ticket|plan|recharge|kimat|daam|kitne|kitna)\b|प्राइस|कीमत|दाम|भाव|रेट|कितने|कितना|रुपये|रुपए/i.test(
      original
    );

  if (!/[\u0900-\u097F]/.test(original)) {
    const cleanedLatin = original
      .replace(/[?।!]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const needsIndia =
      isPriceOrProductQuery &&
      !/\b(?:india|inr|rs|flipkart|amazon|bigbasket|usd)\b/i.test(cleanedLatin);
    return {
      searchQuery: needsIndia ? `${cleanedLatin} India` : cleanedLatin || original,
      wasTranslated: false,
      isPriceOrProductQuery,
    };
  }

  // Preserve intact Devanagari script and ALL vowel matras (\u093E-\u094F, \u0901-\u0903).
  // Only normalize outer punctuation and extra whitespace.
  const preservedDevanagari = original
    .replace(/[?।!]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    searchQuery: preservedDevanagari || original,
    wasTranslated: false,
    isPriceOrProductQuery,
  };
}

function extractProductQueryTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (t) =>
        t.length >= 2 &&
        !/^(?:price|cost|mrp|rate|india|inr|rs|today|latest|online|buy|best|for|the|and|with|per|litre|liter|pack|1l|1kg|in|of|to|tablet|tablets|capsule|capsules|syrup|medicine|oil|salt|milk|ghee|mobile|phone)$/.test(
          t
        )
    );
}

async function fetchFlipkartLiveProductListings(
  searchQuery: string,
  headers: Record<string, string>
): Promise<NewsArticleRecord[]> {
  const results: NewsArticleRecord[] = [];
  const cleanSearch = searchQuery
    .replace(/\b(?:price|cost|mrp|rate|india|inr|rs|today|online|buy)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanSearch || cleanSearch.length < 3) return results;

  try {
    const fkRes = await safeFetchPublicUrl(
      `https://www.flipkart.com/search?q=${encodeURIComponent(cleanSearch)}`,
      { headers },
      { timeoutMs: 4000 }
    );
    if (!fkRes.ok) return results;
    const html = await fkRes.text();
    const blocks = html.split(/data-id="[^"]+"/g).slice(1, 10);
    const terms = extractProductQueryTerms(cleanSearch);
    const primaryBrandTerm = terms[0] || '';
    const nowIso = new Date().toISOString();

    for (const block of blocks) {
      const titleMatch =
        block.match(/title="([^"]{6,140})"/) ||
        block.match(/alt="([^"]{6,140})"/) ||
        block.match(/class="[^"]*(?:wjcEIp|KzDlHZ|IRpwTa)[^"]*"[^>]*>([^<]{6,140})</);
      const priceMatch = block.match(/₹\s?([1-9][0-9,]{0,6})/);
      const hrefMatch = block.match(/href="(\/[^"]+\/p\/[^"]+)"/);
      if (!titleMatch?.[1] || !priceMatch?.[1]) continue;

      const title = decodeHtmlEntities(titleMatch[1]);
      const priceStr = `₹${priceMatch[1]}`;
      const lowerTitle = title.toLowerCase();
      if (primaryBrandTerm && !lowerTitle.includes(primaryBrandTerm)) {
        continue;
      }
      if (terms.length > 1 && !terms.slice(1).some((t) => lowerTitle.includes(t)) && !lowerTitle.includes(primaryBrandTerm)) {
        continue;
      }

      const visibleText = decodeHtmlEntities(block.replace(/<svg[\s\S]*?<\/svg>/gi, ' '));
      const mrpMatch = visibleText.match(/([0-9]{1,2}%\s?off)/i);
      const packInfo = visibleText.match(/\b(\d[\d.]{0,6}\s?(?:ml|l|litre|liter|g|gm|kg|pack|tablets|tablet|capsules|capsule))\b/i)?.[1];
      const fullUrl = hrefMatch?.[1]
        ? `https://www.flipkart.com${hrefMatch[1].split('&srno=')[0]}`
        : `https://www.flipkart.com/search?q=${encodeURIComponent(cleanSearch)}`;

      const snippetParts = [
        `Live Flipkart Price: ${priceStr}`,
        packInfo ? `Pack/Size: ${packInfo}` : '',
        mrpMatch?.[1] ? `Discount: ${mrpMatch[1]}` : '',
      ].filter(Boolean);

      results.push({
        title: `${title} — ${priceStr} (Flipkart)`,
        snippet: snippetParts.join(' | '),
        url: fullUrl,
        link: fullUrl,
        source: 'flipkart.com',
        date: nowIso,
        pubDate: nowIso,
        engine: 'web',
      });
      if (results.length >= 4) break;
    }
  } catch {
    // non-fatal retail fallback
  }
  return results;
}

async function enrichLiveSearchUrlsWithPageData(
  articles: NewsArticleRecord[],
  queryTerms: string[],
  headers: Record<string, string>
): Promise<void> {
  const candidates = articles
    .filter(
      (a) =>
        a.url &&
        /^https?:\/\//i.test(a.url) &&
        !/(?:youtube\.com|youtu\.be|play\.google\.com|apps\.apple\.com|finance\.yahoo\.com\/commodities|flipkart\.com)/i.test(
          a.url
        ) &&
        !/(?:₹|Rs\.?\s?\d|INR\s?\d|\$\s?\d)/i.test(a.snippet)
    )
    .slice(0, 2);

  if (candidates.length === 0) return;

  await Promise.allSettled(
    candidates.map(async (article) => {
      try {
        const res = await safeFetchPublicUrl(article.url, { headers }, { timeoutMs: 2800 });
        if (!res.ok) return;
        const ctype = res.headers.get('content-type') || '';
        if (!ctype.includes('html') && !ctype.includes('text')) return;
        const rawHtml = (await res.text()).slice(0, 180000);

        const extractedBits: string[] = [];
        const ldBlocks = [...rawHtml.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
        for (const ld of ldBlocks.slice(0, 3)) {
          const priceHits = [...ld[1].matchAll(/"price":\s?"?([0-9.]{1,14})"?/g)]
            .filter((m) => {
              const s = m[1];
              return s.length > 0 && !s.startsWith('.') && !s.endsWith('.') && s.indexOf('.') === s.lastIndexOf('.');
            })
            .slice(0, 3);
          const currency = ld[1].match(/"priceCurrency":\s?"([A-Z]{3})"/)?.[1] || 'INR';
          if (priceHits.length > 0) {
            const sym = currency === 'USD' ? '$' : currency === 'INR' ? '₹' : `${currency} `;
            extractedBits.push(
              `Verified Price: ${priceHits.map((p) => `${sym}${p[1]}`).join(', ')}`
            );
            break;
          }
        }

        const plain = rawHtml
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ');
        const priceMatches = [...plain.matchAll(/(?:₹|Rs\.?|INR)\s?[1-9][0-9,.]{0,10}/gi)];
        const priceContextMatches = priceMatches
          .map((m) => {
            const idx = m.index ?? 0;
            const snippetSlice = plain.slice(Math.max(0, idx - 65), idx + m[0].length + 65);
            return decodeHtmlEntities(snippetSlice);
          })
          .filter((s) => {
            if (s.length < 10 || s.length > 200) return false;
            const low = s.toLowerCase();
            return queryTerms.length === 0 || queryTerms.some((t) => low.includes(t));
          });

        if (priceContextMatches.length > 0) {
          extractedBits.push(priceContextMatches.slice(0, 2).join(' • '));
        }

        if (extractedBits.length > 0) {
          article.snippet = `${extractedBits.join(' | ')} — ${article.snippet}`.slice(0, 420);
        }
      } catch {
        // ignore page fetch timeout/blocks cleanly
      }
    })
  );
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        currency?: string;
        shortName?: string;
        symbol?: string;
      };
    }>;
  };
}

interface CoinGeckoPriceEntry {
  usd?: number;
  inr?: number;
  usd_24h_change?: number;
}

/**
 * Free Keyless Live Commodity, Precious Metals, Crypto & Market Price Lookup
 */
export async function executeLiveMarketAndCommodityTool(params: {
  query: string;
}): Promise<{
  status: 'success' | 'error';
  query: string;
  summaryLines: string[];
  headlines: NewsArticleRecord[];
  source: string;
  data?: Record<string, unknown>;
}> {
  const query = (params.query || '').trim();
  const lower = query.toLowerCase();
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: 'application/json,application/xml,text/xml,*/*;q=0.8',
  };

  const summaryLines: string[] = [];
  const headlines: NewsArticleRecord[] = [];
  const dataOut: Record<string, unknown> = {};

  const wantsGold = /\b(?:gold|sona|24k|22k|xau|bullion)\b|सोना|सोने|गोल्ड/i.test(query);
  const wantsSilver = /\b(?:silver|chandi|xag)\b|चांदी|चाँदी/i.test(query);
  const isConsumerOil = isConsumerEdibleOilQuery(query);
  const wantsOil =
    !isConsumerOil &&
    (/\b(?:crude|brent|wti|opec|mcx\s*oil|petrol|diesel)\b|कच्चा\s*तेल|क्रूड/i.test(query) ||
      (/\b(?:oil)\b|तेल/i.test(query) && !isConsumerOil));
  const wantsIndiaMarket = /\b(?:nifty|sensex|bse|nse|indian stock|share market)\b|निफ्टी|सेंसेक्स/i.test(query);
  const wantsCrypto = /\b(?:bitcoin|btc|ethereum|eth|solana|sol|crypto|doge|dogecoin|xrp)\b|बिटकॉइन|क्रिप्टो/i.test(query);

  const fetchYahooSymbol = async (symbol: string): Promise<{ price: number; prevClose?: number; currency?: string; name?: string } | null> => {
    try {
      const r = await safeFetchPublicUrl(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=2d`,
        { headers },
        { timeoutMs: 4500 }
      );
      if (!r.ok) return null;
      const j = (await r.json()) as YahooChartResponse;
      const meta = j?.chart?.result?.[0]?.meta;
      if (typeof meta?.regularMarketPrice === 'number') {
        return {
          price: meta.regularMarketPrice,
          prevClose: typeof meta.chartPreviousClose === 'number' ? meta.chartPreviousClose : undefined,
          currency: meta.currency,
          name: meta.shortName || meta.symbol,
        };
      }
    } catch {
      // ignore
    }
    return null;
  };

  const tasks: Promise<void>[] = [];

  if (wantsGold || wantsSilver) {
    tasks.push((async () => {
      const [goldQuote, silverQuote, fxQuote, paxGoldRes] = await Promise.all([
        wantsGold ? fetchYahooSymbol('GC=F') : Promise.resolve(null),
        wantsSilver ? fetchYahooSymbol('SI=F') : Promise.resolve(null),
        fetchYahooSymbol('INR=X'),
        wantsGold
          ? safeFetchPublicUrl(
              'https://api.coingecko.com/api/v3/simple/price?ids=pax-gold,tether-gold&vs_currencies=usd,inr',
              {},
              { timeoutMs: 4500 }
            ).then((r) => (r.ok ? r.json() : null)).catch(() => null)
          : Promise.resolve(null),
      ]);

      let usdInr = fxQuote?.price;
      if (!usdInr) {
        try {
          const frank = (await safeFetchPublicUrl(
            'https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR',
            {},
            { timeoutMs: 4000 }
          ).then((r) => (r.ok ? r.json() : null))) as { rates?: { INR?: number } } | null;
          if (typeof frank?.rates?.INR === 'number') usdInr = frank.rates.INR;
        } catch {
          // ignore
        }
      }

      if (goldQuote && usdInr) {
        const spot24k10g = Math.round((goldQuote.price / 31.1034768) * 10 * usdInr);
        const estIndiaRetail24k10g = Math.round(spot24k10g * 1.095);
        const estIndiaRetail22k10g = Math.round(estIndiaRetail24k10g * (22 / 24));
        dataOut.goldUsdPerOz = goldQuote.price;
        dataOut.usdInr = usdInr;
        dataOut.spot24k10gInr = spot24k10g;
        dataOut.estIndiaRetail24k10gInr = estIndiaRetail24k10g;
        dataOut.estIndiaRetail22k10gInr = estIndiaRetail22k10g;
        summaryLines.push(
          `COMEX Live Gold Futures (GC=F): $${goldQuote.price.toFixed(2)} USD / troy oz (USD/INR = ₹${usdInr.toFixed(2)})`
        );
        summaryLines.push(
          `International 24K Gold Spot Equivalent: ₹${spot24k10g.toLocaleString('en-IN')} per 10 grams`
        );
        summaryLines.push(
          `Indicative Indian Retail Market (~duty & 3% GST incl.): 24K ≈ ₹${estIndiaRetail24k10g.toLocaleString('en-IN')} / 10g | 22K ≈ ₹${estIndiaRetail22k10g.toLocaleString('en-IN')} / 10g`
        );
      }
      const paxTyped = paxGoldRes as Record<string, { usd?: number; inr?: number }> | null;
      const paxGold = paxTyped?.['pax-gold'];
      if (paxGold?.inr) {
        const paxInr10g = Math.round((paxGold.inr / 31.1034768) * 10);
        summaryLines.push(
          `CoinGecko Tokenized Gold (PAXG): $${paxGold.usd} USD/oz (Spot eq. ₹${paxInr10g.toLocaleString('en-IN')} / 10g)`
        );
      }
      if (silverQuote && usdInr) {
        const silver1kgInr = Math.round((silverQuote.price / 31.1034768) * 1000 * usdInr);
        const estSilverIndia1kg = Math.round(silver1kgInr * 1.095);
        dataOut.silverUsdPerOz = silverQuote.price;
        summaryLines.push(
          `COMEX Live Silver Futures (SI=F): $${silverQuote.price.toFixed(2)} USD / oz | Intl Spot ₹${silver1kgInr.toLocaleString('en-IN')}/kg | Est. India Retail ~₹${estSilverIndia1kg.toLocaleString('en-IN')}/kg`
        );
      }
    })());

    tasks.push((async () => {
      try {
        const gnRes = await safeFetchPublicUrl(
          `https://news.google.com/rss/search?q=${encodeURIComponent(query + ' India 24K 22K')}&hl=en-IN&gl=IN&ceid=IN:en`,
          { headers },
          { timeoutMs: 5000 }
        );
        if (gnRes.ok) {
          const xml = await gnRes.text();
          for (const item of parseGoogleNewsRss(xml, { strict24h: true }).slice(0, 4)) {
            headlines.push(item);
          }
        }
      } catch {
        // ignore
      }
    })());
  }

  if (wantsOil) {
    tasks.push((async () => {
      const brent = await fetchYahooSymbol('BZ=F');
      const wti = await fetchYahooSymbol('CL=F');
      if (brent) summaryLines.push(`Brent Crude Oil Futures (BZ=F): $${brent.price.toFixed(2)} USD/barrel`);
      if (wti) summaryLines.push(`WTI Crude Oil Futures (CL=F): $${wti.price.toFixed(2)} USD/barrel`);
    })());
  }

  if (wantsIndiaMarket || /\b(?:s&p|nasdaq|dow|stock market)\b/i.test(lower)) {
    tasks.push((async () => {
      const [nifty, sensex, sp500] = await Promise.all([
        fetchYahooSymbol('^NSEI'),
        fetchYahooSymbol('^BSESN'),
        fetchYahooSymbol('^GSPC'),
      ]);
      if (nifty) summaryLines.push(`NIFTY 50 (^NSEI): ${nifty.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
      if (sensex) summaryLines.push(`BSE SENSEX (^BSESN): ${sensex.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
      if (sp500) summaryLines.push(`S&P 500 (^GSPC): ${sp500.price.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
    })());
  }

  if (wantsCrypto) {
    tasks.push((async () => {
      try {
        const r = await safeFetchPublicUrl(
          'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana,ripple,dogecoin&vs_currencies=usd,inr&include_24hr_change=true',
          {},
          { timeoutMs: 4500 }
        );
        if (r.ok) {
          const cg = (await r.json()) as Record<string, CoinGeckoPriceEntry>;
          for (const [coin, vals] of Object.entries(cg || {})) {
            if (vals?.usd) {
              const chg = typeof vals.usd_24h_change === 'number' ? ` (${vals.usd_24h_change >= 0 ? '+' : ''}${vals.usd_24h_change.toFixed(2)}% 24h)` : '';
              summaryLines.push(
                `${coin.toUpperCase()}: $${Number(vals.usd).toLocaleString('en-US')} USD | ₹${Number(vals.inr || 0).toLocaleString('en-IN')} INR${chg}`
              );
            }
          }
          dataOut.crypto = cg;
        }
      } catch {
        // ignore
      }
    })());
  }

  await Promise.allSettled(tasks);

  return {
    status: summaryLines.length > 0 || headlines.length > 0 ? 'success' : 'error',
    query,
    summaryLines,
    headlines,
    source: 'Yahoo Finance Live Charts + CoinGecko + Frankfurter ECB + 24h Verified RSS (100% Free Keyless)',
    data: dataOut,
  };
}

let ddgCaptchaCooldownUntil = 0;

export function resetDuckDuckGoCaptchaCooldownForTests(): void {
  ddgCaptchaCooldownUntil = 0;
}

interface TavilySearchResponse {
  answer?: string;
  results?: Array<{ url?: string; title?: string; content?: string; published_date?: string }>;
}

interface DuckDuckGoInstantAnswerResponse {
  Heading?: string;
  AbstractText?: string;
  AbstractURL?: string;
  AbstractSource?: string;
}

export interface ScopedTurnSearchResult {
  timestamp: number;
  result: unknown;
}
const requestTurnSearchCache = new Map<string, Map<string, ScopedTurnSearchResult>>();

export function recordTurnSearchResult(requestId: string, query: string, result: unknown): void {
  const rId = String(requestId || '').trim();
  const q = String(query || '').trim().toLowerCase();
  if (!rId || !q) return;
  let map = requestTurnSearchCache.get(rId);
  if (!map) {
    map = new Map();
    requestTurnSearchCache.set(rId, map);
  }
  map.set(q, { timestamp: Date.now(), result });
}

export function getTurnSearchResult<T = unknown>(requestId: string, query: string): T | null {
  const rId = String(requestId || '').trim();
  const q = String(query || '').trim().toLowerCase();
  if (!rId || !q) return null;
  const entry = requestTurnSearchCache.get(rId)?.get(q);
  return entry ? (entry.result as T) : null;
}

export function clearTurnSearchCache(requestId: string): void {
  const rId = String(requestId || '').trim();
  if (rId) requestTurnSearchCache.delete(rId);
}

/**
 * Fetch real-time live web search & breaking news results
 */
export type DuckDuckGoExtendedSearchResult = WebSearchResult & {
  freeNewsFeedsActive?: boolean;
  freeRssFallbackActive?: boolean;
  ddgCaptchaBlocked?: boolean;
  tavilyEnabled?: boolean;
  tavilyExecuted?: boolean;
  exaEnabled?: boolean;
  exaExecuted?: boolean;
  firecrawlEnabled?: boolean;
  firecrawlExecuted?: boolean;
  brightDataEnabled?: boolean;
  brightDataExecuted?: boolean;
  isNewsQuery?: boolean;
  timeRangeUsed?: SemanticSearchTimeRange;
  usedRelaxedFallback?: boolean;
  expandedQueriesUsed?: string[];
  reusedFromTurnCache?: boolean;
};

export async function executeDuckDuckGoSearchTool(params: {
  query: string;
  cleanQuery?: string;
  expandedQueries?: string[];
  targetEntity?: string;
  targetEntityLatin?: string;
  allowTavily?: boolean;
  allowExa?: boolean;
  allowFirecrawl?: boolean;
  allowBrightData?: boolean;
  strictNews24h?: boolean;
  timeRange?: SemanticSearchTimeRange;
  searchType?: SemanticSearchType;
  queryLanguages?: string[];
  requestId?: string;
}): Promise<DuckDuckGoExtendedSearchResult> {
  const query = (params.query || '').trim();
  const allowTavily = params.allowTavily === true;
  const allowExa = params.allowExa === true;
  const allowFirecrawl = params.allowFirecrawl === true;
  const allowBrightData = params.allowBrightData === true;
  const currentDate = getRuntimeCurrentDateString();

  if (params.requestId && query) {
    const cached = getTurnSearchResult<DuckDuckGoExtendedSearchResult>(params.requestId, query);
    if (cached && cached.status === 'success') {
      return {
        ...cached,
        reusedFromTurnCache: true,
      };
    }
  }

  if (!query) {
    return {
      status: 'error',
      query: '',
      results: [],
      verifiedArticles: [],
      currentDate,
      source: 'duckduckgo',
      error: 'Query is required',
      freeNewsFeedsActive: true,
      ddgCaptchaBlocked: false,
      tavilyEnabled: Boolean(allowTavily),
      tavilyExecuted: false,
      exaEnabled: Boolean(allowExa),
      exaExecuted: false,
      firecrawlEnabled: Boolean(allowFirecrawl),
      firecrawlExecuted: false,
      brightDataEnabled: Boolean(allowBrightData),
      brightDataExecuted: false,
      timeRangeUsed: params.timeRange ?? 'any',
      usedRelaxedFallback: false,
    };
  }

  const effectiveTimeRange: SemanticSearchTimeRange =
    params.timeRange ?? (params.strictNews24h === true ? '24h' : 'any');
  const semanticSearchType: SemanticSearchType =
    params.searchType ?? (effectiveTimeRange === '24h' ? 'breaking_news' : 'general_web');
  const isSemanticNewsSearch =
    semanticSearchType === 'breaking_news' || semanticSearchType === 'event_or_past_news';

  const browserHeaders = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-IN,en-US;q=0.9,hi;q=0.8',
  };

  try {
    const nowMs = Date.now();
    const verifiedArticles: NewsArticleRecord[] = [];
    const seenCanonicalUrls = new Set<string>();
    const pushUnique = (item: NewsArticleRecord) => {
      if (!item.url) return;
      const canonical = canonicalizeSearchUrl(item.url);
      if (!canonical || seenCanonicalUrls.has(canonical)) return;
      seenCanonicalUrls.add(canonical);
      verifiedArticles.push(item);
    };

    let ddgCaptchaBlocked = nowMs < ddgCaptchaCooldownUntil;
    let tavilyExecuted = false;
    let usedRelaxedFallback = false;

    const normalized = normalizeLiveSearchQuery(params.cleanQuery || query);
    const effectiveSearchQuery = (params.cleanQuery || normalized.searchQuery || query).trim();
    const isPriceOrProductQuery = normalized.isPriceOrProductQuery;
    const effectiveLanguages = deriveQueryLanguagesFromScript(
      `${query} ${effectiveSearchQuery}`,
      params.queryLanguages
    );
    const hasHindiLang = effectiveLanguages.includes('hi');
    const bingLocaleParams = hasHindiLang ? '&setlang=hi&cc=IN' : '';
    const relaxedTavilyResults: NewsArticleRecord[] = [];

    const isConsumerOil = isConsumerEdibleOilQuery(query) || isConsumerEdibleOilQuery(effectiveSearchQuery);
    const isMarketQuery =
      !isConsumerOil &&
      /\b(?:gold|silver|sona|chandi|24k|22k|bitcoin|btc|ethereum|eth|solana|crypto|nifty|sensex|crude|brent|wti)\b|सोना|चांदी|बिटकॉइन|निफ्टी|सेंसेक्स|कच्चा\s*तेल|क्रूड/i.test(
        `${query} ${effectiveSearchQuery}`
      );
    if (isMarketQuery) {
      const marketData = await executeLiveMarketAndCommodityTool({ query: effectiveSearchQuery }).catch(() => null);
      if (marketData && marketData.status === 'success') {
        if (marketData.summaryLines.length > 0) {
          const nowIso = new Date().toISOString();
          pushUnique({
            title: `Live Market & Commodity Data (${query})`,
            snippet: marketData.summaryLines.join(' | '),
            url: 'https://finance.yahoo.com/commodities',
            link: 'https://finance.yahoo.com/commodities',
            source: 'Yahoo Finance / CoinGecko',
            date: nowIso,
            pubDate: nowIso,
            engine: 'market',
          });
        }
        for (const hl of marketData.headlines.slice(0, 3)) {
          pushUnique(hl);
        }
      }
    }

    if (allowTavily) {
      const tavilyKey = typeof process !== 'undefined' ? (process.env?.TAVILY_API_KEY || '').trim() : '';
      if (tavilyKey.length > 5) {
        try {
          const tavilyDays =
            effectiveTimeRange === '24h'
              ? 1
              : effectiveTimeRange === '7d'
              ? 7
              : effectiveTimeRange === '30d'
              ? 30
              : undefined;
          const tvRes = await safeFetchPublicUrl(
            'https://api.tavily.com/search',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                api_key: tavilyKey,
                query: effectiveSearchQuery.slice(0, 350),
                search_depth: 'basic',
                topic: isSemanticNewsSearch ? 'news' : 'general',
                ...(typeof tavilyDays === 'number' ? { days: tavilyDays } : {}),
                include_answer: true,
                max_results: 6,
              }),
            },
            { timeoutMs: 7000 }
          );
          if (tvRes.ok) {
            tavilyExecuted = true;
            const tvData = (await tvRes.json()) as TavilySearchResponse;
            if (Array.isArray(tvData?.results)) {
              for (const r of tvData.results) {
                const pubDateStr = typeof r?.published_date === 'string' ? r.published_date : '';
                if (r?.url && r?.title) {
                  const tavilyRecord: NewsArticleRecord = {
                    title: r.title,
                    snippet: (r.content || tvData.answer || r.title).slice(0, 350),
                    url: r.url,
                    link: r.url,
                    source: extractSourceDomain(r.url),
                    date: pubDateStr || currentDate,
                    pubDate: pubDateStr || currentDate,
                    engine: 'tavily',
                  };
                  if (
                    effectiveTimeRange !== 'any' &&
                    pubDateStr &&
                    !isWithinTimeRange(pubDateStr, effectiveTimeRange, nowMs)
                  ) {
                    relaxedTavilyResults.push(tavilyRecord);
                    continue;
                  }
                  pushUnique(tavilyRecord);
                }
              }
            }
          } else {
            const rawErr = await tvRes.text().catch(() => '');
            const cleanErr = redactSecretPatterns(sanitizeErrorMessage(rawErr))
              .replace(/\btvly-[A-Za-z0-9_-]{8,}\b/gi, '[REDACTED_KEY]')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 160);
            console.warn(
              `[Tavily Fallback Warning]: HTTP ${tvRes.status}${cleanErr ? ` — ${cleanErr}` : ''}`
            );
          }
        } catch {
          // continue cleanly to background stack
        }
      }
    }

    const ddgParams = new URLSearchParams({
      q: effectiveSearchQuery,
      ...(effectiveTimeRange === '24h'
        ? { df: 'd' }
        : effectiveTimeRange === '7d'
        ? { df: 'w' }
        : effectiveTimeRange === '30d'
        ? { df: 'm' }
        : {}),
      ...(isSemanticNewsSearch ? { ia: 'news', iar: 'news' } : {}),
    });

    const htmlPromise = !ddgCaptchaBlocked
      ? safeFetchPublicUrl(
          `https://html.duckduckgo.com/html/?${ddgParams.toString()}`,
          { headers: browserHeaders },
          { timeoutMs: 6500 }
        )
      : Promise.resolve(null);

    const liteParallelPromise = safeFetchPublicUrl(
      `https://lite.duckduckgo.com/lite/?${ddgParams.toString()}`,
      { headers: browserHeaders },
      { timeoutMs: 5500 }
    ).catch(() => null);

    const flipkartPromise =
      isPriceOrProductQuery && !isSemanticNewsSearch && !isMarketQuery
        ? fetchFlipkartLiveProductListings(effectiveSearchQuery, browserHeaders)
        : Promise.resolve([] as NewsArticleRecord[]);

    const rawExpanded = Array.isArray(params.expandedQueries) ? params.expandedQueries : [];
    const distinctQueries = Array.from(
      new Set(
        [effectiveSearchQuery, ...rawExpanded]
          .map((q) => (typeof q === 'string' ? q.trim() : ''))
          .filter((q) => q.length > 0)
      )
    ).slice(0, 3);

    // Always-on multi-edition RSS across all distinct angles in parallel (solves strict boolean AND matching on local/multilingual queries)
    const rssFetchTasks: Promise<Response | null>[] = [];
    for (const eq of distinctQueries) {
      rssFetchTasks.push(
        safeFetchPublicUrl(
          `https://news.google.com/rss/search?q=${encodeURIComponent(eq)}&hl=en-IN&gl=IN&ceid=IN:en`,
          { headers: browserHeaders },
          { timeoutMs: 6000 }
        ),
        safeFetchPublicUrl(
          `https://news.google.com/rss/search?q=${encodeURIComponent(eq)}&hl=hi&gl=IN&ceid=IN:hi`,
          { headers: browserHeaders },
          { timeoutMs: 6000 }
        ),
        safeFetchPublicUrl(
          `https://www.bing.com/news/search?q=${encodeURIComponent(eq)}&format=rss${bingLocaleParams}`,
          { headers: browserHeaders },
          { timeoutMs: 5500 }
        )
      );
    }
    const newsRssPromise = Promise.allSettled(rssFetchTasks);

    const iaPromise =
      semanticSearchType === 'general_web' || semanticSearchType === 'factual_reference'
        ? safeFetchPublicUrl(
            `https://api.duckduckgo.com/?q=${encodeURIComponent(effectiveSearchQuery)}&format=json&no_html=1&skip_disambig=1`,
            {},
            { timeoutMs: 4000 }
          )
        : Promise.resolve(null);

    const [htmlOutcome, liteOutcome, flipkartOutcome, newsRssOutcomes, iaOutcome] = await Promise.allSettled([
      htmlPromise,
      liteParallelPromise,
      flipkartPromise,
      newsRssPromise,
      iaPromise,
    ]);

    if (flipkartOutcome.status === 'fulfilled' && Array.isArray(flipkartOutcome.value)) {
      for (const fkItem of flipkartOutcome.value) {
        pushUnique(fkItem);
      }
    }

    const fetchedRssXmls: Array<{ gnEnXml: string; gnHiXml: string; bingXml: string; angleQuery: string }> = [];
    if (newsRssOutcomes.status === 'fulfilled' && Array.isArray(newsRssOutcomes.value)) {
      const rssTimeRange: SemanticSearchTimeRange = isPriceOrProductQuery ? 'any' : effectiveTimeRange;
      const allOutcomes = newsRssOutcomes.value;

      for (let qIdx = 0; qIdx < distinctQueries.length; qIdx++) {
        const offset = qIdx * 3;
        const gnEnRes = allOutcomes.at(offset);
        const gnHiRes = allOutcomes.at(offset + 1);
        const bingNewsRes = allOutcomes.at(offset + 2);
        const currentAngleQuery = distinctQueries.at(qIdx) || effectiveSearchQuery;

        const gnEnXml =
          gnEnRes?.status === 'fulfilled' && gnEnRes.value?.ok
            ? await gnEnRes.value.text().catch(() => '')
            : '';
        const gnHiXml =
          gnHiRes?.status === 'fulfilled' && gnHiRes.value?.ok
            ? await gnHiRes.value.text().catch(() => '')
            : '';
        const bingXml =
          bingNewsRes?.status === 'fulfilled' && bingNewsRes.value?.ok
            ? await bingNewsRes.value.text().catch(() => '')
            : '';

        fetchedRssXmls.push({ gnEnXml, gnHiXml, bingXml, angleQuery: currentAngleQuery });

        if (hasHindiLang && gnHiXml) {
          for (const item of parseGoogleNewsRss(gnHiXml, { timeRange: rssTimeRange, nowMs })) pushUnique(item);
        }
        if (gnEnXml) {
          for (const item of parseGoogleNewsRss(gnEnXml, { timeRange: rssTimeRange, nowMs })) pushUnique(item);
        }
        if (!hasHindiLang && gnHiXml) {
          for (const item of parseGoogleNewsRss(gnHiXml, { timeRange: rssTimeRange, nowMs })) pushUnique(item);
        }
        if (bingXml) {
          for (const item of parseBingRssResults(bingXml, currentAngleQuery, { timeRange: rssTimeRange, nowMs })) {
            pushUnique(item);
          }
        }
      }
    }

    if (htmlOutcome.status === 'fulfilled' && htmlOutcome.value) {
      const htmlRes = htmlOutcome.value;
      const htmlText = await htmlRes.text().catch(() => '');
      if (htmlRes.status === 202 || /anomaly|g-recaptcha|bots use/i.test(htmlText)) {
        ddgCaptchaBlocked = true;
        ddgCaptchaCooldownUntil = Date.now() + 20000;
      } else if (htmlRes.ok) {
        const organic = parseDuckDuckGoHtmlResults(htmlText);
        for (const item of organic) pushUnique(item);
      }
    }

    if (liteOutcome.status === 'fulfilled' && liteOutcome.value) {
      const liteRes = liteOutcome.value;
      const liteHtml = await liteRes.text().catch(() => '');
      if (liteRes.ok && !/anomaly|g-recaptcha|bots use/i.test(liteHtml)) {
        for (const item of parseDuckDuckGoLiteResults(liteHtml)) pushUnique(item);
      }
    }

    if (iaOutcome.status === 'fulfilled' && iaOutcome.value && iaOutcome.value.ok) {
      try {
        const data = (await iaOutcome.value.json()) as DuckDuckGoInstantAnswerResponse;
        if (data?.AbstractText) {
          pushUnique({
            title: data.Heading || query,
            snippet: data.AbstractText,
            url: data.AbstractURL || `https://duckduckgo.com/?q=${encodeURIComponent(effectiveSearchQuery)}`,
            link: data.AbstractURL || `https://duckduckgo.com/?q=${encodeURIComponent(effectiveSearchQuery)}`,
            source: data.AbstractSource || 'DuckDuckGo Instant Answer',
            date: currentDate,
            pubDate: currentDate,
            engine: 'web',
          });
        }
      } catch {
        // ignore JSON parse issues
      }
    }

    // Zero-Result Safety Net: relax recency window if strict timeRange yielded 0 items, keeping real pubDate
    if (effectiveTimeRange !== 'any' && verifiedArticles.length === 0) {
      usedRelaxedFallback = true;
      for (const item of relaxedTavilyResults) pushUnique(item);
      for (const xmlRecord of fetchedRssXmls) {
        if (hasHindiLang && xmlRecord.gnHiXml) {
          for (const item of parseGoogleNewsRss(xmlRecord.gnHiXml, { timeRange: 'any', nowMs })) pushUnique(item);
        }
        if (xmlRecord.gnEnXml) {
          for (const item of parseGoogleNewsRss(xmlRecord.gnEnXml, { timeRange: 'any', nowMs })) pushUnique(item);
        }
        if (!hasHindiLang && xmlRecord.gnHiXml) {
          for (const item of parseGoogleNewsRss(xmlRecord.gnHiXml, { timeRange: 'any', nowMs })) pushUnique(item);
        }
        if (xmlRecord.bingXml) {
          for (const item of parseBingRssResults(xmlRecord.bingXml, xmlRecord.angleQuery, { timeRange: 'any', nowMs })) {
            pushUnique(item);
          }
        }
      }
    }

    // Secondary Bing web RSS fallback if still sparse for general/factual searches
    if (verifiedArticles.length < 3) {
      const bingWebRes = await safeFetchPublicUrl(
        `https://www.bing.com/search?q=${encodeURIComponent(effectiveSearchQuery)}&format=rss${bingLocaleParams}`,
        { headers: browserHeaders },
        { timeoutMs: 5500 }
      ).catch(() => null);
      if (bingWebRes?.ok) {
        const xml = await bingWebRes.text().catch(() => '');
        if (xml) {
          for (const item of parseBingRssResults(xml, effectiveSearchQuery, { timeRange: 'any', nowMs })) {
            pushUnique(item);
          }
        }
      }
    }

    if (isPriceOrProductQuery && verifiedArticles.length > 0) {
      const hasEnoughPrices =
        verifiedArticles.filter((a) => /(?:₹|Rs\.?\s?\d|INR\s?\d|\$\s?\d)/i.test(`${a.title} ${a.snippet}`)).length >= 2;
      if (!hasEnoughPrices) {
        await enrichLiveSearchUrlsWithPageData(
          verifiedArticles,
          extractProductQueryTerms(effectiveSearchQuery),
          browserHeaders
        );
      }
    }

    if (!isSemanticNewsSearch && !isPriceOrProductQuery && verifiedArticles.length === 0) {
      const wikiFallback = await executeWikipediaTool({ query: effectiveSearchQuery }).catch(() => null);
      if (wikiFallback && wikiFallback.status === 'success' && wikiFallback.extract) {
        const wikiUrl = wikiFallback.url || `https://en.wikipedia.org/wiki/${encodeURIComponent(wikiFallback.title)}`;
        pushUnique({
          title: `${wikiFallback.title} (Wikipedia Background)`,
          snippet: wikiFallback.extract,
          url: wikiUrl,
          link: wikiUrl,
          source: 'Wikipedia',
          date: 'Background Context',
          pubDate: 'Background Context',
          engine: 'web',
        });
      }
    }

    const allQueryStrings = [effectiveSearchQuery, ...distinctQueries];
    const queryTokens = Array.from(
      new Set(
        allQueryStrings
          .join(' ')
          .toLowerCase()
          .split(/\s+/)
          .filter((t) => t.length >= 2 && /[\p{L}\p{N}]/u.test(t))
      )
    );

    verifiedArticles.sort((a, b) => {
      if (usedRelaxedFallback && !params.targetEntity && !params.targetEntityLatin) {
        const ta = a.pubDate ? Date.parse(a.pubDate) : 0;
        const tb = b.pubDate ? Date.parse(b.pubDate) : 0;
        const validA = Number.isNaN(ta) ? 0 : ta;
        const validB = Number.isNaN(tb) ? 0 : tb;
        if (validB !== validA) return validB - validA;
      }
      return (
        scoreArticleRelevanceAndRecency(b, queryTokens, nowMs, params.targetEntity, params.targetEntityLatin) -
        scoreArticleRelevanceAndRecency(a, queryTokens, nowMs, params.targetEntity, params.targetEntityLatin)
      );
    });

    const finalArticles = verifiedArticles.slice(0, 10);

    // Deepened RSS / News Article Body Enrichment: Top 4 distinct-outlet articles in parallel (timeoutMs: 4200)
    const seenEnrichUrls = new Set<string>();
    const enrichTargets = finalArticles
      .filter((a) => {
        const u = String(a.url || '').trim();
        if (!/^https?:\/\//i.test(u)) return false;
        try {
          const host = new URL(u).hostname.toLowerCase();
          if (seenEnrichUrls.has(host)) return false;
          seenEnrichUrls.add(host);
        } catch {
          return false;
        }
        return true;
      })
      .slice(0, 4);

    if (enrichTargets.length > 0) {
      await Promise.allSettled(
        enrichTargets.map(async (article) => {
          try {
            const page = await fetchPublicUrl(article.url, { timeoutMs: 4200 });
            if (page.status === 'read' && page.text) {
              const cleanedBody = page.text
                .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, ' ')
                .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, ' ')
                .replace(/<nav[\s\S]*?>[\s\S]*?<\/nav>/gi, ' ')
                .replace(/<footer[\s\S]*?>[\s\S]*?<\/footer>/gi, ' ')
                .replace(/<header[\s\S]*?>[\s\S]*?<\/header>/gi, ' ')
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
              const excerpt = cleanedBody.slice(0, 1400);
              if (excerpt.length > (article.snippet || '').trim().length) {
                article.snippet = excerpt;
              }
            }
          } catch {
            // fail-open silently
          }
        })
      );
    }
    const sourceLabel = tavilyExecuted
      ? 'Tavily + DuckDuckGo + Google/Bing News RSS'
      : ddgCaptchaBlocked
      ? `Google News RSS (${hasHindiLang ? 'HI+' : ''}EN-IN) + Bing News RSS (Free Keyless)`
      : `DuckDuckGo + Google News RSS (${hasHindiLang ? 'HI+' : ''}EN-IN) + Bing News RSS (Free Keyless)`;

    const finalResult = {
      status: 'success' as const,
      query,
      results: finalArticles.slice(0, 8).map((a) => ({
        title: a.title,
        snippet: a.snippet,
        url: a.url,
        source: a.source,
        date: a.date,
        pubDate: a.pubDate,
      })),
      verifiedArticles: finalArticles,
      currentDate,
      source: sourceLabel,
      freeNewsFeedsActive: true,
      freeRssFallbackActive: ddgCaptchaBlocked,
      ddgCaptchaBlocked,
      tavilyEnabled: Boolean(allowTavily),
      tavilyExecuted,
      exaEnabled: Boolean(allowExa),
      exaExecuted: false,
      firecrawlEnabled: Boolean(allowFirecrawl),
      firecrawlExecuted: false,
      brightDataEnabled: Boolean(allowBrightData),
      brightDataExecuted: false,
      isNewsQuery: isSemanticNewsSearch,
      timeRangeUsed: usedRelaxedFallback ? 'any' : effectiveTimeRange,
      usedRelaxedFallback,
      expandedQueriesUsed: distinctQueries,
    };
    if (params.requestId) {
      recordTurnSearchResult(params.requestId, query, finalResult);
    }
    return finalResult;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Web search failed';
    return {
      status: 'error',
      query,
      results: [],
      verifiedArticles: [],
      currentDate,
      source: 'duckduckgo',
      error: msg,
      freeNewsFeedsActive: true,
      ddgCaptchaBlocked: false,
      tavilyEnabled: Boolean(allowTavily),
      tavilyExecuted: false,
      exaEnabled: Boolean(allowExa),
      exaExecuted: false,
      firecrawlEnabled: Boolean(allowFirecrawl),
      firecrawlExecuted: false,
      brightDataEnabled: Boolean(allowBrightData),
      brightDataExecuted: false,
      isNewsQuery: isSemanticNewsSearch,
      expandedQueriesUsed: [],
    };
  }
}

/**
 * Deterministic safe math expression parser & evaluator (zero eval/new Function).
 */
function evaluateSafeMathAst(normalized: string): number {
  type Token =
    | { type: 'num'; value: number }
    | { type: 'ident'; value: string }
    | { type: 'op'; value: string }
    | { type: 'paren'; value: '(' | ')' }
    | { type: 'comma' };

  const tokens: Token[] = [];
  let i = 0;
  const s = normalized;
  const len = s.length;

  while (i < len) {
    const ch = s.charAt(i);
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let sawDot = false;
      while (i < len && (/[0-9]/.test(s.charAt(i)) || (s.charAt(i) === '.' && !sawDot))) {
        if (s.charAt(i) === '.') sawDot = true;
        numStr += s.charAt(i++);
      }
      if (i < len && (s.charAt(i) === 'e' || s.charAt(i) === 'E')) {
        numStr += s.charAt(i++);
        if (i < len && (s.charAt(i) === '+' || s.charAt(i) === '-')) numStr += s.charAt(i++);
        let expDigits = '';
        while (i < len && /[0-9]/.test(s.charAt(i))) expDigits += s.charAt(i++);
        if (!expDigits) throw new Error('Invalid scientific notation');
        numStr += expDigits;
      }
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) throw new Error(`Invalid number literal: ${numStr}`);
      tokens.push({ type: 'num', value: parsed });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < len && /[a-zA-Z0-9_]/.test(s.charAt(i))) ident += s.charAt(i++);
      tokens.push({ type: 'ident', value: ident });
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    if (ch === '*' && s.charAt(i + 1) === '*') {
      tokens.push({ type: 'op', value: '**' });
      i += 2;
      continue;
    }
    if ('+-*/%'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`Unsupported token '${ch}' in math expression`);
  }

  let pos = 0;
  let depth = 0;
  const peek = (): Token | undefined => tokens.at(pos);
  const consume = (): Token | undefined => tokens.at(pos++);

  const MATH_CONSTANTS = new Map<string, number>([
    ['PI', Math.PI],
    ['pi', Math.PI],
    ['E', Math.E],
    ['e', Math.E],
  ]);

  const MATH_FUNCTIONS = new Map<string, (...args: number[]) => number>([
    ['sqrt', (x) => Math.sqrt(x)],
    ['abs', (x) => Math.abs(x)],
    ['round', (x) => Math.round(x)],
    ['floor', (x) => Math.floor(x)],
    ['ceil', (x) => Math.ceil(x)],
    ['min', (...xs) => {
      if (xs.length === 0) throw new Error('min() expects at least 1 argument');
      return Math.min(...xs);
    }],
    ['max', (...xs) => {
      if (xs.length === 0) throw new Error('max() expects at least 1 argument');
      return Math.max(...xs);
    }],
    ['pow', (a, b) => Math.pow(a, b)],
    ['sin', (x) => Math.sin(x)],
    ['cos', (x) => Math.cos(x)],
    ['tan', (x) => Math.tan(x)],
    ['log10', (x) => Math.log10(x)],
    ['log2', (x) => Math.log2(x)],
    ['log', (x) => Math.log(x)],
    ['ln', (x) => Math.log(x)],
  ]);

  const peekOp = (): string | null => {
    const t = peek();
    return t?.type === 'op' ? t.value : null;
  };

  const parseAddSub = (): number => {
    let left = parseMulDiv();
    while (peekOp() === '+' || peekOp() === '-') {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseMulDiv = (): number => {
    let left = parsePower();
    while (peekOp() === '*' || peekOp() === '/' || peekOp() === '%') {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (peekOp() === '**') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peekOp() === '+' || peekOp() === '-') {
      const op = (consume() as { type: 'op'; value: string }).value;
      const operand = parseUnary();
      return op === '-' ? -operand : operand;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    if (++depth > 256) throw new Error('Math expression nesting exceeds safe depth');
    try {
      const tok = peek();
      if (!tok) throw new Error('Unexpected end of expression');
      if (tok.type === 'num') {
        consume();
        return tok.value;
      }
      if (tok.type === 'paren' && tok.value === '(') {
        consume();
        const val = parseAddSub();
        const closing = peek();
        if (!closing || closing.type !== 'paren' || closing.value !== ')') {
          throw new Error('Mismatched parentheses');
        }
        consume();
        return val;
      }
      if (tok.type === 'ident') {
        consume();
        const name = tok.value;
        const nextTok = peek();
        if (nextTok?.type === 'paren' && nextTok.value === '(') {
          const fn = MATH_FUNCTIONS.get(name.toLowerCase());
          if (!fn) throw new Error(`Unsupported math function: ${name}`);
          consume();
          const args: number[] = [];
          const afterOpen = peek();
          if (!(afterOpen?.type === 'paren' && afterOpen.value === ')')) {
            args.push(parseAddSub());
            while (peek()?.type === 'comma') {
              consume();
              args.push(parseAddSub());
            }
          }
          const closing = peek();
          if (!closing || closing.type !== 'paren' || closing.value !== ')') {
            throw new Error(`Expected closing ')' after ${name}(...)`);
          }
          consume();
          return fn(...args);
        }
        const constVal = MATH_CONSTANTS.get(name);
        if (constVal !== undefined) {
          return constVal;
        }
        throw new Error(`Unknown identifier: ${name}`);
      }
      throw new Error('Unexpected token in math expression');
    } finally {
      depth--;
    }
  };

  const result = parseAddSub();
  if (pos < tokens.length) {
    throw new Error('Unexpected trailing tokens in math expression');
  }
  return result;
}

export function executeCalculateMathTool(rawExpr: string): {
  status: 'success' | 'error';
  expression: string;
  result?: number | string;
  numericResult?: number;
  formatted?: string;
  error?: string;
} {
  const input = String(rawExpr || '').trim();
  if (!input) {
    return { status: 'error', expression: '', error: 'Empty math expression' };
  }
  try {
    let normalized = input.replace(/(\d),(?=\d{3}(?:\b|\.))/g, '$1');
    while (/(\d),(\d{2,3}\b)/.test(normalized)) {
      normalized = normalized.replace(/(\d),(\d{2,3}\b)/g, '$1$2');
    }
    normalized = normalized
      .replace(/[×✕]/g, '*')
      .replace(/[÷]/g, '/')
      .replace(/\^/g, '**')
      .replace(/(\d[\d.]*)\s?%\s?of\s(\d[\d.]*)/gi, '(($1/100)*$2)')
      .replace(/(\d[\d.]*)\s?%/g, '($1/100)');

    const val = evaluateSafeMathAst(normalized);
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return { status: 'error', expression: input, error: 'Expression evaluated to non-finite result' };
    }
    const rounded = Number.isInteger(val) ? val : Number(val.toPrecision(12));
    return {
      status: 'success',
      expression: input,
      result: rounded,
      numericResult: rounded,
      formatted: rounded.toLocaleString('en-IN', { maximumFractionDigits: 8 }),
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Invalid math expression';
    return { status: 'error', expression: input, error: msg };
  }
}
