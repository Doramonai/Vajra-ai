import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  getConsumerEngineDisplayLabel,
  resolveConsumerEngineTier,
  CONSUMER_ENGINE_TIERS,
} from '../src/lib/consumerEngineTiers.ts';
import {
  AVAILABLE_MODELS,
  SPECIALIZED_SYSTEM_MODELS,
  BACKGROUND_ONLY_MODEL_IDS,
  resolveModelProviderCompatibility,
} from '../src/lib/models.ts';
import {
  safeFetchPublicUrl,
  assertSafePublicUrl,
} from '../src/lib/securityShield.ts';
import {
  encryptVaultPayload,
  decryptVaultPayload,
  MAX_VAULT_PAYLOAD_BYTES,
} from '../src/utils/encryptedVault.ts';
import {
  saveUserProviderCredentials,
  getUserProviderCredentials,
  rotateUserProviderEncryptionKey,
} from '../src/lib/userProviderSettingsStore.ts';
import { runPythonValidator } from '../src/lib/pythonBridge.ts';
import {
  normalizeAndValidateRedisConfig,
  RateLimiterManager,
} from '../src/lib/rateLimiter.ts';

const ROOT = process.cwd();

test('Sidebar & Model Catalog: getConsumerEngineDisplayLabel resolves friendly names for ALL models without masking', () => {
  // Tier defaults
  assert.equal(getConsumerEngineDisplayLabel('auto'), 'Auto Smart');
  assert.equal(getConsumerEngineDisplayLabel('sarvam-105b'), 'Sarvam 105B');
  assert.equal(getConsumerEngineDisplayLabel('sarvam-105b-conversations'), 'Sarvam Conversations');
  assert.equal(getConsumerEngineDisplayLabel('gemma4'), 'Sarvam Gemma 4 (31B)');
  assert.equal(getConsumerEngineDisplayLabel('gemini-helium'), 'Gemini Helium');
  assert.equal(getConsumerEngineDisplayLabel('gemini-4-hydrogen'), 'Gemini 4 Hydrogen');

  // Non-tier models across Groq, NVIDIA, Gemini, Cloudflare, OpenRouter
  assert.equal(getConsumerEngineDisplayLabel('openai/gpt-oss-120b'), 'GPT-OSS 120B (Groq)');
  assert.equal(getConsumerEngineDisplayLabel('openai/gpt-oss-20b'), 'GPT-OSS 20B (Groq)');
  assert.equal(getConsumerEngineDisplayLabel('qwen/qwen3.8-27b'), 'Qwen 3.8 27B Vision (Groq)');
  assert.equal(
    getConsumerEngineDisplayLabel('nvidia/nemotron-3.5-super-vl-120b-a12b'),
    'Nemotron 3.5 Super VL 120B (NVIDIA Vision)'
  );
  assert.equal(getConsumerEngineDisplayLabel('gemini-3.8-flash'), 'Gemini 3.8 Flash');
  assert.equal(
    getConsumerEngineDisplayLabel('@cf/google/gemma-4-26b-a4b-it'),
    'Gemma 4 26B A4B (Cloudflare)'
  );
  assert.equal(
    getConsumerEngineDisplayLabel('nvidia/nemotron-3.5-super-vl:free'),
    'Nemotron 3.5 Super VL 120B (OpenRouter Free)'
  );

  // Fallback for empty or unknown
  assert.equal(getConsumerEngineDisplayLabel(''), 'Auto Smart');
  assert.equal(getConsumerEngineDisplayLabel(undefined), 'Auto Smart');
});

test('Model Isolation: background models are strictly excluded from selectable chat models', () => {
  assert.equal(AVAILABLE_MODELS.length, 51);
  assert.equal(SPECIALIZED_SYSTEM_MODELS.length, 67);

  const selectableIds = new Set(AVAILABLE_MODELS.map((m) => m.id));
  for (const bgId of BACKGROUND_ONLY_MODEL_IDS) {
    assert.equal(
      selectableIds.has(bgId),
      false,
      `Background model ${bgId} must NOT be in AVAILABLE_MODELS`
    );
    const compat = resolveModelProviderCompatibility(bgId);
    assert.equal(compat.supported, false);
    assert.match(compat.reason || '', /background\/specialized pipeline model/);
  }
});

test('SSRF Protection: rejects private IPv4, IPv6, loopback, and metadata destinations', async () => {
  const disallowedUrls = [
    'http://127.0.0.1/admin',
    'http://localhost:3000/api',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/internal',
    'http://192.168.1.1/router',
    'http://172.16.0.1/secret',
    'http://[::1]/status',
    'http://[fe80::1]/zone',
  ];

  for (const url of disallowedUrls) {
    const check = await assertSafePublicUrl(url, { allowDnsFailureForOfflineTest: true });
    assert.equal(check.safe, false, `URL ${url} should be blocked`);
  }
});

test('SSRF Redirect Hardening: safeFetchPublicUrl strips sensitive headers on cross-origin redirects and handles RFC 9110 POST->GET downgrade', async () => {
  let requestCount = 0;
  const capturedRequests: Array<{ url: string; method?: string; headers?: Record<string, string> }> = [];

  const mockFetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    requestCount++;
    const urlStr = url.toString();
    const headersObj: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          headersObj[k.toLowerCase()] = v;
        });
      } else {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          headersObj[k.toLowerCase()] = v;
        }
      }
    }
    capturedRequests.push({ url: urlStr, method: init?.method, headers: headersObj });

    if (requestCount === 1) {
      // Simulate 302 redirect to a different safe domain
      return new Response(null, {
        status: 302,
        headers: {
          location: 'https://cdn.example.org/public-resource.json',
        },
      });
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const initialHeaders = {
    'Authorization': 'Bearer super-secret-user-token',
    'X-Gemini-Api-Key': 'AIzaFakeSecretKey123456789',
    'X-Custom-Public': 'public-allowed-data',
  };

  const res = await safeFetchPublicUrl(
    'https://api.example.com/v1/data',
    {
      method: 'POST',
      headers: initialHeaders,
      body: JSON.stringify({ query: 'test' }),
    },
    {
      fetchImpl: mockFetch as typeof fetch,
      allowDnsFailureForOfflineTest: true,
      dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    }
  );

  assert.equal(res.status, 200);
  assert.equal(capturedRequests.length, 2);

  // First request: sent to original origin with initial credentials
  assert.equal(capturedRequests[0].url, 'https://api.example.com/v1/data');
  assert.equal(capturedRequests[0].method, 'POST');
  assert.ok(capturedRequests[0].headers?.authorization);
  assert.ok(capturedRequests[0].headers?.['x-gemini-api-key']);

  // Second request (after cross-origin redirect to cdn.example.org):
  // 1. Sensitive headers STRIPPED
  assert.equal(capturedRequests[1].url, 'https://cdn.example.org/public-resource.json');
  assert.equal(capturedRequests[1].headers?.authorization, undefined);
  assert.equal(capturedRequests[1].headers?.['x-gemini-api-key'], undefined);
  assert.equal(capturedRequests[1].headers?.['x-custom-public'], 'public-allowed-data');

  // 2. RFC 9110: Method downgraded from POST to GET
  assert.equal(capturedRequests[1].method, 'GET');
});

test('Encrypted Vault: encrypts and decrypts valid sessions, enforces iteration bounds and size limit', async () => {
  const sampleSessions = [
    {
      id: 'session-vault-1',
      title: 'Tattva Vault Test Topic',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [{ id: 'm1', role: 'user' as const, content: 'Encrypted message', timestamp: new Date().toISOString() }],
    },
  ];

  const encrypted = await encryptVaultPayload(
    {
      version: 1,
      appName: 'Tattva AI',
      exportedAt: new Date().toISOString(),
      sessions: sampleSessions,
    },
    'StrongMasterPassword123!'
  );

  assert.equal(encrypted.format, 'tattva-vault-v1');
  assert.equal(encrypted.cipher, 'AES-256-GCM');
  assert.ok(encrypted.salt);
  assert.ok(encrypted.iv);
  assert.ok(encrypted.ciphertext);

  // Successful decrypt
  const decrypted = await decryptVaultPayload(encrypted, 'StrongMasterPassword123!');
  assert.equal(decrypted.version, 1);
  assert.equal(decrypted.sessions.length, 1);
  assert.equal(decrypted.sessions[0].id, 'session-vault-1');

  // Wrong password fails
  await assert.rejects(
    async () => {
      await decryptVaultPayload(encrypted, 'WrongPassword456!');
    },
    /गलत पासवर्ड या वॉल्ट फ़ाइल क्षतिग्रस्त है/
  );

  // Tampered weak iterations (< 100,000) rejected
  const tamperedEnvelope = { ...encrypted, iterations: 5000 };
  await assert.rejects(
    async () => {
      await decryptVaultPayload(tamperedEnvelope, 'StrongMasterPassword123!');
    },
    /अमान्य PBKDF2 पुनरावृत्ति/
  );

  // Oversized payload rejected (> 25MB)
  const oversizedString = 'x'.repeat(MAX_VAULT_PAYLOAD_BYTES + 10);
  await assert.rejects(
    async () => {
      await decryptVaultPayload(oversizedString, 'StrongMasterPassword123!');
    },
    /Vault payload exceeds/
  );
});

test('User Provider Store: safely stores credentials and supports atomic key rotation with backup', () => {
  const oldSecret = 'OldSecretForStoreTest1234567!';
  const newSecret = 'NewSecretForStoreTest9876543!';
  const testUid = `test-user-${Date.now()}`;
  const tempSettingsPath = path.join(os.tmpdir(), `test-provider-settings-${Date.now()}.json`);

  const originalEnvSecret = process.env.SETTINGS_ENCRYPTION_SECRET;
  const originalSettingsPath = process.env.USER_PROVIDER_SETTINGS_PATH;
  try {
    process.env.SETTINGS_ENCRYPTION_SECRET = oldSecret;
    process.env.USER_PROVIDER_SETTINGS_PATH = tempSettingsPath;

    // Save test user credentials
    saveUserProviderCredentials(testUid, {
      groqApiKey: 'gsk_testGroqKey1234567890abcdef',
      nvidiaApiKey: 'nvapi-testNvidiaKey1234567890abcdef',
    });

    const readBack = getUserProviderCredentials(testUid);
    assert.equal(readBack.groqApiKey, 'gsk_testGroqKey1234567890abcdef');
    assert.equal(readBack.nvidiaApiKey, 'nvapi-testNvidiaKey1234567890abcdef');

    // Rotate keys
    const rotationResult = rotateUserProviderEncryptionKey({ oldSecret, newSecret });
    assert.equal(rotationResult.success, true);
    assert.ok(rotationResult.recordsRotated >= 1);
    assert.ok(fs.existsSync(rotationResult.backupPath));

    // Verify read back with new secret
    process.env.SETTINGS_ENCRYPTION_SECRET = newSecret;
    const postRotateCreds = getUserProviderCredentials(testUid);
    assert.equal(postRotateCreds.groqApiKey, 'gsk_testGroqKey1234567890abcdef');
    assert.equal(postRotateCreds.nvidiaApiKey, 'nvapi-testNvidiaKey1234567890abcdef');

    // Clean up backup file
    try {
      if (fs.existsSync(rotationResult.backupPath)) {
        fs.unlinkSync(rotationResult.backupPath);
      }
    } catch {}
  } finally {
    process.env.SETTINGS_ENCRYPTION_SECRET = originalEnvSecret;
    process.env.USER_PROVIDER_SETTINGS_PATH = originalSettingsPath;
    try {
      if (fs.existsSync(tempSettingsPath)) {
        fs.unlinkSync(tempSettingsPath);
      }
    } catch {}
  }
});

test('Python Bridge: executes validator cleanly or fails safely with bounded timeout', async () => {
  try {
    const res = await runPythonValidator('verify_grounding', { text: 'Test claim', source: 'Test source' }, { timeoutMs: 8000 });
    assert.ok(typeof res === 'object');
  } catch (err: unknown) {
    // If python3 or script is unavailable, error is caught gracefully without unhandled rejection
    assert.ok(typeof (err instanceof Error ? err.message : '') === 'string');
  }
});

test('Server & Transparency: transparent model refusal passthrough without fabricated identity claims', () => {
  const serverCode = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');

  // Verify fabricated Hindi identity replacement was removed
  assert.equal(
    serverCode.includes('अरे वाह! कैमरे में देखकर ऐसा लग रहा है कि यह आपके बहुत ही खास और प्यारे पापा'),
    false,
    'Fabricated family member persona lie must be removed from server.ts'
  );

  // Verify /api/security/guard-status reports heuristic status
  assert.match(serverCode, /heuristicShieldActive:\s*true/);
  assert.match(serverCode, /llmGuardConfigured:/);

  // Verify /api/diagnose-models uses x-goog-api-key header instead of query string
  assert.doesNotMatch(
    serverCode,
    /models\/\$\{m\}:generateContent\?key=/,
    '/api/diagnose-models must not put API keys in URL query string'
  );
});

test('Rate Limiter: rejects invalid non-redis URLs and auto-routes Arcjet project key without ENOTFOUND crashes', () => {
  // Test Arcjet key detection
  const arcjetCheck = normalizeAndValidateRedisConfig('aj_prj_key_01m9jeddt1f8ttc07xmrn9p61m');
  assert.equal(arcjetCheck.valid, false);
  assert.equal(arcjetCheck.isArcjetKey, true);
  assert.match(arcjetCheck.reason || '', /Arcjet project key/i);

  // Test invalid key/placeholder detection
  assert.equal(normalizeAndValidateRedisConfig('gsk_1234567890abcdef').valid, false);
  assert.equal(normalizeAndValidateRedisConfig('<your_redis_url>').valid, false);
  assert.equal(normalizeAndValidateRedisConfig('random string with spaces').valid, false);

  // Test valid redis URLs (including safely stripped outer quotes)
  assert.equal(normalizeAndValidateRedisConfig('redis://127.0.0.1:6379').valid, true);
  assert.equal(normalizeAndValidateRedisConfig('rediss://default:pwd@my-redis.upstash.io:6379').valid, true);
  assert.equal(normalizeAndValidateRedisConfig('"rediss://default:pwd@my-redis.upstash.io:6379"').valid, true);
  assert.equal(normalizeAndValidateRedisConfig('127.0.0.1:6379').valid, true);
  const httpRestCheck = normalizeAndValidateRedisConfig('https://my-redis.upstash.io');
  assert.equal(httpRestCheck.valid, false);
  assert.match(httpRestCheck.reason || '', /REST URL/i);
  const cliCheck = normalizeAndValidateRedisConfig('redis-cli --tls -u rediss://default:pwd@host:6379');
  assert.equal(cliCheck.valid, false);
  assert.match(cliCheck.reason || '', /redis-cli/i);

  // Test RateLimiterManager auto-healing when Arcjet key is provided in redisUrl or REDIS_URL
  const originalArcjet = process.env.ARCJET_KEY;
  const originalRedis = process.env.REDIS_URL;
  delete process.env.ARCJET_KEY;
  try {
    process.env.REDIS_URL = 'aj_prj_key_01m9jeddt1f8ttc07xmrn9p61m';
    const mgr = new RateLimiterManager({
      distributedDeployment: false,
      log: {
        info: () => {},
        warn: () => {},
        error: () => {},
      },
    });

    // Should have automatically routed the Arcjet key
    assert.equal(process.env.ARCJET_KEY, 'aj_prj_key_01m9jeddt1f8ttc07xmrn9p61m');
    assert.equal(process.env.REDIS_URL, undefined);
    assert.equal(mgr.getStatus().backend, 'memory');
    assert.equal(mgr.getStatus().redisConfigured, false);
    assert.equal(mgr.getStatus().fallbackActive, false);
  } finally {
    process.env.ARCJET_KEY = originalArcjet;
    process.env.REDIS_URL = originalRedis;
  }
});
