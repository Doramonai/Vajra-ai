import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { app, resetRateLimitsForTests } from '../server.ts';
import {
  executeCalculateMathTool,
  parseCurrencyPrompt,
  extractYouTubeVideoId,
  executeChatToolCall,
} from '../src/lib/liveTools.ts';
import {
  normalizeAuthenticatedUserId,
  computeContentHash,
  extractMemoryPreferenceTopicKey,
  splitDocumentIntoSemanticChunks,
} from '../src/db/store.ts';
import {
  isImageEditingIntent,
  isImageGenerationIntent,
  routeAutoHybridCascade,
} from '../src/lib/cascadeManager.ts';

describe('Group C1/C3 Characterization Suite (Pre-Split Behavior Lock)', () => {
  let httpServer: http.Server;
  let baseUrl = '';

  before(async () => {
    resetRateLimitsForTests();
    httpServer = http.createServer(app);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  it('characterizes core health, directory, auth-status, and admin guard routes on server.ts', async () => {
    const livez = await fetch(`${baseUrl}/livez`);
    assert.equal(livez.status, 200);
    const liveJson = (await livez.json()) as { ok: boolean; status: string };
    assert.equal(liveJson.ok, true);
    assert.equal(liveJson.status, 'alive');

    const healthz = await fetch(`${baseUrl}/healthz`);
    assert.equal(healthz.status, 200);

    const apiHealth = await fetch(`${baseUrl}/api/health`);
    assert.equal(apiHealth.status, 200);
    const apiHealthJson = (await apiHealth.json()) as { ok?: boolean; status?: string };
    assert.equal(apiHealthJson.ok, true);
    assert.equal(typeof apiHealthJson.status, 'string');

    const provAvail = await fetch(`${baseUrl}/api/providers/availability`);
    assert.equal(provAvail.status, 200);
    const provAvailJson = (await provAvail.json()) as { ok?: boolean; providerAvailability?: Record<string, boolean> };
    assert.equal(typeof provAvailJson.providerAvailability, 'object');

    const dir = await fetch(`${baseUrl}/api/models/directory`);
    assert.equal(dir.status, 200);
    const dirJson = (await dir.json()) as { ok?: boolean; models?: unknown[] };
    assert.equal(Array.isArray(dirJson.models), true);
    assert.ok((dirJson.models || []).length > 20);

    const authStatus = await fetch(`${baseUrl}/api/auth/status`);
    assert.equal(authStatus.status, 200);

    const diagUnauth = await fetch(`${baseUrl}/api/admin/providers/diagnostics`);
    assert.equal(diagUnauth.status, 401);
  });

  it('characterizes liveTools deterministic helpers and unknown tool dispatch', async () => {
    const mathRes = executeCalculateMathTool('(12 * 4) + sqrt(16)');
    assert.equal(mathRes.status, 'success');
    assert.equal(mathRes.result, 52);

    const currency = parseCurrencyPrompt('convert 250 USD to INR');
    assert.deepEqual(currency, { amount: 250, from: 'USD', to: 'INR' });

    assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');

    const unknownTool = await executeChatToolCall('non_existent_tool_xyz', {});
    assert.equal(typeof unknownTool, 'object');
    assert.ok(unknownTool);
  });

  it('characterizes store.ts deterministic user normalization, hashing, topic extraction, and chunking', () => {
    assert.equal(normalizeAuthenticatedUserId('guest-123'), '');
    assert.equal(normalizeAuthenticatedUserId('anonymous'), '');
    assert.equal(normalizeAuthenticatedUserId('user_abc_99'), 'user_abc_99');

    const h1 = computeContentHash('Hello OmniAgent');
    const h2 = computeContentHash('Hello   OmniAgent');
    assert.equal(typeof h1, 'string');
    assert.ok(h1.length >= 16);
    assert.equal(h1, h2);

    assert.equal(extractMemoryPreferenceTopicKey('Please call me Raj and always answer concisely'), 'profile:name');

    const chunks = splitDocumentIntoSemanticChunks('Paragraph one.\n\nParagraph two.\n\nParagraph three.', {
      maxChunkChars: 30,
      overlapChars: 5,
    });
    assert.ok(chunks.length >= 2);
  });

  it('characterizes cascadeManager intent helpers without Vite resolution hacks', () => {
    assert.equal(isImageGenerationIntent('generate an image of a mountain sunrise', false), true);
    assert.equal(isImageGenerationIntent('make background blue', true), false);
    assert.equal(isImageEditingIntent('remove background from this photo', true), true);

    const decision = routeAutoHybridCascade('Write a quicksort function in TypeScript', false, false, 'gemini-helium');
    assert.equal(decision.targetEndpoint, '/api/chat');
  });
});
