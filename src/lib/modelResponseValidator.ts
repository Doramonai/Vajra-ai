/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Common Provider Response Validation & Standardized Error Classification Layer.
 * Ensures user-facing answers contain genuine non-empty content and separates
 * thinking/reasoning internals from final answers. (Audited & Verified)
 */

export type ModelErrorCode =
  | 'AUTH_ERROR'
  | 'RATE_LIMIT'
  | 'QUOTA_EXCEEDED'
  | 'MODEL_NOT_FOUND'
  | 'PROVIDER_UNAVAILABLE'
  | 'TIMEOUT'
  | 'EMPTY_RESPONSE'
  | 'SAFETY_BLOCK'
  | 'INVALID_RESPONSE'
  | 'STREAM_PARSE_ERROR'
  | 'NETWORK_ERROR';

export type ModelResult = {
  ok: boolean;
  provider: string;
  model: string;
  text?: string;
  errorCode?: ModelErrorCode;
  httpStatus?: number;
  latencyMs: number;
  finishReason?: string;
};

export function validateModelText(text: unknown): {
  valid: boolean;
  normalized: string;
  reason?: 'NON_STRING_RESPONSE' | 'EMPTY_RESPONSE';
} {
  if (typeof text !== 'string') {
    return {
      valid: false,
      normalized: '',
      reason: 'NON_STRING_RESPONSE',
    };
  }

  const normalized = text.trim();

  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      reason: 'EMPTY_RESPONSE',
    };
  }

  return {
    valid: true,
    normalized,
  };
}

/**
 * Classifies HTTP status and provider error messages into standardized error codes.
 * Explicitly distinguishes temporary rate limits (RPM 429) from daily quota exhaustion (RPD),
 * and never confuses HTTP 429 with invalid credentials (AUTH_ERROR).
 */
export function classifyModelError(
  error: unknown,
  httpStatus?: number
): { code: ModelErrorCode; isTransient: boolean; message: string } {
  const errObj = error && typeof error === 'object' ? (error as { message?: unknown; status?: unknown; statusCode?: unknown }) : null;
  const msg = String(errObj?.message || error || '').trim();
  const status = typeof httpStatus === 'number'
    ? httpStatus
    : typeof errObj?.status === 'number'
    ? errObj.status
    : typeof errObj?.statusCode === 'number'
    ? errObj.statusCode
    : undefined;
  const lower = `${msg} ${status || ''}`.toLowerCase();

  // Authentication & API Key errors (401, 403 where key is invalid/missing)
  if (
    status === 401 ||
    lower.includes('invalid api key') ||
    lower.includes('api_key_invalid') ||
    lower.includes('authentication required') ||
    lower.includes('unauthorized') ||
    (status === 403 && (lower.includes('permission_denied') || lower.includes('forbidden') || lower.includes('credentials')))
  ) {
    return {
      code: 'AUTH_ERROR',
      isTransient: false,
      message: 'Invalid or missing API key.',
    };
  }

  // Model not found or deprecated (404)
  if (
    status === 404 ||
    lower.includes('not_found') ||
    lower.includes('model not found') ||
    lower.includes('unsupported model') ||
    lower.includes('unknown model')
  ) {
    return {
      code: 'MODEL_NOT_FOUND',
      isTransient: false,
      message: 'Model is unavailable or not found on the upstream provider.',
    };
  }

  // Safety / Policy blocks
  if (
    lower.includes('safety') ||
    lower.includes('safety_block') ||
    lower.includes('content moderation') ||
    lower.includes('blocked by policy') ||
    lower.includes('prohibited content') ||
    lower.includes('recitation')
  ) {
    return {
      code: 'SAFETY_BLOCK',
      isTransient: false,
      message: 'Generation blocked by provider content safety filters.',
    };
  }

  // Quota Exceeded (Per-Day RPD / Plan limit: 0) vs Rate Limit (Per-Minute RPM)
  const isDailyQuota =
    lower.includes('perday') ||
    lower.includes('rpd') ||
    lower.includes('limit: 0') ||
    lower.includes('limit:0') ||
    lower.includes('generaterequestsperday') ||
    lower.includes('daily limit') ||
    lower.includes('per day') ||
    lower.includes('insufficient_quota') ||
    lower.includes('credit limit');

  if (isDailyQuota) {
    return {
      code: 'QUOTA_EXCEEDED',
      isTransient: false,
      message: 'Daily provider quota exhausted. Resets at midnight Pacific or requires upgraded billing tier.',
    };
  }

  if (
    status === 429 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return {
      code: 'RATE_LIMIT',
      isTransient: true,
      message: 'Temporary rate limit reached. Retrying automatically or switching to next priority tier.',
    };
  }

  // Timeouts
  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('deadline_exceeded') ||
    status === 504 ||
    status === 408
  ) {
    return {
      code: 'TIMEOUT',
      isTransient: true,
      message: 'Provider connection or inference timed out.',
    };
  }

  // Provider Unavailable (503 / 502)
  if (
    status === 503 ||
    status === 502 ||
    status === 500 ||
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('bad gateway') ||
    lower.includes('internal server error') ||
    lower.includes('service temporarily overloaded')
  ) {
    return {
      code: 'PROVIDER_UNAVAILABLE',
      isTransient: true,
      message: 'Upstream provider service temporarily overloaded or unavailable.',
    };
  }

  // Network / Socket errors
  if (
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('enotfound') ||
    lower.includes('network') ||
    lower.includes('socket hang up') ||
    lower.includes('failed to fetch')
  ) {
    return {
      code: 'NETWORK_ERROR',
      isTransient: true,
      message: 'Network error connecting to provider endpoint.',
    };
  }

  // Empty response
  if (lower.includes('empty response') || lower.includes('no content') || lower.includes('empty stream')) {
    return {
      code: 'EMPTY_RESPONSE',
      isTransient: true,
      message: 'Provider returned an empty response.',
    };
  }

  // Stream parse errors
  if (lower.includes('parse') || lower.includes('malformed') || lower.includes('syntaxerror')) {
    return {
      code: 'STREAM_PARSE_ERROR',
      isTransient: true,
      message: 'Error parsing provider stream payload.',
    };
  }

  return {
    code: 'INVALID_RESPONSE',
    isTransient: true,
    message: msg || 'Unexpected provider response format.',
  };
}

export interface NormalizedToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface NormalizedUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface SanitizedRequestDiagnostics {
  requestId: string;
  provider: string;
  model: string;
  endpoint: string;
  status: number;
  durationMs: number;
  contentType?: string;
  responseSizeBytes?: number;
  errorCategory?: ModelErrorCode | 'NONE' | 'CLIENT_ABORT' | 'UPSTREAM_GOVERNOR_BLOCK';
  errorSource?: 'UPSTREAM_GOVERNOR' | 'PROVIDER' | 'INTERNAL';
  governorReason?: string;
  retryAfterMs?: number;
  finishReason?: string | null;
  keySource?: 'custom_key' | 'server_env';
}

export interface NormalizedModelResponse {
  ok: boolean;
  provider: string;
  model: string;
  requestId: string;
  text: string;
  reasoning?: string;
  toolCalls: NormalizedToolCall[];
  usage?: NormalizedUsage;
  finishReason?: string;
  errorCode?: ModelErrorCode;
  errorMessage?: string;
  diagnostics: SanitizedRequestDiagnostics;
}

const SECRET_DIAGNOSTIC_STRIP_REGEX = /(AIza[0-9A-Za-z\-_]{10,}|nvapi-[0-9A-Za-z\-_]{8,}|gsk_[0-9A-Za-z\-_]{8,}|sk-or-v1-[0-9A-Za-z\-_]{8,}|sk_[0-9A-Za-z\-_]{8,}|Bearer\s+[A-Za-z0-9\-_.~+/=]{6,})/gi;

export function sanitizeDiagnosticEndpoint(rawUrlOrRoute: string): string {
  const raw = String(rawUrlOrRoute || '').trim();
  if (!raw) return 'unknown';
  try {
    if (/^https?:\/\//i.test(raw)) {
      const parsed = new URL(raw);
      // Never retain query strings (may contain ?key=...), embedded credentials, or Cloudflare account IDs
      const cleanPath = parsed.pathname.replace(/(\/accounts\/)[^/]+(\/)/i, '$1[REDACTED]$2');
      return `${parsed.origin}${cleanPath}`.replace(SECRET_DIAGNOSTIC_STRIP_REGEX, '[REDACTED]');
    }
  } catch {
    // fall through for relative routes
  }
  const withoutQuery = raw.split('?')[0].split('#')[0];
  return withoutQuery
    .replace(/(\/accounts\/)[^/]+(\/)/i, '$1[REDACTED]$2')
    .replace(SECRET_DIAGNOSTIC_STRIP_REGEX, '[REDACTED]');
}

export function createSanitizedRequestDiagnostics(input: {
  requestId: string;
  provider: string;
  model: string;
  endpoint: string;
  status: number;
  durationMs: number;
  contentType?: string | null;
  responseSizeBytes?: number;
  errorCategory?: ModelErrorCode | 'NONE' | 'CLIENT_ABORT' | 'UPSTREAM_GOVERNOR_BLOCK';
  errorSource?: 'UPSTREAM_GOVERNOR' | 'PROVIDER' | 'INTERNAL';
  governorReason?: string;
  retryAfterMs?: number;
  finishReason?: string;
  keySource?: 'custom_key' | 'server_env';
}): SanitizedRequestDiagnostics {
  const cleanCt = input.contentType ? String(input.contentType).split(';')[0].trim().slice(0, 80) : undefined;
  return {
    requestId: String(input.requestId || 'req-unknown').slice(0, 64),
    provider: String(input.provider || 'unknown').slice(0, 48),
    model: String(input.model || 'unknown').slice(0, 128),
    endpoint: sanitizeDiagnosticEndpoint(input.endpoint),
    status: Number.isFinite(Number(input.status)) ? Number(input.status) : 0,
    durationMs: Math.max(0, Math.round(Number(input.durationMs) || 0)),
    ...(cleanCt ? { contentType: cleanCt } : {}),
    ...(typeof input.responseSizeBytes === 'number' && Number.isFinite(input.responseSizeBytes)
      ? { responseSizeBytes: Math.max(0, Math.round(input.responseSizeBytes)) }
      : {}),
    ...(input.errorCategory ? { errorCategory: input.errorCategory } : {}),
    ...(input.errorSource ? { errorSource: input.errorSource } : {}),
    ...(input.governorReason ? { governorReason: String(input.governorReason).slice(0, 64) } : {}),
    ...(typeof input.retryAfterMs === 'number' && Number.isFinite(input.retryAfterMs) && input.retryAfterMs > 0
      ? { retryAfterMs: Math.round(input.retryAfterMs) }
      : {}),
    ...(input.finishReason ? { finishReason: String(input.finishReason).slice(0, 64) } : {}),
    ...(input.keySource ? { keySource: input.keySource } : {}),
  };
}

/**
 * Parses an HTTP Retry-After header value (delta-seconds or HTTP-date) into milliseconds.
 * Clamped to [1s, 120s] to avoid zero-ms spin or multi-hour stalls.
 */
export function parseRetryAfterHeaderMs(headersOrValue: Headers | Record<string, string | undefined> | string | null | undefined): number | undefined {
  if (!headersOrValue) return undefined;
  let raw: string | null | undefined;
  if (typeof headersOrValue === 'string') {
    raw = headersOrValue;
  } else if (typeof (headersOrValue as Headers).get === 'function') {
    raw = (headersOrValue as Headers).get('retry-after');
  } else if (typeof headersOrValue === 'object') {
    const obj = headersOrValue as Record<string, unknown>;
    const candidate = obj['retry-after'] ?? obj['Retry-After'];
    raw = typeof candidate === 'string' ? candidate : undefined;
  }
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (/^\d+\.\d+$/.test(trimmed) || /^\d+$/.test(trimmed)) {
    const sec = Number.parseFloat(trimmed);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.max(1_000, Math.min(120_000, Math.round(sec * 1000)));
    }
    return undefined;
  }

  const parsedMs = Date.parse(trimmed);
  if (Number.isFinite(parsedMs)) {
    const deltaMs = parsedMs - Date.now();
    if (deltaMs > 0) {
      return Math.max(1_000, Math.min(120_000, deltaMs));
    }
  }
  return undefined;
}

/**
 * Extracts text & reasoning strings from both string and structured content-block arrays
 * returned by OpenAI-compatible APIs (OpenRouter, NVIDIA NIM, Groq, Sarvam, Cloudflare /v1).
 */
interface ContentBlockLike {
  type?: unknown;
  thinking?: unknown;
  reasoning?: unknown;
  text?: unknown;
  output_text?: unknown;
  content?: unknown;
}

export function flattenContentBlocks(content: unknown): { text: string; thinking: string } {
  if (typeof content === 'string') {
    return { text: content, thinking: '' };
  }
  if (Array.isArray(content)) {
    let text = '';
    let thinking = '';
    for (const block of content) {
      if (typeof block === 'string') {
        text += block;
        continue;
      }
      if (!block || typeof block !== 'object') continue;
      const typedBlock = block as ContentBlockLike;
      const bType = String(typedBlock.type || '').toLowerCase();
      if (bType === 'thinking' || bType === 'reasoning') {
        const t = typedBlock.thinking ?? typedBlock.reasoning ?? typedBlock.text ?? typedBlock.content ?? '';
        if (typeof t === 'string') thinking += t;
        continue;
      }
      if (typeof typedBlock.text === 'string') {
        text += typedBlock.text;
      } else if (typeof typedBlock.output_text === 'string') {
        text += typedBlock.output_text;
      } else if (typeof typedBlock.content === 'string') {
        text += typedBlock.content;
      }
    }
    return { text, thinking };
  }
  if (content && typeof content === 'object') {
    const obj = content as Record<string, unknown>;
    if (typeof obj.text === 'string') return { text: obj.text, thinking: '' };
    if (typeof obj.content === 'string') return { text: obj.content, thinking: '' };
  }
  return { text: '', thinking: '' };
}

interface OpenAiToolCallLike {
  id?: unknown;
  name?: unknown;
  function?: {
    name?: unknown;
    arguments?: unknown;
  };
}

interface OpenAiChoiceMessageNode {
  content?: unknown;
  reasoning_content?: unknown;
  reasoning?: unknown;
  thought?: unknown;
  tool_calls?: OpenAiToolCallLike[];
}

interface OpenAiChoicePayload {
  choices?: Array<{
    delta?: OpenAiChoiceMessageNode;
    message?: OpenAiChoiceMessageNode;
    text?: unknown;
    finish_reason?: unknown;
  }>;
  usage?: {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    total_tokens?: unknown;
  };
}

export function extractOpenAiChoiceContent(
  payload: unknown,
  isStreamDelta: boolean = false
): {
  text: string;
  reasoning: string;
  finishReason?: string;
  toolCalls: NormalizedToolCall[];
  usage?: NormalizedUsage;
} {
  const typedPayload = payload && typeof payload === 'object' ? (payload as OpenAiChoicePayload) : null;
  const choice = typedPayload?.choices?.[0];
  const node = isStreamDelta ? (choice?.delta ?? choice?.message) : (choice?.message ?? choice?.delta);
  const rawContent = node?.content ?? (typeof choice?.text === 'string' ? choice.text : '');
  const extracted = flattenContentBlocks(rawContent);
  const reasoningParts: string[] = [];
  if (extracted.thinking) reasoningParts.push(extracted.thinking);
  const reasoningFields = [node?.reasoning_content, node?.reasoning, node?.thought];
  for (const val of reasoningFields) {
    if (typeof val === 'string' && val) {
      reasoningParts.push(val);
    } else if (Array.isArray(val)) {
      const flat = flattenContentBlocks(val);
      if (flat.text) reasoningParts.push(flat.text);
      if (flat.thinking) reasoningParts.push(flat.thinking);
    }
  }

  const rawCalls = Array.isArray(node?.tool_calls) ? node.tool_calls : [];
  const toolCalls: NormalizedToolCall[] = [];
  for (let i = 0; i < rawCalls.length; i++) {
    const tc = rawCalls.at(i);
    const fnName = String(tc?.function?.name || tc?.name || '');
    const fnArgs =
      typeof tc?.function?.arguments === 'string'
        ? tc.function.arguments
        : tc?.function?.arguments
        ? JSON.stringify(tc.function.arguments)
        : '';
    if (fnName || fnArgs || tc?.id) {
      toolCalls.push({
        id: String(tc?.id || `call_${i}`),
        name: fnName,
        arguments: fnArgs,
      });
    }
  }

  const usageRaw = typedPayload?.usage;
  const usage: NormalizedUsage | undefined = usageRaw
    ? {
        promptTokens: typeof usageRaw.prompt_tokens === 'number' ? usageRaw.prompt_tokens : undefined,
        completionTokens: typeof usageRaw.completion_tokens === 'number' ? usageRaw.completion_tokens : undefined,
        totalTokens: typeof usageRaw.total_tokens === 'number' ? usageRaw.total_tokens : undefined,
      }
    : undefined;

  const finalVisibleText = extracted.text;
  const combinedReasoning = reasoningParts.join('\n\n');

  return {
    text: finalVisibleText,
    reasoning: combinedReasoning,
    finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined,
    toolCalls,
    usage,
  };
}

interface GeminiFunctionCallLike {
  id?: unknown;
  name?: unknown;
  args?: unknown;
}

interface GeminiPartLike {
  text?: unknown;
  thought?: unknown;
  functionCall?: GeminiFunctionCallLike;
}

interface GeminiResponseLike {
  text?: unknown;
  candidates?: Array<{
    content?: {
      parts?: GeminiPartLike[];
    };
    finishReason?: unknown;
  }>;
  functionCalls?: GeminiFunctionCallLike[];
  promptFeedback?: {
    blockReason?: unknown;
  };
  usageMetadata?: {
    promptTokenCount?: unknown;
    candidatesTokenCount?: unknown;
    totalTokenCount?: unknown;
  };
}

export function extractGeminiResponseContent(resp: unknown): {
  text: string;
  thought: string;
  finishReason?: string;
  blockReason?: string;
  toolCalls: NormalizedToolCall[];
  usage?: NormalizedUsage;
} {
  const typedResp = resp && typeof resp === 'object' ? (resp as GeminiResponseLike) : null;
  const candidate = typedResp?.candidates?.[0];
  const parts: GeminiPartLike[] = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  let text = '';
  let thought = '';
  const toolCalls: NormalizedToolCall[] = [];

  for (let i = 0; i < parts.length; i++) {
    const p = parts.at(i);
    if (!p) continue;
    if (p.functionCall?.name) {
      toolCalls.push({
        id: String(p.functionCall.id || `gemini_call_${i}`),
        name: String(p.functionCall.name),
        arguments: JSON.stringify(p.functionCall.args || {}),
      });
      continue;
    }
    if (typeof p.text === 'string' && p.text) {
      if (p.thought) thought += p.text;
      else text += p.text;
    }
  }

  if (!text) {
    try {
      const getterText = typedResp?.text;
      if (typeof getterText === 'string' && getterText) {
        text = getterText;
      }
    } catch {
      // @google/genai .text getter can throw on safety blocks or multi-part tool calls
    }
  }

  if (toolCalls.length === 0 && Array.isArray(typedResp?.functionCalls)) {
    for (let i = 0; i < typedResp.functionCalls.length; i++) {
      const fc = typedResp.functionCalls.at(i);
      if (fc?.name) {
        toolCalls.push({
          id: String(fc.id || `gemini_call_${i}`),
          name: String(fc.name),
          arguments: JSON.stringify(fc.args || {}),
        });
      }
    }
  }

  const um = typedResp?.usageMetadata;
  const usage: NormalizedUsage | undefined = um
    ? {
        promptTokens: typeof um.promptTokenCount === 'number' ? um.promptTokenCount : undefined,
        completionTokens: typeof um.candidatesTokenCount === 'number' ? um.candidatesTokenCount : undefined,
        totalTokens: typeof um.totalTokenCount === 'number' ? um.totalTokenCount : undefined,
      }
    : undefined;

  return {
    text,
    thought,
    finishReason: typeof candidate?.finishReason === 'string' ? candidate.finishReason : undefined,
    blockReason: typeof typedResp?.promptFeedback?.blockReason === 'string' ? typedResp.promptFeedback.blockReason : undefined,
    toolCalls,
    usage,
  };
}

export const REASONING_TAG_NAMES = [
  'think',
  'thought',
  'reasoning',
  'analysis',
  'internal_thought',
  'chain_of_thought',
  'scratchpad',
] as const;

const CLOSED_REASONING_BLOCK_RE = /<(think|thought|reasoning|analysis|internal_thought|chain_of_thought|scratchpad)\b[^>]*>[\s\S]*?<\/\1>/gi;
const UNCLOSED_REASONING_BLOCK_RE = /<(think|thought|reasoning|analysis|internal_thought|chain_of_thought|scratchpad)\b[^>]*>[\s\S]*$/gi;
const ORPHAN_REASONING_CLOSE_RE = /<\/(?:think|thought|reasoning|analysis|internal_thought|chain_of_thought|scratchpad)>/gi;

/**
 * Strips all known reasoning wrapper tags (<think>, <thought>, <reasoning>,
 * <analysis>, <internal_thought>, <chain_of_thought>, <scratchpad>), case-insensitively,
 * including unclosed opening tags and orphan closing tags.
 */
export function stripReasoningTags(text: string): string {
  if (!text || typeof text !== 'string') return '';
  let cleaned = text.replace(CLOSED_REASONING_BLOCK_RE, '');
  cleaned = cleaned.replace(UNCLOSED_REASONING_BLOCK_RE, '');
  cleaned = cleaned.replace(ORPHAN_REASONING_CLOSE_RE, '');
  return cleaned;
}

/**
 * Extracts normalized candidate prefixes from accumulated thought text:
 * 1. Full trimmed accumulated thought
 * 2. Final non-empty line (if substantive)
 * 3. Final sentence (if substantive)
 */
export function getThoughtPrefixCandidates(accumulatedThought: string): string[] {
  const full = String(accumulatedThought || '').trim();
  if (!full) return [];

  const seen = new Set<string>();
  const candidates: string[] = [];
  const pushCandidate = (raw: string, minLen: number) => {
    const t = raw.trim();
    if (t.length >= minLen && !seen.has(t)) {
      seen.add(t);
      candidates.push(t);
    }
  };

  // Full thought first (highest priority, longest match)
  pushCandidate(full, 1);

  // Final non-empty line
  const lines = full
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length > 1) {
    pushCandidate(lines[lines.length - 1], 4);
  }

  // Final sentence (splitting on sentence-ending punctuation followed by whitespace)
  const sentences = full
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length > 1) {
    pushCandidate(sentences[sentences.length - 1], 8);
  }

  // Also check last line's final sentence if different
  if (lines.length > 0) {
    const lastLine = lines[lines.length - 1];
    const lastLineSentences = lastLine
      .split(/(?<=[.!?।])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (lastLineSentences.length > 1) {
      pushCandidate(lastLineSentences[lastLineSentences.length - 1], 8);
    }
  }

  return candidates.sort((a, b) => b.length - a.length);
}

/**
 * Matches a candidate string against the start of `text`, ignoring runs of whitespace
 * and optional leading/trailing whitespace differences. Returns the end index in `text`
 * if matched, or -1 otherwise.
 */
function matchPrefixNormalized(text: string, candidate: string): number {
  let ti = 0;
  let ci = 0;
  // Skip leading whitespace in text
  while (ti < text.length && /\s/.test(text.charAt(ti))) ti++;
  // Skip leading whitespace in candidate
  while (ci < candidate.length && /\s/.test(candidate.charAt(ci))) ci++;

  while (ci < candidate.length) {
    if (ti >= text.length) return -1;
    const tc = text.charAt(ti);
    const cc = candidate.charAt(ci);
    if (/\s/.test(tc) && /\s/.test(cc)) {
      while (ti < text.length && /\s/.test(text.charAt(ti))) ti++;
      while (ci < candidate.length && /\s/.test(candidate.charAt(ci))) ci++;
      continue;
    }
    if (tc !== cc) {
      return -1;
    }
    ti++;
    ci++;
  }
  return ti;
}

/**
 * Checks whether `text` (trimmedStart) is currently a strict prefix of any thought candidate
 * (used by streaming routers to hold back only the ambiguous leading chunk).
 */
export function isPartialPrefixOfThought(text: string, accumulatedThought: string): boolean {
  const trimmedVis = String(text || '').trimStart();
  if (!trimmedVis) return false;
  const candidates = getThoughtPrefixCandidates(accumulatedThought);
  if (candidates.length === 0) return false;

  for (const candidate of candidates) {
    let ti = 0;
    let ci = 0;
    let matched = true;
    while (ti < trimmedVis.length && ci < candidate.length) {
      const tc = trimmedVis.charAt(ti);
      const cc = candidate.charAt(ci);
      if (/\s/.test(tc) && /\s/.test(cc)) {
        while (ti < trimmedVis.length && /\s/.test(trimmedVis.charAt(ti))) ti++;
        while (ci < candidate.length && /\s/.test(candidate.charAt(ci))) ci++;
        continue;
      }
      if (tc !== cc) {
        matched = false;
        break;
      }
      ti++;
      ci++;
    }
    if (matched && ti === trimmedVis.length && ci < candidate.length) {
      return true;
    }
  }
  return false;
}

/**
 * Strips a duplicated leading internal thought prefix from visible assistant text.
 * Checks against the full trimmed `accumulatedThought`, as well as its final
 * non-empty line or final sentence, ignoring leading/trailing whitespace and
 * separating newlines immediately after the leaked prefix.
 */
export function stripLeakedLeadingThought(visibleText: string, accumulatedThought: string): string {
  if (!visibleText || typeof visibleText !== 'string') return visibleText || '';
  const trimmedThought = String(accumulatedThought || '').trim();
  if (!trimmedThought) return visibleText;

  const trimmedVis = visibleText.trimStart();
  if (!trimmedVis) return visibleText;

  const candidates = getThoughtPrefixCandidates(trimmedThought);
  for (const candidate of candidates) {
    const endIdx = matchPrefixNormalized(visibleText, candidate);
    if (endIdx !== -1) {
      let rest = visibleText.slice(endIdx);
      // Strip separating whitespace/newlines immediately following the leaked thought
      rest = rest.replace(/^[\s\r\n]+/, '');
      // Strip a lone separating punctuation mark ONLY if followed by whitespace/newline (avoid mangling markdown/code)
      rest = rest.replace(/^[:\-—–]\s+/, '');
      return rest;
    }
  }

  return visibleText;
}
