/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure browser-safe helpers for HTML artifact continuation prompts so raw
 * `---END_ANCHOR---` / `---CONTINUE_HERE---` markers and tail snippets NEVER
 * leak into the chat input box or visible user message bubbles.
 */

import type { InChatArtifact } from '../types';

export interface ArtifactContinuationContext {
  sourceMessageId: string;
  artifact: InChatArtifact;
  previousRawContent: string;
  title: string;
}

export interface ArtifactContinuationPayload {
  artifact: InChatArtifact;
  title: string;
  previousRawContent: string;
  displayLabel: string;
  internalPrompt: string;
}

const CONTINUATION_MARKER_RE = /---END_ANCHOR---|---CONTINUE_HERE---/;
const LEGACY_HTML_TITLE_RE = /The previous HTML artifact for\s+"([^"]+)"/i;

function isHindiLocale(uiLanguage?: string): boolean {
  if (!uiLanguage) return false;
  const lower = uiLanguage.toLowerCase();
  return lower === 'hi' || (lower.startsWith('hi-') && lower !== 'hi-latn');
}

export function buildArtifactContinuationDisplayLabel(
  title?: string,
  uiLanguage?: string
): string {
  const cleanTitle = (title || 'this app').trim().slice(0, 80) || 'this app';
  if (isHindiLocale(uiLanguage)) {
    return `"${cleanTitle}" का अधूरा कोड पूरा करें`;
  }
  return `Complete truncated code for "${cleanTitle}"`;
}

export function buildArtifactContinuationInternalPrompt(
  title: string | undefined,
  rawContent: string
): string {
  const cleanTitle = (title || 'this app').trim() || 'this app';
  const tailAnchor = String(rawContent || '').trimEnd().slice(-800);
  return (
    `The previous HTML artifact for "${cleanTitle}" was truncated before closing tags. ` +
    `Continue STRICTLY from this exact tail anchor — do NOT restart from line 1 or repeat already-written lines. ` +
    `Output ONLY the remaining code ending with all required closing tags (</script>, </body>, </html>).\n` +
    `---END_ANCHOR---\n${tailAnchor}\n---CONTINUE_HERE---`
  );
}

export function isLegacyContinuationPrompt(text: string): boolean {
  return CONTINUATION_MARKER_RE.test(String(text || ''));
}

export function sanitizeContinuationMarkerText(
  text: string,
  uiLanguage?: string
): string {
  const source = String(text || '');
  if (!CONTINUATION_MARKER_RE.test(source)) {
    return source;
  }

  const titleMatch = LEGACY_HTML_TITLE_RE.exec(source);
  if (titleMatch?.[1]) {
    return buildArtifactContinuationDisplayLabel(titleMatch[1], uiLanguage);
  }

  const stripped = source
    .replace(/---END_ANCHOR---[\s\S]*?---CONTINUE_HERE---/g, '')
    .replace(/---END_ANCHOR---/g, '')
    .replace(/---CONTINUE_HERE---/g, '')
    .trim();

  if (!stripped) {
    return isHindiLocale(uiLanguage)
      ? 'अधूरा कोड पूरा करें'
      : 'Complete truncated code';
  }
  return stripped;
}

function stripOuterMarkdownFence(raw: string): string {
  const trimmed = String(raw || '').trim();
  const fullFence = /^```[a-zA-Z0-9:_-]*[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/.exec(trimmed);
  if (fullFence) return fullFence[1];

  const openOnly = /^```[a-zA-Z0-9:_-]*[ \t]*\r?\n([\s\S]*)$/.exec(trimmed);
  if (openOnly) {
    return openOnly[1].replace(/\r?\n```[ \t]*$/, '');
  }

  const fenceStart = trimmed.indexOf('```');
  if (fenceStart !== -1) {
    const headerEnd = trimmed.indexOf('\n', fenceStart + 3);
    if (headerEnd !== -1) {
      const tag = trimmed.slice(fenceStart + 3, headerEnd).trim().toLowerCase();
      if (tag === '' || tag === 'html' || tag === 'xml' || tag === 'svg' || tag.startsWith('widget')) {
        const contentStart = headerEnd + 1;
        const closeIdx = trimmed.indexOf('\n```', contentStart);
        const extracted = closeIdx !== -1 ? trimmed.slice(contentStart, closeIdx) : trimmed.slice(contentStart);
        if (/<\/(?:html|body|script|svg)\s*>|<!doctype\s+html/i.test(extracted)) {
          return extracted;
        }
      }
    }
  }

  return trimmed.replace(/```[ \t]*$/, '');
}

export function hasUnclosedHtmlStructure(raw: string): boolean {
  const text = String(raw || '');
  if (!text.trim()) return false;
  const openScripts = (text.match(/<script\b[^>]*>/gi) || []).length;
  const closeScripts = (text.match(/<\/script\s*>/gi) || []).length;
  if (openScripts > closeScripts) return true;
  const openStyles = (text.match(/<style\b[^>]*>/gi) || []).length;
  const closeStyles = (text.match(/<\/style\s*>/gi) || []).length;
  if (openStyles > closeStyles) return true;
  if (/<!doctype\s+html|<html\b/i.test(text) && !/<\/html\s*>/i.test(text)) return true;
  if (/<body\b[^>]*>/i.test(text) && !/<\/body\s*>/i.test(text)) return true;
  if (/<svg\b[^>]*>/i.test(text) && !/<\/svg\s*>/i.test(text)) return true;
  return false;
}

export function stitchArtifactContinuationHtml(
  previousRawContent: string,
  continuationResponse: string
): string {
  const base = String(previousRawContent || '').replace(/\r\n/g, '\n').trimEnd();
  let chunk = stripOuterMarkdownFence(continuationResponse).replace(/\r\n/g, '\n');

  // Strip common conversational continuation preambles
  chunk = chunk
    .replace(
      /^\s*(?:Here is the (?:rest|continuation)[^\n]*:\s*\n+|Continuing from where (?:we|I) left off[^\n]*:\s*\n+)/i,
      ''
    )
    .replace(/---END_ANCHOR---[\s\S]*?---CONTINUE_HERE---/g, '')
    .replace(/---END_ANCHOR---|---CONTINUE_HERE---/g, '');

  if (!chunk.trim()) return base;
  if (!base.trim()) return chunk.trim();

  // If the model restarted from <!DOCTYPE html> / <html>, prefer the full document if complete
  if (/^\s*(?:<!doctype\s+html|<html[\s>])/i.test(chunk)) {
    if (!hasUnclosedHtmlStructure(chunk) && chunk.length >= base.length * 0.6) {
      return chunk.trim();
    }
    const anchorSizes = [400, 240, 140, 80, 40];
    for (const size of anchorSizes) {
      if (base.length >= size) {
        const anchor = base.slice(-size);
        const idx = chunk.indexOf(anchor);
        if (idx !== -1) {
          const suffix = chunk.slice(idx + anchor.length);
          return `${base}${suffix}`;
        }
      }
    }
  }

  // Deduplicate exact trailing/leading seam overlap
  const maxOverlap = Math.min(base.length, chunk.length, 600);
  let overlapLen = 0;
  for (let len = maxOverlap; len >= 16; len--) {
    if (base.endsWith(chunk.slice(0, len))) {
      overlapLen = len;
      break;
    }
  }

  const cleanSuffix = overlapLen > 0 ? chunk.slice(overlapLen) : chunk;
  const separator =
    !base.endsWith('\n') &&
    !cleanSuffix.startsWith('\n') &&
    !cleanSuffix.startsWith('>') &&
    !/[<"'=({[\s]$/.test(base) &&
    !/^[<"'=)}\],.;:\s]/.test(cleanSuffix)
      ? '\n'
      : '';

  return `${base}${separator}${cleanSuffix}`;
}
