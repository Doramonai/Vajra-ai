/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Master Code Audit & Reliability Regression Suite (Phases 2–9)
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import {
  app,
  resetRateLimitsForTests,
  calculateCooldown,
  buildGeminiThinkingConfig,
  resolveGeminiApiKey,
  resolveOpenRouterApiKey,
  resolveGroqApiKey,
  resolveRequestScopedCredentialsAsync,
} from '../server.ts';
import { resolveNvidiaApiKey } from '../src/lib/nvidiaGateway.ts';
import { resolveSarvamApiKey } from '../src/lib/sarvamGateway.ts';
import {
  resolveCloudflareCredentials,
  extractCloudflareTextFromJson,
} from '../src/lib/cloudflareGateway.ts';
import {
  setFirebaseTokenVerifierForTests,
  setAdminDbForTests,
} from '../src/lib/firebase-admin.ts';
import {
  FirestoreProviderSettingsRepository,
  getProviderSettingsRecord,
  saveProviderSettingsRecord,
  deleteProviderSettingsRecord,
  getUserProviderCredentialsAsync,
  saveUserProviderCredentialsAsync,
  setProviderSettingsRepository,
  getProviderSettingsRepository,
  type EncryptedRecordEnvelope,
} from '../src/lib/userProviderSettingsStore.ts';
import {
  MAX_VAULT_PAYLOAD_BYTES,
  assertVaultSize,
  encryptVaultPayload,
  decryptVaultPayload,
  type VaultPayload,
} from '../src/utils/encryptedVault.ts';
import { ChromaClient } from '../src/db/chromaVectorStore.ts';
import { RateLimiterManager } from '../src/lib/rateLimiter.ts';
import { SSEParser } from '../src/lib/sseParser.ts';
import {
  validateModelText,
  classifyModelError,
} from '../src/lib/modelResponseValidator.ts';

function createMockFirestoreDb() {
  const store = new Map<string, Record<string, any>>();

  const makeDocRef = (colName: string, docId: string) => {
    const docKey = `${colName}/${docId}`;
    return {
      id: docId,
      path: docKey,
      async get() {
        const data = store.get(docKey);
        return {
          exists: data !== undefined,
          data: () => (data ? { ...data } : undefined),
        };
      },
      async set(payload: Record<string, any>, options?: { merge?: boolean }) {
        if (options?.merge && store.has(docKey)) {
          store.set(docKey, { ...store.get(docKey), ...payload });
        } else {
          store.set(docKey, { ...payload });
        }
      },
      async delete() {
        store.delete(docKey);
      },
    };
  };

  return {
    _store: store,
    collection(colName: string) {
      return {
        doc(docId: string) {
          return makeDocRef(colName, docId);
        },
      };
    },
    async runTransaction<T>(fn: (tx: { get: (docRef: unknown) => Promise<unknown>; set: (docRef: unknown, payload: Record<string, unknown>, options?: { merge?: boolean }) => unknown }) => Promise<T>): Promise<T> {
      const tx = {
        async get(docRef: { get: () => Promise<unknown> }) {
          return await docRef.get();
        },
        set(docRef: { set: (p: Record<string, unknown>, o?: { merge?: boolean }) => unknown }, payload: Record<string, unknown>, options?: { merge?: boolean }) {
          return docRef.set(payload, options);
        },
      };
      return await fn(tx);
    },
  };
}

describe('OmniAgent Master Code Audit & Reliability Suite (Phases 2–9)', () => {
  let httpServer: http.Server;
  let baseUrl = '';
  let tempDir = '';
  let origSettingsPath: string | undefined;

  const TOKENS = {
    userA: 'master-audit-token-user-a-111111',
    userB: 'master-audit-token-user-b-222222',
    invalid: 'master-audit-token-invalid-000000',
  };

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-master-audit-'));
    origSettingsPath = process.env.USER_PROVIDER_SETTINGS_PATH;
    process.env.USER_PROVIDER_SETTINGS_PATH = path.join(tempDir, '.settings.json');

    setFirebaseTokenVerifierForTests(async (token: string) => {
      if (token === TOKENS.userA) {
        return {
          uid: 'user-A',
          email: 'usera@gmail.com',
          emailVerified: true,
          claims: {},
        };
      }
      if (token === TOKENS.userB) {
        return {
          uid: 'user-B',
          email: 'userb@gmail.com',
          emailVerified: true,
          claims: {},
        };
      }
      const err = new Error('Invalid Firebase ID token') as Error & { code?: string };
      err.code = 'auth/invalid-id-token';
      throw err;
    });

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
    setProviderSettingsRepository(null);
    setAdminDbForTests(null);
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
    if (origSettingsPath === undefined) {
      delete process.env.USER_PROVIDER_SETTINGS_PATH;
    } else {
      process.env.USER_PROVIDER_SETTINGS_PATH = origSettingsPath;
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  });

  // =========================================================================
  // PHASE 2: Account Isolation, Firestore Repository & Empty Key Fallback
  // =========================================================================
  describe('Phase 2 — Account Isolation & Empty/Placeholder Key Fallback', () => {
    it('isolates encrypted records by Firebase UID via Firestore repository', async () => {
      const mockDb = createMockFirestoreDb();
      setAdminDbForTests(mockDb);
      setProviderSettingsRepository(new FirestoreProviderSettingsRepository(() => mockDb));

      const encryptedRecordA: EncryptedRecordEnvelope = {
        alg: 'aes-256-gcm',
        iv: 'aXYtQQ==',
        tag: 'dGFnLUE=',
        ciphertext: 'Y2lwaGVyLUE=',
        updatedAt: '2026-12-12T00:00:00.000Z',
      };
      const encryptedRecordB: EncryptedRecordEnvelope = {
        alg: 'aes-256-gcm',
        iv: 'aXYtQg==',
        tag: 'dGFnLUI=',
        ciphertext: 'Y2lwaGVyLUI=',
        updatedAt: '2026-12-12T00:00:01.000Z',
      };

      try {
        // Test 1: user A cannot read user B
        await saveProviderSettingsRecord('user-A', encryptedRecordA);
        const resultB = await getProviderSettingsRecord('user-B');
        assert.equal(resultB, null);

        // Test 2: user A and user B remain completely isolated
        await saveProviderSettingsRecord('user-B', encryptedRecordB);
        assert.deepEqual(await getProviderSettingsRecord('user-A'), encryptedRecordA);
        assert.deepEqual(await getProviderSettingsRecord('user-B'), encryptedRecordB);

        // Delete A does not affect B
        await deleteProviderSettingsRecord('user-A');
        assert.equal(await getProviderSettingsRecord('user-A'), null);
        assert.deepEqual(await getProviderSettingsRecord('user-B'), encryptedRecordB);
      } finally {
        setProviderSettingsRepository(null);
        setAdminDbForTests(null);
      }
    });

    it('serializes concurrent per-UID writes without overwriting sibling credentials', async () => {
      const mockDb = createMockFirestoreDb();
      setAdminDbForTests(mockDb);
      setProviderSettingsRepository(new FirestoreProviderSettingsRepository(() => mockDb));

      try {
        await Promise.all([
          saveUserProviderCredentialsAsync('user-concurrent-1', {
            geminiApiKey: 'AIzaSyConcurrentGemini11111111111',
          }),
          saveUserProviderCredentialsAsync('user-concurrent-1', {
            groqApiKey: 'gsk_concurrentGroq2222222222222222',
          }),
          saveUserProviderCredentialsAsync('user-concurrent-1', {
            nvidiaApiKey: 'nvapi-concurrentNvidia33333333333',
          }),
        ]);

        const stored = await getUserProviderCredentialsAsync('user-concurrent-1');
        assert.equal(stored.geminiApiKey, 'AIzaSyConcurrentGemini11111111111');
        assert.equal(stored.groqApiKey, 'gsk_concurrentGroq2222222222222222');
        assert.equal(stored.nvidiaApiKey, 'nvapi-concurrentNvidia33333333333');
      } finally {
        setProviderSettingsRepository(null);
        setAdminDbForTests(null);
      }
    });

    it('never falls back silently to local file storage in production when Firestore is unavailable', () => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevVercel = process.env.VERCEL;
      const prevSettingsPath = process.env.USER_PROVIDER_SETTINGS_PATH;
      setProviderSettingsRepository(null);
      setAdminDbForTests(null);

      try {
        process.env.NODE_ENV = 'production';
        process.env.VERCEL = '1';
        delete process.env.USER_PROVIDER_SETTINGS_PATH;

        assert.throws(
          () => getProviderSettingsRepository(),
          /Firestore database is required for user provider settings in production/i
        );
      } finally {
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
        if (prevVercel === undefined) delete process.env.VERCEL;
        else process.env.VERCEL = prevVercel;
        if (prevSettingsPath === undefined) delete process.env.USER_PROVIDER_SETTINGS_PATH;
        else process.env.USER_PROVIDER_SETTINGS_PATH = prevSettingsPath;
      }
    });

    it('isolates HTTP /api/user/provider-settings between two authenticated Gmail users and falls back empty headers cleanly', async () => {
      resetRateLimitsForTests();
      const mockDb = createMockFirestoreDb();
      setAdminDbForTests(mockDb);
      setProviderSettingsRepository(new FirestoreProviderSettingsRepository(() => mockDb));

      const prevEnv = {
        GEMINI_API_KEY: process.env.GEMINI_API_KEY,
        GROQ_API_KEY: process.env.GROQ_API_KEY,
        OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
      };
      process.env.GEMINI_API_KEY = 'AIzaSyServerFallbackGeminiKey00001';
      process.env.GROQ_API_KEY = 'gsk_ServerFallbackGroqKey000000002';
      process.env.OPENROUTER_API_KEY = 'sk-or-v1-ServerFallbackORKey00003';

      try {
        // User A saves custom Gemini & Groq keys
        const putA = await fetch(`${baseUrl}/api/user/provider-settings`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${TOKENS.userA}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            geminiApiKey: 'AIzaSyUserACustomGeminiKey9999999',
            groqApiKey: 'gsk_UserACustomGroqKey99999999999',
          }),
        });
        assert.equal(putA.status, 200);

        // User B checks settings -> sees only server_env, NOT User A's keys
        const getB = await fetch(`${baseUrl}/api/user/provider-settings`, {
          headers: { Authorization: `Bearer ${TOKENS.userB}` },
        });
        assert.equal(getB.status, 200);
        const jsonB = (await getB.json()) as { providers: { gemini: { source: string }; groq: { source: string } } };
        assert.equal(jsonB.providers.gemini.source, 'server_env');
        assert.equal(jsonB.providers.groq.source, 'server_env');
        assert.ok(!JSON.stringify(jsonB).includes('UserACustomGeminiKey'));

        // User B sending empty header strings must fall back to User B stored or server env, never User A
        const reqMockB = {
          user: { uid: 'user-B' },
          headers: {
            'x-gemini-api-key': '',
            'x-groq-api-key': 'undefined',
            'x-openrouter-api-key': 'null',
          },
          body: {},
        };
        const scopedB = await resolveRequestScopedCredentialsAsync(reqMockB);
        assert.equal(resolveGeminiApiKey(scopedB.customGeminiKey), 'AIzaSyServerFallbackGeminiKey00001');
        assert.equal(resolveGroqApiKey(scopedB.customGroqKey), 'gsk_ServerFallbackGroqKey000000002');
        assert.equal(resolveOpenRouterApiKey(scopedB.customOpenRouterKey), 'sk-or-v1-ServerFallbackORKey00003');

        // User A sending empty header falls back to User A's saved Firestore key
        const reqMockA = {
          user: { uid: 'user-A' },
          headers: { 'x-gemini-api-key': '   ' },
          body: {},
        };
        const scopedA = await resolveRequestScopedCredentialsAsync(reqMockA);
        assert.equal(resolveGeminiApiKey(scopedA.customGeminiKey), 'AIzaSyUserACustomGeminiKey9999999');
      } finally {
        setProviderSettingsRepository(null);
        setAdminDbForTests(null);
        if (prevEnv.GEMINI_API_KEY === undefined) delete process.env.GEMINI_API_KEY;
        else process.env.GEMINI_API_KEY = prevEnv.GEMINI_API_KEY;
        if (prevEnv.GROQ_API_KEY === undefined) delete process.env.GROQ_API_KEY;
        else process.env.GROQ_API_KEY = prevEnv.GROQ_API_KEY;
        if (prevEnv.OPENROUTER_API_KEY === undefined) delete process.env.OPENROUTER_API_KEY;
        else process.env.OPENROUTER_API_KEY = prevEnv.OPENROUTER_API_KEY;
      }
    });

    it('falls back to process.env.* across all 6 provider resolvers when custom key is empty or placeholder', () => {
      const savedEnv = {
        GEMINI_API_KEY: process.env.GEMINI_API_KEY,
        GROQ_API_KEY: process.env.GROQ_API_KEY,
        OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
        NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
        SARVAM_API_KEY: process.env.SARVAM_API_KEY,
        CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
        CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
      };

      process.env.GEMINI_API_KEY = 'AIzaSyEnvFallbackTestGemini123456';
      process.env.GROQ_API_KEY = 'gsk_EnvFallbackTestGroq1234567890';
      process.env.OPENROUTER_API_KEY = 'sk-or-v1-EnvFallbackOpenRouter12';
      process.env.NVIDIA_API_KEY = 'nvapi-EnvFallbackTestNvidia123456';
      process.env.SARVAM_API_KEY = 'sk_sarvam_EnvFallbackTest12345678';
      process.env.CLOUDFLARE_ACCOUNT_ID = '0123456789abcdef0123456789abcdef';
      process.env.CLOUDFLARE_API_TOKEN = 'cf_env_fallback_token_9876543210';

      try {
        for (const badInput of ['', '   ', 'undefined', 'null', 'none', 'NONE']) {
          assert.equal(resolveGeminiApiKey(badInput), 'AIzaSyEnvFallbackTestGemini123456');
          assert.equal(resolveGroqApiKey(badInput), 'gsk_EnvFallbackTestGroq1234567890');
          assert.equal(resolveOpenRouterApiKey(badInput), 'sk-or-v1-EnvFallbackOpenRouter12');
          assert.equal(resolveNvidiaApiKey(badInput), 'nvapi-EnvFallbackTestNvidia123456');
          assert.equal(resolveSarvamApiKey(badInput), 'sk_sarvam_EnvFallbackTest12345678');

          const cf = resolveCloudflareCredentials(badInput, badInput);
          assert.equal(cf.accountId, '0123456789abcdef0123456789abcdef');
          assert.equal(cf.apiToken, 'cf_env_fallback_token_9876543210');
          assert.equal(cf.source, 'env');
        }
      } finally {
        for (const [k, v] of Object.entries(savedEnv)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
    });
  });

  // =========================================================================
  // PHASE 3: /api/chat/cross-verify Authentication & Rate-Limit Protection
  // =========================================================================
  describe('Phase 3 — /api/chat/cross-verify Authentication & Rate Limiting', () => {
    it('returns 401 for unauthenticated requests and invalid tokens, 200 for valid user, and 429 when burst limit exceeded', async () => {
      resetRateLimitsForTests();

      // 1. Unauthenticated -> 401
      const unauthRes = await fetch(`${baseUrl}/api/chat/cross-verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Capital of India' }),
      });
      assert.equal(unauthRes.status, 401);

      // 2. Invalid Bearer token -> 401
      const badTokenRes = await fetch(`${baseUrl}/api/chat/cross-verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TOKENS.invalid}`,
        },
        body: JSON.stringify({ prompt: 'Capital of India' }),
      });
      assert.equal(badTokenRes.status, 401);

      // 3. Valid authenticated user -> 200 (safe insufficient_models consensus without external network calls)
      const prevKeys = {
        GEMINI_API_KEY: process.env.GEMINI_API_KEY,
        GROQ_API_KEY: process.env.GROQ_API_KEY,
        NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
        OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
        CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
        CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
      };
      delete process.env.GEMINI_API_KEY;
      delete process.env.GROQ_API_KEY;
      delete process.env.NVIDIA_API_KEY;
      delete process.env.OPENROUTER_API_KEY;
      delete process.env.CLOUDFLARE_ACCOUNT_ID;
      delete process.env.CLOUDFLARE_API_TOKEN;

      try {
        const okRes = await fetch(`${baseUrl}/api/chat/cross-verify`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${TOKENS.userA}`,
          },
          body: JSON.stringify({ prompt: 'Capital of India' }),
        });
        assert.equal(okRes.status, 200);
        const okJson = (await okRes.json()) as { ok?: boolean; consensus?: unknown };
        assert.equal(okJson.ok, true);
        assert.ok(okJson.consensus);

        // 4. Rate limiting triggers 429 on rapid repeated bursts
        let saw429 = false;
        for (let i = 0; i < 40; i++) {
          const r = await fetch(`${baseUrl}/api/chat/cross-verify`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${TOKENS.userA}`,
            },
            body: JSON.stringify({ prompt: 'Capital of India' }),
          });
          if (r.status === 429) {
            saw429 = true;
            break;
          }
        }
        assert.equal(saw429, true, 'Expected rate limiter to enforce HTTP 429 on rapid bursts');
      } finally {
        resetRateLimitsForTests();
        for (const [k, v] of Object.entries(prevKeys)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
    });
  });

  // =========================================================================
  // PHASE 4: Encrypted Vault Size Cap & Sanitization
  // =========================================================================
  describe('Phase 4 — Encrypted Vault 25 MB Guard & Sanitization', () => {
    it('enforces MAX_VAULT_PAYLOAD_BYTES (25 MB) before encrypt/decrypt, handles round-trip, and rejects malformed data', async () => {
      assert.equal(MAX_VAULT_PAYLOAD_BYTES, 25 * 1024 * 1024);

      const validPayload: VaultPayload = {
        version: 1,
        appName: 'Tattva AI',
        exportedAt: '2026-12-12T00:00:00.000Z',
        sessions: [
          {
            id: 's-valid',
            title: 'Test',
            createdAt: '2026-12-12T00:00:00.000Z',
            updatedAt: '2026-12-12T00:00:00.000Z',
            messages: [{ id: 'm1', role: 'user', content: 'Hello', timestamp: '00:00' }],
          },
        ],
      };

      const encrypted = await encryptVaultPayload(validPayload, 'strong-vault-passphrase');
      const decrypted = await decryptVaultPayload(JSON.stringify(encrypted), 'strong-vault-passphrase');
      assert.equal(decrypted.sessions.length, 1);
      assert.equal(decrypted.sessions[0].messages[0].content, 'Hello');

      // Multibyte UTF-8 (> 25 MB in bytes even if char count is smaller)
      const hugeMultibyte = 'अ'.repeat(Math.ceil(MAX_VAULT_PAYLOAD_BYTES / 3) + 1024);
      assert.throws(() => assertVaultSize(hugeMultibyte), /25 MB/i);

      await assert.rejects(
        () => decryptVaultPayload(hugeMultibyte, 'strong-vault-passphrase'),
        /25 MB/i
      );

      // Invalid JSON string rejected
      await assert.rejects(
        () => decryptVaultPayload('{not-valid-json', 'strong-vault-passphrase'),
        /Invalid encrypted vault JSON/i
      );

      // Invalid envelope fields rejected
      await assert.rejects(
        () =>
          decryptVaultPayload(
            JSON.stringify({ format: 'wrong', cipher: 'AES-256-GCM' }),
            'strong-vault-passphrase'
          ),
        /मान्य तत्व/
      );
    });
  });

  // =========================================================================
  // PHASE 5: ChromaDB Persistence Telemetry Honesty
  // =========================================================================
  describe('Phase 5 — ChromaDB Honest Persistence Telemetry', () => {
    it('reports remoteConnectionVerified: false when CHROMA_SERVER_URL is configured but unverified', () => {
      const prevUrl = process.env.CHROMA_SERVER_URL;
      const client = new ChromaClient(path.join(tempDir, 'chroma-test.json'));
      try {
        process.env.CHROMA_SERVER_URL = 'https://unverified-chroma.example.com:8000';
        const telemetry = client.getPersistenceTelemetry();
        assert.equal(telemetry.externalHttpConfigured, true);
        assert.equal(telemetry.externalHttpVerified, false);
        assert.equal(telemetry.remoteConnectionVerified, false);
        assert.equal(telemetry.deploymentMode, 'http_client_configured_unverified');
      } finally {
        if (prevUrl === undefined) delete process.env.CHROMA_SERVER_URL;
        else process.env.CHROMA_SERVER_URL = prevUrl;
      }
    });
  });

  // =========================================================================
  // PHASE 6: Rate Limiter Fail-Closed Mode & Credential Redaction
  // =========================================================================
  describe('Phase 6 — Rate Limiter Fail-Closed Mode & Safe Telemetry', () => {
    it('fails closed when STRICT_DISTRIBUTED_RATE_LIMIT=true and Redis is unconfigured', async () => {
      const prevStrict = process.env.STRICT_DISTRIBUTED_RATE_LIMIT;
      const prevDist = process.env.DISTRIBUTED_DEPLOYMENT;
      const prevFailClosed = process.env.FAIL_CLOSED_ON_OUTAGE;
      delete process.env.DISTRIBUTED_DEPLOYMENT;
      process.env.STRICT_DISTRIBUTED_RATE_LIMIT = 'true';
      process.env.FAIL_CLOSED_ON_OUTAGE = 'true';

      const mgr = new RateLimiterManager({ redisUrl: '' });
      try {
        const res = await mgr.consume('burst', 'user:1');
        assert.equal(res.allowed, false);
        assert.equal(res.backend, 'redis_unavailable');
        assert.equal(res.failClosed, true);
        assert.equal(mgr.getStatus().failClosedOnOutage, true);
      } finally {
        await mgr.shutdown();
        if (prevStrict === undefined) delete process.env.STRICT_DISTRIBUTED_RATE_LIMIT;
        else process.env.STRICT_DISTRIBUTED_RATE_LIMIT = prevStrict;
        if (prevDist === undefined) delete process.env.DISTRIBUTED_DEPLOYMENT;
        else process.env.DISTRIBUTED_DEPLOYMENT = prevDist;
        if (prevFailClosed === undefined) delete process.env.FAIL_CLOSED_ON_OUTAGE;
        else process.env.FAIL_CLOSED_ON_OUTAGE = prevFailClosed;
      }
    });

    it('falls back to memory honestly and never leaks Redis credentials in status or error reasons', async () => {
      const mgr = new RateLimiterManager({
        redisUrl: 'redis://default:SuperSecretRedisPwd123@redis.example.com:6379',
        distributedDeployment: false,
        failClosedOnOutage: false,
        redisClientFactory: () => {
          const listeners = new Map<string, (...args: unknown[]) => void>();
          return {
            status: 'reconnecting',
            on(ev: string, fn: (...args: unknown[]) => void) {
              listeners.set(ev, fn);
              if (ev === 'error') {
                setTimeout(
                  () => fn(new Error('Failed connecting to redis://default:SuperSecretRedisPwd123@redis.example.com:6379')),
                  1
                );
              }
            },
            disconnect() {},
          };
        },
      });

      try {
        await new Promise((r) => setTimeout(r, 10));
        const res = await mgr.consume('burst', 'user:2');
        assert.equal(res.allowed, true);
        assert.equal(res.backend, 'memory');
        assert.equal(res.fallbackActive, true);

        const statusStr = JSON.stringify(mgr.getStatus());
        assert.ok(!statusStr.includes('SuperSecretRedisPwd123'));
      } finally {
        await mgr.shutdown();
      }
    });
  });

  // =========================================================================
  // PHASE 7: Universal SSE Parser Regression Matrix
  // =========================================================================
  describe('Phase 7 — Universal SSE Parser', () => {
    it('handles data: and data: , CRLF/LF, split JSON, multiple events, trailing flush, [DONE], malformed data, and empty streams', () => {
      // 1. Both "data:" (no space) and "data: " (space) + CRLF and LF
      const parser = new SSEParser();
      const ev1 = parser.push('data:{"delta":"A"}\n\ndata: {"delta":"B"}\r\n\r\n');
      assert.equal(ev1.length, 2);
      assert.equal(JSON.parse(ev1[0].data).delta, 'A');
      assert.equal(JSON.parse(ev1[1].data).delta, 'B');

      // 2. JSON split across chunks + multi-event chunk + trailing buffer flushed on finish()
      const parser2 = new SSEParser();
      assert.equal(parser2.push('event: chunk\ndata: {"part":').length, 0);
      const ev2 = parser2.push('"one"}\n\ndata: [DONE]\n\ndata: {"tail":"yes"}');
      assert.equal(ev2.length, 2);
      assert.equal(ev2[0].event, 'chunk');
      assert.equal(JSON.parse(ev2[0].data).part, 'one');
      assert.equal(ev2[1].data, '[DONE]');

      const tail = parser2.finish();
      assert.equal(tail.length, 1);
      assert.equal(JSON.parse(tail[0].data).tail, 'yes');

      // 3. Malformed JSON line preserves framing without crashing
      const parser3 = new SSEParser();
      const evMalformed = parser3.push('data: {broken-json\n\n');
      assert.equal(evMalformed.length, 1);
      assert.throws(() => JSON.parse(evMalformed[0].data));

      // 4. Empty stream returns zero events
      const parser4 = new SSEParser();
      assert.deepEqual(parser4.push(''), []);
      assert.deepEqual(parser4.finish(), []);
    });
  });

  // =========================================================================
  // PHASE 8: Response Validation, Reasoning Separation & Error Classification
  // =========================================================================
  describe('Phase 8 — Validation, Reasoning Separation & Error Classification', () => {
    it('never accepts empty or reasoning-only responses as valid visible answers', () => {
      assert.equal(validateModelText('').valid, false);
      assert.equal(validateModelText('   \n ').valid, false);
      assert.equal(validateModelText(null).valid, false);
      assert.equal(validateModelText('Hello verified').valid, true);

      // Cloudflare reasoning-only payload (empty visible response) must return ''
      const cfReasoningOnly = extractCloudflareTextFromJson({
        result: {
          choices: [
            {
              message: {
                content: '',
                reasoning_content: 'Internal hidden chain-of-thought only.',
              },
            },
          ],
        },
      });
      assert.equal(cfReasoningOnly, '');
      assert.equal(validateModelText(cfReasoningOnly).valid, false);
    });

    it('classifies HTTP 429 RPM vs RPD quota accurately and never misclassifies 429 as AUTH_ERROR', () => {
      const rpmErr = classifyModelError('429 RESOURCE_EXHAUSTED Too many requests', 429);
      assert.equal(rpmErr.code, 'RATE_LIMIT');
      assert.equal(rpmErr.isTransient, true);
      assert.notEqual(rpmErr.code, 'AUTH_ERROR');

      const rpdErr = classifyModelError(
        'Quota exceeded for quota metric GenerateRequestsPerDayPerProjectPerModelPerBaseModel, limit: 0',
        429
      );
      assert.equal(rpdErr.code, 'QUOTA_EXCEEDED');
      assert.equal(rpdErr.isTransient, false);

      const authErr = classifyModelError('Invalid API key', 401);
      assert.equal(authErr.code, 'AUTH_ERROR');
    });
  });

  // =========================================================================
  // PHASE 9: Cooldown Timing & Gemini Thinking Config
  // =========================================================================
  describe('Phase 9 — Cooldown & Gemini Thinking Config', () => {
    it('caps RPM 429 and quota cooldowns at 20s-45s without multi-hour global lockouts', () => {
      const rpmCooldown = calculateCooldown('429 RESOURCE_EXHAUSTED retryDelay: "15s"', 429);
      assert.ok(rpmCooldown >= 20_000 && rpmCooldown <= 45_000);

      const default429Cooldown = calculateCooldown('Too Many Requests', 429);
      assert.ok(default429Cooldown >= 20_000 && default429Cooldown <= 45_000);

      const rpdCooldown = calculateCooldown(
        'Quota exceeded: GenerateRequestsPerDayPerProjectPerModel limit: 0',
        429
      );
      assert.equal(rpdCooldown, 45_000);
    });

    it('never uses MINIMAL thinking on non-flash-lite models like gemini-4-hydrogen, defaulting casual to LOW', () => {
      const hydrogenCasual = buildGeminiThinkingConfig('gemini-4-hydrogen', undefined, false, false);
      assert.equal(hydrogenCasual?.thinkingLevel, 'LOW');

      const hydrogenDeep = buildGeminiThinkingConfig('gemini-4-hydrogen', 'HIGH', true, true);
      assert.equal(hydrogenDeep?.thinkingLevel, 'HIGH');
      assert.equal(hydrogenDeep?.includeThoughts, true);

      const flashLiteDefault = buildGeminiThinkingConfig('gemini-3.5-flash-lite', undefined, false, false);
      assert.ok(flashLiteDefault?.thinkingLevel === 'MINIMAL' || flashLiteDefault?.thinkingLevel === 'LOW');
    });
  });
});
