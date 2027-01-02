/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, script-safe streaming reveal, monotonic content guarding, and
 * deterministic markdown block-splitting helpers shared by ChatView,
 * FormattedMessage, and automated tests.
 */

export interface CodeBlockChunk {
  type: 'code';
  language: string;
  code: string;
  isClosed: boolean;
  id: string;
}

export interface TextChunk {
  type: 'text';
  text: string;
  id: string;
}

export type StreamMessageChunk = CodeBlockChunk | TextChunk;

export interface BlockOffsets {
  textOffset?: number;
  codeOffset?: number;
  blockOffset?: number;
}

// Lazily instantiated Intl.Segmenter for grapheme-cluster-safe slicing across all 36 scripts.
let cachedGraphemeSegmenter: Intl.Segmenter | null | undefined;

function getGraphemeSegmenter(): Intl.Segmenter | null {
  if (cachedGraphemeSegmenter !== undefined) return cachedGraphemeSegmenter;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      cachedGraphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    } else {
      cachedGraphemeSegmenter = null;
    }
  } catch {
    cachedGraphemeSegmenter = null;
  }
  return cachedGraphemeSegmenter;
}

const COMBINING_MARK_RE = /^\p{M}$/u;
const ZWJ_CODE = 0x200d;
const VARIATION_SELECTOR_16 = 0xfe0f;
const VARIATION_SELECTOR_15 = 0xfe0e;

function isZeroWidthJoiner(ch: string): boolean {
  return ch.length === 1 && ch.charCodeAt(0) === ZWJ_CODE;
}

function isVariationSelectorOrModifier(ch: string): boolean {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return false;
  return (
    cp === VARIATION_SELECTOR_16 ||
    cp === VARIATION_SELECTOR_15 ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff) || // emoji skin tone modifiers
    (cp >= 0x200b && cp <= 0x200f) || // zero-width / bidi marks
    cp === 0x061c // Arabic letter mark
  );
}

/**
 * Fallback UTF-16 code-point grouper used only if Intl.Segmenter is unavailable.
 * Keeps surrogate pairs, Indic combining marks/viramas, ZWJ emoji sequences,
 * and variation selectors intact.
 */
function segmentGraphemesFallback(text: string): string[] {
  const codePoints = Array.from(text);
  const clusters: string[] = [];
  let joinNext = false;

  for (const cp of codePoints) {
    if (clusters.length === 0) {
      clusters.push(cp);
      joinNext = isZeroWidthJoiner(cp);
      continue;
    }

    const shouldAttach =
      joinNext ||
      isZeroWidthJoiner(cp) ||
      isVariationSelectorOrModifier(cp) ||
      COMBINING_MARK_RE.test(cp);

    if (shouldAttach) {
      clusters[clusters.length - 1] += cp;
      joinNext = isZeroWidthJoiner(cp);
    } else {
      clusters.push(cp);
      joinNext = false;
    }
  }

  return clusters;
}

/**
 * Splits a string into user-perceived grapheme clusters safely across
 * Devanagari/Indic conjuncts, Urdu/Arabic joining chars, CJK, Latin, and ZWJ emojis.
 */
export function splitGraphemeClusters(text: string): string[] {
  if (!text) return [];
  const segmenter = getGraphemeSegmenter();
  if (segmenter) {
    const out: string[] = [];
    for (const part of segmenter.segment(text)) {
      out.push(part.segment);
    }
    return out;
  }
  return segmentGraphemesFallback(text);
}

/**
 * Advances a UTF-16 index forward (never backward) to the nearest safe grapheme
 * boundary so streaming slices never split surrogate pairs, Indic matras/conjuncts,
 * Urdu/Arabic combining marks, or ZWJ emoji sequences.
 *
 * Uses a bounded local window so runtime stays O(1) even on very large code streams.
 */
export function snapIndexToGraphemeBoundary(text: string, targetUtf16Index: number): number {
  const len = text.length;
  if (len === 0 || targetUtf16Index <= 0) return 0;
  if (targetUtf16Index >= len) return len;

  // Avoid starting the local window inside a UTF-16 surrogate pair
  let winStart = Math.max(0, targetUtf16Index - 24);
  if (winStart > 0) {
    const code = text.charCodeAt(winStart);
    if (code >= 0xdc00 && code <= 0xdfff) {
      winStart = Math.max(0, winStart - 1);
    }
  }

  let winEnd = Math.min(len, targetUtf16Index + 48);
  if (winEnd < len) {
    const prevCode = text.charCodeAt(winEnd - 1);
    if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
      winEnd = Math.min(len, winEnd + 1);
    }
  }

  const windowSlice = text.slice(winStart, winEnd);
  const localTarget = targetUtf16Index - winStart;
  const clusters = splitGraphemeClusters(windowSlice);

  let cursor = 0;
  for (const cluster of clusters) {
    cursor += cluster.length;
    if (cursor >= localTarget) {
      return Math.min(len, winStart + cursor);
    }
  }

  return Math.min(len, winEnd);
}

/**
 * Computes the next UTF-16 index when advancing the smooth reveal cursor.
 * - Normal streaming cadence reveals ~2–8 chars/frame crisply.
 * - Large bursts or single-chunk non-streaming responses ease out smoothly over
 *   a ~120–250ms target window (default ~180ms, ~11 frames at 60fps).
 * - Always snaps to a grapheme-cluster boundary.
 */
export function computeNextRevealIndex(
  target: string,
  currentUtf16Index: number,
  options?: {
    elapsedFrameMs?: number;
    catchupRemainingMs?: number;
    isFinalDrain?: boolean;
  }
): number {
  const len = target.length;
  if (currentUtf16Index >= len) return len;

  const backlog = len - currentUtf16Index;
  const frameMs = Math.max(8, Math.min(50, options?.elapsedFrameMs ?? 16.67));

  let rawStep: number;
  if (options?.isFinalDrain) {
    const remainingMs = Math.max(frameMs, options.catchupRemainingMs ?? 160);
    const remainingFrames = Math.max(1, Math.ceil(remainingMs / frameMs));
    rawStep = Math.ceil(backlog / remainingFrames);
  } else if (backlog <= 12) {
    rawStep = Math.min(backlog, Math.max(2, Math.ceil(backlog / 3)));
  } else if (backlog <= 40) {
    rawStep = Math.max(4, Math.ceil(backlog / 4));
  } else if (backlog <= 180) {
    // Ease smoothly across ~80–120ms with a crisp floor
    rawStep = Math.max(20, Math.ceil(backlog / Math.max(2, Math.round(55 / frameMs))));
  } else {
    // Large burst / single-chunk non-streaming payload: crisp ease-out (~180–250ms)
    const divisor = Math.max(3, Math.round(68 / frameMs));
    rawStep = Math.max(48, Math.ceil(backlog / divisor));
  }

  const candidate = Math.min(len, currentUtf16Index + Math.max(1, rawStep));
  return snapIndexToGraphemeBoundary(target, candidate);
}

/**
 * Ensures effective displayed content NEVER regresses backward to a stale
 * deferred value when `isStreaming` flips `true -> false` for the same message ID.
 * If the message ID changes or content genuinely diverges (e.g. artifact auto-fix,
 * retry replacement, or error message replacement), the new content is accepted.
 */
export function resolveMonotonicEffectiveContent(
  prev: { id: string; content: string } | null,
  next: { id: string; content: string; isStreaming: boolean; incomingDirectContent: string; deferredContent: string }
): string {
  // Always prefer direct content while streaming AND upon completion so we never snap back to stale useDeferredValue.
  const preferred = next.incomingDirectContent;
  if (!prev || prev.id !== next.id) {
    return preferred;
  }

  // Guard against any transient shorter prefix regression for the same message ID
  if (preferred.length < prev.content.length && prev.content.startsWith(preferred)) {
    return prev.content;
  }

  return preferred;
}

/**
 * Determines a stable text direction for a paragraph/block so RTL scripts
 * (Urdu, Arabic, Persian, Hebrew) never flip alignment mid-sentence while
 * still handling LTR/mixed technical paragraphs accurately.
 */
export function resolveStableTextDirection(text: string): 'rtl' | 'ltr' {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // Hebrew, Arabic, Syriac, Thaana, Arabic Extended
    if (
      (code >= 0x0590 && code <= 0x08ff) ||
      (code >= 0xfb1d && code <= 0xfdff) ||
      (code >= 0xfe70 && code <= 0xfefc)
    ) {
      return 'rtl';
    }
    // Strong LTR ASCII letters or Indic/CJK/Latin scripts
    if (
      (code >= 0x0041 && code <= 0x005a) ||
      (code >= 0x0061 && code <= 0x007a) ||
      (code >= 0x00c0 && code <= 0x02af) ||
      (code >= 0x0900 && code <= 0x0dff) || // Devanagari through Sinhala
      (code >= 0x3040 && code <= 0x9fff)    // CJK
    ) {
      return 'ltr';
    }
  }
  return 'ltr';
}

/**
 * Splits streaming markdown into an immutable completed prefix (ending at the
 * last blank-line `\n\n` boundary outside any unclosed fenced code block) and
 * the short active tail that receives live tokens.
 *
 * IMPORTANT: Used identically during streaming AND after streaming finishes so
 * every block keeps the EXACT same deterministic React key across its lifecycle.
 */
export function splitStreamingPrefixAndTail(raw: string): { prefix: string; tail: string } {
  if (!raw) return { prefix: '', tail: '' };

  let inFence = false;
  let lastSplitIndex = 0;
  let pos = 0;
  const len = raw.length;

  while (pos < len) {
    const nlIdx = raw.indexOf('\n', pos);
    const lineEnd = nlIdx === -1 ? len : nlIdx;
    const line = raw.slice(pos, lineEnd);
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      if (!inFence) {
        inFence = true;
      } else if (trimmed === '```' || /^```+\s*$/.test(trimmed)) {
        inFence = false;
      }
    }

    if (!inFence && nlIdx !== -1 && nlIdx + 1 < len) {
      const nextChar = raw.charCodeAt(nlIdx + 1);
      if (nextChar === 10) {
        lastSplitIndex = nlIdx + 2;
      } else if (nextChar === 13 && nlIdx + 2 < len && raw.charCodeAt(nlIdx + 2) === 10) {
        lastSplitIndex = nlIdx + 3;
      }
    }

    if (nlIdx === -1) break;
    pos = nlIdx + 1;
  }

  if (lastSplitIndex <= 0) {
    return { prefix: '', tail: raw };
  }

  return {
    prefix: raw.slice(0, lastSplitIndex),
    tail: raw.slice(lastSplitIndex),
  };
}

/**
 * Splits markdown into individual blank-line-delimited segments outside fenced
 * code blocks so each completed paragraph/table/code block keeps its exact
 * deterministic index even as later paragraphs stream in.
 */
export function splitStableMarkdownSegments(raw: string): string[] {
  if (!raw) return [];

  const segments: string[] = [];
  let inFence = false;
  let segStart = 0;
  let pos = 0;
  const len = raw.length;

  while (pos < len) {
    const nlIdx = raw.indexOf('\n', pos);
    const lineEnd = nlIdx === -1 ? len : nlIdx;
    const line = raw.slice(pos, lineEnd);
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      if (!inFence) {
        inFence = true;
      } else if (trimmed === '```' || /^```+\s*$/.test(trimmed)) {
        inFence = false;
      }
    }

    if (!inFence && nlIdx !== -1 && nlIdx + 1 < len) {
      const nextChar = raw.charCodeAt(nlIdx + 1);
      if (nextChar === 10) {
        segments.push(raw.slice(segStart, nlIdx + 2));
        segStart = nlIdx + 2;
        pos = segStart;
        continue;
      } else if (nextChar === 13 && nlIdx + 2 < len && raw.charCodeAt(nlIdx + 2) === 10) {
        segments.push(raw.slice(segStart, nlIdx + 3));
        segStart = nlIdx + 3;
        pos = segStart;
        continue;
      }
    }

    if (nlIdx === -1) break;
    pos = nlIdx + 1;
  }

  if (segStart < len) {
    segments.push(raw.slice(segStart));
  }

  return segments;
}

/**
 * Splits message content into text and code blocks with globally stable
 * deterministic IDs derived from cumulative offsets, handling ongoing streaming
 * blocks where the closing ``` hasn't arrived yet.
 */
export function parseMessageChunksWithOffsets(
  raw: string,
  offsets?: BlockOffsets
): { chunks: StreamMessageChunk[]; nextTextOffset: number; nextCodeOffset: number } {
  const chunks: StreamMessageChunk[] = [];
  if (!raw) {
    return {
      chunks,
      nextTextOffset: offsets?.textOffset ?? 0,
      nextCodeOffset: offsets?.codeOffset ?? 0,
    };
  }

  const codeBlockRegex =
    /```(widget[^\r\n]*|youtube[^\r\n]*|quiz[^\r\n]*|csv[^\r\n]*|slides|presentation|gmail|email|pdf|[a-zA-Z0-9_\-+]*)\r?\n([\s\S]*?)(?:```|$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let textCount = offsets?.textOffset ?? 0;
  let codeCount = offsets?.codeOffset ?? 0;

  while ((match = codeBlockRegex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const textBefore = raw.substring(lastIndex, match.index);
      if (textBefore) {
        chunks.push({ type: 'text', text: textBefore, id: `blk-txt-${textCount++}` });
      }
    }

    const lang = (match[1] || 'text').trim();
    const code = match[2] || '';
    const fullMatch = match[0];
    const isClosed = fullMatch.endsWith('```');

    chunks.push({
      type: 'code',
      language: lang || 'code',
      code: isClosed ? code.replace(/\n$/, '') : code,
      isClosed,
      id: `blk-code-${codeCount++}`,
    });

    lastIndex = match.index + fullMatch.length;
  }

  if (lastIndex < raw.length) {
    const remainingText = raw.substring(lastIndex);
    if (remainingText) {
      chunks.push({ type: 'text', text: remainingText, id: `blk-txt-${textCount++}` });
    }
  }

  return {
    chunks,
    nextTextOffset: textCount,
    nextCodeOffset: codeCount,
  };
}

/**
 * Unified block parser producing identical deterministic block IDs for both
 * streaming growth and finished states (no prefix-/tail- namespace switch).
 */
export function parseUnifiedMessageBlocks(raw: string): {
  prefixChunks: StreamMessageChunk[];
  tailChunks: StreamMessageChunk[];
  allChunks: StreamMessageChunk[];
} {
  const { prefix, tail } = splitStreamingPrefixAndTail(raw);
  const prefixSegments = splitStableMarkdownSegments(prefix);
  const prefixChunks: StreamMessageChunk[] = [];
  let textOffset = 0;
  let codeOffset = 0;

  for (const seg of prefixSegments) {
    const res = parseMessageChunksWithOffsets(seg, { textOffset, codeOffset });
    prefixChunks.push(...res.chunks);
    textOffset = res.nextTextOffset;
    codeOffset = res.nextCodeOffset;
  }

  const tailRes = parseMessageChunksWithOffsets(tail, { textOffset, codeOffset });
  return {
    prefixChunks,
    tailChunks: tailRes.chunks,
    allChunks: [...prefixChunks, ...tailRes.chunks],
  };
}

/**
 * Determines whether a streaming transition should flush immediately without
 * easing out (e.g., user abort/stop, error replacement, hidden tab, or content reset).
 */
export function shouldFlushRevealImmediately(params: {
  aborted?: boolean;
  isHiddenTab?: boolean;
  contentShrunkOrDiverged?: boolean;
  isErrorReplacement?: boolean;
}): boolean {
  return Boolean(
    params.aborted ||
      params.isHiddenTab ||
      params.contentShrunkOrDiverged ||
      params.isErrorReplacement
  );
}

export interface StreamUpdate {
  chunk: string;
  sequence: number;
  isFinal?: boolean;
  reset?: boolean;
}

export interface OrderedStreamAccumulator {
  text: string;
  lastSequence: number;
  isFinalized: boolean;
  droppedOutOfOrderCount: number;
  droppedDuplicateCount: number;
}

export function createOrderedStreamAccumulator(): OrderedStreamAccumulator {
  return {
    text: '',
    lastSequence: -1,
    isFinalized: false,
    droppedOutOfOrderCount: 0,
    droppedDuplicateCount: 0,
  };
}

/**
 * Sequence-aware stream accumulator that cleanly rejects duplicate or stale out-of-order
 * stream frames, handles explicit stream resets, and preserves grapheme/surrogate sequences.
 */
export function applyStreamUpdate(
  acc: OrderedStreamAccumulator,
  update: StreamUpdate
): {
  accumulator: OrderedStreamAccumulator;
  accepted: boolean;
  reason: 'applied' | 'reset' | 'duplicate_sequence' | 'stale_sequence' | 'empty';
} {
  const seq = Number.isFinite(update.sequence) ? update.sequence : acc.lastSequence + 1;

  if (update.reset) {
    return {
      accumulator: {
        text: update.chunk || '',
        lastSequence: seq,
        isFinalized: Boolean(update.isFinal),
        droppedOutOfOrderCount: acc.droppedOutOfOrderCount,
        droppedDuplicateCount: acc.droppedDuplicateCount,
      },
      accepted: true,
      reason: 'reset',
    };
  }

  if (seq === acc.lastSequence) {
    return {
      accumulator: {
        ...acc,
        droppedDuplicateCount: acc.droppedDuplicateCount + 1,
      },
      accepted: false,
      reason: 'duplicate_sequence',
    };
  }

  if (seq < acc.lastSequence) {
    return {
      accumulator: {
        ...acc,
        droppedOutOfOrderCount: acc.droppedOutOfOrderCount + 1,
      },
      accepted: false,
      reason: 'stale_sequence',
    };
  }

  if (!update.chunk && !update.isFinal) {
    return {
      accumulator: acc,
      accepted: false,
      reason: 'empty',
    };
  }

  return {
    accumulator: {
      text: update.chunk ? acc.text + update.chunk : acc.text,
      lastSequence: seq,
      isFinalized: acc.isFinalized || Boolean(update.isFinal),
      droppedOutOfOrderCount: acc.droppedOutOfOrderCount,
      droppedDuplicateCount: acc.droppedDuplicateCount,
    },
    accepted: true,
    reason: 'applied',
  };
}

/**
 * Defers expensive Prism tokenization while a code block is actively streaming and unclosed
 * or exceeds the live-highlighting threshold, eliminating mid-stream parser jank.
 */
export function shouldDeferCodeHighlight(params: {
  isStreaming?: boolean;
  isClosed: boolean;
  codeLength: number;
  largeBlockThreshold?: number;
}): boolean {
  if (!params.isStreaming) return false;
  if (!params.isClosed) return true;
  const threshold = params.largeBlockThreshold ?? 12_000;
  return params.codeLength > threshold;
}

