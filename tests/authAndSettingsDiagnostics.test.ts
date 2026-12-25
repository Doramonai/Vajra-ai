import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { app, resetRateLimitsForTests, validateProductionStartupConfig } from '../server.ts';
import {
  setFirebaseTokenVerifierForTests,
  setFirebaseAdminVerifyForTests,
  verifyFirebaseIdToken,
  classifyFirebaseTokenError,
  FirebaseTokenVerificationError,
} from '../src/lib/firebase-admin.ts';
import {
  getUserProviderCredentials,
  saveUserProviderCredentials,
  validateProviderSettingsEncryptionConfig,
  maskSecretHint,
  setProviderSettingsRepository,
} from '../src/lib/userProviderSettingsStore.ts';
import {
  classifyProviderErrorCategory,
  classifyApiError,
  apiHealthManager,
} from '../src/lib/apiHealthManager.ts';
import {
  classifyClientApiFailure,
  isJwtExpiringSoon,
} from '../src/lib/firebase.ts';

let httpServer: http.Server;
let baseUrl = '';
let tempSettingsDir: string;
let originalSettingsPath: string | undefined;

const TEST_TOKENS = {
  validUser: 'test-firebase-token-user-valid-1111',
  validAdmin: 'test-firebase-token-admin-valid-9999',
  expired: 'test-firebase-token-expired-2222',
  revoked: 'test-firebase-token-revoked-3333',
  invalid: 'test-firebase-token-invalid-4444',
};

const suiteTokenVerifier = async (token: string) => {
  if (token === TEST_TOKENS.validUser) {
    return {
      uid: 'uid-user-12345',
      email: 'user12345@example.com',
      emailVerified: true,
      claims: {},
    };
  }
  if (token === TEST_TOKENS.validAdmin) {
    return {
      uid: 'uid-admin-99999',
      email: 'admin@example.com',
      emailVerified: true,
      claims: { admin: true },
    };
  }
  if (token === TEST_TOKENS.expired) {
    const err = new Error('Firebase ID token has expired.') as Error & { code?: string };
    err.code = 'auth/id-token-expired';
    throw err;
  }
  if (token === TEST_TOKENS.revoked) {
    const err = new Error('Firebase ID token has been revoked.') as Error & { code?: string };
    err.code = 'auth/id-token-revoked';
    throw err;
  }
  if (token === TEST_TOKENS.invalid) {
    const err = new Error('Firebase ID token is invalid.') as Error & { code?: string };
    err.code = 'auth/argument-error';
    throw err;
  }
  const genericErr = new Error('Invalid token') as Error & { code?: string };
  genericErr.code = 'auth/invalid-id-token';
  throw genericErr;
};

type ApiTestResponsePayload = {
  errorCategory?: string;
  errorCode?: string;
  tokenRefreshable?: boolean;
  requiresReauth?: boolean;
  ok?: boolean;
  saved?: boolean;
  status?: string;
  optional?: boolean;
  error?: string;
  providers?: Record<string, { source?: string; [key: string]: unknown }>;
  [key: string]: unknown;
};

async function reqApi(
  urlPath: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
) {
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  let bodyPayload: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyPayload = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method || (bodyPayload !== undefined ? 'POST' : 'GET'),
    headers,
    body: bodyPayload,
  });
  const text = await res.text();
  let json: ApiTestResponsePayload | null = null;
  try {
    json = JSON.parse(text) as ApiTestResponsePayload;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

describe('OmniAgent Settings & Diagnostics Authentication Suite', () => {
  before(async () => {
    // Isolate provider settings storage in a clean temp directory
    tempSettingsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-settings-test-'));
    originalSettingsPath = process.env.USER_PROVIDER_SETTINGS_PATH;
    process.env.USER_PROVIDER_SETTINGS_PATH = path.join(tempSettingsDir, '.user-provider-settings.json');

    setFirebaseTokenVerifierForTests(suiteTokenVerifier);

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
    setFirebaseTokenVerifierForTests(null);
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
    if (originalSettingsPath) {
      process.env.USER_PROVIDER_SETTINGS_PATH = originalSettingsPath;
    } else {
      delete process.env.USER_PROVIDER_SETTINGS_PATH;
    }
    try {
      fs.rmSync(tempSettingsDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  // --------------------------------------------------------------------------
  // TASK 1 & 2: Token verification, refreshability, and fail-closed security
  // --------------------------------------------------------------------------
  it('rejects unauthenticated requests to protected endpoints with FIREBASE_AUTH_ERROR', async () => {
    resetRateLimitsForTests();
    const res = await reqApi('/api/user/provider-settings');
    assert.equal(res.status, 401);
    assert.equal(res.json?.errorCategory, 'FIREBASE_AUTH_ERROR');
    assert.equal(res.json?.errorCode, 'FIREBASE_TOKEN_MISSING');
  });

  it('correctly classifies expired Firebase tokens with tokenRefreshable: true', async () => {
    resetRateLimitsForTests();
    const res = await reqApi('/api/user/provider-settings', {
      token: TEST_TOKENS.expired,
    });
    assert.equal(res.status, 401);
    assert.equal(res.json?.errorCategory, 'FIREBASE_AUTH_ERROR');
    assert.equal(res.json?.errorCode, 'FIREBASE_TOKEN_EXPIRED');
    assert.equal(res.json?.tokenRefreshable, true);
  });

  it('correctly classifies revoked Firebase tokens with tokenRefreshable: false', async () => {
    resetRateLimitsForTests();
    const res = await reqApi('/api/user/provider-settings', {
      token: TEST_TOKENS.revoked,
    });
    assert.equal(res.status, 401);
    assert.equal(res.json?.errorCategory, 'FIREBASE_AUTH_ERROR');
    assert.equal(res.json?.errorCode, 'FIREBASE_TOKEN_REVOKED');
    assert.equal(res.json?.tokenRefreshable, false);
    assert.equal(res.json?.requiresReauth, true);
  });

  it('correctly classifies malformed/invalid tokens with FIREBASE_TOKEN_INVALID', async () => {
    resetRateLimitsForTests();
    const res = await reqApi('/api/user/provider-settings', {
      token: TEST_TOKENS.invalid,
    });
    assert.equal(res.status, 401);
    assert.equal(res.json?.errorCategory, 'FIREBASE_AUTH_ERROR');
    assert.equal(res.json?.errorCode, 'FIREBASE_TOKEN_INVALID');
  });

  it('allows valid verified Firebase user to access /api/user/provider-settings', async () => {
    resetRateLimitsForTests();
    const res = await reqApi('/api/user/provider-settings', {
      token: TEST_TOKENS.validUser,
    });
    assert.equal(res.status, 200);
    assert.equal(res.json?.ok, true);
    assert.ok(res.json?.providers?.gemini);
    assert.ok(res.json?.providers?.groq);
    assert.ok(res.json?.providers?.nvidia);
    assert.ok(res.json?.providers?.cloudflare);
    assert.ok(res.json?.providers?.openrouter);
  });

  // --------------------------------------------------------------------------
  // TASK 3: Clean Error Categorization across 8 required categories
  // --------------------------------------------------------------------------
  it('correctly separates all 8 required error categories without blaming provider keys on auth errors', () => {
    // 1. Firebase Authentication Error
    const fbCat = classifyClientApiFailure(401, {
      errorCategory: 'FIREBASE_AUTH_ERROR',
      error: 'Invalid, expired, or revoked authentication token',
    });
    assert.equal(fbCat.category, 'FIREBASE_AUTH_ERROR');
    assert.equal(fbCat.isFirebaseAuthError, true);

    // 2. Missing Provider API Key
    const missingCat = classifyProviderErrorCategory('API key is not configured', 400);
    assert.equal(missingCat, 'MISSING_PROVIDER_API_KEY');

    // 3. Invalid Provider API Key
    const invalidCat = classifyProviderErrorCategory('API_KEY_INVALID: Key not found', 400);
    assert.equal(invalidCat, 'INVALID_PROVIDER_API_KEY');

    // 4. Expired Provider API Key
    const expiredCat = classifyProviderErrorCategory('API key has expired or billing is disabled', 401);
    assert.equal(expiredCat, 'EXPIRED_PROVIDER_API_KEY');

    // 5. Provider Quota Exceeded
    const quotaCat = classifyProviderErrorCategory('Resource has been exhausted (rate limit)', 429);
    assert.equal(quotaCat, 'PROVIDER_QUOTA_EXCEEDED');

    // 6. Provider Server Error
    const serverCat = classifyProviderErrorCategory('Bad Gateway upstream', 502);
    assert.equal(serverCat, 'PROVIDER_SERVER_ERROR');

    // 7. Network Connection Error
    const netCat = classifyProviderErrorCategory('fetch failed: connect ECONNREFUSED', 500);
    assert.equal(netCat, 'NETWORK_CONNECTION_ERROR');

    // 8. Server Config Missing
    const confCat = classifyClientApiFailure(400, {
      errorCategory: 'SERVER_CONFIG_MISSING',
      error: 'Server configuration missing',
    });
    assert.equal(confCat.category, 'SERVER_CONFIG_MISSING');
    assert.equal(confCat.isFirebaseAuthError, false);
  });

  // --------------------------------------------------------------------------
  // TASK 4 & 5: Provider Key Persistence across server restarts (Encrypted)
  // --------------------------------------------------------------------------
  it('persists custom provider keys across restarts per verified UID and never exposes raw secrets', async () => {
    resetRateLimitsForTests();
    const uid = 'uid-user-12345';

    // Save custom keys for user
    const saveRes = await reqApi('/api/user/provider-settings', {
      method: 'PUT',
      token: TEST_TOKENS.validUser,
      body: {
        geminiApiKey: 'AIzaSyD-custom-gemini-key-998877665544',
        groqApiKey: 'gsk_custom_groq_key_1122334455667788',
        nvidiaApiKey: 'nvapi-custom-nvidia-nim-token-00112233',
        openrouterApiKey: 'sk-or-v1-custom-openrouter-key-77889900',
        cloudflareAccountId: 'cf_acct_1234567890abcdef',
        cloudflareApiToken: 'cfut_custom_cloudflare_worker_token_1234',
      },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json?.saved, true);

    // Verify GET response masks secrets and shows user_saved source
    const getRes = await reqApi('/api/user/provider-settings', {
      token: TEST_TOKENS.validUser,
    });
    assert.equal(getRes.status, 200);
    const p = getRes.json?.providers;
    assert.ok(p);
    assert.equal(p.gemini.source, 'user_saved');
    assert.equal(p.groq.source, 'user_saved');
    assert.equal(p.nvidia.source, 'user_saved');
    assert.equal(p.openrouter.source, 'user_saved');
    assert.equal(p.cloudflare.source, 'user_saved');

    // Raw secrets MUST NEVER appear in JSON response
    const rawJsonStr = JSON.stringify(getRes.json);
    assert.ok(!rawJsonStr.includes('AIzaSyD-custom-gemini-key-998877665544'));
    assert.ok(!rawJsonStr.includes('gsk_custom_groq_key_1122334455667788'));
    assert.ok(!rawJsonStr.includes('nvapi-custom-nvidia-nim-token-00112233'));

    // Verify persisted credentials reload safely directly from store (simulating server restart)
    const stored = getUserProviderCredentials(uid);
    assert.equal(stored.geminiApiKey, 'AIzaSyD-custom-gemini-key-998877665544');
    assert.equal(stored.groqApiKey, 'gsk_custom_groq_key_1122334455667788');
    assert.equal(stored.nvidiaApiKey, 'nvapi-custom-nvidia-nim-token-00112233');

    // Different user UID has zero access (data isolation)
    const otherUserStored = getUserProviderCredentials('uid-other-user-999');
    assert.equal(otherUserStored.geminiApiKey, undefined);
    assert.equal(otherUserStored.groqApiKey, undefined);

    // Clear a specific key
    const clearRes = await reqApi('/api/user/provider-settings', {
      method: 'PUT',
      token: TEST_TOKENS.validUser,
      body: {
        groqApiKey: null,
      },
    });
    assert.equal(clearRes.status, 200);
    const storedAfter = getUserProviderCredentials(uid);
    assert.equal(storedAfter.groqApiKey, undefined);
    assert.equal(storedAfter.geminiApiKey, 'AIzaSyD-custom-gemini-key-998877665544');
  });

  // --------------------------------------------------------------------------
  // TASK 4 & 5: Unconfigured and Optional provider endpoints
  // --------------------------------------------------------------------------
  it('reports unconfigured optional providers with status not_configured without marking them as invalid', async () => {
    resetRateLimitsForTests();
    const origEnvKey = process.env.OPENROUTER_API_KEY;
    try {
      delete process.env.OPENROUTER_API_KEY;
      const res = await reqApi('/api/ping/openrouter', {
        method: 'POST',
        body: { apiKey: '' },
        headers: { 'x-openrouter-api-key': '' },
      });
      assert.equal(res.status, 400);
      assert.equal(res.json?.status, 'not_configured');
      assert.equal(res.json?.optional, true);
      assert.equal(res.json?.errorCategory, 'MISSING_PROVIDER_API_KEY');
      assert.ok(!res.json?.error.includes('invalid'));
    } finally {
      if (origEnvKey !== undefined) {
        process.env.OPENROUTER_API_KEY = origEnvKey;
      }
    }
  });

  it('rejects ping requests carrying bad bearer tokens with clean FIREBASE_AUTH_ERROR', async () => {
    resetRateLimitsForTests();
    const res = await reqApi('/api/ping/gemini', {
      method: 'POST',
      token: TEST_TOKENS.invalid,
      body: {},
    });
    assert.equal(res.status, 401);
    assert.equal(res.json?.errorCategory, 'FIREBASE_AUTH_ERROR');
    assert.equal(res.json?.errorCode, 'FIREBASE_TOKEN_INVALID');
  });

  it('validates JWT proactive expiration detection logic', () => {
    // Expired timestamp
    const pastExp = Math.floor(Date.now() / 1000) - 60;
    const pastToken = `header.${Buffer.from(JSON.stringify({ exp: pastExp })).toString('base64')}.sig`;
    assert.equal(isJwtExpiringSoon(pastToken, 300), true);

    // Future timestamp (> 10 minutes from now)
    const futureExp = Math.floor(Date.now() / 1000) + 1200;
    const futureToken = `header.${Buffer.from(JSON.stringify({ exp: futureExp })).toString('base64')}.sig`;
    assert.equal(isJwtExpiringSoon(futureToken, 300), false);
  });

  it('fails closed in production when SETTINGS_ENCRYPTION_SECRET is missing and masks secret hints safely', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSecret = process.env.SETTINGS_ENCRYPTION_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.SETTINGS_ENCRYPTION_SECRET;

      assert.throws(
        () => saveUserProviderCredentials('uid-prod-check', { geminiApiKey: 'AIzaSyTest1234567890' }),
        /SETTINGS_ENCRYPTION_SECRET/i
      );

      // Corrupted JSON file is backed up and does not crash reads
      const corruptPath = process.env.USER_PROVIDER_SETTINGS_PATH!;
      fs.writeFileSync(corruptPath, '{bad-json', 'utf8');
      process.env.NODE_ENV = 'test';
      setProviderSettingsRepository(null);
      const recovered = getUserProviderCredentials('uid-user-12345');
      assert.deepEqual(recovered, {});

      // Masking edge cases
      assert.equal(maskSecretHint(undefined), null);
      assert.equal(maskSecretHint(''), null);
      assert.equal(maskSecretHint('abcd'), '****');
      assert.equal(maskSecretHint('abcdef'), 'a***ef');
      assert.equal(maskSecretHint('AIzaSyD-custom-gemini-key-5544'), 'AIza••••5544');
    } finally {
      fs.rmSync(process.env.USER_PROVIDER_SETTINGS_PATH!, { force: true });
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevSecret === undefined) delete process.env.SETTINGS_ENCRYPTION_SECRET;
      else process.env.SETTINGS_ENCRYPTION_SECRET = prevSecret;
    }
  });

  // --------------------------------------------------------------------------
  // TASK 1 (FINAL PATCH): Production Secret Validation & Strict Config Guard
  // --------------------------------------------------------------------------
  it('enforces fail-closed startup and key validation in production and STRICT_CONFIG_VALIDATION=true while keeping dev ephemeral keys', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevStrict = process.env.STRICT_CONFIG_VALIDATION;
    const prevEncSecret = process.env.SETTINGS_ENCRYPTION_SECRET;
    const prevAdminSecret = process.env.ADMIN_API_SECRET;
    const prevNodeTestContext = process.env.NODE_TEST_CONTEXT;
    const prevAllowedOrigins = process.env.ALLOWED_ORIGINS;
    const prevAllowDefaultOrigins = process.env.ALLOW_DEFAULT_ORIGINS;

    const strongEnc = 'prod-strong-enc-secret-alpha-9876543210';
    const strongAdmin = 'prod-strong-admin-secret-beta-1234567890';

    try {
      // 1. Production without SETTINGS_ENCRYPTION_SECRET must fail validation & startup (even outside NODE_TEST_CONTEXT)
      process.env.NODE_ENV = 'production';
      process.env.ALLOWED_ORIGINS = 'https://app.example.com';
      delete process.env.ALLOW_DEFAULT_ORIGINS;
      delete process.env.STRICT_CONFIG_VALIDATION;
      delete process.env.SETTINGS_ENCRYPTION_SECRET;
      process.env.ADMIN_API_SECRET = strongAdmin;
      delete process.env.NODE_TEST_CONTEXT;

      const missingProdEnc = validateProviderSettingsEncryptionConfig();
      assert.equal(missingProdEnc.configured, false);
      assert.equal(missingProdEnc.mode, 'missing_production_secret');
      assert.throws(() => validateProductionStartupConfig(), /SETTINGS_ENCRYPTION_SECRET/i);

      // 2. Production with placeholder or weak SETTINGS_ENCRYPTION_SECRET must fail validation & startup
      for (const badSecret of ['short-secret', 'your_encryption_secret_here', 'placeholder-secret-123456', 'changeme-1234567890']) {
        process.env.SETTINGS_ENCRYPTION_SECRET = badSecret;
        const status = validateProviderSettingsEncryptionConfig();
        assert.equal(status.configured, false, `Expected failure for weak/placeholder secret "${badSecret}"`);
        assert.equal(status.mode, 'missing_production_secret');
        assert.throws(() => validateProductionStartupConfig(), /SETTINGS_ENCRYPTION_SECRET/i);
        assert.throws(
          () => saveUserProviderCredentials('uid-strict-check', { geminiApiKey: 'AIzaSyStrict123456' }),
          /SETTINGS_ENCRYPTION_SECRET/i
        );
      }

      // 3. Missing or weak ADMIN_API_SECRET must fail startup in production (no silent ephemeral admin secret)
      process.env.SETTINGS_ENCRYPTION_SECRET = strongEnc;
      for (const badAdmin of ['', 'admin123', 'short', 'your_admin_api_secret_here', 'change-me-admin-0000']) {
        process.env.ADMIN_API_SECRET = badAdmin;
        assert.throws(() => validateProductionStartupConfig(), /ADMIN_API_SECRET/i);
      }

      // 4. STRICT_CONFIG_VALIDATION=true enforces strict checks even when NODE_ENV is not production
      process.env.NODE_ENV = 'development';
      process.env.STRICT_CONFIG_VALIDATION = 'true';
      delete process.env.SETTINGS_ENCRYPTION_SECRET;
      process.env.ADMIN_API_SECRET = strongAdmin;
      assert.equal(validateProviderSettingsEncryptionConfig().configured, false);
      assert.throws(() => validateProductionStartupConfig(), /SETTINGS_ENCRYPTION_SECRET/i);
      assert.throws(
        () => saveUserProviderCredentials('uid-strict-dev', { groqApiKey: 'gsk_strict_1234567890' }),
        /SETTINGS_ENCRYPTION_SECRET/i
      );

      process.env.SETTINGS_ENCRYPTION_SECRET = strongEnc;
      delete process.env.ADMIN_API_SECRET;
      assert.throws(() => validateProductionStartupConfig(), /ADMIN_API_SECRET/i);

      // 5. Valid strong secrets pass startup in both strict & production modes and preserve encryption
      process.env.ADMIN_API_SECRET = strongAdmin;
      assert.equal(validateProviderSettingsEncryptionConfig().mode, 'configured_secret');
      assert.deepEqual(validateProductionStartupConfig(), { ok: true });

      process.env.NODE_ENV = 'production';
      assert.equal(validateProviderSettingsEncryptionConfig().mode, 'configured_secret');
      assert.deepEqual(validateProductionStartupConfig(), { ok: true });

      saveUserProviderCredentials('uid-compat-user', { groqApiKey: 'gsk_prod_compat_99887766' });
      const decrypted = getUserProviderCredentials('uid-compat-user');
      assert.equal(decrypted.groqApiKey, 'gsk_prod_compat_99887766');

      // 6. Development mode without STRICT_CONFIG_VALIDATION retains ephemeral dev keys
      process.env.NODE_ENV = 'development';
      delete process.env.STRICT_CONFIG_VALIDATION;
      delete process.env.SETTINGS_ENCRYPTION_SECRET;
      delete process.env.ADMIN_API_SECRET;

      const devStatus = validateProviderSettingsEncryptionConfig();
      assert.equal(devStatus.configured, true);
      assert.equal(devStatus.mode, 'ephemeral_dev_key');
      const devStartup = validateProductionStartupConfig();
      assert.equal(devStartup.ok, true);

      saveUserProviderCredentials('uid-dev-ephemeral', { geminiApiKey: 'AIzaSyDevEphemeral12345' });
      const devDecrypted = getUserProviderCredentials('uid-dev-ephemeral');
      assert.equal(devDecrypted.geminiApiKey, 'AIzaSyDevEphemeral12345');
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevStrict === undefined) delete process.env.STRICT_CONFIG_VALIDATION;
      else process.env.STRICT_CONFIG_VALIDATION = prevStrict;
      if (prevEncSecret === undefined) delete process.env.SETTINGS_ENCRYPTION_SECRET;
      else process.env.SETTINGS_ENCRYPTION_SECRET = prevEncSecret;
      if (prevAdminSecret === undefined) delete process.env.ADMIN_API_SECRET;
      else process.env.ADMIN_API_SECRET = prevAdminSecret;
      if (prevNodeTestContext === undefined) delete process.env.NODE_TEST_CONTEXT;
      else process.env.NODE_TEST_CONTEXT = prevNodeTestContext;
      if (prevAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = prevAllowedOrigins;
      if (prevAllowDefaultOrigins === undefined) delete process.env.ALLOW_DEFAULT_ORIGINS;
      else process.env.ALLOW_DEFAULT_ORIGINS = prevAllowDefaultOrigins;
    }
  });

  it('enforces fail-closed revocation security in Cloud Run and production, and allows fallback in dev or when explicitly configured', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevKService = process.env.K_SERVICE;
    const prevAllowFallback = process.env.ALLOW_REVOCATION_FALLBACK;

    try {
      setFirebaseTokenVerifierForTests(null);
      type FirebaseAdminVerifyReturn = Awaited<ReturnType<Parameters<typeof setFirebaseAdminVerifyForTests>[0] & ((t: string, c?: boolean) => Promise<unknown>)>>;
      setFirebaseAdminVerifyForTests(async (_token, checkRevoked) => {
        if (checkRevoked) {
          const err = new Error('PERMISSION_DENIED: Identity Toolkit viewer required') as Error & { code?: string };
          err.code = 'auth/insufficient-permission';
          throw err;
        }
        return {
          uid: 'fallback-uid-999',
          email: 'fallback@example.com',
          email_verified: true,
        } as unknown as FirebaseAdminVerifyReturn;
      });

      // 1. Cloud Run (K_SERVICE set) without ALLOW_REVOCATION_FALLBACK=true must fail closed (throw auth/insufficient-permission)
      process.env.NODE_ENV = 'production';
      process.env.K_SERVICE = 'omniagent-prod-service';
      delete process.env.ALLOW_REVOCATION_FALLBACK;

      await assert.rejects(
        () => verifyFirebaseIdToken('valid-looking-jwt-token-string-1234567890'),
        /insufficient-permission|PERMISSION_DENIED/i
      );

      // 2. Cloud Run with ALLOW_REVOCATION_FALLBACK=true successfully falls back
      process.env.ALLOW_REVOCATION_FALLBACK = 'true';
      const verifiedCloudRun = await verifyFirebaseIdToken('valid-looking-jwt-token-string-1234567890');
      assert.equal(verifiedCloudRun.uid, 'fallback-uid-999');

      // 3. Ordinary production (K_SERVICE unset, NODE_ENV=production) without ALLOW_REVOCATION_FALLBACK=true must fail closed
      delete process.env.K_SERVICE;
      process.env.NODE_ENV = 'production';
      delete process.env.ALLOW_REVOCATION_FALLBACK;

      await assert.rejects(
        () => verifyFirebaseIdToken('valid-looking-jwt-token-string-1234567890'),
        /insufficient-permission|PERMISSION_DENIED/i
      );

      // 4. Development mode (NODE_ENV=development, K_SERVICE unset) allows fallback by default
      process.env.NODE_ENV = 'development';
      delete process.env.ALLOW_REVOCATION_FALLBACK;
      const verifiedDev = await verifyFirebaseIdToken('valid-looking-jwt-token-string-1234567890');
      assert.equal(verifiedDev.uid, 'fallback-uid-999');

      // 5. Invalid ALLOW_REVOCATION_FALLBACK config in Cloud Run / production must throw FIREBASE_TOKEN_INVALID
      process.env.NODE_ENV = 'production';
      process.env.K_SERVICE = 'omniagent-prod-service';
      process.env.ALLOW_REVOCATION_FALLBACK = 'invalid-yes';
      await assert.rejects(
        () => verifyFirebaseIdToken('valid-looking-jwt-token-string-1234567890'),
        (err: unknown) => {
          const typedErr = err as { code?: string; message?: string };
          return typedErr.code === 'FIREBASE_TOKEN_INVALID' && /ALLOW_REVOCATION_FALLBACK/i.test(String(typedErr.message));
        }
      );

      // 6. auth/invalid-id-token must fail closed across environments
      setFirebaseAdminVerifyForTests(async () => {
        const err = new Error('Invalid ID token') as Error & { code?: string };
        err.code = 'auth/invalid-id-token';
        throw err;
      });
      process.env.ALLOW_REVOCATION_FALLBACK = 'false';
      await assert.rejects(
        () => verifyFirebaseIdToken('valid-looking-jwt-token-string-1234567890'),
        (err: unknown) => (err as { code?: string }).code === 'auth/invalid-id-token'
      );

    } finally {
      setFirebaseAdminVerifyForTests(null);
      setFirebaseTokenVerifierForTests(suiteTokenVerifier);
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevKService === undefined) delete process.env.K_SERVICE;
      else process.env.K_SERVICE = prevKService;
      if (prevAllowFallback === undefined) delete process.env.ALLOW_REVOCATION_FALLBACK;
      else process.env.ALLOW_REVOCATION_FALLBACK = prevAllowFallback;
    }
  });
});

