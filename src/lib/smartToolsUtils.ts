/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure Client-Side Utilities for Smart Tools Hub
 * Covers PDF page-range parsing, image byte savings & crop math,
 * QR payload builders (URL, Text, Wi-Fi, UPI, Contact vCard),
 * multilingual Hindi danda (।) sentence splitting, and Knowledge Vault serialization.
 */

export type SmartToolId =
  | 'pdf'
  | 'image'
  | 'bg_remove'
  | 'voice'
  | 'qr'
  | 'vault';

export interface ParsedPageRanges {
  pages: number[];
  zeroBased: number[];
  invalidTokens: string[];
}

export function parsePdfPageRanges(rangeExpr: string, totalPages: number): ParsedPageRanges {
  const maxPage = Math.max(0, Math.floor(Number.isFinite(totalPages) ? totalPages : 0));
  if (maxPage <= 0) {
    return { pages: [], zeroBased: [], invalidTokens: [] };
  }

  const trimmed = String(rangeExpr || '').trim();
  if (!trimmed) {
    const all = Array.from({ length: maxPage }, (_, i) => i + 1);
    return { pages: all, zeroBased: all.map((p) => p - 1), invalidTokens: [] };
  }

  const tokens = trimmed.split(/[\s,;]+/).filter(Boolean);
  const seen = new Set<number>();
  const pages: number[] = [];
  const invalidTokens: string[] = [];

  for (const token of tokens) {
    const singleMatch = /^(\d{1,5})$/.exec(token);
    if (singleMatch) {
      const p = Number(singleMatch[1]);
      if (p >= 1 && p <= maxPage) {
        if (!seen.has(p)) {
          seen.add(p);
          pages.push(p);
        }
      } else {
        invalidTokens.push(token);
      }
      continue;
    }

    const rangeMatch = /^(\d{1,5})-(\d{1,5})$/.exec(token);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end < 1 || start > maxPage && end > maxPage) {
        invalidTokens.push(token);
        continue;
      }
      const lo = Math.max(1, Math.min(start, end));
      const hi = Math.min(maxPage, Math.max(start, end));
      const ordered = start <= end;
      if (ordered) {
        for (let p = lo; p <= hi; p++) {
          if (!seen.has(p)) {
            seen.add(p);
            pages.push(p);
          }
        }
      } else {
        for (let p = hi; p >= lo; p--) {
          if (!seen.has(p)) {
            seen.add(p);
            pages.push(p);
          }
        }
      }
      continue;
    }

    invalidTokens.push(token);
  }

  return {
    pages,
    zeroBased: pages.map((p) => p - 1),
    invalidTokens,
  };
}

export interface ImageSavingsSummary {
  beforeBytes: number;
  afterBytes: number;
  savedBytes: number;
  savedPercent: number;
  isSmaller: boolean;
}

export function computeImageSavings(beforeBytes: number, afterBytes: number): ImageSavingsSummary {
  const before = Number.isFinite(beforeBytes) && beforeBytes > 0 ? Math.floor(beforeBytes) : 0;
  const after = Number.isFinite(afterBytes) && afterBytes > 0 ? Math.floor(afterBytes) : 0;
  if (before === 0) {
    return { beforeBytes: 0, afterBytes: after, savedBytes: 0, savedPercent: 0, isSmaller: false };
  }
  const savedBytes = before - after;
  const savedPercent = Math.round((savedBytes / before) * 100);
  return {
    beforeBytes: before,
    afterBytes: after,
    savedBytes,
    savedPercent,
    isSmaller: savedBytes > 0,
  };
}

export type ImageCropPreset = 'original' | '1:1' | '4:5' | '16:9' | 'youtube';

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  outW: number;
  outH: number;
}

export function computeAspectCropRect(
  srcW: number,
  srcH: number,
  preset: ImageCropPreset,
  maxWidth = 1920
): CropRect {
  const w = Math.max(1, Math.round(Number.isFinite(srcW) ? srcW : 1));
  const h = Math.max(1, Math.round(Number.isFinite(srcH) ? srcH : 1));

  let targetRatio: number | null = null;
  let fixedThumb = false;
  switch (preset) {
    case '1:1':
      targetRatio = 1;
      break;
    case '4:5':
      targetRatio = 4 / 5;
      break;
    case '16:9':
      targetRatio = 16 / 9;
      break;
    case 'youtube':
      targetRatio = 16 / 9;
      fixedThumb = true;
      break;
    default:
      targetRatio = null;
  }

  let sx = 0;
  let sy = 0;
  let sw = w;
  let sh = h;

  if (targetRatio !== null) {
    const srcRatio = w / h;
    if (srcRatio > targetRatio) {
      sw = Math.max(1, Math.round(h * targetRatio));
      sx = Math.max(0, Math.round((w - sw) / 2));
    } else if (srcRatio < targetRatio) {
      sh = Math.max(1, Math.round(w / targetRatio));
      sy = Math.max(0, Math.round((h - sh) / 2));
    }
  }

  if (fixedThumb) {
    const capW = Math.min(1280, Math.max(2, maxWidth));
    return {
      sx,
      sy,
      sw,
      sh,
      outW: capW,
      outH: Math.round((capW * 9) / 16),
    };
  }

  const cap = Math.max(2, Math.round(Number.isFinite(maxWidth) ? maxWidth : 1920));
  const scale = sw > cap ? cap / sw : 1;
  return {
    sx,
    sy,
    sw,
    sh,
    outW: Math.max(1, Math.round(sw * scale)),
    outH: Math.max(1, Math.round(sh * scale)),
  };
}

export type QrTemplateKind = 'url' | 'text' | 'wifi' | 'upi' | 'contact';

export interface QrTemplateInput {
  kind: QrTemplateKind;
  url?: string;
  text?: string;
  wifiSsid?: string;
  wifiPassword?: string;
  wifiSecurity?: 'WPA' | 'WEP' | 'nopass';
  wifiHidden?: boolean;
  upiId?: string;
  upiName?: string;
  upiAmount?: string;
  upiNote?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  contactOrg?: string;
}

function escapeWifiField(val: string): string {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/:/g, '\\:')
    .trim();
}

export function buildQrPayload(input: QrTemplateInput): { payload: string; error?: string } {
  switch (input.kind) {
    case 'url': {
      const raw = String(input.url || '').trim();
      if (!raw) return { payload: '', error: 'Enter a URL to generate a QR code.' };
      if (/^(javascript|data|vbscript):/i.test(raw)) {
        return { payload: '', error: 'Unsafe URL scheme is not allowed.' };
      }
      const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      return { payload: normalized.slice(0, 1200) };
    }
    case 'text': {
      const raw = String(input.text || '').trim();
      if (!raw) return { payload: '', error: 'Enter some text to encode.' };
      return { payload: raw.slice(0, 1500) };
    }
    case 'wifi': {
      const ssid = escapeWifiField(input.wifiSsid || '');
      if (!ssid) return { payload: '', error: 'Wi-Fi network name (SSID) is required.' };
      const sec = input.wifiSecurity === 'WEP' || input.wifiSecurity === 'nopass' ? input.wifiSecurity : 'WPA';
      const pass = sec === 'nopass' ? '' : escapeWifiField(input.wifiPassword || '');
      const hidden = input.wifiHidden ? 'true' : 'false';
      return { payload: `WIFI:T:${sec};S:${ssid};P:${pass};H:${hidden};;` };
    }
    case 'upi': {
      const pa = String(input.upiId || '').trim();
      if (!pa || !pa.includes('@')) {
        return { payload: '', error: 'Enter a valid UPI ID (e.g. name@bank).' };
      }
      const params = new URLSearchParams();
      params.set('pa', pa);
      const pn = String(input.upiName || '').trim();
      if (pn) params.set('pn', pn.slice(0, 60));
      const amtRaw = String(input.upiAmount || '').trim();
      if (amtRaw) {
        const amtNum = Number(amtRaw);
        if (!Number.isFinite(amtNum) || amtNum <= 0) {
          return { payload: '', error: 'Enter a valid positive UPI amount.' };
        }
        params.set('am', amtNum.toFixed(2));
      }
      params.set('cu', 'INR');
      const note = String(input.upiNote || '').trim();
      if (note) params.set('tn', note.slice(0, 80));
      return { payload: `upi://pay?${params.toString()}` };
    }
    case 'contact': {
      const fn = String(input.contactName || '').replace(/[\r\n]/g, ' ').trim();
      const tel = String(input.contactPhone || '').replace(/[\r\n]/g, '').trim();
      const email = String(input.contactEmail || '').replace(/[\r\n]/g, '').trim();
      const org = String(input.contactOrg || '').replace(/[\r\n]/g, ' ').trim();
      if (!fn && !tel && !email) {
        return { payload: '', error: 'Enter at least a name, phone, or email for Contact QR.' };
      }
      const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
      if (fn) lines.push(`FN:${fn.slice(0, 80)}`);
      if (org) lines.push(`ORG:${org.slice(0, 80)}`);
      if (tel) lines.push(`TEL:${tel.slice(0, 32)}`);
      if (email) lines.push(`EMAIL:${email.slice(0, 100)}`);
      lines.push('END:VCARD');
      return { payload: lines.join('\n') };
    }
    default:
      return { payload: '', error: 'Unsupported QR template.' };
  }
}

export function clampSpeechRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1.0;
  return Number(Math.max(0.7, Math.min(1.5, rate)).toFixed(2));
}

/**
 * Splits multilingual Hindi + English scripts into speakable sentences while
 * preserving Devanagari danda (`।` / `॥`) boundaries and decimal numbers (`3.14`).
 */
export function splitMultilingualSentences(text: string): string[] {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const chunks: string[] = [];
  let buf = '';

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charAt(i);
    const prev = i > 0 ? normalized.charAt(i - 1) : '';
    const next = i + 1 < normalized.length ? normalized.charAt(i + 1) : '';

    if (ch === '\n') {
      const trimmed = buf.trim();
      if (trimmed) chunks.push(trimmed);
      buf = '';
      continue;
    }

    buf += ch;

    const isDanda = ch === '\u0964' || ch === '\u0965';
    const isAsciiEnd = ch === '!' || ch === '?' || (ch === '.' && !(/\d/.test(prev) && /\d/.test(next)));

    if (isDanda || isAsciiEnd) {
      // Consume adjacent closing quotes/brackets or extra punctuation
      while (i + 1 < normalized.length && /[.!?\u0964\u0965"'”’)\]]/.test(normalized.charAt(i + 1))) {
        i++;
        buf += normalized.charAt(i);
      }
      const trimmed = buf.trim();
      if (trimmed) chunks.push(trimmed);
      buf = '';
    }
  }

  const tail = buf.trim();
  if (tail) chunks.push(tail);
  return chunks;
}

export type VaultCategory = 'note' | 'summary' | 'snippet';

export interface VaultEntry {
  id: string;
  title: string;
  content: string;
  category: VaultCategory;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

const VALID_VAULT_CATEGORIES = new Set<VaultCategory>(['note', 'summary', 'snippet']);
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function sanitizeVaultEntryInput(
  raw: Record<string, unknown>,
  nowIso = new Date().toISOString()
): VaultEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const rawTitle = String(raw.title ?? '')
    .replace(CONTROL_CHARS_RE, '')
    .trim()
    .slice(0, 140);
  const rawContent = String(raw.content ?? '')
    .replace(CONTROL_CHARS_RE, '')
    .trim()
    .slice(0, 50000);
  if (!rawTitle && !rawContent) return null;

  const rawId = String(raw.id ?? '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  const rawCat = String(raw.category ?? 'note') as VaultCategory;
  const category: VaultCategory = VALID_VAULT_CATEGORIES.has(rawCat) ? rawCat : 'note';

  const rawTags = Array.isArray(raw.tags)
    ? raw.tags
    : typeof raw.tags === 'string'
    ? raw.tags.split(',')
    : [];
  const tags = Array.from(
    new Set(
      rawTags
        .map((t) => String(t ?? '').replace(CONTROL_CHARS_RE, '').trim().slice(0, 32))
        .filter(Boolean)
    )
  ).slice(0, 10);

  const createdAt =
    typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt))
      ? raw.createdAt
      : nowIso;
  const updatedAt =
    typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
      ? raw.updatedAt
      : nowIso;

  return {
    id: rawId || `vault_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    title: rawTitle || rawContent.slice(0, 48),
    content: rawContent,
    category,
    tags,
    pinned: Boolean(raw.pinned),
    createdAt,
    updatedAt,
  };
}

export function serializeVaultExport(entries: VaultEntry[]): string {
  return JSON.stringify(
    {
      schema: 'tattva-knowledge-vault-v1',
      exportedAt: new Date().toISOString(),
      entries: entries.map((e) => ({
        id: e.id,
        title: e.title,
        content: e.content,
        category: e.category,
        tags: e.tags,
        pinned: e.pinned,
        createdAt: e.createdAt,
        updatedAt: e.updatedAt,
      })),
    },
    null,
    2
  );
}

const DISALLOWED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function stripUnsafeKeys(val: unknown, depth = 0): unknown {
  if (depth > 8 || val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((item) => stripUnsafeKeys(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (DISALLOWED_KEYS.has(k)) continue;
    Object.defineProperty(out, k, {
      value: stripUnsafeKeys(v, depth + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

export function parseVaultImportJson(jsonText: string): { entries: VaultEntry[]; error?: string } {
  const trimmed = String(jsonText || '').trim();
  if (!trimmed) return { entries: [], error: 'Import file is empty.' };
  if (trimmed.length > 2_000_000) {
    return { entries: [], error: 'Import JSON exceeds 2 MB limit.' };
  }

  let parsed: unknown;
  try {
    parsed = stripUnsafeKeys(JSON.parse(trimmed));
  } catch {
    return { entries: [], error: 'Invalid JSON file.' };
  }

  const candidateList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown[] }).entries)
    ? (parsed as { entries: unknown[] }).entries
    : null;

  if (!candidateList) {
    return { entries: [], error: 'JSON must be an array or contain an "entries" array.' };
  }

  const entries: VaultEntry[] = [];
  const seenIds = new Set<string>();
  for (const item of candidateList.slice(0, 500)) {
    if (!item || typeof item !== 'object') continue;
    const sanitized = sanitizeVaultEntryInput(item as Record<string, unknown>);
    if (sanitized && !seenIds.has(sanitized.id)) {
      seenIds.add(sanitized.id);
      entries.push(sanitized);
    }
  }
  return { entries };
}

export function searchVaultEntries(
  entries: VaultEntry[],
  query: string,
  categoryFilter: VaultCategory | 'all' = 'all'
): VaultEntry[] {
  const q = String(query || '').trim().toLowerCase();
  const filtered = entries.filter((entry) => {
    if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;
    if (!q) return true;
    return (
      entry.title.toLowerCase().includes(q) ||
      entry.content.toLowerCase().includes(q) ||
      entry.tags.some((tag) => tag.toLowerCase().includes(q))
    );
  });

  return [...filtered].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}
