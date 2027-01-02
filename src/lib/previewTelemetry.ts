/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared, browser-safe telemetry & self-healing protocol helpers for sandboxed
 * live preview iframes (`InChatArtifactWidget`, `CodeSandbox`, `DevelopmentLab`).
 *
 * Security boundaries:
 * - Validates `event.source === iframeRef.current?.contentWindow`
 * - Validates postMessage payload shapes & bounds string lengths
 * - Deduplicates repeated errors (e.g. inside `requestAnimationFrame` loops) and caps at 10 per run
 * - Strips any internal continuation markers so raw anchors never leak to users
 */

export const PREVIEW_ERROR_SOURCE = 'omniagent-preview-error' as const;
export const PREVIEW_READY_SOURCE = 'omniagent-preview-ready' as const;
export const LEGACY_WIDGET_ERROR_TYPE = 'WIDGET_RUNTIME_ERROR' as const;
export const DEVLAB_CONSOLE_TYPE = 'DEVLAB_CONSOLE' as const;

export const MAX_PREVIEW_ERRORS_PER_RUN = 10;

export type PreviewErrorType =
  | 'onerror'
  | 'unhandledrejection'
  | 'console.error'
  | 'zero_size_canvas'
  | 'blank_preview'
  | 'runtime';

export interface PreviewErrorPayload {
  type: PreviewErrorType;
  message: string;
  line?: number;
  col?: number;
  stack?: string;
  timestamp: number;
}

export interface CapturedPreviewError extends PreviewErrorPayload {
  key: string;
  count: number;
  firstSeenAt: number;
  lastSeenAt: number;
}

export interface PreviewReadyPayload {
  hasCanvas: boolean;
  canvasCount: number;
  zeroSizeCanvases: number;
  width: number;
  height: number;
  timestamp: number;
}

export type ParsedPreviewPostMessage =
  | {
      kind: 'error';
      payload: PreviewErrorPayload;
      displayText: string;
    }
  | {
      kind: 'ready';
      payload: PreviewReadyPayload;
    }
  | {
      kind: 'console';
      level: 'log' | 'warn' | 'error' | 'info';
      text: string;
      time: string;
    }
  | null;

const VALID_ERROR_TYPES = new Set<PreviewErrorType>([
  'onerror',
  'unhandledrejection',
  'console.error',
  'zero_size_canvas',
  'blank_preview',
  'runtime',
]);

function stripInternalMarkers(text: string): string {
  return String(text || '')
    .replace(/---END_ANCHOR---[\s\S]*?---CONTINUE_HERE---/g, '')
    .replace(/---END_ANCHOR---|---CONTINUE_HERE---/g, '')
    .trim();
}

function boundString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') {
    if (val === null || val === undefined) return '';
    try {
      return stripInternalMarkers(JSON.stringify(val)).slice(0, maxLen);
    } catch {
      return stripInternalMarkers(String(val)).slice(0, maxLen);
    }
  }
  return stripInternalMarkers(val).slice(0, maxLen);
}

function toOptionalPositiveInt(val: unknown): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  const n = Math.floor(val);
  return n > 0 ? n : undefined;
}

function toNonNegativeInt(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.max(0, Math.floor(val));
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Strictly validates that an incoming `MessageEvent.source` matches one of this
 * component's own preview iframe `contentWindow` handles.
 */
export function isAllowedPreviewSource(
  eventSource: unknown,
  allowedWindows: ReadonlyArray<unknown>
): boolean {
  if (!eventSource || typeof eventSource !== 'object') return false;
  for (const win of allowedWindows) {
    if (win && win === eventSource) {
      return true;
    }
  }
  return false;
}

/**
 * Validates and normalizes `postMessage` events from sandboxed preview frames.
 * Returns `null` for any unrecognized or malformed payload.
 */
export function parsePreviewPostMessage(data: unknown): ParsedPreviewPostMessage {
  if (!isPlainRecord(data)) return null;

  if (data.source === PREVIEW_ERROR_SOURCE && isPlainRecord(data.payload)) {
    const rawPayload = data.payload;
    const rawType = typeof rawPayload.type === 'string' ? rawPayload.type : 'runtime';
    const type: PreviewErrorType = VALID_ERROR_TYPES.has(rawType as PreviewErrorType)
      ? (rawType as PreviewErrorType)
      : 'runtime';
    const message = boundString(rawPayload.message, 1000) || 'Preview runtime error';
    const line = toOptionalPositiveInt(rawPayload.line);
    const col = toOptionalPositiveInt(rawPayload.col);
    const stack = boundString(rawPayload.stack, 2000) || undefined;
    const timestamp =
      typeof rawPayload.timestamp === 'number' && Number.isFinite(rawPayload.timestamp)
        ? rawPayload.timestamp
        : Date.now();

    const locSuffix = line ? ` (line ${line}${col ? `:${col}` : ''})` : '';
    return {
      kind: 'error',
      payload: { type, message, line, col, stack, timestamp },
      displayText: `${message}${locSuffix}`,
    };
  }

  if (data.source === PREVIEW_READY_SOURCE && isPlainRecord(data.payload)) {
    const p = data.payload;
    if (typeof p.hasCanvas !== 'boolean') return null;
    const timestamp =
      typeof p.timestamp === 'number' && Number.isFinite(p.timestamp) ? p.timestamp : Date.now();
    return {
      kind: 'ready',
      payload: {
        hasCanvas: p.hasCanvas,
        canvasCount: toNonNegativeInt(p.canvasCount),
        zeroSizeCanvases: toNonNegativeInt(p.zeroSizeCanvases),
        width: toNonNegativeInt(p.width),
        height: toNonNegativeInt(p.height),
        timestamp,
      },
    };
  }

  if (data.type === LEGACY_WIDGET_ERROR_TYPE) {
    const message = boundString(data.error, 1000) || 'Execution error';
    return {
      kind: 'error',
      payload: {
        type: 'runtime',
        message,
        timestamp: Date.now(),
      },
      displayText: message,
    };
  }

  if (data.type === DEVLAB_CONSOLE_TYPE) {
    const rawLevel = typeof data.level === 'string' ? data.level : 'log';
    const level: 'log' | 'warn' | 'error' | 'info' =
      rawLevel === 'warn' || rawLevel === 'error' || rawLevel === 'info' ? rawLevel : 'log';
    const text = boundString(data.text, 2000);
    const time = boundString(data.time, 40) || new Date().toLocaleTimeString();
    return {
      kind: 'console',
      level,
      text,
      time,
    };
  }

  return null;
}

export function buildPreviewErrorKey(payload: PreviewErrorPayload): string {
  const normalizedMsg = payload.message.replace(/\s+/g, ' ').trim().slice(0, 220);
  return `${payload.type}|${normalizedMsg}|${payload.line ?? 0}:${payload.col ?? 0}`;
}

/**
 * Appends a preview error with strict deduplication (prevents `requestAnimationFrame`
 * infinite loop flooding) and caps distinct captured errors per run at `maxErrors` (default 10).
 */
export function appendCapturedPreviewError(
  existing: ReadonlyArray<CapturedPreviewError>,
  next: PreviewErrorPayload,
  maxErrors: number = MAX_PREVIEW_ERRORS_PER_RUN
): CapturedPreviewError[] {
  const cap = Math.max(1, Math.min(50, Math.floor(maxErrors)));
  const key = buildPreviewErrorKey(next);
  const idx = existing.findIndex((item) => item.key === key);

  if (idx !== -1) {
    return existing.map((item, i) =>
      i === idx
        ? {
            ...item,
            count: item.count + 1,
            lastSeenAt: next.timestamp || Date.now(),
            stack: item.stack || next.stack,
          }
        : item
    );
  }

  if (existing.length >= cap) {
    return [...existing];
  }

  const ts = next.timestamp || Date.now();
  return [
    ...existing,
    {
      ...next,
      key,
      count: 1,
      firstSeenAt: ts,
      lastSeenAt: ts,
    },
  ];
}

/**
 * Extracts bounded +/- `radius` numbered source lines around a runtime error line.
 */
export function extractLineContextWindow(
  sourceCode: string,
  targetLine: number,
  radius: number = 8
): string {
  if (!sourceCode || !Number.isFinite(targetLine) || targetLine <= 0) return '';
  const lines = sourceCode.split(/\r?\n/);
  const zeroBased = Math.max(0, Math.min(lines.length - 1, Math.floor(targetLine) - 1));
  const start = Math.max(0, zeroBased - radius);
  const end = Math.min(lines.length - 1, zeroBased + radius);
  const out: string[] = [];
  for (let i = start; i <= end; i++) {
    const marker = i === zeroBased ? '>>' : '  ';
    out.push(`${marker} ${String(i + 1).padStart(4, ' ')} | ${lines.at(i) ?? ''}`);
  }
  return out.join('\n');
}

/**
 * Builds a structured runtime error packet (message, line/col, stack summary, and optional
 * line context) for the backend repair pipeline. Never includes raw continuation markers.
 */
export function formatRuntimeErrorForRepair(
  errors: ReadonlyArray<CapturedPreviewError>,
  sourceCode?: string
): string {
  if (!errors || errors.length === 0) return '';
  const sections: string[] = [];
  let firstLineNum: number | undefined;

  for (const [idx, err] of errors.slice(0, MAX_PREVIEW_ERRORS_PER_RUN).entries()) {
    if (!firstLineNum && err.line) firstLineNum = err.line;
    const loc = err.line ? ` line ${err.line}${err.col ? `:${err.col}` : ''}` : '';
    const repeats = err.count > 1 ? ` (repeated ${err.count}x)` : '';
    const stackLines = err.stack
      ? `\n  Stack: ${err.stack.split('\n').slice(0, 4).join(' | ').slice(0, 500)}`
      : '';
    sections.push(`${idx + 1}. [${err.type}${loc}]${repeats} ${err.message}${stackLines}`);
  }

  if (sourceCode && firstLineNum) {
    const snippet = extractLineContextWindow(sourceCode, firstLineNum, 8);
    if (snippet) {
      sections.push(`\nSource context around line ${firstLineNum}:\n${snippet}`);
    }
  }

  return stripInternalMarkers(sections.join('\n'));
}

/**
 * Pushes a working snapshot into bounded rollback history, ignoring duplicate consecutive states.
 */
export function pushRollbackSnapshot<T>(
  history: ReadonlyArray<T>,
  snapshot: T,
  maxSnapshots: number = 5,
  isEqual: (a: T, b: T) => boolean = (a, b) => a === b
): T[] {
  const cap = Math.max(1, Math.min(20, Math.floor(maxSnapshots)));
  if (history.length > 0 && isEqual(history[history.length - 1], snapshot)) {
    return [...history];
  }
  const next = [...history, snapshot];
  return next.length > cap ? next.slice(next.length - cap) : next;
}
