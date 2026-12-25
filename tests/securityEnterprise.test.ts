import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  app,
  resetRateLimitsForTests,
  parseTrustProxySetting,
  resolveClientIpFromParts,
} from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';
import { chromaDb } from '../src/db/chromaVectorStore.ts';
import {
  archiveTurnRecord,
  archiveDocumentArtifact,
  registerSessionFile,
  updateSessionFileSummary,
  getSessionFiles,
  getSessionUploadedInventory,
  querySessionArtifactChunks,
  queryRagMemoryRecords,
  getSummarizedContextRecords,
  getMitraLiveRecalledMemories,
  saveWeakTopicMemory,
  getWeakTopicsForUser,
  recordSilentReactionFeedback,
  getAdaptiveUserProfile,
  buildSilentAdaptiveRagContext,
  searchMemoryMessages,
  getChromaBackupSnapshot,
  restoreChromaBackupSnapshot,
} from '../src/db/store.ts';

let httpServer: http.Server;
let baseUrl = '';
let initialBackupSnapshot: ReturnType<typeof getChromaBackupSnapshot>;
let savedAdminSecret: string | undefined;

async function apiReq(
  path: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
    rawBody?: string;
  } = {}
): Promise<{ status: number; headers: Headers; json: Record<string, unknown> | null; text: string }> {
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  let bodyPayload: string | undefined;
  if (typeof options.rawBody === 'string') {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    bodyPayload = options.rawBody;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    bodyPayload = JSON.stringify(options.body);
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || (bodyPayload !== undefined ? 'POST' : 'GET'),
    headers,
    body: bodyPayload,
  });

  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

const TOKENS = {
  userA: 'valid-firebase-id-token-user-a-0001',
  userB: 'valid-firebase-id-token-user-b-0002',
  admin: 'valid-firebase-id-token-admin-9999',
  expired: 'expired-firebase-id-token-000001',
  revoked: 'revoked-firebase-id-token-000002',
  invalid: 'invalid-firebase-id-token-000003',
};

describe('Enterprise Security Hardening Suite', () => {
  before(async () => {
    initialBackupSnapshot = getChromaBackupSnapshot();
    savedAdminSecret = process.env.ADMIN_API_SECRET;
    process.env.ADMIN_API_SECRET = 'enterprise-test-admin-secret-9988';

    setFirebaseTokenVerifierForTests(async (rawToken: string) => {
      if (rawToken === TOKENS.userA) {
        return {
          uid: 'user-sec-a',
          email: 'usera@example.com',
          emailVerified: true,
          claims: {},
        };
      }
      if (rawToken === TOKENS.userB) {
        return {
          uid: 'user-sec-b',
          email: 'userb@example.com',
          emailVerified: true,
          claims: {},
        };
      }
      if (rawToken === TOKENS.admin) {
        return {
          uid: 'admin-sec-1',
          email: 'admin@example.com',
          emailVerified: true,
          claims: { admin: true },
        };
      }
      if (rawToken === TOKENS.expired) {
        const err = new Error('Firebase ID token has expired.') as Error & { code?: string };
        err.code = 'auth/id-token-expired';
        throw err;
      }
      if (rawToken === TOKENS.revoked) {
        const err = new Error('Firebase ID token has been revoked.') as Error & { code?: string };
        err.code = 'auth/id-token-revoked';
        throw err;
      }
      const err = new Error('Decoding Firebase ID token failed.') as Error & { code?: string };
      err.code = 'auth/argument-error';
      throw err;
    });

    httpServer = http.createServer(app);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    setFirebaseTokenVerifierForTests(null);
    if (savedAdminSecret === undefined) {
      delete process.env.ADMIN_API_SECRET;
    } else {
      process.env.ADMIN_API_SECRET = savedAdminSecret;
    }
    try {
      restoreChromaBackupSnapshot(initialBackupSnapshot, 'replace');
      chromaDb.flushSync();
    } catch {
      // ignore cleanup error
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  it('1. Rejects unauthenticated requests (401) across all protected memory/user endpoints even with spoofed headers/body/query', async () => {
    const spoofHeaders = { 'x-user-id': 'victim-uid', 'x-user-email': 'victim@example.com' };
    const checks = [
      () => apiReq('/api/memory/search?userId=victim-uid&q=secret', { headers: spoofHeaders }),
      () => apiReq('/api/memory/search', { method: 'POST', headers: spoofHeaders, body: { userId: 'victim-uid', topic: 'secret' } }),
      () => apiReq('/api/memory/save', { method: 'POST', headers: spoofHeaders, body: { userId: 'victim-uid', text: 'secret note' } }),
      () => apiReq('/api/rag/memory', { method: 'POST', headers: spoofHeaders, body: { userId: 'victim-uid', tokens: ['secret'] } }),
      () => apiReq('/api/session-files?userId=victim-uid&sessionId=s1', { headers: spoofHeaders }),
      () => apiReq('/api/memory/weak-topics?userId=victim-uid', { headers: spoofHeaders }),
      () => apiReq('/api/memory/weak-topic', { method: 'POST', headers: spoofHeaders, body: { userId: 'victim-uid', topic: 'math' } }),
      () => apiReq('/api/memory/reaction', { method: 'POST', headers: spoofHeaders, body: { userId: 'victim-uid', messageId: 'm1', emoji: '👍' } }),
      () => apiReq('/api/memory/profile?userId=victim-uid', { headers: spoofHeaders }),
      () => apiReq('/api/users/sync', { method: 'POST', headers: spoofHeaders, body: { uid: 'victim-uid', email: 'victim@example.com' } }),
      () => apiReq('/api/live/save-memory', { method: 'POST', headers: spoofHeaders, body: { userId: 'victim-uid', transcript: 'hello' } }),
      () => apiReq('/api/chroma/memory/fake-mem-id', { method: 'PUT', headers: spoofHeaders, body: { text: 'hijack' } }),
      () => apiReq('/api/chroma/memory/fake-mem-id', { method: 'DELETE', headers: spoofHeaders }),
    ];

    for (const runCheck of checks) {
      const res = await runCheck();
      assert.equal(res.status, 401, `Expected 401, got ${res.status} (${res.text})`);
    }
  });

  it('2. Rejects invalid, expired, and revoked Firebase tokens (401) on protected routes and /chat endpoints', async () => {
    for (const badToken of ['short-bad', TOKENS.invalid, TOKENS.expired, TOKENS.revoked]) {
      const memRes = await apiReq('/api/memory/profile', { token: badToken });
      assert.equal(memRes.status, 401);

      const chatRes = await apiReq('/api/chat', {
        method: 'POST',
        token: badToken,
        body: { prompt: 'hello' },
      });
      assert.equal(chatRes.status, 401);

      const legacyChatRes = await apiReq('/chat', {
        method: 'POST',
        token: badToken,
        body: { prompt: 'hello' },
      });
      assert.equal(legacyChatRes.status, 401);
    }
  });

  it('3. Enforces strict cross-user isolation on reads, updates, deletions, and session files', async () => {
    const uniqueToken = `enterprise-secret-alpha-${Date.now()}`;

    // Save private memory turn + session file + weak topic + reaction + artifact for User A
    const saveRes = await apiReq('/api/memory/save', {
      method: 'POST',
      token: TOKENS.userA,
      body: {
        sessionId: 'shared-conv-1',
        userQuery: `Private medical secret ${uniqueToken} belonging strictly to User A.`,
        aiResponse: `Stored confidential response ${uniqueToken} for User A.`,
      },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json.status, 'success');

    await archiveTurnRecord({
      userId: 'user-sec-a',
      sessionId: 'shared-conv-1',
      userPrompt: `My confidential tax ID is ${uniqueToken}`,
      modelReply: `Noted confidential tax record ${uniqueToken}`,
      modelName: 'gpt-oss-120b',
      provider: 'groq',
      latencyMs: 50,
      sourceType: 'chat',
    });

    await archiveDocumentArtifact({
      userId: 'user-sec-a',
      sessionId: 'shared-conv-1',
      conversationId: 'shared-conv-1',
      fileName: 'secret-plan.txt',
      artifactType: 'book_document',
      content: `Top secret launch blueprint ${uniqueToken}`,
    });

    await registerSessionFile({
      userId: 'user-sec-a',
      conversationId: 'shared-conv-1',
      fileName: 'report.pdf',
      mimeType: 'application/pdf',
      fullText: `Full confidential document text ${uniqueToken}`,
      summary: `User A confidential summary ${uniqueToken}`,
    });

    await saveWeakTopicMemory({
      userId: 'user-sec-a',
      topic: `Quantum Cryptography ${uniqueToken}`,
      question: `Explain ${uniqueToken}`,
      explanation: 'User A specific weak note',
    });

    await recordSilentReactionFeedback({
      userId: 'user-sec-a',
      sessionId: 'shared-conv-1',
      messageId: 'msg-a-1',
      emoji: '👍',
      action: 'set',
      aiResponseExcerpt: `Reaction text ${uniqueToken}`,
    });

    // User A can retrieve their own records
    const searchA = await apiReq('/api/memory/search', {
      method: 'POST',
      token: TOKENS.userA,
      body: { topic: uniqueToken },
    });
    assert.equal(searchA.status, 200);
    const matchedItemA = (searchA.json?.items as Array<{ id?: string; text?: string }>).find((i) => String(i.text).includes(uniqueToken));
    assert.ok(matchedItemA, 'User A should see their own memory record');
    const savedMemId = matchedItemA.id as string;
    assert.ok(savedMemId);

    // User B tries to read User A's records via HTTP endpoints (even spoofing User A ID in headers/body/query)
    const spoofA = { 'x-user-id': 'user-sec-a' };

    const searchB = await apiReq('/api/memory/search', {
      method: 'POST',
      token: TOKENS.userB,
      headers: spoofA,
      body: { userId: 'user-sec-a', topic: uniqueToken },
    });
    assert.equal(searchB.status, 200);
    assert.equal(searchB.json.items.length, 0, 'User B must NEVER retrieve User A memories');

    const ragB = await apiReq('/api/rag/memory', {
      method: 'POST',
      token: TOKENS.userB,
      headers: spoofA,
      body: { userId: 'user-sec-a', prompt: uniqueToken },
    });
    assert.equal(ragB.status, 200);
    assert.equal(ragB.json.itemCount, 0, 'User B must NEVER retrieve User A RAG matches');
    assert.ok(!String(ragB.json.memoryAnchorString || '').includes(uniqueToken));

    const filesB = await apiReq('/api/session-files?userId=user-sec-a&sessionId=shared-conv-1', {
      token: TOKENS.userB,
      headers: spoofA,
    });
    assert.equal(filesB.status, 200);
    assert.equal(filesB.json.sessionFiles.length, 0, 'User B must NEVER list User A session files');

    const weakB = await apiReq('/api/memory/weak-topics?userId=user-sec-a', {
      token: TOKENS.userB,
      headers: spoofA,
    });
    assert.equal(weakB.status, 200);
    assert.equal(weakB.json.weakTopics.length, 0, 'User B must NEVER read User A weak topics');

    // User B registering same fileName in same conversationId must NOT overwrite User A's file
    await registerSessionFile({
      userId: 'user-sec-b',
      conversationId: 'shared-conv-1',
      fileName: 'report.pdf',
      mimeType: 'application/pdf',
      fullText: 'User B own file content',
      summary: 'User B own file summary',
    });
    await updateSessionFileSummary('shared-conv-1', 'report.pdf', 'User B updated summary', 'user-sec-b');

    const userAFiles = await getSessionFiles('shared-conv-1', 'user-sec-a');
    assert.equal(userAFiles.length, 1);
    assert.ok(userAFiles[0].summary.includes(uniqueToken), 'User A file summary must remain intact');

    // User B tries cross-user PUT and DELETE on User A's memory record -> 403 Forbidden
    const putB = await apiReq(`/api/chroma/memory/${encodeURIComponent(savedMemId)}`, {
      method: 'PUT',
      token: TOKENS.userB,
      body: { text: 'Corrupted by User B' },
    });
    assert.equal(putB.status, 403);

    const delB = await apiReq(`/api/chroma/memory/${encodeURIComponent(savedMemId)}`, {
      method: 'DELETE',
      token: TOKENS.userB,
    });
    assert.equal(delB.status, 403);

    // Verify User A's memory was neither modified nor deleted
    const verifyA = await apiReq('/api/memory/search', {
      method: 'POST',
      token: TOKENS.userA,
      body: { topic: uniqueToken },
    });
    assert.ok(
      (verifyA.json?.items as Array<{ id?: string; text?: string }>).some((i) => i.id === savedMemId && String(i.text).includes(uniqueToken)),
      'User A record must remain unmodified after User B 403 attempt'
    );

    // Direct store.ts isolation checks
    const recalledB = await getMitraLiveRecalledMemories('user-sec-b');
    assert.ok(!recalledB.some((s) => s.includes(uniqueToken)));
    const ctxB = await getSummarizedContextRecords('user-sec-b', uniqueToken);
    assert.equal(ctxB.dbMessages.length, 0);
    assert.equal(ctxB.memoryRecords.length, 0);
    const invB = await getSessionUploadedInventory('user-sec-b', 'shared-conv-1');
    assert.ok(
      !invB.some((item) => item.fileName === 'secret-plan.txt' || item.preview.includes(uniqueToken)),
      'User B inventory must NEVER include User A artifacts'
    );
    const invClean = await getSessionUploadedInventory('user-sec-clean', 'shared-conv-1');
    assert.equal(invClean.length, 0);
    const chunksB = await querySessionArtifactChunks('user-sec-b', 'shared-conv-1', uniqueToken, 5);
    assert.ok(
      !chunksB.some((c) => c.content.includes(uniqueToken) || c.fileName === 'secret-plan.txt' || c.userId === 'user-sec-a'),
      'User B must NEVER retrieve User A artifact chunks'
    );
    const chunksClean = await querySessionArtifactChunks('user-sec-clean', 'shared-conv-1', uniqueToken, 5);
    assert.equal(chunksClean.length, 0);
    const ragDirectB = await queryRagMemoryRecords([uniqueToken], 'user-sec-b', 'shared-conv-1');
    assert.equal(ragDirectB.length, 0);
    assert.ok(!(await buildSilentAdaptiveRagContext('user-sec-b', uniqueToken)).includes(uniqueToken));
  });

  it('4. Enforces fail-closed anonymous isolation across store.ts and synthetic legacy records', async () => {
    const legacyToken = `legacy-anon-secret-${Date.now()}`;
    chromaDb.getOrCreateCollection('memories').upsert({
      id: `legacy-anon-mem-${Date.now()}`,
      text: `Legacy anonymous conversation ${legacyToken}`,
      metadata: {
        userId: 'anonymous',
        sessionId: 'shared-conv-1',
        userQuery: `Legacy query ${legacyToken}`,
        aiResponse: `Legacy answer ${legacyToken}`,
        createdAt: new Date().toISOString(),
      },
    });
    chromaDb.getOrCreateCollection('messages').upsert({
      id: `legacy-anon-msg-${Date.now()}`,
      text: `Legacy anonymous message ${legacyToken}`,
      metadata: {
        userId: 'anonymous',
        sessionId: 'shared-conv-1',
        role: 'user',
        text: `Legacy anonymous message ${legacyToken}`,
        createdAt: new Date().toISOString(),
      },
    });

    for (const invalidId of [undefined, '', 'anonymous', 'anonymous-device', 'guest', 'guest-999', 'dev_user']) {
      const searchRes = await searchMemoryMessages(legacyToken, invalidId);
      assert.equal(searchRes.items.length, 0);
      const ctxInvalid = await getSummarizedContextRecords(invalidId, legacyToken);
      assert.equal(ctxInvalid.dbMessages.length, 0);
      assert.equal(ctxInvalid.memoryRecords.length, 0);
      assert.equal((await getMitraLiveRecalledMemories(invalidId || '')).length, 0);
      assert.equal((await getSessionFiles('shared-conv-1', invalidId)).length, 0);
      assert.equal((await getSessionUploadedInventory(invalidId, 'shared-conv-1')).length, 0);
      assert.equal((await querySessionArtifactChunks(invalidId || '', 'shared-conv-1', legacyToken, 5)).length, 0);
      assert.equal((await queryRagMemoryRecords([legacyToken], invalidId, 'shared-conv-1')).length, 0);
      assert.equal((await getWeakTopicsForUser(invalidId)).length, 0);
      const adaptiveRes = await getAdaptiveUserProfile(invalidId);
      assert.equal(adaptiveRes.profile, null);
      assert.equal(adaptiveRes.recentSignalsCount, 0);
      assert.ok(!(await buildSilentAdaptiveRagContext(invalidId, legacyToken)).includes(legacyToken));
    }

    // Authenticated User A (who has own records from earlier test) must NEVER see legacy 'anonymous' records
    const authRes = await searchMemoryMessages(legacyToken, 'user-sec-a');
    assert.ok(
      !authRes.items.some((item) => String(item.text).includes(legacyToken)),
      'User A must NEVER receive legacy anonymous records'
    );
    const cleanUserRes = await searchMemoryMessages(legacyToken, 'user-sec-clean-no-docs');
    assert.equal(cleanUserRes.items.length, 0);
  });

  it('5. Blocks unauthorized backup, export, raw file download, and restore (401/403); allows verified admin', async () => {
    const adminEndpoints = [
      { path: '/api/chroma/backup', method: 'GET' },
      { path: '/api/chroma/export', method: 'GET' },
      { path: '/api/chroma/file/primary', method: 'GET' },
      { path: '/api/chroma/file/backup', method: 'GET' },
      { path: '/api/chroma/restore', method: 'POST', body: { mode: 'merge', snapshot: { collections: {} } } },
    ];

    for (const ep of adminEndpoints) {
      const unauth = await apiReq(ep.path, { method: ep.method, body: ep.body });
      assert.equal(unauth.status, 401, `Unauth ${ep.path} must return 401`);

      const regularUser = await apiReq(`${ep.path}?secret=fake`, {
        method: ep.method,
        token: TOKENS.userA,
        headers: { 'x-admin': 'true', 'x-admin-secret': 'wrong-secret' },
        body: ep.body ? { ...ep.body, admin: true } : undefined,
      });
      assert.equal(regularUser.status, 403, `Non-admin user on ${ep.path} must return 403`);
    }

    const adminClaimBackup = await apiReq('/api/chroma/backup', { token: TOKENS.admin });
    assert.equal(adminClaimBackup.status, 200);
    assert.ok(adminClaimBackup.json?.collections);

    const secretHeaderExport = await apiReq('/api/chroma/export', {
      headers: { 'x-admin-secret': 'enterprise-test-admin-secret-9988' },
    });
    assert.equal(secretHeaderExport.status, 200);
    assert.ok(secretHeaderExport.json?.collections);
  });

  it('6. Blocks unauthorized self-healing, diagnostics, proxy logs, and key status endpoints (401/403)', async () => {
    const protectedAdminRoutes = [
      { path: '/api/self-healing/execute-app-heal', method: 'POST' },
      { path: '/api/self-healing/status', method: 'GET' },
      { path: '/api/self-healing/auto-fix', method: 'POST', body: { component: 'test', errorContext: '' } },
      { path: '/api/diagnostics/scan', method: 'GET' },
      { path: '/api/proxy/logs', method: 'GET' },
      { path: '/api/status/keys', method: 'GET' },
      { path: '/api/health/manager', method: 'GET' },
      { path: '/api/litellm/status', method: 'GET' },
      { path: '/api/chroma/health', method: 'GET' },
    ];

    for (const ep of protectedAdminRoutes) {
      const unauth = await apiReq(ep.path, { method: ep.method, body: ep.body });
      assert.equal(unauth.status, 401, `Unauth ${ep.path} must return 401`);

      const regular = await apiReq(ep.path, {
        method: ep.method,
        token: TOKENS.userA,
        body: ep.body,
      });
      assert.equal(regular.status, 403, `Regular user ${ep.path} must return 403`);
    }

    const adminHeal = await apiReq('/api/self-healing/execute-app-heal', {
      method: 'POST',
      token: TOKENS.admin,
    });
    assert.equal(adminHeal.status, 200);
    assert.equal(adminHeal.json.success, true);

    const adminKeys = await apiReq('/api/status/keys', { token: TOKENS.admin });
    assert.equal(adminKeys.status, 200);
    assert.equal(typeof adminKeys.json.geminiConfigured, 'boolean');
  });

  it('7. Enforces burst rate limiting with HTTP 429 and Retry-After header', async () => {
    const prevSensitiveMax = process.env.SENSITIVE_RATE_LIMIT_MAX;
    process.env.SENSITIVE_RATE_LIMIT_MAX = '5';
    resetRateLimitsForTests();

    try {
      for (let i = 1; i <= 5; i++) {
        const res = await apiReq('/api/memory/search', {
          method: 'POST',
          token: TOKENS.userB,
          body: { topic: `rate-check-${i}` },
        });
        assert.notEqual(res.status, 429, `Request ${i} should be within limit of 5`);
      }

      const blocked = await apiReq('/api/memory/search', {
        method: 'POST',
        token: TOKENS.userB,
        body: { topic: 'rate-check-6' },
      });
      assert.equal(blocked.status, 429, '6th request within minute should return 429');
      assert.ok(blocked.headers.get('retry-after'), '429 response must include Retry-After header');
    } finally {
      if (prevSensitiveMax === undefined) {
        delete process.env.SENSITIVE_RATE_LIMIT_MAX;
      } else {
        process.env.SENSITIVE_RATE_LIMIT_MAX = prevSensitiveMax;
      }
      resetRateLimitsForTests();
    }
  });

  it('8. Rejects malformed JSON, invalid schemas, path-injection courseId, and preserves preview-safe headers', async () => {
    // Malformed JSON -> 400 without stack trace
    const malformed = await apiReq('/api/memory/save', {
      method: 'POST',
      token: TOKENS.userA,
      rawBody: '{"text": "unterminated',
    });
    assert.equal(malformed.status, 400);
    assert.ok(!malformed.text.includes('at ') && !malformed.text.includes('server.ts'), 'Must not leak stack traces');

    // Invalid Zod schema payload -> 400
    const badRestore = await apiReq('/api/chroma/restore', {
      method: 'POST',
      token: TOKENS.admin,
      body: { mode: 'invalid-mode' },
    });
    assert.equal(badRestore.status, 400);

    const badImg = await apiReq('/api/generate-image', {
      method: 'POST',
      token: TOKENS.userA,
      body: { aspectRatio: '16:9' },
    });
    assert.equal(badImg.status, 400);

    // Path injection on Classroom courseId -> 400
    const badCourseId = await apiReq('/api/classroom/courses/..%2F..%2Fetc/courseWork', {
      token: TOKENS.userA,
    });
    assert.equal(badCourseId.status, 400);

    // AI Studio iframe compatibility security headers
    const health = await apiReq('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-frame-options'), null, 'X-Frame-Options must stay disabled for preview iframe');
    const csp = health.headers.get('content-security-policy') || '';
    assert.ok(csp.includes('frame-ancestors'), 'CSP must configure frame-ancestors');
    assert.ok(csp.includes('https:') && csp.includes('http:'), 'CSP frame-ancestors must allow iframe preview');
  });

  it('9. Ignores spoofed X-Forwarded-For by default and parses trusted proxies right-to-left', async () => {
    assert.equal(parseTrustProxySetting(undefined), false);
    assert.equal(parseTrustProxySetting('false'), false);
    assert.equal(parseTrustProxySetting('0'), false);
    assert.equal(parseTrustProxySetting('1'), 1);
    assert.deepEqual(parseTrustProxySetting('loopback, 10.0.0.0/8'), ['loopback', '10.0.0.0/8']);

    // Untrusted proxy (default false) ignores attacker-supplied X-Forwarded-For completely
    assert.equal(
      resolveClientIpFromParts('::ffff:198.51.100.77', '1.2.3.4, 5.6.7.8', false),
      '198.51.100.77'
    );

    // 1 trusted hop: parses right-to-left so leftmost spoofed IP cannot bypass limits
    assert.equal(
      resolveClientIpFromParts('::ffff:127.0.0.1', '1.2.3.4, 203.0.113.45', 1),
      '203.0.113.45'
    );

    // Invalid/malicious XFF values fall back safely to socket peer IP
    assert.equal(
      resolveClientIpFromParts('127.0.0.1', 'not-an-ip; drop table', parseTrustProxySetting('loopback')),
      '127.0.0.1'
    );

    // HTTP integration check: rotating spoofed X-Forwarded-For cannot evade IP-keyed rate limiting when TRUST_PROXY=false
    const prevSensitiveMax = process.env.SENSITIVE_RATE_LIMIT_MAX;
    process.env.SENSITIVE_RATE_LIMIT_MAX = '5';
    resetRateLimitsForTests();
    try {
      for (let i = 1; i <= 5; i++) {
        const okRes = await apiReq('/api/memory/search', {
          method: 'POST',
          headers: { 'x-forwarded-for': `198.51.100.${i}` },
          body: { topic: `xff-spoof-${i}` },
        });
        assert.notEqual(okRes.status, 429);
      }
      const blocked = await apiReq('/api/memory/search', {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.250' },
        body: { topic: 'xff-spoof-6' },
      });
      assert.equal(blocked.status, 429, 'Rotating spoofed X-Forwarded-For must NOT bypass rate limiter');
    } finally {
      if (prevSensitiveMax === undefined) delete process.env.SENSITIVE_RATE_LIMIT_MAX;
      else process.env.SENSITIVE_RATE_LIMIT_MAX = prevSensitiveMax;
      resetRateLimitsForTests();
    }
  });
});
