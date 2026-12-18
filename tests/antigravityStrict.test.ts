import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildAntigravityCreatePayload,
  extractAntigravityResponse,
  runAntigravityAgent,
  getAntigravityStatus,
  cancelAntigravityInteraction,
} from '../src/lib/antigravityClient.ts';
import { parseFencedProjectFiles, normalizeSafeProjectPath } from '../src/lib/projectFileParser.ts';

test('antigravityStrict: background is top-level (NOT inside agent_config)', () => {
  const payload = buildAntigravityCreatePayload({
    instruction: 'Build a clean calculator app',
    background: true,
  });
  assert.equal(payload.background, true);
  assert.equal(payload.agent, 'antigravity-preview-09-2026');
  assert.equal(payload.agent_config.model, 'gemini-4-hydrogen');
  assert.equal('background' in payload.agent_config, false);
});

test('antigravityStrict: missing interactionId returns ok: false (no fabricated ID)', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ status: 'queued' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    const res = await runAntigravityAgent({
      apiKey: 'AIzaTestKeyForUnitTestsOnly123456',
      instruction: 'Hello sandbox',
      background: true,
    });
    assert.equal(res.ok, false);
    assert.equal(Boolean(res.interactionId), false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('antigravityStrict: HTTP 404 returns ok: false and status: failed', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'Not Found' } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    const res = await getAntigravityStatus('AIzaTestKeyForUnitTestsOnly123456', 'missing-id-404');
    assert.equal(res.ok, false);
    assert.equal(res.status, 'failed');
    assert.equal(res.httpStatus, 404);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('antigravityStrict: missing status never defaults to completed', () => {
  const extracted = extractAntigravityResponse({ id: 'real-id-1', steps: [] });
  assert.equal(extracted.status, 'unknown');
  assert.notEqual(extracted.status, 'completed');
});

test('antigravityStrict: cancelAntigravityInteraction never fakes remote cancellation on non-2xx', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('Not Found', { status: 404 })) as typeof fetch;

  try {
    const res = await cancelAntigravityInteraction('AIzaTestKeyForUnitTestsOnly123456', 'job-999');
    assert.equal(res.ok, false);
    assert.equal(res.httpStatus, 404);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('antigravityStrict: DevelopmentLab applies completed files directly without rerunning handleBuildProject', () => {
  const devLabSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/DevelopmentLab.tsx'), 'utf8');
  assert.match(devLabSrc, /if\s*\(\s*st\s*===\s*'completed'\s*\|\|\s*st\s*===\s*'incomplete'\s*\)/);
  assert.match(devLabSrc, /applyBuiltProject\(statusData\.project/);
  assert.equal(normalizeSafeProjectPath('../../etc/passwd'), null);
  const parsed = parseFencedProjectFiles('```tsx file=src/App.tsx\nexport default function App(){return null;}\n```');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].path, 'src/App.tsx');
});
