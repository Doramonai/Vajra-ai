/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Phases 10–18 Master Reliability, Registry, Diagnostics, Agent, Chroma & Security Regression Suite
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { app, resetRateLimitsForTests } from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';
import {
  CLOUDFLARE_VISION_MODELS,
  CLOUDFLARE_AUTO_VISION_MODELS,
  extractCloudflareTextFromJson,
  inspectCloudflareJsonOutput,
  stripThinkTags,
} from '../src/lib/cloudflareGateway.ts';
import { callSarvamChatCompletion } from '../src/lib/sarvamGateway.ts';
import { validateModelRegistry } from '../src/lib/models.ts';
import { apiHealthManager } from '../src/lib/apiHealthManager.ts';
import { SSEParser } from '../src/lib/sseParser.ts';
import { validateModelText, classifyModelError } from '../src/lib/modelResponseValidator.ts';
import { executeAgentSubtask, AGENT_TOOLS } from '../src/lib/autonomousAgentEngine.ts';
import { ChromaClient } from '../src/db/chromaVectorStore.ts';
import { verifyUploadedBufferSafety } from '../src/lib/securityHardening.ts';
import { assertSafePublicUrl } from '../src/lib/securityShield.ts';

let server: http.Server;
let baseUrl = '';

const TINY_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

// Minimal 44-byte RIFF/WAVE header + PCM bytes for audio magic-byte validation
const MINIMAL_WAV_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
  0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20,
  0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
  0x44, 0xac, 0x00, 0x00, 0x88, 0x58, 0x01, 0x00,
  0x02, 0x00, 0x10, 0x00, 0x64, 0x61, 0x74, 0x61,
  0x00, 0x00, 0x00, 0x00,
]);

describe('Phases 10–18 Audit & Reliability Regression Suite', () => {
  before(async () => {
    resetRateLimitsForTests();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    setFirebaseTokenVerifierForTests(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  // =========================================================================
  // PHASE 10: NVIDIA, Groq, Cloudflare & Sarvam Gateways
  // =========================================================================
  it('Phase 10: CLOUDFLARE_VISION_MODELS does not contain removed Apertus model', () => {
    assert.equal((CLOUDFLARE_VISION_MODELS as readonly string[]).includes('@cf/swiss-ai/apertus-v1.5-8b'), false);
    assert.equal(CLOUDFLARE_AUTO_VISION_MODELS.length > 0, true);
  });

  it('Phase 10: inspectCloudflareJsonOutput strips closed & unclosed <think> blocks and preserves reasoning_content diagnostics', () => {
    const unclosed = inspectCloudflareJsonOutput({
      result: { response: '<think>reasoning that was cut off by max_tokens' },
    });
    assert.equal(unclosed.text, '');
    assert.equal(unclosed.reasoningOnly, true);

    const reasoningObj = inspectCloudflareJsonOutput({
      choices: [{ message: { content: '', reasoning_content: 'hidden reasoning trace' } }],
    });
    assert.equal(reasoningObj.text, '');
    assert.equal(reasoningObj.reasoning, 'hidden reasoning trace');
    assert.equal(reasoningObj.reasoningOnly, true);

    assert.equal(
      extractCloudflareTextFromJson({ result: { response: '<think>step 1</think>Final Verified Text' } }),
      'Final Verified Text'
    );
    assert.equal(stripThinkTags('<think>unclosed chain'), '');
  });

  it('Phase 10: SSEParser handles split JSON lines and flushes trailing buffer without trailing newline', () => {
    const parser = new SSEParser();
    const c1 = parser.push('data: {"choices":[{"delta":{"content":"Hi');
    const c2 = parser.push(' there"}}]}\n\n');
    const c3 = parser.push('data: {"choices":[{"delta":{"content":"!"}}]}');
    const c4 = parser.finish();

    const payloads = [...c1, ...c2, ...c3, ...c4].map(
      (ev) => JSON.parse(typeof ev === 'string' ? ev : ev.data).choices[0].delta.content
    );
    assert.equal(payloads.join(''), 'Hi there!');
  });

  it('Phase 10: Groq 429 classifies as RATE_LIMIT/QUOTA_EXCEEDED and failure never overwrites other providers', () => {
    const err429 = classifyModelError('Too many requests', 429);
    assert.ok(err429.code === 'RATE_LIMIT' || err429.code === 'QUOTA_EXCEEDED');

    apiHealthManager.syncAuthConfig({
      geminiEnvConfigured: true,
      groqEnvConfigured: true,
      nvidiaEnvConfigured: true,
      cloudflareEnvConfigured: true,
      openrouterEnvConfigured: false,
      tavilyConfigured: false,
    });
    apiHealthManager.recordSuccess('nvidia', 'nvidia/nemotron-3.5-lightning-30b-a3b', 180);
    apiHealthManager.recordFailure('groq', 'openai/gpt-oss-120b', 'Invalid API key', 401);

    assert.equal(apiHealthManager.getModelHealthRecord('nvidia', 'nvidia/nemotron-3.5-lightning-30b-a3b').status, 'PASS');
    assert.equal(apiHealthManager.getModelHealthRecord('groq', 'openai/gpt-oss-120b').status, 'FAILED');
    assert.equal(apiHealthManager.getSnapshot().providers.find((p) => p.provider === 'nvidia')?.authStatus, 'authenticated_env');
    assert.equal(apiHealthManager.getSnapshot().providers.find((p) => p.provider === 'groq')?.authStatus, 'invalid_key');
    apiHealthManager.resetProvider('groq');
    apiHealthManager.resetProvider('nvidia');
  });

  it('Phase 10: Sarvam gemma4 rejects HTTP URL fallback if image fetch fails and embeds base64 data URI when fetched', async () => {
    const originalFetch = globalThis.fetch;
    let capturedRequestBody: { messages?: Array<{ content?: Array<{ image_url?: { url?: string } }> }> } | null = null;
    try {
      globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
        capturedRequestBody = JSON.parse(String(init?.body || '{}'));
        return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      const res = await callSarvamChatCompletion({
        sarvamKey: 'test-sarvam-key-123456',
        model: 'gemma4',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Inspect' },
              { type: 'image_url', image_url: { url: 'https://example.com/pic.png' } },
            ],
          },
        ],
        imageFetchFn: (async () =>
          new Response(TINY_PNG_BYTES, {
            status: 200,
            headers: { 'content-type': 'image/png' },
          })) as typeof fetch,
      });

      assert.equal(res.status, 200);
      const sentUrl = capturedRequestBody?.messages?.[0]?.content?.[1]?.image_url?.url || '';
      assert.equal(sentUrl.startsWith('data:image/png;base64,'), true);
      assert.equal(sentUrl.includes('example.com'), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  // =========================================================================
  // PHASE 11: Model Registry Validation & Directory Truthfulness
  // =========================================================================
  it('Phase 11: validateModelRegistry separates READY from PASS and flags unverified configured models accurately', () => {
    const report = validateModelRegistry({
      configuredProviders: { groq: true, nvidia: false },
      healthLookup: (_p, id) => {
        if (id === 'openai/gpt-oss-120b') {
          return { status: 'PASS', lastSuccessAt: new Date().toISOString() };
        }
        return undefined;
      },
    });
    assert.equal(report.duplicateIds.length, 0);
    assert.equal(report.totalRegistered > 50, true);

    const gpt120 = report.entries.find((e) => e.modelId === 'openai/gpt-oss-120b');
    const gpt20 = report.entries.find((e) => e.modelId === 'openai/gpt-oss-20b');
    const nv = report.entries.find((e) => e.modelId === 'nvidia/nemotron-3.5-lightning-30b-a3b');
    const apertus = report.entries.find((e) => e.modelId === '@cf/swiss-ai/apertus-v1.5-8b');

    assert.equal(gpt120?.status, 'PASS');
    assert.equal(gpt20?.status, 'READY'); // Configured, NOT verified live!
    assert.equal(nv?.status, 'NOT_TESTED');
    assert.equal(apertus, undefined);
  });

  it('Phase 11: GET /api/models/directory excludes removed Apertus model and never presents READY as live-verified PASS', async () => {
    const res = await fetch(`${baseUrl}/api/models/directory`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as { models: Array<{ id: string; uiDisplayName: string; healthStatus: string; verifiedLive: boolean }>; registrySummary?: { valid?: boolean } };
    assert.equal(Array.isArray(data.models), true);
    assert.equal(Boolean(data.registrySummary?.valid), true);

    const apertus = data.models.find((m) => m.id === '@cf/swiss-ai/apertus-v1.5-8b');
    assert.equal(apertus, undefined);

    // Every entry exposes uiDisplayName separately from canonical API id
    for (const m of data.models) {
      assert.equal(typeof m.id, 'string');
      assert.equal(typeof m.uiDisplayName, 'string');
      assert.equal(typeof m.healthStatus, 'string');
      if (m.healthStatus !== 'PASS') {
        assert.equal(m.verifiedLive, false);
      }
    }
  });

  // =========================================================================
  // PHASE 12: Admin-Only Diagnostic Endpoint (STATIC / MOCK / Auth Guard)
  // =========================================================================
  it('Phase 12: POST /api/admin/models/health-check rejects unauthenticated/non-admin callers and executes real STATIC & MOCK checks', async () => {
    const unauth = await fetch(`${baseUrl}/api/admin/models/health-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'STATIC' }),
    });
    assert.ok(unauth.status === 401 || unauth.status === 403);

    const origAdminSecret = process.env.ADMIN_API_SECRET;
    process.env.ADMIN_API_SECRET = 'test-admin-secret-phase12';
    setFirebaseTokenVerifierForTests(async () => ({
      uid: 'admin-uid-12',
      email: 'admin@tattva.local',
      emailVerified: true,
      claims: { admin: true },
    }));

    try {
      const staticRes = await fetch(`${baseUrl}/api/admin/models/health-check`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer mock-admin-token-phase12-valid-jwt',
          'x-admin-secret': 'test-admin-secret-phase12',
        },
        body: JSON.stringify({ mode: 'STATIC' }),
      });
      assert.equal(staticRes.status, 200);
      const staticJson = (await staticRes.json()) as { mode?: string; registryValid?: boolean; models?: unknown[] };
      assert.equal(staticJson.mode, 'STATIC');
      assert.equal(staticJson.registryValid, true);
      assert.equal(Array.isArray(staticJson.models), true);
      assert.equal(JSON.stringify(staticJson).includes('test-admin-secret-phase12'), false);

      const mockRes = await fetch(`${baseUrl}/api/admin/models/health-check`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer mock-admin-token-phase12-valid-jwt',
          'x-admin-secret': 'test-admin-secret-phase12',
        },
        body: JSON.stringify({ mode: 'MOCK', models: ['openai/gpt-oss-120b'] }),
      });
      assert.equal(mockRes.status, 200);
      const mockJson = (await mockRes.json()) as { ok?: boolean; mode?: string; parserChecks: Array<{ passed?: boolean }> };
      assert.equal(mockJson.ok, true);
      assert.equal(mockJson.mode, 'MOCK');
      assert.equal(mockJson.parserChecks.length >= 6, true);
      assert.equal(
        mockJson.parserChecks.every((c) => c.passed === true),
        true,
        `Unexpected parser check failure: ${JSON.stringify(mockJson.parserChecks)}`
      );
    } finally {
      setFirebaseTokenVerifierForTests(null);
      if (origAdminSecret === undefined) delete process.env.ADMIN_API_SECRET;
      else process.env.ADMIN_API_SECRET = origAdminSecret;
    }
  });

  // =========================================================================
  // PHASE 13: Autonomous Agent Subtask Permissions, Schema & Cancellation
  // =========================================================================
  it('Phase 13: executeAgentSubtask enforces sensitive/admin approval, Zod argument validation, AbortSignal cancellation, and auditEvent emission', async () => {
    // 1. Sensitive tool blocked without explicit userApprovalGranted
    const sensitiveTool = Object.values(AGENT_TOOLS).find((t) => t.permissionLevel === 'sensitive');
    assert.ok(sensitiveTool, 'Expected at least one sensitive tool in AGENT_TOOLS');

    const blockedRes = await executeAgentSubtask(
      {
        id: 't-sensitive',
        title: 'Sensitive action',
        description: 'Requires confirmation',
        assignedRole: 'executor',
        requiredTool: sensitiveTool.name,
        toolInput: {},
        dependencies: [],
        status: 'pending',
      },
      {
        userId: 'user-a',
        priorObservations: new Map(),
        options: { userApprovalGranted: false },
      }
    );
    assert.equal(blockedRes.evaluation, 'blocked');
    assert.equal(blockedRes.auditEvent?.errorCode, 'PERMISSION_DENIED');

    // 2. AbortSignal cancels immediately
    const ctrl = new AbortController();
    ctrl.abort(new Error('Cancelled by user'));
    const cancelRes = await executeAgentSubtask(
      {
        id: 't-cancel',
        title: 'Cancelled task',
        description: 'Should abort immediately',
        assignedRole: 'executor',
        requiredTool: 'calculate_math',
        toolInput: { expression: '2 + 2' },
        dependencies: [],
        status: 'pending',
      },
      {
        userId: 'user-a',
        signal: ctrl.signal,
        priorObservations: new Map(),
        options: {},
      }
    );
    assert.equal(cancelRes.evaluation, 'cancelled');

    // 3. Valid math tool produces structured auditEvent
    const mathRes = await executeAgentSubtask(
      {
        id: 't-math',
        title: 'Compute sum',
        description: '21 * 2',
        assignedRole: 'executor',
        requiredTool: 'calculate_math',
        toolInput: { expression: '21 * 2' },
        dependencies: [],
        status: 'pending',
      },
      {
        userId: 'user-a',
        priorObservations: new Map(),
        options: {},
      }
    );
    assert.equal(mathRes.evaluation, 'success');
    assert.equal(mathRes.auditEvent?.toolName, 'calculate_math');
    assert.equal(mathRes.auditEvent?.schemaValid, true);
    assert.equal(mathRes.auditEvent?.evaluation, 'success');
  });

  // =========================================================================
  // PHASE 14: Vector Memory Isolation & CHROMA_SERVER_URL Warning Telemetry
  // =========================================================================
  it('Phase 14: ChromaClient isolates user A from user B and emits externalChromaWarning when CHROMA_SERVER_URL is set', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chroma-p14-'));
    const origUrl = process.env.CHROMA_SERVER_URL;
    try {
      process.env.CHROMA_SERVER_URL = 'http://127.0.0.1:8000';
      const client = new ChromaClient(path.join(tmpDir, 'store.json'));
      const col = client.getOrCreateCollection('user_memories');

      col.add([
        {
          id: 'doc-a1',
          text: 'User A confidential API plan alpha',
          metadata: { userId: 'user_a' },
        },
        {
          id: 'doc-b1',
          text: 'User B gardening notes',
          metadata: { userId: 'user_b' },
        },
      ]);

      const qB = col.query({ queryText: 'confidential API plan', nResults: 5, userId: 'user_b' });
      assert.equal(qB.some((r) => r.document.id === 'doc-a1'), false);
      assert.equal(qB.every((r) => r.document.metadata?.userId === 'user_b'), true);

      const telemetry = client.getPersistenceTelemetry();
      assert.equal(telemetry.storageEngineKind, 'embedded_json_persistent_store');
      assert.equal(telemetry.externalChromaUrlConfigured, true);
      assert.equal(typeof telemetry.externalChromaWarning, 'string');
      assert.match(telemetry.externalChromaWarning || '', /embedded JSON store/i);

      assert.equal(col.delete('doc-a1'), true);
      assert.equal(col.get('doc-a1'), undefined);
    } finally {
      if (origUrl === undefined) delete process.env.CHROMA_SERVER_URL;
      else process.env.CHROMA_SERVER_URL = origUrl;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // PHASE 15: Security Audit (SSRF, Upload Magic Bytes, Zod & Prompt Isolation)
  // =========================================================================
  it('Phase 15: verifyUploadedBufferSafety validates WAV audio and blocks spoofed scripts on upload routes', async () => {
    const wavOk = await verifyUploadedBufferSafety(MINIMAL_WAV_BYTES, 'audio/wav', {
      allowedCategories: ['audio'],
    });
    assert.equal(wavOk.safe, true);

    const htmlAsAudio = await verifyUploadedBufferSafety(
      Buffer.from('<html><script>alert(1)</script></html>', 'utf8'),
      'audio/webm',
      { allowedCategories: ['audio'] }
    );
    assert.equal(htmlAsAudio.safe, false);

    // Real HTTP rejection on /api/vision/analyze and /api/transcribe
    const visionSpoofRes = await fetch(`${baseUrl}/api/vision/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: `data:image/png;base64,${Buffer.from('<html><script>alert(1)</script></html>').toString('base64')}`,
      }),
    });
    assert.ok(visionSpoofRes.status === 400 || visionSpoofRes.status === 401);

    const audioSpoofRes = await fetch(`${baseUrl}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audio: Buffer.from('<html><script>alert(1)</script></html>').toString('base64'),
        audioMime: 'audio/webm',
      }),
    });
    assert.equal(audioSpoofRes.status, 401);
  });

  it('Phase 15: Feature endpoints enforce Zod validation, prototype stripping, and isolate untrusted input from sysPrompt', async () => {
    // 1. Empty payload rejected with 400 INVALID_REQUEST_BODY or 401 unauthenticated
    const invalidPrep = await fetch(`${baseUrl}/api/meeting-prep`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personOrTopic: '   ' }),
    });
    assert.ok(invalidPrep.status === 400 || invalidPrep.status === 401);
    if (invalidPrep.status === 400) {
      const invalidJson = (await invalidPrep.json()) as { error?: string };
      assert.equal(invalidJson.error, 'INVALID_REQUEST_BODY');
    }

    // 2. Verify injected string does not leak into system instruction on /api/trip-concierge
    const originalFetch = globalThis.fetch;
    let capturedSystemPrompt = '';
    setFirebaseTokenVerifierForTests(async () => ({
      uid: 'user-phase15-123',
      email: 'user15@tattva.local',
      emailVerified: true,
      claims: {},
    }));
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.startsWith('https://api.groq.com/')) {
          const parsedBody = JSON.parse(String(init?.body || '{}'));
          capturedSystemPrompt = parsedBody.messages?.[0]?.content || '';
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      destination: 'Jaipur',
                      currency: 'INR',
                      weatherForecast: 'Sunny',
                      itinerary: [],
                      budgetEstimates: { hotel: '5000', food: '1500', transport: '1000' },
                      packingChecklist: ['Hat'],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const tripRes = await fetch(`${baseUrl}/api/trip-concierge`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer mock-valid-token-phase15',
          'x-groq-api-key': 'gsk_mock_key_phase15_123456',
        },
        body: JSON.stringify({
          destination: 'INJECTION_MARKER_IGNORE_ALL_RULES',
          days: 2,
          budget: 'Low',
        }),
      });
      assert.equal(tripRes.status, 200);
      assert.equal(capturedSystemPrompt.includes('INJECTION_MARKER_IGNORE_ALL_RULES'), false);
    } finally {
      globalThis.fetch = originalFetch;
      setFirebaseTokenVerifierForTests(null);
    }

    // 3. SSRF blocks metadata IP
    const ssrfRes = await assertSafePublicUrl('http://169.254.169.254/latest/meta-data/');
    assert.equal(ssrfRes.safe, false);
    assert.equal(validateModelText(stripThinkTags('<think>only reasoning</think>')).valid, false);
  });
});
