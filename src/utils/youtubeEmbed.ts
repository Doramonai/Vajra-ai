/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared YouTube embed URL builder, thumbnail helper, and pure state reducer
 * used by InChatArtifactWidget and YouTubeLabModal to prevent eager iframe
 * crashes, block third-party cookie issues, preserve timestamps safely, and
 * support isolated per-embed reload without mutating chat history.
 */

const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export const YOUTUBE_EMBED_ALLOW =
  'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';

export const YOUTUBE_EMBED_SANDBOX =
  'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox';

export const YOUTUBE_EMBED_TIMEOUT_MS = 12_000;

export const FALLBACK_YOUTUBE_THUMBNAIL_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" fill="none"><rect width="320" height="180" fill="#131620"/><rect x="132" y="66" width="56" height="48" rx="12" fill="#e11d48" fill-opacity="0.2" stroke="#f43f5e" stroke-opacity="0.5"/><polygon points="154,80 154,100 172,90" fill="#fb7185"/></svg>'
  );

export function isValidYouTubeVideoId(value: string): boolean {
  return YOUTUBE_ID_RE.test((value || '').trim());
}

export function extractYouTubeVideoId(input: string): string {
  const raw = (input || '').trim();
  if (!raw) return '';
  if (YOUTUBE_ID_RE.test(raw)) return raw;

  try {
    const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const parsed = new URL(candidate);
    const host = parsed.hostname.replace(/^(?:www\.|m\.)/i, '').toLowerCase();

    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return YOUTUBE_ID_RE.test(seg) ? seg : '';
    }

    if (
      host === 'youtube.com' ||
      host === 'youtube-nocookie.com' ||
      host === 'music.youtube.com'
    ) {
      const vParam = (parsed.searchParams.get('v') || '').trim();
      if (YOUTUBE_ID_RE.test(vParam)) return vParam;

      const parts = parsed.pathname.split('/').filter(Boolean);
      if (
        parts.length >= 2 &&
        (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'v')
      ) {
        return YOUTUBE_ID_RE.test(parts[1]) ? parts[1] : '';
      }
    }
  } catch {
    // Fall back to empty string for malformed URLs
  }

  return '';
}

export function parseYouTubeStartSeconds(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    const secs = Math.floor(raw);
    return secs > 0 ? secs : null;
  }

  const text = String(raw ?? '').trim().toLowerCase();
  if (!text) return null;

  if (/^\d+$/.test(text)) {
    const secs = Number(text);
    return Number.isFinite(secs) && secs > 0 ? Math.floor(secs) : null;
  }

  let hours = 0;
  let mins = 0;
  let secs = 0;
  let numVal = 0;
  let hasDigits = false;
  let sawUnitOrDigit = false;
  let lastRank = 0; // 1=h, 2=m, 3=s

  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      numVal = numVal * 10 + (ch - 48);
      hasDigits = true;
      continue;
    }
    if (!hasDigits || !Number.isFinite(numVal)) return null;
    const value = numVal;
    numVal = 0;
    hasDigits = false;
    if (ch === 104 && lastRank < 1) { // 'h'
      hours = value;
      lastRank = 1;
      sawUnitOrDigit = true;
    } else if (ch === 109 && lastRank < 2) { // 'm'
      mins = value;
      lastRank = 2;
      sawUnitOrDigit = true;
    } else if (ch === 115 && lastRank < 3) { // 's'
      secs = value;
      lastRank = 3;
      sawUnitOrDigit = true;
    } else {
      return null;
    }
  }
  if (hasDigits) {
    if (lastRank >= 3 || !Number.isFinite(numVal)) return null;
    secs = numVal;
    sawUnitOrDigit = true;
  }
  if (!sawUnitOrDigit) return null;
  const total = hours * 3600 + mins * 60 + secs;
  return Number.isFinite(total) && total > 0 ? Math.floor(total) : null;
}

export function extractYouTubeStartSecondsFromUrl(rawUrl?: string | null): number | null {
  const raw = String(rawUrl || '').trim();
  if (!raw) return null;

  try {
    const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const parsed = new URL(candidate);
    const fromStart = parseYouTubeStartSeconds(parsed.searchParams.get('start'));
    if (fromStart !== null) return fromStart;
    return parseYouTubeStartSeconds(parsed.searchParams.get('t'));
  } catch {
    return null;
  }
}

export interface BuildYouTubeEmbedUrlOptions {
  startSeconds?: number | null;
  sourceUrl?: string | null;
  autoplay?: boolean;
}

export function buildYouTubeEmbedUrl(
  videoIdOrUrl: string,
  options: BuildYouTubeEmbedUrlOptions = {}
): string {
  const videoId = extractYouTubeVideoId(videoIdOrUrl);
  if (!videoId) return '';

  const start =
    parseYouTubeStartSeconds(options.startSeconds) ??
    extractYouTubeStartSecondsFromUrl(options.sourceUrl) ??
    extractYouTubeStartSecondsFromUrl(videoIdOrUrl);

  const params = new URLSearchParams();
  params.set('rel', '0');
  params.set('modestbranding', '1');
  params.set('playsinline', '1');
  if (options.autoplay) {
    params.set('autoplay', '1');
  }
  if (start !== null) {
    params.set('start', String(start));
  }

  return `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
}

export function buildYouTubeWatchUrl(
  videoIdOrUrl: string,
  startSeconds?: number | null
): string {
  const videoId = extractYouTubeVideoId(videoIdOrUrl);
  if (!videoId) return '';

  const start =
    parseYouTubeStartSeconds(startSeconds) ??
    extractYouTubeStartSecondsFromUrl(videoIdOrUrl);

  return start !== null
    ? `https://www.youtube.com/watch?v=${videoId}&t=${start}s`
    : `https://www.youtube.com/watch?v=${videoId}`;
}

export function buildYouTubeThumbnailUrl(videoIdOrUrl: string): string {
  const videoId = extractYouTubeVideoId(videoIdOrUrl);
  if (!videoId) return FALLBACK_YOUTUBE_THUMBNAIL_SVG;
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

export interface YouTubeEmbedLabels {
  playLabel: string;
  clickToLoadHint: string;
  reloadLabel: string;
  reloadTitle: string;
  loadingLabel: string;
  fallbackTitle: string;
  fallbackDesc: string;
}

export function getYouTubeEmbedLabels(uiLanguage?: string): YouTubeEmbedLabels {
  const lang = String(uiLanguage || 'en').toLowerCase();
  if (lang === 'hi') {
    return {
      playLabel: 'वीडियो चलाएँ',
      clickToLoadHint: 'लोड करने और चलाने के लिए क्लिक करें',
      reloadLabel: 'रीलोड',
      reloadTitle: 'वीडियो प्लेयर रीलोड करें',
      loadingLabel: 'वीडियो लोड हो रहा है...',
      fallbackTitle: 'वीडियो प्लेयर लोड नहीं हो सका',
      fallbackDesc: 'कनेक्शन धीमा है या YouTube ने एम्बेड ब्लॉक किया है। रीलोड करें या सीधे YouTube पर खोलें।',
    };
  }
  if (lang === 'hi-latn' || lang === 'hinglish') {
    return {
      playLabel: 'Video chalayein',
      clickToLoadHint: 'Load karke play karne ke liye click karein',
      reloadLabel: 'Reload',
      reloadTitle: 'Video player reload karein',
      loadingLabel: 'Video load ho raha hai...',
      fallbackTitle: 'Video player load nahi ho saka',
      fallbackDesc: 'Connection slow hai ya YouTube ne embed block kiya hai. Reload karein ya seedha YouTube par kholein.',
    };
  }
  return {
    playLabel: 'Play video',
    clickToLoadHint: 'Click to load & play',
    reloadLabel: 'Reload',
    reloadTitle: 'Reload video player',
    loadingLabel: 'Loading video player...',
    fallbackTitle: 'Video player failed to load',
    fallbackDesc: 'The embed timed out or was blocked. Reload this player or open it directly on YouTube.',
  };
}

export interface YouTubeEmbedState {
  isActivated: boolean;
  isLoading: boolean;
  hasError: boolean;
  reloadKey: number;
}

export type YouTubeEmbedAction =
  | { type: 'ACTIVATE' }
  | { type: 'RELOAD' }
  | { type: 'LOAD_SUCCESS' }
  | { type: 'LOAD_ERROR' }
  | { type: 'RESET' };

export function createInitialYouTubeEmbedState(): YouTubeEmbedState {
  return {
    isActivated: false,
    isLoading: false,
    hasError: false,
    reloadKey: 0,
  };
}

export function reduceYouTubeEmbedState(
  state: YouTubeEmbedState,
  action: YouTubeEmbedAction
): YouTubeEmbedState {
  switch (action.type) {
    case 'ACTIVATE':
      return {
        ...state,
        isActivated: true,
        isLoading: true,
        hasError: false,
      };
    case 'RELOAD':
      return {
        ...state,
        isActivated: true,
        isLoading: true,
        hasError: false,
        reloadKey: state.reloadKey + 1,
      };
    case 'LOAD_SUCCESS':
      return {
        ...state,
        isLoading: false,
        hasError: false,
      };
    case 'LOAD_ERROR':
      return {
        ...state,
        isLoading: false,
        hasError: true,
      };
    case 'RESET':
      return {
        isActivated: false,
        isLoading: false,
        hasError: false,
        reloadKey: 0,
      };
  }
}
