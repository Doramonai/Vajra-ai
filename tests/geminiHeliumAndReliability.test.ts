import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  AVAILABLE_MODELS,
  GEMINI_HELIUM_THINKING_LEVELS,
  supportsGeminiHeliumThinking,
} from '../src/lib/models.ts';
import { CONSUMER_ENGINE_TIERS } from '../src/lib/consumerEngineTiers.ts';
import { GEMINI_DECISION_MODEL } from '../src/lib/decisionEngine.ts';
import {
  acquireIdempotencyKey,
  completeIdempotencyKey,
  releaseIdempotencyKey,
} from '../src/server/state/idempotency.ts';
import { classifyProviderHealthState } from '../src/server/state/providerHealth.ts';
import { createDevLabRouter } from '../src/server/routes/devlab.ts';

test('gemini-helium is registered with 1M context, 65536 max output, 5 thinking levels, and clean sampling', () => {
  const helium = AVAILABLE_MODELS.find((m) => m.id === 'gemini-helium');
  assert.ok(helium, 'gemini-helium must exist in AVAILABLE_MODELS');
  assert.equal(helium.contextWindow, 1_048_576);
  assert.equal(helium.maxOutputTokens, 65_536);
  assert.deepEqual(helium.thinkingLevels, ['minimal', 'low', 'medium', 'high', 'xhigh']);
  assert.equal(helium.defaultThinkingLevel, 'high');
  assert.equal(helium.ignoreCustomSampling, true);
  assert.deepEqual([...GEMINI_HELIUM_THINKING_LEVELS], ['minimal', 'low', 'medium', 'high', 'xhigh']);
  assert.equal(supportsGeminiHeliumThinking('gemini-helium'), true);
  assert.equal(supportsGeminiHeliumThinking('gemini-4-hydrogen'), false);

  const heliumTier = CONSUMER_ENGINE_TIERS.find((t) => t.id === 'gemini_helium');
  assert.ok(heliumTier);
  assert.equal(heliumTier.primaryModel, 'gemini-helium');
  assert.equal(heliumTier.thinkingLevel, 'HIGH');

  const hydrogenIdx = AVAILABLE_MODELS.findIndex((m) => m.id === 'gemini-4-hydrogen');
  const heliumIdx = AVAILABLE_MODELS.findIndex((m) => m.id === 'gemini-helium');
  assert.ok(heliumIdx >= 0 && hydrogenIdx === heliumIdx + 1, 'gemini-4-hydrogen must sit right behind gemini-helium');
});

test('gemini-helium is NEVER routed to Decisions API or Gemini Live API', () => {
  assert.equal(GEMINI_DECISION_MODEL, 'gemini-decision-2');
  assert.notEqual(GEMINI_DECISION_MODEL, 'gemini-helium');

  const decisionSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/decisionEngine.ts'), 'utf8');
  assert.ok(!decisionSrc.includes("'gemini-helium'"));

  const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  const liveMatches = serverSrc.match(/ai\.live\.connect\(\{[\s\S]{0,220}/g) || [];
  assert.ok(liveMatches.length > 0, 'Expected ai.live.connect call sites in server.ts');
  for (const snippet of liveMatches) {
    assert.ok(!snippet.includes('gemini-helium'), 'Live API must never use gemini-helium');
  }
});

test('Idempotency-Key guard prevents duplicate in-flight builds, detects payload conflict, and replays completed response', async () => {
  const key = `test-idem-${Date.now()}`;
  const first = await acquireIdempotencyKey('test_scope', 'user-1', key, { prompt: 'hello' }, 30);
  assert.equal(first.action, 'proceed');

  const inFlightDup = await acquireIdempotencyKey('test_scope', 'user-1', key, { prompt: 'hello' }, 30);
  assert.equal(inFlightDup.action, 'in_progress');

  const conflict = await acquireIdempotencyKey('test_scope', 'user-1', key, { prompt: 'different' }, 30);
  assert.equal(conflict.action, 'conflict');

  await completeIdempotencyKey(first.storageKey, first.fingerprint, 200, { ok: true, id: 'res-1' }, 60);
  const replay = await acquireIdempotencyKey('test_scope', 'user-1', key, { prompt: 'hello' }, 30);
  assert.equal(replay.action, 'replay');
  assert.deepEqual(replay.body, { ok: true, id: 'res-1' });

  await releaseIdempotencyKey(first.storageKey);
});

test('Invalid request bodies on devlab router return HTTP 400 with actionable details', async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).requestId = 'req-test-400';
    next();
  });
  const pass: express.RequestHandler = (_req, _res, next) => next();

  app.use(
    '/api',
    createDevLabRouter({
      burstRateLimitMiddleware: pass,
      expensiveAiRateLimitMiddleware: pass,
      requireAuthMiddleware: pass,
      resolveRequestScopedCredentialsAsync: async () => ({}),
      resolveGeminiApiKey: () => '',
      resolveGroqApiKey: () => '',
      resolveNvidiaApiKey: () => '',
      resolveCloudflareCredentials: () => ({ accountId: '', apiToken: '', source: 'none' }),
      inspectPromptWithLlamaGuard: async () => null,
      callCloudflareChatModel: async () => new Response('{}'),
      extractCloudflareTextFromJson: () => '',
      getAiClient: () => null,
      buildGeminiThinkingConfig: () => ({}),
      extractJsonObjectSafe: () => null,
      stripThinkTags: (t) => t,
      RELAXED_SAFETY_SETTINGS: [],
      CASCADE_MODELS: [],
      GROQ_CHAT_MODELS: [],
      NVIDIA_CHAT_MODELS: [],
      CLOUDFLARE_CHAT_MODELS: [],
    })
  );

  const server = app.listen(0);
  const port = (server.address() as any).port;
  try {
    const r2 = await fetch(`http://127.0.0.1:${port}/api/devlab/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '   ' }),
    });
    assert.equal(r2.status, 400);
    const j2: any = await r2.json();
    assert.equal(j2.requestId, 'req-test-400');
    assert.ok(Array.isArray(j2.details) && j2.details.length > 0);
  } finally {
    server.close();
  }
});

test('classifyProviderHealthState returns canonical healthy | degraded | cooldown | disabled states', () => {
  assert.equal(classifyProviderHealthState({ configured: false }), 'disabled');
  assert.equal(
    classifyProviderHealthState({ configured: true, circuit: { state: 'OPEN', recentFailures: 5 } }),
    'cooldown'
  );
  assert.equal(
    classifyProviderHealthState({ configured: true, circuit: { state: 'HALF_OPEN', recentFailures: 1 } }),
    'degraded'
  );
  assert.equal(
    classifyProviderHealthState({ configured: true, circuit: { state: 'CLOSED', recentFailures: 0 }, routerHealthy: true }),
    'healthy'
  );
});
