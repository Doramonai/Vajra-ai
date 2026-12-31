/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared SSE & HTTP 200 JSON Recovery Helpers for Chat Streaming.
 * Prevents silent empty responses when upstream providers or proxies return
 * buffered SSE, HTTP 200 JSON error objects, non-stream choices, or reasoning-only output.
 */

import { SSEParser } from './sseParser.ts';
import { extractOpenAiChoiceContent } from './modelResponseValidator.ts';
import { stripPrototypePollutionKeys } from './securityShield.ts';

function safeJsonParse<T = unknown>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') {
      stripPrototypePollutionKeys(parsed);
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function extractErrorTextFromPayload(
  parsed: unknown,
  options?: { allowMessageWhenEmpty?: boolean }
): string | undefined {
  if (!parsed || typeof parsed !== 'object') return undefined;
  const obj = parsed as Record<string, unknown>;

  const pickErr = (val: unknown): string | undefined => {
    if (!val) return undefined;
    if (typeof val === 'string') {
      const t = val.trim();
      return t || undefined;
    }
    if (typeof val === 'object') {
      const valObj = val as Record<string, unknown>;
      const candidate =
        (typeof valObj.message === 'string' && valObj.message) ||
        (typeof valObj.detail === 'string' && valObj.detail) ||
        (typeof valObj.error === 'string' && valObj.error);
      if (candidate && candidate.trim()) return candidate.trim();
      try {
        const serialized = JSON.stringify(val);
        return serialized && serialized !== '{}' ? serialized : undefined;
      } catch {
        return undefined;
      }
    }
    return undefined;
  };

  const primary =
    pickErr(obj.error) ||
    (typeof obj.streamError === 'string' && obj.streamError.trim() ? obj.streamError.trim() : undefined) ||
    (Array.isArray(obj.errors) && obj.errors.length > 0 ? pickErr(obj.errors[0]) : undefined);
  if (primary) return primary;

  if (options?.allowMessageWhenEmpty) {
    const hasText =
      (typeof obj.text === 'string' && obj.text.trim().length > 0) ||
      (typeof obj.reply === 'string' && obj.reply.trim().length > 0) ||
      (typeof obj.fullText === 'string' && obj.fullText.trim().length > 0);
    if (!hasText) {
      if (typeof obj.detail === 'string' && obj.detail.trim()) return obj.detail.trim();
      if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
      if (typeof obj.fallbackReason === 'string' && obj.fallbackReason.trim()) return obj.fallbackReason.trim();
    }
  }

  return undefined;
}

export type OpenAiCompatHttp200Inspection =
  | { kind: 'html'; error: string }
  | { kind: 'non_json'; error: string }
  | { kind: 'error'; message: string; code: number }
  | { kind: 'choice'; text: string; reasoning: string; finishReason?: string };

export function inspectOpenAiCompatHttp200Body(rawBody: string): OpenAiCompatHttp200Inspection {
  const trimmed = (rawBody || '').trim();
  if (!trimmed) {
    return { kind: 'non_json', error: 'Upstream returned an empty HTTP 200 body' };
  }
  if (trimmed.startsWith('<') || /<!DOCTYPE\s+html/i.test(trimmed)) {
    return { kind: 'html', error: 'Upstream returned HTML page on HTTP 200' };
  }

  interface Http200JsonShape {
    error?: { code?: unknown };
    errors?: Array<{ code?: unknown }>;
    code?: unknown;
    choices?: unknown[];
  }

  // Handle proxies or providers that strip text/event-stream content-type while sending SSE lines
  if (/^\s*data:/m.test(trimmed)) {
    const parser = new SSEParser();
    const events = [...parser.push(rawBody), ...parser.finish()];
    let aggText = '';
    let aggReasoning = '';
    let finishReason: string | undefined;
    for (const ev of events) {
      if (!ev.data || ev.data === '[DONE]') continue;
      const chunkObj = safeJsonParse<Http200JsonShape | null>(ev.data, null);
      if (!chunkObj) continue;
      const errMsg = extractErrorTextFromPayload(chunkObj);
      if (errMsg && !aggText.trim()) {
        const errCode = Number(chunkObj?.error?.code || chunkObj?.code) || 502;
        return { kind: 'error', message: errMsg, code: errCode };
      }
      const parts = extractOpenAiChoiceContent(chunkObj, true);
      if (parts.reasoning) aggReasoning += parts.reasoning;
      if (parts.text) aggText += parts.text;
      if (parts.finishReason) finishReason = parts.finishReason;
    }
    if (aggText || aggReasoning) {
      return { kind: 'choice', text: aggText, reasoning: aggReasoning, finishReason };
    }
  }

  const parsed = safeJsonParse<Http200JsonShape | null>(trimmed, null);
  if (!parsed || typeof parsed !== 'object') {
    return { kind: 'non_json', error: 'Upstream returned non-JSON HTTP 200 body' };
  }

  const explicitErr = extractErrorTextFromPayload(parsed, {
    allowMessageWhenEmpty: !Array.isArray(parsed.choices) || parsed.choices.length === 0,
  });
  if (explicitErr && (!Array.isArray(parsed.choices) || parsed.choices.length === 0 || parsed.error || parsed.errors)) {
    const errCode = Number(parsed?.error?.code || parsed?.errors?.[0]?.code || parsed?.code) || 502;
    return { kind: 'error', message: explicitErr, code: errCode };
  }

  const extracted = extractOpenAiChoiceContent(parsed, false);
  return {
    kind: 'choice',
    text: extracted.text || '',
    reasoning: extracted.reasoning || '',
    finishReason: extracted.finishReason,
  };
}

export type NonSseChatFallbackResult =
  | { kind: 'sse_events'; events: Array<Record<string, unknown>> }
  | { kind: 'json'; data: Record<string, unknown> & { text: string }; errorMessage?: string }
  | { kind: 'plain_text'; data: { text: string } };

export function parseNonSseChatResponse(
  rawBody: string,
  meta: {
    ok: boolean;
    status: number;
    contentType: string;
    endpoint?: string;
    isNativeApk?: boolean;
    apiBaseUrl?: string;
  }
): NonSseChatFallbackResult {
  const trimmed = (rawBody || '').trim();
  const ctype = (meta.contentType || '').toLowerCase();

  if (trimmed.startsWith('<') || trimmed.includes('<!DOCTYPE') || ctype.includes('text/html')) {
    const cleanType = (meta.contentType || 'text/html').split(';')[0].trim().slice(0, 64);
    let safeEndpoint = '';
    if (meta.endpoint) {
      try {
        const isAbs = /^https?:\/\//i.test(meta.endpoint);
        const parsed = new URL(meta.endpoint, 'https://placeholder.local');
        safeEndpoint = isAbs ? `${parsed.origin}${parsed.pathname}` : parsed.pathname;
      } catch {
        safeEndpoint = String(meta.endpoint).split('?')[0].slice(0, 80);
      }
    }
    const diagParts = [`HTTP ${meta.status}`, cleanType || 'text/html'];
    if (safeEndpoint) diagParts.push(safeEndpoint);
    const diagSuffix = ` [${diagParts.join(' | ')}]`;

    const baseStr = String(meta.apiBaseUrl || '').trim();
    const isMissingApkBase = Boolean(meta.isNativeApk && !baseStr);
    let parsedBaseHost = '';
    if (baseStr) {
      try {
        parsedBaseHost = new URL(baseStr).hostname.toLowerCase();
      } catch {
        parsedBaseHost = '';
      }
    }
    const isLoopbackApkBase = Boolean(
      meta.isNativeApk && (parsedBaseHost === 'localhost' || parsedBaseHost === '127.0.0.1' || parsedBaseHost === '0.0.0.0')
    );
    const isPrivateDevProxyApkBase = Boolean(
      meta.isNativeApk && parsedBaseHost.startsWith('ais-dev-') && parsedBaseHost.endsWith('.run.app')
    );
    const apkHint = isMissingApkBase
      ? ' APK build में VITE_API_BASE_URL सेट नहीं है — इसे deployed public HTTPS backend URL पर सेट करें (Settings → APK Backend Server URL में भी बदल सकते हैं)।'
      : isLoopbackApkBase
      ? ' APK build में localhost API URL मान्य नहीं है — deployed public HTTPS backend URL कॉन्फ़िगर करें।'
      : isPrivateDevProxyApkBase
      ? ' APK build निजी AI Studio (ais-dev-*) URL की ओर इशारा कर रहा है जो Google Login HTML लौटाता है — Settings → APK Backend URL या GitHub Secret में public Cloud Run / ais-pre-* URL सेट करें।'
      : '';

    const htmlErr = new Error(
      meta.ok
        ? `सर्वर ने अमान्य HTML प्रतिक्रिया दी। कृपया पुनः प्रयास करें।${apkHint}${diagSuffix}`
        : `सर्वर व्यस्त है (HTTP ${meta.status})। कृपया पुनः प्रयास करें।${apkHint}${diagSuffix}`
    ) as Error & {
      code?: string;
      nonRetryable?: boolean;
      errorKind?: string;
      httpStatus?: number;
      responseContentType?: string;
      endpoint?: string;
    };
    htmlErr.code = 'INVALID_HTML_RESPONSE';
    htmlErr.errorKind = isMissingApkBase || meta.ok ? 'api_config_html_response' : 'http_html_error';
    htmlErr.nonRetryable = meta.ok || isMissingApkBase;
    htmlErr.httpStatus = meta.status;
    htmlErr.responseContentType = cleanType || 'text/html';
    htmlErr.endpoint = safeEndpoint || undefined;
    throw htmlErr;
  }

  if (/^\s*data:/m.test(rawBody)) {
    const parser = new SSEParser();
    const events: Array<Record<string, unknown>> = [];
    for (const ev of [...parser.push(rawBody), ...parser.finish()]) {
      const payloadStr = ev.data.trim();
      if (!payloadStr || payloadStr === '[DONE]') continue;
      const parsed = safeJsonParse<Record<string, unknown> | null>(payloadStr, null);
      if (parsed && typeof parsed === 'object') {
        events.push(parsed);
      }
    }
    if (events.length > 0) {
      return { kind: 'sse_events', events };
    }
  }

  try {
    const data = JSON.parse(rawBody);
    const extractedText =
      (typeof data?.text === 'string' && data.text) ||
      (typeof data?.reply === 'string' && data.reply) ||
      (typeof data?.fullText === 'string' && data.fullText) ||
      '';
    const errorMessage = extractErrorTextFromPayload(data, {
      allowMessageWhenEmpty: !extractedText.trim(),
    });
    return {
      kind: 'json',
      data: {
        ...data,
        text: extractedText,
      },
      errorMessage,
    };
  } catch {
    return {
      kind: 'plain_text',
      data: { text: rawBody },
    };
  }
}

export function resolveEmptyChatResponseMessage(params: {
  sseStreamError?: string;
  hasReasoningOnly?: boolean;
  reasoningChars?: number;
}): string {
  if (params.sseStreamError && params.sseStreamError.trim()) {
    return params.sseStreamError.trim();
  }
  if (params.hasReasoningOnly || (typeof params.reasoningChars === 'number' && params.reasoningChars > 0)) {
    return 'AI मॉडल ने केवल आंतरिक सोच (thinking tokens) भेजी, लेकिन अंतिम उत्तर खाली रहा। कृपया पुनः प्रयास करें।';
  }
  return 'AI मॉडल से कोई प्रतिक्रिया प्राप्त नहीं हुई (Empty response)';
}
