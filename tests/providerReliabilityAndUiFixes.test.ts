import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import {
  app,
  buildModelExhaustionScopeKey,
  isModelTemporarilyExhausted,
  markModelExhausted,
  clearProviderExhaustionForModels,
  calculateCooldown,
  resolveProviderCodingTuning,
} from '../server.ts';
import { providerCircuitBreaker, ProviderCircuitBreaker } from '../src/lib/circuitBreaker.ts';
import { liteLLMRouter } from '../src/lib/litellmRouter.ts';
import { apiHealthManager } from '../src/lib/apiHealthManager.ts';
import { saveUserProviderCredentials } from '../src/lib/userProviderSettingsStore.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';

describe('Provider Reliability, Sarvam Ping, Scoped Directory, & UI Guardrails', () => {
  const origFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = origFetch;
    setFirebaseTokenVerifierForTests(null);
    providerCircuitBreaker.reset();
    apiHealthManager.resetTransientErrors();
    liteLLMRouter.resetCircuitBreakers();
    clearProviderExhaustionForModels([
      'sarvam-105b',
      'sarvam-105b-conversations',
      'glm5.3-flash',
      'gemma4',
      'gemini-4-hydrogen',
    ]);
  });

  it('1. POST /api/ping/sarvam passes maxTokens>=256 & reasoning_effort=none, retries/falls back cleanly, and resets stale Sarvam cooldowns on ok', async () => {
    const capturedPayloads: Array<Record<string, unknown>> = [];
    let callIdx = 0;

    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      callIdx++;
      capturedPayloads.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
      // 1st attempt: sarvam-105b returns empty visible content (thinking-only)
      if (callIdx === 1) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '<think>reasoning only</think>' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      // 2nd attempt (retry with maxTokens 512): returns valid pong
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'pong' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    // Seed stale failures / open circuit / exhaustion before ping
    markModelExhausted('sarvam-105b', 30_000, buildModelExhaustionScopeKey('sarvam_test_key_ping_12345'));
    for (let i = 0; i < 12; i++) {
      providerCircuitBreaker.recordFailure('sarvam', 'stale error');
    }
    assert.equal(providerCircuitBreaker.canAttempt('sarvam'), false);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const port = (server.address() as AddressInfo).port;
      const resp = await origFetch(`http://127.0.0.1:${port}/api/ping/sarvam`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'sarvam_test_key_ping_12345' }),
      });
      const json = (await resp.json()) as { status?: string; reply?: string };

      assert.equal(resp.status, 200);
      assert.equal(json.status, 'ok');
      assert.equal(json.reply, 'pong');

      assert.equal(capturedPayloads.length, 2);
      assert.equal(capturedPayloads[0].max_tokens, 256);
      assert.equal(capturedPayloads[0].reasoning_effort, 'none');
      assert.equal(capturedPayloads[1].max_tokens, 512);
      assert.equal(capturedPayloads[1].reasoning_effort, 'none');

      // Stale Sarvam failures/cooldowns cleared
      assert.equal(providerCircuitBreaker.canAttempt('sarvam'), true);
      assert.equal(
        isModelTemporarilyExhausted('sarvam-105b', buildModelExhaustionScopeKey('sarvam_test_key_ping_12345')),
        false
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('2. GET /api/models/directory resolves user-saved credentials asynchronously so configured providers show READY instead of Unconfigured', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-dir-creds-'));
    const prevPath = process.env.USER_PROVIDER_SETTINGS_PATH;
    const prevSecret = process.env.SETTINGS_ENCRYPTION_SECRET;
    const prevSarvamEnv = process.env.SARVAM_API_KEY;
    const prevNvidiaEnv = process.env.NVIDIA_API_KEY;
    const prevOpenRouterEnv = process.env.OPENROUTER_API_KEY;

    delete process.env.SARVAM_API_KEY;
    delete process.env.NVIDIA_API_KEY;
    delete process.env.OPENROUTER_API_KEY;

    try {
      process.env.USER_PROVIDER_SETTINGS_PATH = path.join(tmpDir, 'settings.json');
      process.env.SETTINGS_ENCRYPTION_SECRET = '0123456789abcdef0123456789abcdef';

      saveUserProviderCredentials('uid-dir-test-user', {
        sarvamApiKey: 'sarvam_user_saved_dir_999999',
        nvidiaApiKey: 'nvapi-user-saved-dir-9999999',
        openrouterApiKey: 'sk-or-v1-user-saved-dir-99999',
      });

      setFirebaseTokenVerifierForTests(async () => ({
        uid: 'uid-dir-test-user',
        email: 'dirtest@example.com',
        emailVerified: true,
        claims: {},
      }));

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      try {
        const port = (server.address() as AddressInfo).port;
        const resp = await origFetch(`http://127.0.0.1:${port}/api/models/directory`, {
          headers: { Authorization: 'Bearer fake-firebase-token-0123456789abcdef' },
        });
        assert.equal(resp.status, 200);
        const body = (await resp.json()) as {
          models: Array<{ id?: string; tier?: string; credentialsConfigured?: boolean }>;
        };
        const sarvamModel = body.models.find((m) => m.id === 'sarvam-105b');
        const nvidiaModel = body.models.find((m) => m.tier === 'nvidia');
        const openrouterModel = body.models.find((m) => m.tier === 'openrouter');

        assert.equal(sarvamModel?.credentialsConfigured, true);
        assert.equal(nvidiaModel?.credentialsConfigured, true);
        assert.equal(openrouterModel?.credentialsConfigured, true);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      if (prevPath === undefined) delete process.env.USER_PROVIDER_SETTINGS_PATH;
      else process.env.USER_PROVIDER_SETTINGS_PATH = prevPath;
      if (prevSecret === undefined) delete process.env.SETTINGS_ENCRYPTION_SECRET;
      else process.env.SETTINGS_ENCRYPTION_SECRET = prevSecret;
      if (prevSarvamEnv !== undefined) process.env.SARVAM_API_KEY = prevSarvamEnv;
      if (prevNvidiaEnv !== undefined) process.env.NVIDIA_API_KEY = prevNvidiaEnv;
      if (prevOpenRouterEnv !== undefined) process.env.OPENROUTER_API_KEY = prevOpenRouterEnv;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('3. Circuit breakers, LiteLLM router, and scoped exhaustion prevent cross-user/global lockouts and enforce <=45s caps', () => {
    const defaultBreaker = new ProviderCircuitBreaker();
    for (let i = 0; i < 11; i++) {
      defaultBreaker.recordFailure('gemini', 'model transient error');
      assert.equal(defaultBreaker.canAttempt('gemini'), true, `Should stay CLOSED below threshold 12 (failure ${i + 1})`);
    }
    defaultBreaker.recordFailure('gemini', '12th failure');
    assert.equal(defaultBreaker.canAttempt('gemini'), false);

    // apiHealthManager skipCircuitTrip keeps provider circuit CLOSED when individual model fails in cascade
    apiHealthManager.resetProvider('nvidia');
    providerCircuitBreaker.reset('nvidia');
    for (let i = 0; i < 15; i++) {
      apiHealthManager.recordFailure('nvidia', 'model-a', 'model timeout', 504, { skipCircuitTrip: true });
    }
    assert.equal(providerCircuitBreaker.canAttempt('nvidia'), true);

    // Scoped exhaustion isolates User A's key from User B's key
    const scopeA = buildModelExhaustionScopeKey('AIzaSyKeyUserA_1234567890', 'user-a');
    const scopeB = buildModelExhaustionScopeKey('AIzaSyKeyUserB_1234567890', 'user-b');
    markModelExhausted('gemini-4-hydrogen', 999_999, scopeA);
    assert.equal(isModelTemporarilyExhausted('gemini-4-hydrogen', scopeA), true);
    assert.equal(isModelTemporarilyExhausted('gemini-4-hydrogen', scopeB), false);

    // LiteLLM router cooldown stays capped <= 45s
    liteLLMRouter.recordFailure('gemini-3.8-flash', 'Quota exceeded daily', 429);
    const entry = (
      liteLLMRouter as unknown as { telemetryMap: Map<string, { cooldownUntil?: number }> }
    ).telemetryMap.get('gemini-3.8-flash');
    const remainingMs = (entry?.cooldownUntil || 0) - Date.now();
    assert.ok(remainingMs > 0 && remainingMs <= 45_500, `Expected <=45s cooldown, got ${remainingMs}ms`);

    // calculateCooldown uses 20s for transient 503 spikes and caps daily quota at 45s
    assert.equal(calculateCooldown('503 Unavailable', 503), 20_000);
    assert.equal(calculateCooldown('daily limit 0', 429), 45_000);
  });

  it('4. CodeSandbox allows modals, ChatView enforces 10-file cap UX, and server.ts retains 65536 coding token budget & 120s-240s timeouts', () => {
    const sandboxSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CodeSandbox.tsx'), 'utf8');
    assert.match(sandboxSrc, /sandbox="allow-scripts allow-forms allow-pointer-lock allow-modals"/);

    const chatViewSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatView.tsx'), 'utf8');
    const hiLocale = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'src/i18n/locales/hi.json'), 'utf8')) as Record<string, string>;
    assert.match(chatViewSrc, /MAX_ATTACHED_FILES/);
    assert.match(chatViewSrc, /t\(['"]chat\.maxFilesReachedTitle['"]/);
    assert.match(chatViewSrc, /t\(['"]chat\.filesCountBadge['"]/);
    assert.equal(hiLocale['chat.plusToolsMaxTitle'], 'अधिकतम 10 फ़ाइलें पूरी हो गईं');
    assert.match(hiLocale['chat.filesCountBadge'] || '', /\{count\}\/\{max\} फ़ाइलें/);

    const serverSrc = [
      'server.ts',
      'src/server/chat/providerCodeBudget.ts',
      'src/server/chat/chatRouter.ts',
      'src/server/chat/chatStreamFlow.ts',
      'src/server/chat/chatNonStreamFlow.ts',
    ]
      .map((rel) => path.join(process.cwd(), rel))
      .filter((p) => fs.existsSync(p))
      .map((p) => fs.readFileSync(p, 'utf8'))
      .join('\n');

    const gemLargeCodingTuning = resolveProviderCodingTuning({
      provider: 'gemini',
      modelId: 'gemini-3.1-pro',
      isLargeCodeTask: true,
    });
    const gemFlashLiteCodingTuning = resolveProviderCodingTuning({
      provider: 'gemini',
      modelId: 'gemini-flash-lite-latest',
      isLargeCodeTask: true,
    });
    const gemStandardTuning = resolveProviderCodingTuning({
      provider: 'gemini',
      modelId: 'gemini-3.1-pro',
      isLargeCodeTask: false,
    });
    assert.equal(gemLargeCodingTuning.maxTokens, 65536);
    assert.equal(gemFlashLiteCodingTuning.retryMaxTokens, 32768);
    assert.equal(gemStandardTuning.maxTokens, 32768);
    assert.equal(gemLargeCodingTuning.connectTimeoutMs, 240_000);
    assert.equal(gemLargeCodingTuning.firstChunkTimeoutMs, 360_000);
    assert.equal(gemFlashLiteCodingTuning.firstChunkTimeoutMs, 240_000);
    assert.match(serverSrc, /idleChunkTimeoutMs:\s*STREAM_CHUNK_IDLE_TIMEOUT_MS/);
    assert.match(serverSrc, /Timeout reading stream chunk from \$\{modelName\} after \$\{gemTuning\.idleChunkTimeoutMs\}ms/);
    assert.match(serverSrc, /DOMContentLoaded/);
  });
});
