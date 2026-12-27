import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  calculateCooldown,
  buildGeminiThinkingConfig,
  resolveGeminiApiKey,
  resolveOpenRouterApiKey,
  resolveGroqApiKey,
  resolveRequestScopedCredentials,
  OPENROUTER_VISION_MODELS,
} from '../server.ts';
import {
  resolveNvidiaApiKey,
  NVIDIA_CHAT_MODELS,
  NVIDIA_VISION_MODELS,
} from '../src/lib/nvidiaGateway.ts';
import {
  resolveSarvamApiKey,
  callSarvamChatCompletion,
} from '../src/lib/sarvamGateway.ts';
import {
  resolveCloudflareCredentials,
  stripThinkTags,
  extractCloudflareTextFromJson,
  callCloudflareChatModel,
} from '../src/lib/cloudflareGateway.ts';
import { AVAILABLE_MODELS } from '../src/lib/models.ts';
import { liteLLMRouter } from '../src/lib/litellmRouter.ts';
import { saveUserProviderCredentials } from '../src/lib/userProviderSettingsStore.ts';
import { assertVaultPayloadSize } from '../src/utils/encryptedVault.ts';
import { chromaDb } from '../src/db/chromaVectorStore.ts';

describe('OmniAgent Fixes Verification Suite', () => {
  it('1. Empty/placeholder credentials fall back to process.env across all 6 providers', () => {
    const envKeys = [
      'GEMINI_API_KEY',
      'GROQ_API_KEY',
      'OPENROUTER_API_KEY',
      'NVIDIA_API_KEY',
      'CLOUDFLARE_ACCOUNT_ID',
      'CLOUDFLARE_API_TOKEN',
      'SARVAM_API_KEY',
    ] as const;
    const savedEnv: Record<string, string | undefined> = {};
    for (const k of envKeys) savedEnv[k] = process.env[k];

    try {
      process.env.GEMINI_API_KEY = 'AIzaSyEnvGeminiKey1234567890';
      process.env.GROQ_API_KEY = 'gsk_env_groq_key_1234567890';
      process.env.OPENROUTER_API_KEY = 'sk-or-v1-env-openrouter-123456';
      process.env.NVIDIA_API_KEY = 'nvapi-env-nvidia-key-123456789';
      process.env.CLOUDFLARE_ACCOUNT_ID = 'cfacct1234567890';
      process.env.CLOUDFLARE_API_TOKEN = 'cf-api-token-env-1234567890';
      process.env.SARVAM_API_KEY = 'sarvam_env_key_1234567890';

      const emptyCandidates = ['', '   ', 'undefined', 'null', '[REDACTED_SECRET]'];
      for (const emptyVal of emptyCandidates) {
        assert.equal(resolveGeminiApiKey(emptyVal), process.env.GEMINI_API_KEY);
        assert.equal(resolveGroqApiKey(emptyVal), process.env.GROQ_API_KEY);
        assert.equal(resolveOpenRouterApiKey(emptyVal), process.env.OPENROUTER_API_KEY);
        assert.equal(resolveNvidiaApiKey(emptyVal), process.env.NVIDIA_API_KEY);
        assert.equal(resolveSarvamApiKey(emptyVal), process.env.SARVAM_API_KEY);

        const cf = resolveCloudflareCredentials(emptyVal, emptyVal);
        assert.equal(cf.accountId, process.env.CLOUDFLARE_ACCOUNT_ID);
        assert.equal(cf.apiToken, process.env.CLOUDFLARE_API_TOKEN);
        assert.equal(cf.source, 'env');
      }

      // Valid custom overrides still take precedence
      assert.equal(resolveGeminiApiKey('AIzaSyCustomOverride12345'), 'AIzaSyCustomOverride12345');
      assert.equal(resolveGroqApiKey('gsk_custom_override_12345'), 'gsk_custom_override_12345');
      assert.equal(resolveOpenRouterApiKey('sk-or-custom-1234567890'), 'sk-or-custom-1234567890');
      assert.equal(resolveNvidiaApiKey('nvapi-custom-1234567890'), 'nvapi-custom-1234567890');
      assert.equal(resolveSarvamApiKey('sarvam_custom_1234567890'), 'sarvam_custom_1234567890');
    } finally {
      for (const k of envKeys) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
    }
  });

  it('2. resolveRequestScopedCredentials enforces header/body -> stored user creds -> env fallback and skips empty strings', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-creds-test-'));
    const origPath = process.env.USER_PROVIDER_SETTINGS_PATH;
    const origSecret = process.env.SETTINGS_ENCRYPTION_SECRET;
    try {
      process.env.USER_PROVIDER_SETTINGS_PATH = path.join(tmpDir, 'creds.json');
      process.env.SETTINGS_ENCRYPTION_SECRET = '0123456789abcdef0123456789abcdef';

      saveUserProviderCredentials('uid-multi-gmail-alpha', {
        geminiApiKey: 'AIzaSyUserSavedGemini111111',
        groqApiKey: 'gsk_user_saved_groq_111111',
        nvidiaApiKey: 'nvapi-user-saved-111111111',
        openrouterApiKey: 'sk-or-user-saved-111111111',
        sarvamApiKey: 'sarvam_user_saved_11111111',
        cloudflareAccountId: 'usercfacct111111',
        cloudflareApiToken: 'user-cf-token-1111111111',
      });

      const resolvedWithEmptyHeaders = resolveRequestScopedCredentials({
        user: { uid: 'uid-multi-gmail-alpha' },
        headers: {
          'x-gemini-api-key': '',
          'x-groq-api-key': 'undefined',
          'x-openrouter-api-key': 'null',
        },
        body: {
          nvidiaApiKey: '   ',
          sarvamApiKey: '[REDACTED]',
        },
      });

      assert.equal(resolvedWithEmptyHeaders.customGeminiKey, 'AIzaSyUserSavedGemini111111');
      assert.equal(resolvedWithEmptyHeaders.customGroqKey, 'gsk_user_saved_groq_111111');
      assert.equal(resolvedWithEmptyHeaders.customOpenRouterKey, 'sk-or-user-saved-111111111');
      assert.equal(resolvedWithEmptyHeaders.customNvidiaKey, 'nvapi-user-saved-111111111');
      assert.equal(resolvedWithEmptyHeaders.customSarvamKey, 'sarvam_user_saved_11111111');
      assert.equal(resolvedWithEmptyHeaders.customCfAccountId, 'usercfacct111111');
      assert.equal(resolvedWithEmptyHeaders.customCfApiToken, 'user-cf-token-1111111111');

      const resolvedWithExplicitHeader = resolveRequestScopedCredentials({
        user: { uid: 'uid-multi-gmail-alpha' },
        headers: {
          'x-gemini-api-key': 'AIzaSyHeaderOverride999999',
        },
        body: {},
      });
      assert.equal(resolvedWithExplicitHeader.customGeminiKey, 'AIzaSyHeaderOverride999999');
    } finally {
      if (origPath === undefined) delete process.env.USER_PROVIDER_SETTINGS_PATH;
      else process.env.USER_PROVIDER_SETTINGS_PATH = origPath;
      if (origSecret === undefined) delete process.env.SETTINGS_ENCRYPTION_SECRET;
      else process.env.SETTINGS_ENCRYPTION_SECRET = origSecret;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('3. calculateCooldown caps all cooldowns at 20s-45s so providers recover swiftly without 5m/24h lockouts', () => {
    const rpmBurst = calculateCooldown('429 RESOURCE_EXHAUSTED: Rate limit exceeded', 429);
    assert.ok(rpmBurst >= 20_000 && rpmBurst <= 45_000, `Expected 20s-45s, got ${rpmBurst}`);

    const retryHint = calculateCooldown('RESOURCE_EXHAUSTED retryDelay: "37s"', 429);
    assert.equal(retryHint, 37_000);

    const retryClampedLow = calculateCooldown('retry in 5s', 429);
    assert.equal(retryClampedLow, 20_000);

    const retryClampedHigh = calculateCooldown('retryDelay: "120s"', 429);
    assert.equal(retryClampedHigh, 45_000);

    const transient503 = calculateCooldown('503 Service Unavailable', 503);
    assert.equal(transient503, 20_000);

    const rpdPerDay = calculateCooldown('Quota exceeded for quota metric GenerateRequestsPerDayPerProjectPerModel', 429);
    assert.equal(rpdPerDay, 45_000);

    const limitZero = calculateCooldown('RESOURCE_EXHAUSTED: limit: 0 for RPD quota', 429);
    assert.equal(limitZero, 45_000);
  });

  it('4. buildGeminiThinkingConfig keeps flash-lite and casual chats lightweight while honoring deep thinking mode', () => {
    const liteDefault = buildGeminiThinkingConfig('gemini-3.5-flash-lite');
    assert.notEqual(String(liteDefault.thinkingLevel).toUpperCase(), 'HIGH');
    assert.notEqual(String(liteDefault.thinkingLevel).toUpperCase(), 'XHIGH');

    const liteRequestedHigh = buildGeminiThinkingConfig('gemini-3.1-flash-lite', 'HIGH', true, true);
    assert.equal(String(liteRequestedHigh.thinkingLevel).toUpperCase(), 'LOW');

    const liteLatest = buildGeminiThinkingConfig('gemini-flash-lite-latest', 'XHIGH', false, false);
    assert.equal(String(liteLatest.thinkingLevel).toUpperCase(), 'LOW');

    const casualHydrogen = buildGeminiThinkingConfig('gemini-4-hydrogen');
    assert.equal(String(casualHydrogen.thinkingLevel).toUpperCase(), 'LOW');

    const deepHydrogen = buildGeminiThinkingConfig('gemini-4-hydrogen', undefined, true, true);
    assert.equal(String(deepHydrogen.thinkingLevel).toUpperCase(), 'HIGH');
    assert.equal(deepHydrogen.includeThoughts, true);

    const explicitXHigh = buildGeminiThinkingConfig('gemini-3.1-pro', 'XHIGH', true, false);
    assert.equal(String(explicitXHigh.thinkingLevel).toUpperCase(), 'XHIGH');
    assert.equal(explicitXHigh.includeThoughts, true);
  });

  it('5. Thinking-first helpers strip closed/unclosed <think> tags and send disableThinking params to Cloudflare', async () => {
    assert.equal(stripThinkTags('<think>unclosed reasoning'), '');
    assert.equal(stripThinkTags('<think>step 1\nstep 2</think>\nFinal Answer'), 'Final Answer');

    assert.equal(
      extractCloudflareTextFromJson({
        result: { choices: [{ message: { content: '<think>unclosed reasoning only' } }] },
      }),
      ''
    );

    assert.equal(
      extractCloudflareTextFromJson({
        result: {
          choices: [{ message: { content: '', reasoning_content: 'Derived concise answer' } }],
        },
      }),
      ''
    );

    const origFetch = globalThis.fetch;
    let capturedBody: Record<string, unknown> | null = null;
    try {
      globalThis.fetch = (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      await callCloudflareChatModel(
        '@cf/qwen/qwen3.8-27b',
        [{ role: 'user', content: 'hi' }],
        { accountId: 'cfacct1234567890', apiToken: 'cf-api-token-env-1234567890', source: 'env' },
        { disableThinking: true, maxTokens: 256 }
      );

      assert.equal(capturedBody?.reasoning_effort, 'none');
      assert.deepEqual(capturedBody?.chat_template_kwargs, { enable_thinking: false });
      assert.equal(capturedBody?.max_tokens, 256);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('6. Catalog & router remove retired slugs, gate Apertus, and retain active OpenRouter :free Chat + Vision slugs', () => {
    assert.equal((NVIDIA_CHAT_MODELS as readonly string[]).includes('meta/muse-glimmer-30b'), false);
    assert.equal((NVIDIA_CHAT_MODELS as readonly string[]).includes('mistralai/mistral-large-4-1t-a52b'), false);
    assert.equal((NVIDIA_CHAT_MODELS as readonly string[]).includes('qwen/qwen4-35b-a3b'), true);
    assert.equal((NVIDIA_VISION_MODELS as readonly string[]).includes('qwen/qwen4-35b-a3b'), true);
    assert.equal(AVAILABLE_MODELS.some((m) => m.id === 'meta/muse-glimmer-30b'), false);
    assert.equal(AVAILABLE_MODELS.some((m) => m.id === 'mistralai/mistral-large-4-1t-a52b'), false);

    const gemmaVisionEntry = AVAILABLE_MODELS.find((m) => m.id === 'google/gemma-4-31b-it:free');
    assert.ok(gemmaVisionEntry, 'google/gemma-4-31b-it:free should exist in catalog');
    assert.equal(gemmaVisionEntry.tier, 'openrouter');
    assert.equal(gemmaVisionEntry.supportsVision, true);
    assert.equal((OPENROUTER_VISION_MODELS as readonly string[]).includes('google/gemma-4-31b-it:free'), true);

    const apertusEntry = AVAILABLE_MODELS.find((m) => m.id === '@cf/swiss-ai/apertus-v1.5-8b');
    assert.equal(apertusEntry, undefined);

    for (const slug of [
      'z-ai/glm-5.3:free',
      'nvidia/nemotron-3.5-super-vl:free',
      'recursive/flint-v1.1:free',
      'google/gemma-4-31b-it:free',
    ]) {
      assert.ok(AVAILABLE_MODELS.some((m) => m.id === slug), `Missing active OpenRouter slug: ${slug}`);
    }
    assert.equal(AVAILABLE_MODELS.some((m) => m.id === 'meta/muse-ember-1.1:free'), false);
    assert.equal(AVAILABLE_MODELS.some((m) => m.id === 'scaledown/toolcall:free'), false);
    assert.equal(AVAILABLE_MODELS.some((m) => m.id === '~recursive/flint-latest:free'), false);
  });

  it('7. Sarvam gemma4 converts HTTP(S) image_url inputs to base64 data URIs before calling Sarvam API', async () => {
    const origFetch = globalThis.fetch;
    let outboundPayload: { messages?: Array<{ content?: unknown }> } | null = null;
    try {
      globalThis.fetch = (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        outboundPayload = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ content?: unknown }> };
        return new Response(JSON.stringify({ choices: [{ message: { content: 'Cat detected' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      await callSarvamChatCompletion({
        sarvamKey: 'sarvam_test_key_123456',
        model: 'gemma4',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'What is in this image?' },
              { type: 'image_url', image_url: { url: 'https://cdn.example.com/cat.png' } },
            ],
          },
        ],
        imageFetchFn: async () =>
          new Response(Uint8Array.from([137, 80, 78, 71]), {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          }),
      });

      const imgPart = outboundPayload.messages[0].content[1];
      assert.match(imgPart.image_url.url, /^data:image\/png;base64,/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('8. Encrypted vault payload size guard and Chroma persistence telemetry enforce expected invariants', () => {
    assertVaultPayloadSize({ hello: 'world' });
    assert.throws(() => assertVaultPayloadSize({ data: 'x'.repeat(26 * 1024 * 1024) }), /25 MB/i);

    const telemetry = chromaDb.getPersistenceTelemetry();
    assert.ok(
      telemetry.deploymentMode === 'embedded_persistent_client' ||
        telemetry.deploymentMode === 'http_client_configured_unverified' ||
        telemetry.deploymentMode === 'http_client_verified'
    );
  });
});
