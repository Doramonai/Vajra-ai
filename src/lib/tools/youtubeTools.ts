/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { assertSafePublicUrl, safeFetchPublicUrl } from '../securityShield.ts';
import { executeDuckDuckGoSearchTool } from './webMarketSearchTools.ts';

export function decodeBasicHtmlEntities(text: string): string {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

export function stripHtmlToReadableContent(html: string): { title: string; text: string } {
  const raw = String(html || '');
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]
    ? decodeBasicHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim())
    : '';

  const cleaned = raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(?:p|div|section|article|main|aside|header|footer|nav|li|ul|ol|h[1-6]|tr|td|th|blockquote|pre|br|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeBasicHtmlEntities(cleaned)
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, text: decoded };
}

export function extractYouTubeVideoId(urlOrId: string): string | null {
  const raw = (urlOrId || '').trim();
  if (!raw) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) {
    return raw;
  }
  try {
    const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
      const vParam = parsed.searchParams.get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && /^(embed|shorts|live|v)$/i.test(parts[0])) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    // fallback regex below
  }
  if (/youtube\.com\/watch\?/i.test(raw)) {
    const qsIdx = raw.indexOf('?');
    if (qsIdx !== -1) {
      const vParam = new URLSearchParams(raw.slice(qsIdx + 1).split('#')[0]).get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;
    }
  }
  const fallback = raw.match(/(?:youtube\.com\/(?:embed|shorts|live)\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
  return fallback?.[1] && /^[a-zA-Z0-9_-]{11}$/.test(fallback[1]) ? fallback[1] : null;
}

export interface YouTubeTranscriptSegment {
  startSec: number;
  timestamp: string;
  text: string;
}

export interface SummarizeYoutubeResult {
  status: 'success' | 'error';
  videoId?: string;
  watchUrl?: string;
  embedUrl?: string;
  title?: string;
  author?: string;
  thumbnailUrl?: string;
  hasTranscript?: boolean;
  transcript?: string;
  transcriptLanguage?: string;
  transcriptSegments?: YouTubeTranscriptSegment[];
  transcriptUnavailableReason?: 'server_fetch_blocked' | 'no_captions';
  availableCaptionLanguages?: string[];
  description?: string;
  note?: string;
  error?: string;
}

function formatTranscriptTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface Json3CaptionPayload {
  events?: Array<{
    tStartMs?: number;
    segs?: Array<{ utf8?: string }>;
  }>;
}

function parseYouTubeCaptionPayload(rawBody: string): {
  transcript: string;
  segments: YouTubeTranscriptSegment[];
} {
  const raw = (rawBody || '').trim();
  if (!raw) return { transcript: '', segments: [] };

  const segments: YouTubeTranscriptSegment[] = [];

  if (raw.startsWith('{')) {
    try {
      const jsonCap = JSON.parse(raw) as Json3CaptionPayload;
      for (const ev of jsonCap?.events || []) {
        const segText = Array.isArray(ev?.segs)
          ? ev.segs
              .map((s) => (s?.utf8 ? String(s.utf8) : ''))
              .join('')
          : '';
        const clean = decodeBasicHtmlEntities(segText).replace(/\s+/g, ' ').trim();
        if (!clean) continue;
        const startSec = Number(ev?.tStartMs || 0) / 1000;
        segments.push({
          startSec,
          timestamp: formatTranscriptTimestamp(startSec),
          text: clean,
        });
      }
    } catch {
      // fall through to XML/text parsing
    }
  }

  if (segments.length === 0 && /<text\b/i.test(raw)) {
    for (const m of raw.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
      const attrs = m[1] || '';
      const startMatch = attrs.match(/\bstart="([^"]+)"/i);
      const startSec = startMatch?.[1] ? parseFloat(startMatch[1]) || 0 : 0;
      const clean = decodeBasicHtmlEntities(m[2].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean) continue;
      segments.push({
        startSec,
        timestamp: formatTranscriptTimestamp(startSec),
        text: clean,
      });
    }
  }

  if (segments.length === 0 && /<p\b/i.test(raw)) {
    for (const m of raw.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)) {
      const attrs = m[1] || '';
      const tMatch = attrs.match(/\bt="(\d+)"/i);
      const startSec = tMatch?.[1] ? Number(tMatch[1]) / 1000 : 0;
      const clean = decodeBasicHtmlEntities(m[2].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean) continue;
      segments.push({
        startSec,
        timestamp: formatTranscriptTimestamp(startSec),
        text: clean,
      });
    }
  }

  if (segments.length === 0 && /^WEBVTT/i.test(raw)) {
    const blocks = raw.split(/\r?\n\r?\n+/);
    for (const blk of blocks) {
      const lines = blk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const timeLine = lines.find((l) => l.includes('-->'));
      if (!timeLine) continue;
      const parts = timeLine.split('-->')[0].trim().split(':');
      let startSec = 0;
      if (parts.length === 3) {
        startSec = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + parseFloat(parts[2]);
      } else if (parts.length === 2) {
        startSec = Number(parts[0]) * 60 + parseFloat(parts[1]);
      }
      const textLines = lines
        .filter((l) => !l.includes('-->') && !/^\d+$/.test(l))
        .join(' ')
        .replace(/<[^>]+>/g, ' ');
      const clean = decodeBasicHtmlEntities(textLines).replace(/\s+/g, ' ').trim();
      if (clean) {
        segments.push({
          startSec: Number.isFinite(startSec) ? startSec : 0,
          timestamp: formatTranscriptTimestamp(Number.isFinite(startSec) ? startSec : 0),
          text: clean,
        });
      }
    }
  }

  if (segments.length === 0) {
    const stripped = decodeBasicHtmlEntities(raw.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (stripped && !stripped.startsWith('<!DOCTYPE') && !stripped.startsWith('<html')) {
      return {
        transcript: stripped.slice(0, 16000),
        segments: [{ startSec: 0, timestamp: '00:00', text: stripped.slice(0, 16000) }],
      };
    }
    return { transcript: '', segments: [] };
  }

  const deduped: YouTubeTranscriptSegment[] = [];
  for (const seg of segments) {
    const prev = deduped.at(-1);
    if (prev && prev.text === seg.text) continue;
    deduped.push(seg);
  }

  const fullText = deduped.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim().slice(0, 16000);
  return {
    transcript: fullText,
    segments: deduped.slice(0, 400),
  };
}

interface YtPlayerResponseJson {
  playabilityStatus?: { status?: string; reason?: string };
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrackCandidate[] } };
  videoDetails?: { title?: string; author?: string; shortDescription?: string };
}

function extractBalancedJsonFromMarker(html: string, marker: string): YtPlayerResponseJson | null {
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  const start = html.indexOf('{', idx + marker.length);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  const maxScan = Math.min(html.length, start + 450000);

  for (let i = start; i < maxScan; i++) {
    const ch = html.charAt(i);
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1)) as YtPlayerResponseJson;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

type CaptionTrackCandidate = {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  name?: { simpleText?: string; runs?: Array<{ text?: string }> };
};

function selectPreferredCaptionTracks(
  tracks: CaptionTrackCandidate[],
  preferredLanguage?: string
): CaptionTrackCandidate[] {
  if (!Array.isArray(tracks) || tracks.length === 0) return [];
  const rawPref = String(preferredLanguage || '').trim().toLowerCase();
  const prefBase = rawPref.split(/[-_]/)[0] || '';

  const scoreTrack = (t: CaptionTrackCandidate): number => {
    const code = (t.languageCode || '').toLowerCase();
    const codeBase = code.split(/[-_]/)[0] || '';
    const isManual = t.kind !== 'asr';

    // Tier 1 (1000+): Creator-uploaded Manual captions
    // Tier 2 (100+): Auto-generated captions ('asr')
    let score = isManual ? 1000 : 100;

    if (prefBase && (code === rawPref || code === prefBase || code.startsWith(`${prefBase}-`))) {
      score += 60; // Exact/base preferred language match
    } else if (codeBase === 'hi' || code === 'hi-latn') {
      score += 40; // Hindi / Hinglish priority
    } else if (codeBase === 'en') {
      score += 30; // English priority
    } else if (t.name?.simpleText || (t.name?.runs && t.name.runs.length > 0)) {
      score += 10; // Explicitly named track
    }
    return score;
  };

  return [...tracks]
    .filter((t) => typeof t?.baseUrl === 'string' && t.baseUrl.length > 10)
    .sort((a, b) => scoreTrack(b) - scoreTrack(a));
}

async function fetchCaptionTrackTranscript(
  track: CaptionTrackCandidate,
  preferredLanguage?: string
): Promise<{
  transcript: string;
  segments: YouTubeTranscriptSegment[];
  languageLabel: string;
  blocked?: boolean;
} | null> {
  const rawBaseUrl = String(track.baseUrl || '').replace(/\\u0026/g, '&').trim();
  const baseCheck = await assertSafePublicUrl(rawBaseUrl);
  if (!baseCheck.safe || !baseCheck.url) return null;

  const langCode = (track.languageCode || 'unknown').trim();
  const trackName =
    track.name?.simpleText ||
    track.name?.runs?.map((r) => r?.text || '').join('') ||
    langCode;
  const languageLabel = track.kind === 'asr' ? `${trackName} (Auto-generated)` : trackName;

  const candidateUrls: string[] = [];
  // 1. Raw baseUrl (standard timedtext XML with start & dur attributes)
  candidateUrls.push(baseCheck.url.toString());
  // 2. json3 format (rich JSON event payload)
  try {
    const jsonUrl = new URL(baseCheck.url.toString());
    jsonUrl.searchParams.set('fmt', 'json3');
    candidateUrls.push(jsonUrl.toString());
  } catch {
    // ignore
  }
  // 3. srv3 format
  try {
    const srv3Url = new URL(baseCheck.url.toString());
    srv3Url.searchParams.set('fmt', 'srv3');
    candidateUrls.push(srv3Url.toString());
  } catch {
    // ignore
  }
  // 4. vtt format
  try {
    const vttUrl = new URL(baseCheck.url.toString());
    vttUrl.searchParams.set('fmt', 'vtt');
    candidateUrls.push(vttUrl.toString());
  } catch {
    // ignore
  }
  // 5. Optional translation if preferredLanguage differs
  const cleanPref = String(preferredLanguage || '').trim().toLowerCase().split(/[-_]/)[0] || '';
  if (cleanPref && cleanPref !== langCode.toLowerCase().split(/[-_]/)[0]) {
    try {
      const transUrl = new URL(baseCheck.url.toString());
      transUrl.searchParams.set('tlang', cleanPref);
      transUrl.searchParams.set('fmt', 'json3');
      candidateUrls.push(transUrl.toString());
    } catch {
      // ignore
    }
  }

  let sawBlock = false;
  for (const targetUrl of candidateUrls) {
    try {
      const capRes = await safeFetchPublicUrl(
        targetUrl,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8,*;q=0.5',
            Accept: 'application/json,text/vtt,text/xml,*/*;q=0.8',
            Referer: 'https://www.youtube.com/',
            Origin: 'https://www.youtube.com',
          },
        },
        { timeoutMs: 5500 }
      );
      if (capRes.status === 403 || capRes.status === 429) {
        sawBlock = true;
        continue;
      }
      if (!capRes.ok) continue;
      const capRaw = await capRes.text();
      if (!capRaw || capRaw.trim().length < 5) {
        sawBlock = true;
        continue;
      }
      if (/sorry\/index|recaptcha|consent\.youtube\.com|sign in to confirm/i.test(capRaw)) {
        sawBlock = true;
        continue;
      }
      const parsed = parseYouTubeCaptionPayload(capRaw);
      if (parsed.transcript.length > 15) {
        return {
          transcript: parsed.transcript,
          segments: parsed.segments,
          languageLabel,
        };
      }
    } catch {
      sawBlock = true;
    }
  }
  if (sawBlock) {
    return { transcript: '', segments: [], languageLabel, blocked: true };
  }
  return null;
}

function isPlayerResponseBlocked(json: YtPlayerResponseJson | null | undefined): boolean {
  if (!json) return false;
  const status = String(json.playabilityStatus?.status || '').toUpperCase();
  const reason = String(json.playabilityStatus?.reason || '').toLowerCase();
  if (status === 'LOGIN_REQUIRED' || status === 'ERROR' || status === 'UNPLAYABLE') {
    if (/bot|sign in|confirm|captcha|automated|rate/i.test(reason) || status === 'LOGIN_REQUIRED') {
      return true;
    }
  }
  return false;
}

async function fetchInnertubePlayerDetails(videoId: string): Promise<{
  title?: string;
  author?: string;
  description?: string;
  captionTracks: CaptionTrackCandidate[];
  hadValidPlayerResponse: boolean;
  wasBlocked: boolean;
}> {
  const clientContexts = [
    {
      clientName: 'WEB',
      clientVersion: '2.20250101.00.00',
      hl: 'en',
      gl: 'IN',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    },
    {
      clientName: 'ANDROID',
      clientVersion: '20.10.38',
      androidSdkVersion: 34,
      hl: 'en',
      gl: 'IN',
      userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14; en_IN) gzip',
    },
    {
      clientName: 'IOS',
      clientVersion: '20.10.4',
      deviceMake: 'Apple',
      deviceModel: 'iPhone16,2',
      hl: 'en',
      gl: 'IN',
      userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 17_7_2 like Mac OS X)',
    },
  ];

  const playerEndpoint = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
  const endpointCheck = await assertSafePublicUrl(playerEndpoint);
  if (!endpointCheck.safe || !endpointCheck.url) {
    return { captionTracks: [], hadValidPlayerResponse: false, wasBlocked: false };
  }

  let bestTitle: string | undefined;
  let bestAuthor: string | undefined;
  let bestDescription: string | undefined;
  let hadValidPlayerResponse = false;
  let wasBlocked = false;

  for (const ctx of clientContexts) {
    try {
      const { userAgent, ...clientPayload } = ctx;
      const res = await safeFetchPublicUrl(
        endpointCheck.url.toString(),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': userAgent,
            'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8,*;q=0.5',
            Origin: 'https://www.youtube.com',
            Referer: `https://www.youtube.com/watch?v=${videoId}`,
          },
          body: JSON.stringify({
            context: { client: clientPayload },
            videoId,
          }),
        },
        { timeoutMs: 5500 }
      );
      if (res.status === 403 || res.status === 429) {
        wasBlocked = true;
        continue;
      }
      if (!res.ok) continue;
      const json = (await res.json()) as YtPlayerResponseJson;
      if (isPlayerResponseBlocked(json)) {
        wasBlocked = true;
      }
      const tracks = json?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      const details = json?.videoDetails || {};
      const outTracks: CaptionTrackCandidate[] = Array.isArray(tracks) ? tracks : [];
      if (typeof details.title === 'string' && !bestTitle) bestTitle = details.title.trim();
      if (typeof details.author === 'string' && !bestAuthor) bestAuthor = details.author.trim();
      if (typeof details.shortDescription === 'string' && !bestDescription) {
        bestDescription = details.shortDescription.slice(0, 1800);
      }
      if (json?.playabilityStatus?.status === 'OK' || details?.title) {
        hadValidPlayerResponse = true;
      }
      if (outTracks.length > 0) {
        return {
          title: bestTitle,
          author: bestAuthor,
          description: bestDescription,
          captionTracks: outTracks,
          hadValidPlayerResponse: true,
          wasBlocked,
        };
      }
    } catch {
      wasBlocked = true;
    }
  }
  return {
    title: bestTitle,
    author: bestAuthor,
    description: bestDescription,
    captionTracks: [],
    hadValidPlayerResponse,
    wasBlocked,
  };
}

export async function executeSummarizeYoutubeTool(params: {
  url_or_id: string;
  preferredLanguage?: string;
}): Promise<SummarizeYoutubeResult> {
  const input = typeof params?.url_or_id === 'string' ? params.url_or_id.trim() : '';
  const preferredLanguage = typeof params?.preferredLanguage === 'string' ? params.preferredLanguage.trim() : undefined;
  const videoId = extractYouTubeVideoId(input);
  if (!videoId) {
    return { status: 'error', error: 'Invalid YouTube URL or 11-character video ID.' };
  }

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const embedUrl = `https://www.youtube.com/embed/${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;

  let title = '';
  let author = '';
  let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  let description = '';
  let transcript = '';
  let transcriptLanguage = '';
  let transcriptSegments: YouTubeTranscriptSegment[] = [];
  let hadValidPlayerResponse = false;
  let sawServerBlock = false;
  const captionTracks: CaptionTrackCandidate[] = [];

  const [oembedOutcome, innertubeOutcome, watchOutcome] = await Promise.allSettled([
    (async () => {
      const r = await safeFetchPublicUrl(
        oembedUrl,
        { headers: { Accept: 'application/json' } },
        { timeoutMs: 4500 }
      ).catch(() => null);
      return r && r.ok ? r.json() : null;
    })(),
    fetchInnertubePlayerDetails(videoId),
    (async () => {
      const watchTarget = `${watchUrl}&hl=en`;
      const r = await safeFetchPublicUrl(
        watchTarget,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8,*;q=0.5',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            Referer: 'https://www.youtube.com/',
          },
        },
        { timeoutMs: 5500 }
      ).catch(() => null);
      if (!r) return { html: '', blocked: true };
      if (r.status === 403 || r.status === 429) return { html: '', blocked: true };
      if (!r.ok) return { html: '', blocked: false };
      return { html: await r.text(), blocked: false };
    })(),
  ]);

  if (oembedOutcome.status === 'fulfilled' && oembedOutcome.value) {
    const oe = oembedOutcome.value as { title?: string; author_name?: string; thumbnail_url?: string };
    if (typeof oe.title === 'string') title = oe.title.trim();
    if (typeof oe.author_name === 'string') author = oe.author_name.trim();
    if (typeof oe.thumbnail_url === 'string' && oe.thumbnail_url.startsWith('https://')) {
      thumbnailUrl = oe.thumbnail_url;
    }
  }

  if (innertubeOutcome.status === 'fulfilled' && innertubeOutcome.value) {
    const inner = innertubeOutcome.value;
    if (!title && inner.title) title = inner.title;
    if (!author && inner.author) author = inner.author;
    if (!description && inner.description) description = inner.description;
    if (inner.hadValidPlayerResponse) hadValidPlayerResponse = true;
    if (inner.wasBlocked) sawServerBlock = true;
    if (inner.captionTracks.length > 0) {
      captionTracks.push(...inner.captionTracks);
    }
  }

  if (watchOutcome.status === 'fulfilled' && watchOutcome.value) {
    if (watchOutcome.value.blocked) sawServerBlock = true;
    const html = watchOutcome.value.html;
    if (html) {
      if (/sorry\/index|recaptcha|consent\.youtube\.com|sign in to confirm you.?re not a bot/i.test(html)) {
        sawServerBlock = true;
      }
      if (!title) {
        const titleTag = html.match(/<title>([^<]+)<\/title>/i);
        if (titleTag?.[1]) {
          title = decodeBasicHtmlEntities(titleTag[1].replace(/\s*-\s*YouTube\s*$/i, '').trim());
        }
      }
      const playerJson = extractBalancedJsonFromMarker(html, 'ytInitialPlayerResponse =');
      if (playerJson) {
        if (isPlayerResponseBlocked(playerJson)) sawServerBlock = true;
        if (playerJson?.playabilityStatus?.status === 'OK' || playerJson?.videoDetails?.title) {
          hadValidPlayerResponse = true;
        }
        if (!title && typeof playerJson?.videoDetails?.title === 'string') {
          title = playerJson.videoDetails.title.trim();
        }
        if (!author && typeof playerJson?.videoDetails?.author === 'string') {
          author = playerJson.videoDetails.author.trim();
        }
        if (!description && typeof playerJson?.videoDetails?.shortDescription === 'string') {
          description = playerJson.videoDetails.shortDescription.slice(0, 1800);
        }
        const htmlTracks = playerJson?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
        if (Array.isArray(htmlTracks) && htmlTracks.length > 0) {
          captionTracks.push(...htmlTracks);
        }
      } else {
        if (!description) {
          const descMatch = html.match(/"shortDescription":"((?:\\.|[^"\\])*)"/);
          if (descMatch?.[1]) {
            try {
              description = String(JSON.parse(`"${descMatch[1]}"`)).slice(0, 1800);
            } catch {
              description = descMatch[1].slice(0, 1800);
            }
          }
        }
        const tracksMatch = html.match(/"captionTracks"\s*:\s*(\[[\s\S]*?\])\s*,\s*"/);
        if (tracksMatch?.[1]) {
          try {
            const parsedTracks = JSON.parse(tracksMatch[1]) as CaptionTrackCandidate[];
            if (Array.isArray(parsedTracks)) captionTracks.push(...parsedTracks);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  const seenUrls = new Set<string>();
  const uniqueTracks = captionTracks.filter((t) => {
    const u = String(t?.baseUrl || '').trim();
    if (!u || seenUrls.has(u)) return false;
    seenUrls.add(u);
    return true;
  });

  const availableCaptionLanguages = Array.from(
    new Set(
      uniqueTracks
        .map((t) => String(t?.languageCode || '').trim())
        .filter(Boolean)
    )
  );

  for (const candidate of selectPreferredCaptionTracks(uniqueTracks, preferredLanguage).slice(0, 10)) {
    const extracted = await fetchCaptionTrackTranscript(candidate, preferredLanguage);
    if (extracted?.blocked) {
      sawServerBlock = true;
      continue;
    }
    if (extracted && extracted.transcript) {
      transcript = extracted.transcript;
      transcriptSegments = extracted.segments;
      transcriptLanguage = extracted.languageLabel;
      break;
    }
  }

  if (!transcript) {
    try {
      const listUrl = `https://www.youtube.com/api/timedtext?type=list&v=${videoId}`;
      const listRes = await safeFetchPublicUrl(
        listUrl,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8,*;q=0.5',
            Referer: `https://www.youtube.com/watch?v=${videoId}`,
          },
        },
        { timeoutMs: 4500 }
      ).catch(() => null);
      if (listRes && (listRes.status === 403 || listRes.status === 429)) {
        sawServerBlock = true;
      } else if (listRes && listRes.ok) {
        const xml = await listRes.text();
        const trackAttrs = Array.from(xml.matchAll(/<track\b([^>]+)\/>/gi));
        for (const tm of trackAttrs.slice(0, 3)) {
          const langMatch = tm[1].match(/\blang_code="([^"]+)"/i);
          const nameMatch = tm[1].match(/\bname="([^"]*)"/i);
          const langCode = langMatch?.[1];
          if (!langCode) continue;
          const capUrl = `https://www.youtube.com/api/timedtext?v=${videoId}&lang=${encodeURIComponent(langCode)}${nameMatch?.[1] ? `&name=${encodeURIComponent(nameMatch[1])}` : ''}&fmt=json3`;
          const capRes = await safeFetchPublicUrl(
            capUrl,
            {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8,*;q=0.5',
                Referer: `https://www.youtube.com/watch?v=${videoId}`,
              },
            },
            { timeoutMs: 4500 }
          ).catch(() => null);
          if (capRes && (capRes.status === 403 || capRes.status === 429)) {
            sawServerBlock = true;
            continue;
          }
          if (capRes && capRes.ok) {
            const parsed = parseYouTubeCaptionPayload(await capRes.text());
            if (parsed.transcript.length > 15) {
              transcript = parsed.transcript;
              transcriptSegments = parsed.segments;
              transcriptLanguage = nameMatch?.[1] || langCode;
              break;
            }
          }
        }
      }
    } catch {
      sawServerBlock = true;
    }
  }

  if (!title && !transcript && !description) {
    return {
      status: 'error',
      videoId,
      watchUrl,
      embedUrl,
      transcriptUnavailableReason: sawServerBlock ? 'server_fetch_blocked' : 'no_captions',
      error: sawServerBlock
        ? "Server couldn't fetch the full text transcript — turn on CC inside the video player above, or tap AI Summary."
        : 'Could not retrieve YouTube video metadata or captions.',
    };
  }

  const transcriptUnavailableReason: 'server_fetch_blocked' | 'no_captions' | undefined = transcript
    ? undefined
    : sawServerBlock || uniqueTracks.length > 0 || !hadValidPlayerResponse
      ? 'server_fetch_blocked'
      : 'no_captions';

  return {
    status: 'success',
    videoId,
    watchUrl,
    embedUrl,
    title: title || `YouTube Video (${videoId})`,
    author: author || 'YouTube Creator',
    thumbnailUrl,
    hasTranscript: Boolean(transcript),
    transcript,
    transcriptLanguage: transcriptLanguage || undefined,
    transcriptSegments,
    transcriptUnavailableReason,
    availableCaptionLanguages: availableCaptionLanguages.length > 0 ? availableCaptionLanguages : undefined,
    description,
    note: transcript
      ? 'Real captions transcript and metadata extracted. When appropriate, embed the video in chat using ```youtube\n' + watchUrl + '\n```.'
      : transcriptUnavailableReason === 'server_fetch_blocked'
        ? "Server couldn't fetch the full text transcript — turn on CC inside the video player above, or tap AI Summary."
        : 'This video does not have creator captions/subtitles available; summarize only from the verified title and description above without inventing transcript lines.',
  };
}

export interface YouTubeSearchVideoItem {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  thumbnail: string;
  watchUrl: string;
  embedUrl: string;
}

export interface SearchYoutubeResult {
  status: 'success' | 'error';
  query: string;
  source: 'youtube-data-api' | 'youtube-search-scrape' | 'duckduckgo-youtube-fallback';
  videos: YouTubeSearchVideoItem[];
  error?: string;
}

function extractYtInitialDataJson(html: string): Record<string, unknown> | null {
  const markers = ['var ytInitialData = ', 'window["ytInitialData"] = ', 'ytInitialData = '];
  for (const marker of markers) {
    const startIdx = html.indexOf(marker);
    if (startIdx < 0) continue;
    const jsonStart = html.indexOf('{', startIdx + marker.length);
    if (jsonStart < 0) continue;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = jsonStart; i < html.length; i++) {
      const ch = html.charAt(i);
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const slice = html.slice(jsonStart, i + 1);
          try {
            return JSON.parse(slice) as Record<string, unknown>;
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

interface VideoRendererNode {
  videoId?: string;
  title?: { runs?: Array<{ text?: string }>; simpleText?: string };
  ownerText?: { runs?: Array<{ text?: string }>; simpleText?: string };
  longBylineText?: { runs?: Array<{ text?: string }> };
  lengthText?: { simpleText?: string; runs?: Array<{ text?: string }> };
  thumbnail?: { thumbnails?: Array<{ url?: string }> };
}

function collectYouTubeVideoRenderers(
  node: unknown,
  out: YouTubeSearchVideoItem[],
  seenIds: Set<string>,
  limit: number
): void {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= limit) break;
      collectYouTubeVideoRenderers(item, out, seenIds, limit);
    }
    return;
  }

  const record = node as { videoRenderer?: VideoRendererNode } & Record<string, unknown>;
  const vr = record.videoRenderer;
  if (vr && typeof vr.videoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(vr.videoId) && !seenIds.has(vr.videoId)) {
    const videoId = vr.videoId;
    seenIds.add(videoId);
    const titleRuns = Array.isArray(vr.title?.runs) ? vr.title.runs.map((r) => r?.text || '').join('') : '';
    const title = (titleRuns || vr.title?.simpleText || `YouTube Video (${videoId})`).trim();
    const channelRuns = Array.isArray(vr.ownerText?.runs)
      ? vr.ownerText.runs.map((r) => r?.text || '').join('')
      : Array.isArray(vr.longBylineText?.runs)
      ? vr.longBylineText.runs.map((r) => r?.text || '').join('')
      : '';
    const channel = (channelRuns || vr.ownerText?.simpleText || 'YouTube').trim();
    const duration = (
      vr.lengthText?.simpleText ||
      (Array.isArray(vr.lengthText?.runs) ? vr.lengthText.runs.map((r) => r?.text || '').join('') : '') ||
      ''
    ).trim();
    const thumbs = Array.isArray(vr.thumbnail?.thumbnails) ? vr.thumbnail.thumbnails : [];
    const bestThumb = thumbs.at(-1)?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    out.push({
      videoId,
      title: decodeBasicHtmlEntities(title),
      channel: decodeBasicHtmlEntities(channel),
      duration: duration || 'Video',
      thumbnail: bestThumb.startsWith('//') ? `https:${bestThumb}` : bestThumb,
      watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
      embedUrl: `https://www.youtube.com/embed/${videoId}`,
    });
    if (out.length >= limit) return;
  }

  for (const val of Object.values(record)) {
    if (out.length >= limit) break;
    if (val && typeof val === 'object') {
      collectYouTubeVideoRenderers(val, out, seenIds, limit);
    }
  }
}

interface YouTubeDataApiSearchResponse {
  items?: Array<{
    id?: { videoId?: string };
    snippet?: {
      title?: string;
      channelTitle?: string;
      thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
    };
  }>;
}

export async function verifyYouTubeVideoPlayable(
  videoId: string,
  options?: { timeoutMs?: number }
): Promise<boolean> {
  const cleanId = extractYouTubeVideoId(videoId);
  if (!cleanId) return false;
  const timeoutMs = Math.max(500, Math.min(10_000, Number(options?.timeoutMs) || 3000));
  const watchUrl = `https://www.youtube.com/watch?v=${cleanId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
  try {
    const res = await safeFetchPublicUrl(
      oembedUrl,
      {
        headers: {
          Accept: 'application/json',
        },
      },
      { timeoutMs }
    ).catch(() => null);
    if (!res || !res.ok) return false;
    const rawText = await res.text().catch(() => '');
    if (!rawText) return false;
    const parsed = JSON.parse(rawText) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const rec = parsed as Record<string, unknown>;
    const hasTitle = typeof rec.title === 'string' && rec.title.trim().length > 0;
    const hasAuthor = typeof rec.author_name === 'string' && rec.author_name.trim().length > 0;
    const hasHtml = typeof rec.html === 'string' && rec.html.trim().length > 0;
    return hasTitle || hasAuthor || hasHtml;
  } catch {
    return false;
  }
}

export async function filterPlayableYouTubeVideos(
  candidates: YouTubeSearchVideoItem[],
  limit: number,
  concurrency = 5
): Promise<YouTubeSearchVideoItem[]> {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];
  const safeLimit = Math.max(1, Math.min(12, Math.floor(limit) || 8));
  const safeConcurrency = Math.max(1, Math.min(5, Math.floor(concurrency) || 5));

  const seenIds = new Set<string>();
  const uniqueCandidates: YouTubeSearchVideoItem[] = [];
  for (const item of candidates) {
    const vid = item?.videoId ? extractYouTubeVideoId(item.videoId) : null;
    if (!vid || seenIds.has(vid)) continue;
    seenIds.add(vid);
    uniqueCandidates.push({
      ...item,
      videoId: vid,
      watchUrl: `https://www.youtube.com/watch?v=${vid}`,
      embedUrl: `https://www.youtube.com/embed/${vid}`,
    });
  }

  const resultsByIndex = new Map<number, boolean>();
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < uniqueCandidates.length) {
      const idx = cursor++;
      const candidate = uniqueCandidates.at(idx);
      if (!candidate) break;
      const playable = await verifyYouTubeVideoPlayable(candidate.videoId, { timeoutMs: 3000 });
      resultsByIndex.set(idx, playable);
    }
  }

  const workers: Array<Promise<void>> = [];
  const workerCount = Math.min(safeConcurrency, uniqueCandidates.length);
  for (let i = 0; i < workerCount; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);

  const verified: YouTubeSearchVideoItem[] = [];
  for (let i = 0; i < uniqueCandidates.length && verified.length < safeLimit; i++) {
    const candidate = uniqueCandidates.at(i);
    if (candidate && resultsByIndex.get(i) === true) {
      verified.push(candidate);
    }
  }
  return verified;
}

export async function executeSearchYoutubeTool(params: {
  query: string;
  limit?: number;
}): Promise<SearchYoutubeResult> {
  const cleanQuery = typeof params?.query === 'string' ? params.query.trim() : '';
  const limit = Math.max(1, Math.min(12, Number(params?.limit) || 8));
  const candidateLimit = Math.min(20, Math.max(limit * 2, 8));
  if (!cleanQuery) {
    return {
      status: 'error',
      query: '',
      source: 'youtube-search-scrape',
      videos: [],
      error: 'Search query is required to search YouTube.',
    };
  }

  const ytApiKey = (process.env.YOUTUBE_API_KEY || '').trim();
  if (ytApiKey) {
    try {
      const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=${candidateLimit}&q=${encodeURIComponent(cleanQuery)}&key=${encodeURIComponent(ytApiKey)}`;
      const apiRes = await safeFetchPublicUrl(apiUrl, {}, { timeoutMs: 5500 }).catch(() => null);
      if (apiRes && apiRes.ok) {
        const data = (await apiRes.json()) as YouTubeDataApiSearchResponse;
        const candidates: YouTubeSearchVideoItem[] = [];
        for (const item of data?.items || []) {
          const videoId = item?.id?.videoId;
          if (typeof videoId !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) continue;
          const snip = item?.snippet || {};
          candidates.push({
            videoId,
            title: decodeBasicHtmlEntities(String(snip.title || `YouTube Video (${videoId})`)),
            channel: decodeBasicHtmlEntities(String(snip.channelTitle || 'YouTube')),
            duration: 'Video',
            thumbnail:
              snip?.thumbnails?.high?.url ||
              snip?.thumbnails?.medium?.url ||
              `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
            embedUrl: `https://www.youtube.com/embed/${videoId}`,
          });
        }
        if (candidates.length > 0) {
          const verified = await filterPlayableYouTubeVideos(candidates, limit, 5);
          if (verified.length > 0) {
            return { status: 'success', query: cleanQuery, source: 'youtube-data-api', videos: verified };
          }
        }
      }
    } catch {
      // Fall through cleanly to keyless YouTube scrape
    }
  }

  try {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}`;
    const res = await safeFetchPublicUrl(
      searchUrl,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8,*;q=0.5',
        },
      },
      { timeoutMs: 10500 }
    ).catch(() => null);
    if (res && res.ok) {
      const html = await res.text();
      const candidates: YouTubeSearchVideoItem[] = [];
      const seenIds = new Set<string>();
      const ytData = extractYtInitialDataJson(html);
      if (ytData) {
        collectYouTubeVideoRenderers(ytData, candidates, seenIds, candidateLimit);
      }
      if (candidates.length === 0) {
        const idRegex = /"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"/g;
        let match: RegExpExecArray | null;
        while ((match = idRegex.exec(html)) !== null && candidates.length < candidateLimit) {
          const videoId = match[1];
          if (seenIds.has(videoId)) continue;
          const windowSlice = html.slice(match.index, match.index + 1200);
          const marker = '"title":{"runs":[{"text":"';
          const tIdx = windowSlice.indexOf(marker);
          if (tIdx === -1) continue;
          const valStart = tIdx + marker.length;
          let valEnd = valStart;
          while (valEnd < windowSlice.length) {
            const ch = windowSlice.charAt(valEnd);
            if (ch === '\\') {
              valEnd += 2;
              continue;
            }
            if (ch === '"') break;
            valEnd++;
          }
          const rawTitle = windowSlice.slice(valStart, valEnd);
          if (!rawTitle) continue;
          seenIds.add(videoId);
          let title = rawTitle;
          try {
            title = String(JSON.parse(`"${rawTitle}"`));
          } catch {
            // keep raw
          }
          candidates.push({
            videoId,
            title: decodeBasicHtmlEntities(title),
            channel: 'YouTube',
            duration: 'Video',
            thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
            embedUrl: `https://www.youtube.com/embed/${videoId}`,
          });
        }
      }
      if (candidates.length > 0) {
        const verified = await filterPlayableYouTubeVideos(candidates, limit, 5);
        if (verified.length > 0) {
          return { status: 'success', query: cleanQuery, source: 'youtube-search-scrape', videos: verified };
        }
      }
    }
  } catch {
    // Fall through to DuckDuckGo site:youtube.com fallback
  }

  try {
    const ddg = await executeDuckDuckGoSearchTool({
      query: `site:youtube.com/watch ${cleanQuery}`,
      allowTavily: false,
    });
    const candidates: YouTubeSearchVideoItem[] = [];
    const seenIds = new Set<string>();
    for (const item of ddg.results || []) {
      const vid = extractYouTubeVideoId(item.url || '');
      if (!vid || seenIds.has(vid)) continue;
      seenIds.add(vid);
      candidates.push({
        videoId: vid,
        title: String(item.title || `YouTube Video (${vid})`).replace(/\s*-\s*YouTube\s*$/i, '').trim(),
        channel: item.source || 'YouTube',
        duration: 'Video',
        thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        watchUrl: `https://www.youtube.com/watch?v=${vid}`,
        embedUrl: `https://www.youtube.com/embed/${vid}`,
      });
      if (candidates.length >= candidateLimit) break;
    }
    if (candidates.length > 0) {
      const verified = await filterPlayableYouTubeVideos(candidates, limit, 5);
      if (verified.length > 0) {
        return { status: 'success', query: cleanQuery, source: 'duckduckgo-youtube-fallback', videos: verified };
      }
    }
  } catch {
    // ignore
  }

  return {
    status: 'error',
    query: cleanQuery,
    source: 'youtube-search-scrape',
    videos: [],
    error: 'No playable YouTube videos found for this query right now.',
  };
}
