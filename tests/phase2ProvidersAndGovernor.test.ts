/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phase 2 Verification Tests:
 * - Governor health-based candidate ordering before cap of 3
 * - Fast-fail 429/503 extra candidate slot (1 extra slot, worst case <= 9 upstream calls/provider)
 * - Model #5 healthy across two consecutive requests -> Request 2 is answered with 200 OK
 * - Static regression check: zero raw un-governed fetch() calls to NVIDIA or OpenRouter
 * - Live API affective dialog guard: remains disabled on gemini-3.8-live / gemini-4-live
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  enterUpstreamContext,
  governedFetch,
  orderCandidatesByHealth,
  deriveAccountKey,
  resetGovernorForTests,
  GOVERNOR_MAX_DISTINCT_MODELS,
  GOVERNOR_EXTRA_FAST_FAIL_SLOTS,
  GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST,
} from '../src/lib/upstreamGovernor.ts';
import { buildLiveSessionConfig, supportsAffectiveDialogModel } from '../src/lib/liveConfigBuilder.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function startFakeUpstream(
  handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void
): Promise<{ url: string; close: () => Promise<void>; getCount: () => number; resetCount: () => void }> {
  let count = 0;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      count += 1;
      handler(req, Buffer.concat(chunks).toString('utf8'), res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}/v1/chat/completions`,
    getCount: () => count,
    resetCount: () => {
      count = 0;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Phase 2.2: When only model #10 is healthy across two consecutive requests, Request 2 is answered and worst case stays <= GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST', async () => {
  resetGovernorForTests();
  const candidates = Array.from({ length: GOVERNOR_MAX_DISTINCT_MODELS + 2 }, (_, i) => `m${i + 1}`);
  const healthyModel = `m${GOVERNOR_MAX_DISTINCT_MODELS + 2}`;
  const authHeader = 'Bearer test-key-phase2';
  const accountKey = deriveAccountKey(authHeader);
  const attemptsLog: string[] = [];

  const fake = await startFakeUpstream((_req, body, res) => {
    const parsed = JSON.parse(body) as { model: string };
    attemptsLog.push(parsed.model);
    if (parsed.model === healthyModel) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'healthy-m10-reply' } }] }));
      return;
    }
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Service Unavailable' } }));
  });

  try {
    // Request 1: m1..m8 fail 503; opt-in fast-fail extra slot tries m9 (also 503); stops at 8 + 1 = 9 real calls (<= 12)
    const req1 = await enterUpstreamContext('req-phase2-1', async () => {
      const ordered = orderCandidatesByHealth('nvidia', candidates, accountKey);
      let answer = '';
      for (const model of ordered) {
        const res = await governedFetch(
          fake.url,
          {
            method: 'POST',
            headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model }),
          },
          { provider: 'nvidia', model, allowFastFailExtraSlot: true }
        );
        if (res.ok) {
          const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
          answer = json.choices?.[0]?.message?.content || '';
          break;
        }
      }
      return answer;
    });
    assert.equal(req1, '');
    const req1Calls = fake.getCount();
    const expectedReq1Calls = GOVERNOR_MAX_DISTINCT_MODELS + GOVERNOR_EXTRA_FAST_FAIL_SLOTS;
    assert.equal(req1Calls, expectedReq1Calls, `Expected ${GOVERNOR_MAX_DISTINCT_MODELS} + ${GOVERNOR_EXTRA_FAST_FAIL_SLOTS} fast-fail extra slot on Request 1, got ${req1Calls}`);
    assert.ok(req1Calls <= GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST);

    // Request 2: orderCandidatesByHealth puts non-cooled-down healthyModel FIRST -> answered immediately with 200 OK
    fake.resetCount();
    const req2 = await enterUpstreamContext('req-phase2-2', async () => {
      const ordered = orderCandidatesByHealth('nvidia', candidates, accountKey);
      assert.equal(ordered[0], healthyModel, `Expected healthy ${healthyModel} ordered first, got ${JSON.stringify(ordered)}`);
      let answer = '';
      for (const model of ordered) {
        const res = await governedFetch(
          fake.url,
          {
            method: 'POST',
            headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model }),
          },
          { provider: 'nvidia', model, allowFastFailExtraSlot: true }
        );
        if (res.ok) {
          const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
          answer = json.choices?.[0]?.message?.content || '';
          break;
        }
      }
      return answer;
    });
    assert.equal(req2, 'healthy-m10-reply');
    assert.equal(fake.getCount(), 1, `Expected Request 2 to hit healthy ${healthyModel} on the first call`);

    // Request 3: healthyModel remains prioritized first due to lastSuccessAt
    const ordered3 = orderCandidatesByHealth('nvidia', candidates, accountKey);
    assert.equal(ordered3[0], healthyModel);
  } finally {
    await fake.close();
  }
});

test('Phase 2.2: Default governedFetch (without opt-in extra slot) respects GOVERNOR_MAX_DISTINCT_MODELS and fast-fail extra slot caps total calls <= GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST', async () => {
  resetGovernorForTests();
  const candidates = Array.from({ length: GOVERNOR_MAX_DISTINCT_MODELS + 4 }, (_, i) => `m${i + 1}`);
  const fake = await startFakeUpstream((_req, _body, res) => {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Service Unavailable' } }));
  });

  try {
    await enterUpstreamContext('req-phase2-cap-default', async () => {
      for (const model of candidates) {
        for (let attempt = 0; attempt < 3; attempt++) {
          await governedFetch(
            fake.url,
            {
              method: 'POST',
              headers: { Authorization: 'Bearer cap-key-default', 'Content-Type': 'application/json' },
              body: JSON.stringify({ model }),
            },
            { provider: 'openrouter', model }
          );
        }
      }
    });
    assert.equal(
      fake.getCount(),
      GOVERNOR_MAX_DISTINCT_MODELS,
      `Expected ${GOVERNOR_MAX_DISTINCT_MODELS} real upstream calls without opt-in extra slot, got ${fake.getCount()}`
    );

    resetGovernorForTests();
    fake.resetCount();
    await enterUpstreamContext('req-phase2-cap-optin', async () => {
      for (const model of candidates) {
        for (let attempt = 0; attempt < 3; attempt++) {
          await governedFetch(
            fake.url,
            {
              method: 'POST',
              headers: { Authorization: 'Bearer cap-key', 'Content-Type': 'application/json' },
              body: JSON.stringify({ model }),
            },
            { provider: 'openrouter', model, allowFastFailExtraSlot: true }
          );
        }
      }
    });
    const expectedFastFailCalls = GOVERNOR_MAX_DISTINCT_MODELS + GOVERNOR_EXTRA_FAST_FAIL_SLOTS;
    assert.ok(fake.getCount() <= GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST, `Expected <= ${GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST} real upstream calls, got ${fake.getCount()}`);
    assert.equal(fake.getCount(), expectedFastFailCalls, `Expected ${GOVERNOR_MAX_DISTINCT_MODELS} + ${GOVERNOR_EXTRA_FAST_FAIL_SLOTS} extra slot = ${expectedFastFailCalls} real upstream calls on instant 503, got ${fake.getCount()}`);
  } finally {
    await fake.close();
  }
});

test('Phase 2.2: orderCandidatesByHealth ranks recently succeeded ahead of untried and degraded ahead of cooled-down', async () => {
  resetGovernorForTests();
  const fake = await startFakeUpstream((_req, body, res) => {
    const parsed = JSON.parse(body) as { model: string };
    if (parsed.model === 'ok-old' || parsed.model === 'ok-new') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
      return;
    }
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'fail' } }));
  });

  try {
    const acct = deriveAccountKey('Bearer ord-key');
    await enterUpstreamContext('req-ord-seed', async () => {
      await governedFetch(fake.url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ord-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'bad-1' }),
      }, { provider: 'nvidia', model: 'bad-1' });
      await governedFetch(fake.url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ord-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'ok-old' }),
      }, { provider: 'nvidia', model: 'ok-old' });
      await new Promise((r) => setTimeout(r, 15));
      await governedFetch(fake.url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ord-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'ok-new' }),
      }, { provider: 'nvidia', model: 'ok-new' });
    });

    const ordered = orderCandidatesByHealth('nvidia', ['bad-1', 'untried-1', 'ok-old', 'ok-new'], acct);
    assert.deepEqual(ordered, ['ok-new', 'ok-old', 'untried-1', 'bad-1']);
  } finally {
    await fake.close();
  }
});

test('Phase 2.3 / Phase 3: Zero raw un-governed fetch() calls to NVIDIA or OpenRouter exist anywhere in server.ts or src/', () => {
  const filesToCheck: string[] = ['server.ts'];
  const walk = (dirRel: string) => {
    const absDir = path.join(repoRoot, dirRel);
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      const nextRel = path.join(dirRel, entry.name);
      if (entry.isDirectory()) {
        walk(nextRel);
      } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
        filesToCheck.push(nextRel);
      }
    }
  };
  walk('src');

  const violations: string[] = [];

  for (const rel of filesToCheck) {
    const abs = path.join(repoRoot, rel);
    const content = fs.readFileSync(abs, 'utf8');
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!/(?<!governed)fetch\s*\(/.test(line)) continue;
      // Ignore function definitions or comments
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
      // Inspect current line plus next 5 lines for target URLs
      const snippet = lines.slice(i, i + 6).join(' ');
      if (/integrate\.api\.nvidia\.com|openrouter\.ai\/api\/v1|ai\.api\.nvidia\.com|nvcf\.api\.nvidia\.com/.test(snippet)) {
        violations.push(`${rel}:${i + 1}: ${trimmed}`);
      }
      // Also guard fetchWithStrictTimeout body against reverting to raw fetch
      if (rel === 'server.ts' && /fetch\(url,\s*\{\s*\.\.\.init,\s*signal:\s*controller\.signal\s*\}\)/.test(line)) {
        violations.push(`${rel}:${i + 1}: raw fetch inside fetchWithStrictTimeout`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found raw un-governed fetch() calls to NVIDIA/OpenRouter:\n${violations.join('\n')}`
  );
});

test('Phase 2.4: enableAffectiveDialog remains disabled for gemini-3.8-live and gemini-4-live', () => {
  assert.equal(supportsAffectiveDialogModel('gemini-3.8-live'), false);
  assert.equal(supportsAffectiveDialogModel('gemini-3.8-live-extended-thinking'), false);
  assert.equal(supportsAffectiveDialogModel('gemini-4-live'), false);
  assert.equal(supportsAffectiveDialogModel('gemini-2.5-flash-native-audio-preview'), true);

  const cfg38 = buildLiveSessionConfig({
    sessionMode: 'voice',
    model: 'gemini-3.8-live',
    functionDeclarations: [],
    liveAffectiveDialogEnv: 'true',
  });
  assert.equal(cfg38.enableAffectiveDialog, undefined);
});
