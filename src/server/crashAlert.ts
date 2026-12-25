/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight, Zero-Cost, Rate-Limited Crash & Critical 5xx Alert Helper
 * - Reuses `process.env.FEEDBACK_WEBHOOK_URL` (Google Apps Script -> Support Gmail).
 * - Deduplicates identical error signatures (10-minute cooldown per signature).
 * - Caps alert volume server-wide at max 10 alerts per rolling 60-minute window.
 * - Strictly strips API keys, Bearer tokens, cookies, emails, and auth headers.
 * - Fire-and-forget with 5000ms abort timeout; never throws or crashes the server.
 */

import { redactSecretPatterns, sanitizeErrorMessage, stripInvisibleUnicode } from '../lib/securityShield.ts';

export interface CrashAlertInput {
  source: string;
  route?: string;
  statusCode?: number;
  message: unknown;
  stackSummary?: string;
}

const SIGNATURE_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes per signature
const GLOBAL_WINDOW_MS = 60 * 60 * 1000; // 1 hour rolling window
const MAX_ALERTS_PER_HOUR = 10;
const CRASH_ALERT_WEBHOOK_TIMEOUT_MS = 5000;
const MAX_STACK_SUMMARY_CHARS = 400;
const MAX_SIGNATURE_CACHE_SIZE = 500;

const lastAlertBySignature = new Map<string, number>();
const sentTimestampsWindow: number[] = [];

function maskExtraSensitiveTokens(raw: string): string {
  const cleaned = stripInvisibleUnicode(redactSecretPatterns(raw));
  return cleaned
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/(?:authorization|cookie|set-cookie)\s*[:=]\s*\S[^\r\n]*/gi, '[REDACTED_HEADER]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
}

export function sanitizeCrashAlertField(raw: unknown, maxLen: number, fallback = 'none'): string {
  const text =
    typeof raw === 'string'
      ? raw
      : raw instanceof Error
      ? raw.message || ''
      : raw && typeof raw === 'object' && 'message' in raw
      ? String((raw as { message?: unknown }).message || '')
      : '';
  const redacted = maskExtraSensitiveTokens(text).trim();
  if (!redacted) return fallback;
  return redacted.slice(0, maxLen);
}

function pruneAndCheckRateLimit(signature: string, nowMs: number): boolean {
  while (sentTimestampsWindow.length > 0 && nowMs - sentTimestampsWindow[0] >= GLOBAL_WINDOW_MS) {
    sentTimestampsWindow.shift();
  }
  if (sentTimestampsWindow.length >= MAX_ALERTS_PER_HOUR) {
    return false;
  }

  const lastSent = lastAlertBySignature.get(signature);
  if (lastSent !== undefined && nowMs - lastSent < SIGNATURE_COOLDOWN_MS) {
    return false;
  }

  if (lastAlertBySignature.size >= MAX_SIGNATURE_CACHE_SIZE) {
    for (const [k, ts] of lastAlertBySignature.entries()) {
      if (nowMs - ts >= SIGNATURE_COOLDOWN_MS) {
        lastAlertBySignature.delete(k);
      }
    }
    if (lastAlertBySignature.size >= MAX_SIGNATURE_CACHE_SIZE) {
      const oldestKey = lastAlertBySignature.keys().next().value;
      if (oldestKey) lastAlertBySignature.delete(oldestKey);
    }
  }

  lastAlertBySignature.set(signature, nowMs);
  sentTimestampsWindow.push(nowMs);
  return true;
}

export function _resetCrashAlertRateLimiterForTests(): void {
  lastAlertBySignature.clear();
  sentTimestampsWindow.length = 0;
}

export function sendCrashAlert(input: CrashAlertInput): boolean {
  try {
    const webhookUrl = (process.env.FEEDBACK_WEBHOOK_URL || '').trim();
    if (!webhookUrl) {
      return false;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(webhookUrl);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        return false;
      }
    } catch {
      return false;
    }

    const cleanSource = sanitizeCrashAlertField(input.source, 64, 'server');
    const rawRoute = String(input.route || '/').split('?')[0];
    const cleanRoute = sanitizeCrashAlertField(rawRoute, 120, '/');
    const statusLabel =
      typeof input.statusCode === 'number' && Number.isFinite(input.statusCode)
        ? String(Math.trunc(input.statusCode))
        : '500';

    const sanitizedMsg = maskExtraSensitiveTokens(sanitizeErrorMessage(input.message, 'Unexpected server error')).slice(
      0,
      240
    );
    const firstLine = sanitizedMsg.split(/\r?\n/)[0]?.trim() || 'error';
    const signature = `${cleanSource}|${cleanRoute}|${firstLine}`;

    if (!pruneAndCheckRateLimit(signature, Date.now())) {
      return false;
    }

    const cleanStack = input.stackSummary
      ? sanitizeCrashAlertField(
          input.stackSummary
            .split(/\r?\n/)
            .slice(0, 6)
            .join(' | '),
          MAX_STACK_SUMMARY_CHARS,
          ''
        )
      : '';

    const messageParts = [
      `[CRASH_ALERT HTTP ${statusLabel}] source=${cleanSource} route=${cleanRoute}`,
      `error=${sanitizedMsg}`,
    ];
    if (cleanStack) {
      messageParts.push(`stack=${cleanStack}`);
    }
    const sanitizedSummary = messageParts.join('\n').slice(0, 1900);

    const payload = {
      rating: 1,
      category: 'CRASH_ALERT',
      message: sanitizedSummary,
      optionalContact: cleanSource,
      appVersion: (process.env.npm_package_version || process.env.APP_VERSION || '1.0.0-rc.1').slice(0, 40),
      viewport: cleanRoute,
      timestamp: new Date().toISOString(),
    };

    const reqPromise = fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(CRASH_ALERT_WEBHOOK_TIMEOUT_MS),
    });

    void reqPromise.catch(() => {
      // Never propagate webhook errors
    });
    return true;
  } catch {
    return false;
  }
}
