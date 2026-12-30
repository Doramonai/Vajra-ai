import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { app, resetRateLimitsForTests } from '../server.ts';
import {
  AVAILABLE_MODELS,
  BACKGROUND_ONLY_MODEL_IDS,
  resolveModelProviderCompatibility,
} from '../src/lib/models.ts';
import {
  callSarvamChatCompletion,
  fetchSarvamServedModels,
  getSarvamModelMetadata,
  SARVAM_NATIVE_CHAT_MODELS,
  SARVAM_HOSTED_OPEN_WEIGHT_MODELS,
} from '../src/lib/sarvamGateway.ts';
import {
  resolveSelectableModelStatus,
  summarizeSelectorStatuses,
  type ModelSelectorStatusContext,
} from '../src/lib/modelSelectorStatus.ts';
import { resetGovernorForTests } from '../src/lib/upstreamGovernor.ts';

type RecordedCall = {
  provider: 'gemini' | 'groq' | 'nvidia' | 'cloudflare' | 'openrouter' | 'sarvam';
  model: string;
  url: string;
};

const HINDI_PROMPT = 'भारत के अंतरिक्ष कार्यक्रम के बारे में दो पंक्तियों में बताएं।';
const ENGLISH_PROMPT = 'Explain Newton second law in two short sentences.';

const TEST_HEADERS_ALL_KEYS: Record<string, string> = {
  'x-gemini-api-key': 'AIzaSyTestGeminiKeyForRouting1234567890',
  'x-groq-api-key': 'gsk_test_groq_key_for_routing_1234567890',
  'x-nvidia-api-key': 'nvapi-test-nvidia-key-for-routing-1234567890',
  'x-cloudflare-account-id': 'cfacct1234567890abcdef',
  'x-cloudflare-api-token': 'cftoken_test_cloudflare_1234567890',
  'x-openrouter-api-key': 'sk-or-v1-test-openrouter-key-1234567890',
  'x-sarvam-api-key': 'sk_test_sarvam_key_for_routing_1234567890',
};

const ENV_KEYS = [
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'NVIDIA_API_KEY',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'OPENROUTER_API_KEY',
  'SARVAM_API_KEY',
] as const;

let httpServer: http.Server;
let baseUrl = '';
const originalFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

let recordedCalls: RecordedCall[] = [];
let failingProviders = new Set<RecordedCall['provider']>();
let sarvamModelsMockPayload: Record<string, unknown> | null = null;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function classifyProviderRequest(url: string, init?: RequestInit): {
  provider: RecordedCall['provider'] | 'background-guard' | 'sarvam-models' | 'other';
  model: string;
} {
  let parsedBody: Record<string, unknown> = {};
  if (typeof init?.body === 'string') {
    try {
      parsedBody = JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      parsedBody = {};
    }
  }
  const model = String(parsedBody?.model || '');
  const firstMsgContent = Array.isArray(parsedBody?.messages)
    ? String((parsedBody.messages[0] as { content?: unknown } | undefined)?.content || '')
    : '';
  const gemFirstText = Array.isArray(parsedBody?.contents)
    ? String((parsedBody.contents[0] as { parts?: Array<{ text?: unknown }> } | undefined)?.parts?.[0]?.text || '')
    : '';
  const gemSysText = Array.isArray((parsedBody?.systemInstruction as { parts?: Array<{ text?: unknown }> } | undefined)?.parts)
    ? String((parsedBody.systemInstruction as { parts: Array<{ text?: unknown }> }).parts[0]?.text || '')
    : '';
  const isBackgroundHelperPrompt =
    firstMsgContent.startsWith('You are an ultra-fast semantic router') ||
    firstMsgContent.startsWith('Analyze this user query for real-time news') ||
    gemFirstText.startsWith('Analyze this user query for real-time news') ||
    gemSysText.startsWith('You are an ultra-fast semantic router');

  if (url.startsWith('https://generativelanguage.googleapis.com/')) {
    if (url.includes('/decisions') || model.includes('decision')) {
      return { provider: 'background-guard', model: 'gemini-decision-2' };
    }
    const match = url.match(/\/models\/([^:?/]+)/);
    const resolvedGemModel = match?.[1] || model || 'gemini-unknown';
    if (resolvedGemModel === 'gemini-3.5-flash-lite' && isBackgroundHelperPrompt) {
      return { provider: 'background-guard', model: resolvedGemModel };
    }
    return { provider: 'gemini', model: resolvedGemModel };
  }
  if (url.startsWith('https://api.groq.com/')) {
    if (model.includes('prompt-guard') || model.includes('safeguard') || isBackgroundHelperPrompt) {
      return { provider: 'background-guard', model };
    }
    return { provider: 'groq', model };
  }
  if (url.startsWith('https://integrate.api.nvidia.com/')) {
    if (model.includes('decision') || isBackgroundHelperPrompt) {
      return { provider: 'background-guard', model };
    }
    return { provider: 'nvidia', model };
  }
  if (url.startsWith('https://api.cloudflare.com/')) {
    const match = url.match(/\/ai\/run\/(.+)$/);
    return { provider: 'cloudflare', model: match?.[1] || model || 'cf-unknown' };
  }
  if (url.startsWith('https://openrouter.ai/')) {
    return { provider: 'openrouter', model };
  }
  if (url === 'https://api.sarvam.ai/v2/models') {
    return { provider: 'sarvam-models', model: 'sarvam-models-catalog' };
  }
  if (url.startsWith('https://api.sarvam.ai/')) {
    return { provider: 'sarvam', model };
  }
  return { provider: 'other', model };
}

function installFetchMock() {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    // Allow local test HTTP calls through to our Express test server
    if (baseUrl && url.startsWith(baseUrl)) {
      return originalFetch(input, init);
    }

    const classified = classifyProviderRequest(url, init);

    if (classified.provider === 'background-guard') {
      if (classified.model.includes('decision')) {
        return jsonResponse({
          answers: {
            route: { choice: 'OFFLINE_LLM', confidence: 0.99 },
            needsFresh24h: { noul: 0.05 },
          },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  route: 'OFFLINE_LLM',
                  needsFresh24h: false,
                }),
              },
            },
          ],
        });
      }
      return jsonResponse({
        choices: [{ message: { content: 'safe' } }],
      });
    }

    if (classified.provider === 'sarvam-models') {
      return jsonResponse(
        sarvamModelsMockPayload || {
          data: [
            { id: 'sarvam-105b', owned_by: 'sarvam' },
            { id: 'sarvam-105b-conversations', owned_by: 'sarvam' },
            { id: 'gemma4', owned_by: 'google' },
            { id: 'glm5.3', owned_by: 'zai-org' },
            { id: 'glm5.3-flash', owned_by: 'zai-org' },
            { id: 'deepseekv4.1-flash-1017', owned_by: 'deepseek-ai' },
          ],
        }
      );
    }

    if (classified.provider === 'other') {
      return jsonResponse({ error: `Unexpected external call in test: ${url}` }, 500);
    }

    recordedCalls.push({
      provider: classified.provider,
      model: classified.model,
      url,
    });

    if (failingProviders.has(classified.provider)) {
      return jsonResponse(
        { error: { message: `Simulated ${classified.provider} outage` } },
        503
      );
    }

    if (classified.provider === 'gemini') {
      return jsonResponse({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: `Mock response from gemini (${classified.model})` }],
            },
            finishReason: 'STOP',
          },
        ],
      });
    }

    if (classified.provider === 'cloudflare') {
      return jsonResponse({
        success: true,
        result: {
          response: `Mock response from cloudflare (${classified.model})`,
        },
      });
    }

    return jsonResponse({
      choices: [
        {
          message: {
            content: `Mock response from ${classified.provider} (${classified.model})`,
          },
        },
      ],
    });
  }) as typeof fetch;
}

async function postChat(
  body: Record<string, any>,
  headers: Record<string, string> = TEST_HEADERS_ALL_KEYS
) {
  const res = await originalFetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify({
      stream: false,
      preferredLanguage: 'auto',
      ...body,
    }),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

describe('OmniAgent Model Routing Priority, Compatibility & Selector Status Regression Suite', () => {
  before(async () => {
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }

    installFetchMock();

    httpServer = http.createServer(app);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    if (httpServer) {
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  beforeEach(() => {
    recordedCalls = [];
    failingProviders = new Set();
    sarvamModelsMockPayload = null;
    resetRateLimitsForTests();
    resetGovernorForTests();
  });

  it('1. Hindi prompt + explicit Gemini selection -> Gemini is called FIRST and metadata reflects Gemini', async () => {
    const { status, json } = await postChat({
      prompt: HINDI_PROMPT,
      primaryModel: 'gemini-4-hydrogen',
    });

    assert.equal(status, 200);
    assert.ok(recordedCalls.length >= 1, 'Expected at least one provider call');
    assert.equal(recordedCalls[0].provider, 'gemini');
    assert.equal(recordedCalls[0].model, 'gemini-4-hydrogen');
    assert.equal(json.provider, 'Google Gemini');
    assert.equal(json.model, 'gemini-4-hydrogen');
    assert.equal(json.modelId, 'gemini-4-hydrogen');
    assert.equal(json.isFallback, false);
  });

  it('2. Hindi prompt + explicit Groq selection -> Groq is called FIRST and metadata reflects Groq', async () => {
    const { status, json } = await postChat({
      prompt: HINDI_PROMPT,
      primaryModel: 'openai/gpt-oss-120b',
    });

    assert.equal(status, 200);
    assert.ok(recordedCalls.length >= 1);
    assert.equal(recordedCalls[0].provider, 'groq');
    assert.equal(recordedCalls[0].model, 'openai/gpt-oss-120b');
    assert.equal(json.provider, 'Groq');
    assert.equal(json.model, 'openai/gpt-oss-120b');
    assert.equal(json.modelId, 'openai/gpt-oss-120b');
    assert.equal(json.isFallback, false);
  });

  it('3. Hindi prompt + explicit NVIDIA selection -> NVIDIA is called FIRST and metadata reflects NVIDIA NIM', async () => {
    const { status, json } = await postChat({
      prompt: HINDI_PROMPT,
      primaryModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    });

    assert.equal(status, 200);
    assert.ok(recordedCalls.length >= 1);
    assert.equal(recordedCalls[0].provider, 'nvidia');
    assert.equal(recordedCalls[0].model, 'nvidia/nemotron-3.5-lightning-30b-a3b');
    assert.equal(json.provider, 'NVIDIA NIM');
    assert.equal(json.model, 'nvidia/nemotron-3.5-lightning-30b-a3b');
    assert.equal(json.modelId, 'nvidia/nemotron-3.5-lightning-30b-a3b');
    assert.equal(json.isFallback, false);
  });

  it('4. Hindi prompt + explicit Cloudflare selection -> Cloudflare is called FIRST and metadata reflects Cloudflare Workers AI', async () => {
    const { status, json } = await postChat({
      prompt: HINDI_PROMPT,
      primaryModel: '@cf/google/gemma-4-26b-a4b-it',
    });

    assert.equal(status, 200);
    assert.ok(recordedCalls.length >= 1);
    assert.equal(recordedCalls[0].provider, 'cloudflare');
    assert.equal(recordedCalls[0].model, '@cf/google/gemma-4-26b-a4b-it');
    assert.equal(json.provider, 'Cloudflare Workers AI');
    assert.equal(json.model, '@cf/google/gemma-4-26b-a4b-it');
    assert.equal(json.modelId, '@cf/google/gemma-4-26b-a4b-it');
    assert.equal(json.isFallback, false);
  });

  it('5. Hindi prompt + explicit OpenRouter selection -> OpenRouter is called FIRST and metadata reflects OpenRouter', async () => {
    const { status, json } = await postChat({
      prompt: HINDI_PROMPT,
      primaryModel: 'openrouter/free',
    });

    assert.equal(status, 200);
    assert.ok(recordedCalls.length >= 1);
    assert.equal(recordedCalls[0].provider, 'openrouter');
    assert.equal(recordedCalls[0].model, 'openrouter/free');
    assert.equal(json.provider, 'OpenRouter');
    assert.equal(json.model, 'openrouter/free');
    assert.equal(json.modelId, 'openrouter/free');
    assert.equal(json.isFallback, false);
  });

  it('5b. English prompt + explicit Sarvam selection -> Sarvam is called FIRST', async () => {
    const { status, json } = await postChat({
      prompt: ENGLISH_PROMPT,
      primaryModel: 'sarvam-105b',
    });

    assert.equal(status, 200);
    assert.ok(recordedCalls.length >= 1);
    assert.equal(recordedCalls[0].provider, 'sarvam');
    assert.equal(recordedCalls[0].model, 'sarvam-105b');
    assert.equal(json.provider, 'Sarvam');
    assert.equal(json.model, 'sarvam-105b');
    assert.equal(json.isFallback, false);
  });

  it('6. Hindi prompt + Auto mode + valid Sarvam credentials -> Groq is called FIRST and Sarvam is strictly LAST fallback', async () => {
    const { status, json } = await postChat({
      prompt: HINDI_PROMPT,
      primaryModel: 'auto',
    });

    assert.equal(status, 200);
    assert.ok(recordedCalls.length >= 1);
    assert.equal(recordedCalls[0].provider, 'groq');
    assert.equal(recordedCalls[0].model, 'openai/gpt-oss-120b');
    assert.equal(json.provider, 'Groq');
    assert.equal(json.model, 'openai/gpt-oss-120b');
    assert.equal(json.isFallback, false);
  });

  it('7. When prior providers fail in Auto mode -> Sarvam runs as final 6th fallback', async () => {
    failingProviders.add('groq');
    failingProviders.add('nvidia');
    failingProviders.add('gemini');
    failingProviders.add('cloudflare');
    failingProviders.add('openrouter');

    const { status, json } = await postChat({
      prompt: HINDI_PROMPT,
      primaryModel: 'auto',
    });

    assert.equal(status, 200);
    const providerSequence = recordedCalls.map((c) => c.provider);
    const firstGroqIdx = providerSequence.indexOf('groq');
    const firstSarvamIdx = providerSequence.indexOf('sarvam');
    assert.notEqual(firstGroqIdx, -1, 'Groq should be attempted first');
    assert.notEqual(firstSarvamIdx, -1, 'Sarvam should be called as final fallback');
    assert.ok(firstGroqIdx < firstSarvamIdx, 'Groq must be called before Sarvam fallback');
    assert.equal(json.provider, 'Sarvam');
    assert.equal(json.model, 'sarvam-105b');
    assert.equal(json.isFallback, true);
    assert.ok(json.fallbackFrom);
  });

  it('7b. Explicit Gemini failure -> falls back to next configured provider cleanly with fallback metadata', async () => {
    failingProviders.add('gemini');

    const { status, json } = await postChat({
      prompt: HINDI_PROMPT,
      primaryModel: 'gemini-4-hydrogen',
    });

    assert.equal(status, 200);
    assert.equal(recordedCalls[0].provider, 'gemini');
    assert.equal(recordedCalls[0].model, 'gemini-4-hydrogen');
    const firstNvidiaIdx = recordedCalls.findIndex((c) => c.provider === 'nvidia');
    assert.ok(firstNvidiaIdx > 0, 'Expected fallback to NVIDIA after Gemini fails');
    assert.equal(json.provider, 'NVIDIA NIM');
    assert.equal(json.isFallback, true);
  });

  it('8. Missing Sarvam key -> Sarvam is completely skipped and next configured provider runs', async () => {
    const headersWithoutSarvam = { ...TEST_HEADERS_ALL_KEYS };
    delete headersWithoutSarvam['x-sarvam-api-key'];

    const { status, json } = await postChat(
      {
        prompt: HINDI_PROMPT,
        primaryModel: 'auto',
      },
      headersWithoutSarvam
    );

    assert.equal(status, 200);
    assert.equal(
      recordedCalls.some((c) => c.provider === 'sarvam'),
      false,
      'Sarvam must NOT be called when Sarvam key is missing'
    );
    assert.equal(recordedCalls[0].provider, 'groq');
    assert.equal(json.provider, 'Groq');
    assert.equal(json.model, 'openai/gpt-oss-120b');
  });

  it('9. Response metadata accurately identifies selected provider & model across providers', async () => {
    const { status, json } = await postChat({
      prompt: HINDI_PROMPT,
      primaryModel: 'qwen/qwen3.8-27b',
    });

    assert.equal(status, 200);
    assert.equal(recordedCalls[0].provider, 'groq');
    assert.equal(recordedCalls[0].model, 'qwen/qwen3.8-27b');
    assert.equal(json.provider, 'Groq');
    assert.equal(json.model, 'qwen/qwen3.8-27b');
    assert.equal(json.modelId, 'qwen/qwen3.8-27b');
    assert.ok(typeof json.friendlyName === 'string' && json.friendlyName.length > 0);
    assert.equal(json.isFallback, false);
  });

  it('10. Unsupported or background-only model ID is rejected cleanly and NEVER routed silently to Sarvam', async () => {
    for (const invalidModel of ['nonexistent/fake-model-999', 'whisper-large-v3', '@cf/black-forest-labs/flux-1-schnell']) {
      recordedCalls = [];
      const { status, json } = await postChat({
        prompt: HINDI_PROMPT,
        primaryModel: invalidModel,
      });

      assert.equal(status, 400, `Expected HTTP 400 for unsupported model ${invalidModel}`);
      assert.equal(recordedCalls.length, 0, `Unsupported model ${invalidModel} must not call any chat provider`);
      assert.ok(json?.error);
    }
  });

  it('11. Compatibility check maps every AVAILABLE_MODELS entry to its valid provider & rejects text-only Sarvam native vision calls', async () => {
    for (const model of AVAILABLE_MODELS) {
      const compat = resolveModelProviderCompatibility(model.id);
      assert.equal(compat.supported, true, `Expected ${model.id} to be supported`);
      assert.equal(compat.provider, model.tier);
      assert.ok(compat.endpoint);
    }

    for (const bgId of BACKGROUND_ONLY_MODEL_IDS) {
      const compat = resolveModelProviderCompatibility(bgId);
      assert.equal(compat.supported, false);
    }

    // Sarvam native vs hosted open-weight distinction
    for (const nativeId of SARVAM_NATIVE_CHAT_MODELS) {
      const meta = getSarvamModelMetadata(nativeId);
      assert.equal(meta.origin, 'sarvam-native');
      assert.equal(meta.supportsVision, false);
    }
    for (const hostedId of SARVAM_HOSTED_OPEN_WEIGHT_MODELS) {
      const meta = getSarvamModelMetadata(hostedId);
      assert.equal(meta.origin, 'hosted-open-weight');
      assert.equal(meta.supportsVision, hostedId === 'gemma4');
    }

    // Text-only sarvam-105b rejects image payload before network call
    await assert.rejects(
      () =>
        callSarvamChatCompletion({
          sarvamKey: 'sk_test_sarvam_key_12345',
          model: 'sarvam-105b',
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Describe image' },
                { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
              ],
            },
          ],
        }),
      /text-only/i
    );

    // Served-model endpoint classifies native vs hosted open-weight from Sarvam /v2/models
    const served = await fetchSarvamServedModels('sk_test_sarvam_key_12345');
    assert.equal(served.ok, true);
    assert.deepEqual(served.nativeModels, ['sarvam-105b', 'sarvam-105b-conversations']);
    assert.ok(served.hostedOpenWeightModels.includes('gemma4'));
    assert.ok(served.hostedOpenWeightModels.includes('glm5.3-flash'));

    // HTTP /api/sarvam/models route also surfaces the classified served list
    const res = await originalFetch(`${baseUrl}/api/sarvam/models`, {
      headers: { 'x-sarvam-api-key': 'sk_test_sarvam_key_12345' },
    });
    const catalogJson = (await res.json()) as { ok?: boolean; nativeModels?: string[]; hostedOpenWeightModels?: string[] };
    assert.equal(res.status, 200);
    assert.equal(catalogJson.ok, true);
    assert.deepEqual(catalogJson.nativeModels, ['sarvam-105b', 'sarvam-105b-conversations']);
    assert.ok(catalogJson.hostedOpenWeightModels?.includes('gemma4'));
  });

  it('12. Model Selector status distinguishes Listed, Credentials Configured, Health Verified, and Temporarily Unavailable without hiding unconfigured models', () => {
    const geminiModel = AVAILABLE_MODELS.find((m) => m.id === 'gemini-4-hydrogen')!;
    const sarvamModel = AVAILABLE_MODELS.find((m) => m.id === 'sarvam-105b')!;
    const groqModel = AVAILABLE_MODELS.find((m) => m.id === 'openai/gpt-oss-120b')!;
    const autoModel = AVAILABLE_MODELS.find((m) => m.id === 'auto')!;

    const ctx: ModelSelectorStatusContext = {
      providers: {
        gemini: { configured: true, pingStatus: 'idle' }, // Key configured, NOT yet health-verified
        groq: { configured: true, pingStatus: 'valid', latencyMs: 142 }, // Real ping succeeded
        nvidia: { configured: false, pingStatus: 'idle' }, // Missing credentials
        cloudflare: { configured: true, pingStatus: 'quota_exceeded' }, // Failed health check
        openrouter: { configured: false, pingStatus: 'idle' },
        sarvam: { configured: false, pingStatus: 'idle' },
      },
    };

    const geminiStatus = resolveSelectableModelStatus(geminiModel, ctx);
    assert.equal(geminiStatus.kind, 'configured');
    assert.equal(geminiStatus.healthVerified, false);
    assert.equal(geminiStatus.badgeLabel, 'Server Key Set');
    assert.ok(!/active|live/i.test(geminiStatus.badgeLabel), 'Must never claim Live/Active without health check');

    const groqStatus = resolveSelectableModelStatus(groqModel, ctx);
    assert.equal(groqStatus.kind, 'verified');
    assert.equal(groqStatus.healthVerified, true);
    assert.match(groqStatus.badgeLabel, /Health Verified/);

    const sarvamStatus = resolveSelectableModelStatus(sarvamModel, ctx);
    assert.equal(sarvamStatus.kind, 'unavailable');
    assert.equal(sarvamStatus.credentialsConfigured, false);
    assert.equal(sarvamStatus.badgeLabel, 'Not Configured');

    const cfModel = AVAILABLE_MODELS.find((m) => m.id === '@cf/google/gemma-4-26b-a4b-it')!;
    const cfStatus = resolveSelectableModelStatus(cfModel, ctx);
    assert.equal(cfStatus.kind, 'unavailable');
    assert.equal(cfStatus.badgeLabel, 'Temporarily Unavailable');

    const autoStatus = resolveSelectableModelStatus(autoModel, ctx);
    assert.equal(autoStatus.kind, 'verified');

    const summary = summarizeSelectorStatuses(AVAILABLE_MODELS, ctx);
    assert.equal(summary.listed, AVAILABLE_MODELS.length);
    assert.equal(summary.verified + summary.configured + summary.unavailable, AVAILABLE_MODELS.length);
    assert.ok(summary.unavailable > 0);
    assert.ok(summary.configured > 0);
    assert.ok(summary.verified > 0);
  });
});
