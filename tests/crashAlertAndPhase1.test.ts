import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sendCrashAlert, _resetCrashAlertRateLimiterForTests } from '../src/server/crashAlert.ts';

const ROOT = process.cwd();

test('CrashAlert: no-ops cleanly when FEEDBACK_WEBHOOK_URL is unset', () => {
  _resetCrashAlertRateLimiterForTests();
  const prevUrl = process.env.FEEDBACK_WEBHOOK_URL;
  delete process.env.FEEDBACK_WEBHOOK_URL;

  try {
    const sent = sendCrashAlert({
      source: 'test_suite',
      route: '/api/chat',
      statusCode: 500,
      message: 'Simulated failure',
    });
    assert.equal(sent, false);
  } finally {
    if (prevUrl !== undefined) process.env.FEEDBACK_WEBHOOK_URL = prevUrl;
  }
});

test('CrashAlert: masks emails, Bearer tokens, cookies, query strings, truncates stack <= 400, and sends feedback payload', async () => {
  _resetCrashAlertRateLimiterForTests();
  const prevUrl = process.env.FEEDBACK_WEBHOOK_URL;
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];

  process.env.FEEDBACK_WEBHOOK_URL = 'https://script.google.com/macros/s/test-webhook/exec';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  try {
    const longStack = 'Error: Boom\n' + 'at fn (server.ts:1:1)\n'.repeat(40);
    const ok = sendCrashAlert({
      source: 'express_5xx',
      route: '/api/chat?token=secretQuery123',
      statusCode: 502,
      message:
        'Failed for alice@example.com with Authorization: Bearer sk-live-secret-token-1234567890 and Cookie: session=abc',
      stackSummary: longStack,
    });
    assert.equal(ok, true);
    assert.equal(calls.length, 1);

    const parsedBody = JSON.parse(String(calls[0]?.init?.body || '{}')) as {
      rating: number;
      category: string;
      message: string;
      viewport: string;
    };
    assert.equal(calls[0]?.init?.method, 'POST');
    assert.equal(calls[0]?.init?.redirect, 'follow');
    assert.equal(parsedBody.rating, 1);
    assert.equal(parsedBody.category, 'CRASH_ALERT');
    assert.equal(parsedBody.viewport, '/api/chat');
    assert.doesNotMatch(parsedBody.message, /alice@example\.com/);
    assert.doesNotMatch(parsedBody.message, /sk-live-secret-token-1234567890/);
    assert.doesNotMatch(parsedBody.message, /secretQuery123/);
    assert.doesNotMatch(parsedBody.message, /session=abc/);
    const stackLine = parsedBody.message.split('\n').find((l) => l.startsWith('stack=')) || '';
    assert.ok(stackLine.length - 'stack='.length <= 400, `Stack summary exceeded 400 chars: ${stackLine.length}`);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevUrl !== undefined) process.env.FEEDBACK_WEBHOOK_URL = prevUrl;
    else delete process.env.FEEDBACK_WEBHOOK_URL;
  }
});

test('CrashAlert: enforces 10-min per-signature cooldown and max 10 alerts/hour global cap, never throwing if fetch rejects', async () => {
  _resetCrashAlertRateLimiterForTests();
  const prevUrl = process.env.FEEDBACK_WEBHOOK_URL;
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  process.env.FEEDBACK_WEBHOOK_URL = 'https://script.google.com/macros/s/test-webhook/exec';
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return Promise.reject(new Error('Network down'));
  }) as typeof fetch;

  try {
    // Same signature repeated -> deduplicated after 1st
    assert.equal(sendCrashAlert({ source: 'uncaughtException', route: '/', message: 'SameError' }), true);
    assert.equal(sendCrashAlert({ source: 'uncaughtException', route: '/', message: 'SameError' }), false);

    // Distinct signatures up to global hourly cap (10 total)
    let accepted = 1;
    for (let i = 2; i <= 15; i++) {
      const sent = sendCrashAlert({ source: 'express_5xx', route: `/api/r${i}`, message: `Err ${i}` });
      if (sent) accepted += 1;
    }
    assert.equal(accepted, 10, 'Global cap should allow at most 10 crash alerts per hour');
    assert.equal(fetchCalls, 10);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevUrl !== undefined) process.env.FEEDBACK_WEBHOOK_URL = prevUrl;
    else delete process.env.FEEDBACK_WEBHOOK_URL;
  }
});

test('Phase 1 UI & Server wiring: server.ts wires crashAlert; FloatingMitraWidget & MitraLiveModal enforce mobile stage dock and guest auth guard', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  const chatViewSrc = fs.readFileSync(path.join(ROOT, 'src/components/ChatView.tsx'), 'utf8');
  const floatingSrc = fs.readFileSync(path.join(ROOT, 'src/components/FloatingMitraWidget.tsx'), 'utf8');
  const liveSrc = fs.readFileSync(path.join(ROOT, 'src/components/MitraLiveModal.tsx'), 'utf8');

  assert.match(serverSrc, /import\s*\{\s*sendCrashAlert\s*\}\s*from\s*'\.\/src\/server\/crashAlert\.ts'/);
  assert.ok(serverSrc.includes("source: 'express-error-boundary'"), 'Express 5xx handler should call sendCrashAlert');
  assert.ok(serverSrc.includes("source: 'unhandledRejection'"), 'unhandledRejection should call sendCrashAlert');
  assert.ok(serverSrc.includes("source: 'uncaughtException'"), 'uncaughtException should call sendCrashAlert');

  assert.match(floatingSrc, /dockMode\?: 'fixed' \| 'stage'/);
  assert.match(floatingSrc, /absolute bottom-2 right-2\.5 sm:bottom-3 sm:right-5 z-30 pointer-events-auto/);
  assert.match(chatViewSrc, /<FloatingMitraWidget[\s\S]*dockMode="stage"/);
  assert.match(chatViewSrc, /<MitraLiveModal[\s\S]*isGuestMode=\{isGuestUser\}/);

  assert.match(liveSrc, /isGuestMode\?: boolean/);
  assert.match(liveSrc, /const hasBearerToken = Boolean\(preAuthHeaders\['Authorization'\]/);
  assert.match(liveSrc, /callPhase === 'error' \? 'whitespace-normal' : 'line-clamp-2'/);
});
