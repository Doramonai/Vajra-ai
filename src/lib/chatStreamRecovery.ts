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
  parsed: any,
  options?: { allowMessageWhenEmpty?: boolean }
): string | undefined {
  if (!parsed || typeof parsed !== 'object') return undefined;

  const pickErr = (val: any): string | undefined => {
    if (!val) return undefined;
    if (typeof val === 'string') {
      const t = val.trim();
      return t || undefined;
    }
    if (typeof val === 'object') {
      const candidate =
        (typeof val.message === 'string' && val.message) ||
        (typeof val.detail === 'string' && val.detail) ||
        (typeof val.error === 'string' && val.error);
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
    pickErr(parsed.error) ||
    (typeof parsed.streamError === 'string' && parsed.streamError.trim() ? parsed.streamError.trim() : undefined) ||
    (Array.isArray(parsed.errors) && parsed.errors.length > 0 ? pickErr(parsed.errors[0]) : undefined);
  if (primary) return primary;

  if (options?.allowMessageWhenEmpty) {
    const hasText =
      (typeof parsed.text === 'string' && parsed.text.trim().length > 0) ||
      (typeof parsed.reply === 'string' && parsed.reply.trim().length > 0) ||
      (typeof parsed.fullText === 'string' && parsed.fullText.trim().length > 0);
    if (!hasText) {
      if (typeof parsed.detail === 'string' && parsed.detail.trim()) return parsed.detail.trim();
      if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message.trim();
      if (typeof parsed.fallbackReason === 'string' && parsed.fallbackReason.trim()) return parsed.fallbackReason.trim();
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

  // Handle proxies or providers that strip text/event-stream content-type while sending SSE lines
  if (/^\s*data:/m.test(trimmed)) {
    const parser = new SSEParser();
    const events = [...parser.push(rawBody), ...parser.finish()];
    let aggText = '';
    let aggReasoning = '';
    let finishReason: string | undefined;
    for (const ev of events) {
      if (!ev.data || ev.data === '[DONE]') continue;
      const chunkObj = safeJsonParse<any>(ev.data, null);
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

  const parsed = safeJsonParse<any>(trimmed, null);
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
  | { kind: 'sse_events'; events: any[] }
  | { kind: 'json'; data: any; errorMessage?: string }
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
    const isLoopbackApkBase = Boolean(
      meta.isNativeApk && /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?(?:\/|$)/i.test(baseStr)
    );
    const isPrivateDevProxyApkBase = Boolean(
      meta.isNativeApk && /^https?:\/\/ais-dev-[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app(?:\/|$)/i.test(baseStr)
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
    const events: any[] = [];
    for (const ev of [...parser.push(rawBody), ...parser.finish()]) {
      const payloadStr = ev.data.trim();
      if (!payloadStr || payloadStr === '[DONE]') continue;
      const parsed = safeJsonParse<any>(payloadStr, null);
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
