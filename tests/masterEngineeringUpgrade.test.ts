import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { io as ioClient } from 'socket.io-client';
import WebSocket from 'ws';
import { server, resetRateLimitsForTests } from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';
import {
  AGENT_TOOLS,
  executeAgentSubtask,
  planAgentTask,
  runAutonomousAgent,
  type AgentSubtask,
} from '../src/lib/autonomousAgentEngine.ts';
import { executeChatToolCall } from '../src/lib/liveTools.ts';
import { validateLiveWsClientMessage } from '../src/lib/liveWsProtocol.ts';
import { prepareRunnableHtmlDocument } from '../src/utils/widgetRuntime.ts';

let baseUrl = '';
let wsBaseUrl = '';

const TOKENS = {
  validUser: 'master-upgrade-valid-user-token-001',
  badUser: 'master-upgrade-invalid-token-999',
  expiredUser: 'master-upgrade-expired-token-000',
};

async function apiJson(
  path: string,
  options: { method?: string; token?: string; body?: any } = {}
): Promise<{ status: number; json: any; text: string }> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || (body ? 'POST' : 'GET'),
    headers,
    body,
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

describe('Master Engineering Upgrade Regression Suite (Phases 1-10)', () => {
  before(async () => {
    resetRateLimitsForTests();
    setFirebaseTokenVerifierForTests(async (rawToken: string) => {
      if (rawToken === TOKENS.validUser) {
        return {
          uid: 'master-upgrade-test-uid',
          email: 'master-upgrade@example.com',
          emailVerified: true,
          claims: {},
        };
      }
      if (rawToken === TOKENS.expiredUser) {
        const err: any = new Error('Firebase ID token has expired.');
        err.code = 'auth/id-token-expired';
        throw err;
      }
      const err: any = new Error('Invalid or expired Firebase ID token');
      err.code = 'auth/argument-error';
      throw err;
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  });

  it('1. Registers permissionLevel across all AGENT_TOOLS and blocks unauthenticated data_modification execution', async () => {
    const validLevels = new Set(['read_only', 'data_modification', 'sensitive', 'admin']);
    const toolEntries = Object.values(AGENT_TOOLS);
    assert.ok(toolEntries.length >= 10, 'Expected at least 10 registered agent tools');
    for (const tool of toolEntries) {
      assert.ok(validLevels.has(tool.permissionLevel), `Tool ${tool.name} missing valid permissionLevel`);
    }
    assert.equal(AGENT_TOOLS.recall_session_memory.permissionLevel, 'data_modification');
    assert.equal(AGENT_TOOLS.sensitive_system_action.permissionLevel, 'sensitive');

    const subtask: AgentSubtask = {
      id: 'perm-check-1',
      title: 'Recall private memory without userId',
      description: 'Verify permission enforcement rejects anonymous data_modification call',
      assignedRole: 'researcher',
      requiredTool: 'recall_session_memory',
      toolInput: { query: 'secret' },
      dependencies: [],
      status: 'pending',
    };

    const res = await executeAgentSubtask(subtask, {
      userId: '',
      priorObservations: new Map(),
      options: {},
    });
    assert.equal(res.evaluation, 'blocked');
    assert.match(String(res.output?.error || ''), /Authentication required/i);
  });

  it('2. Cancels autonomous execution cleanly when AbortController signal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    const result = await runAutonomousAgent('Check weather in Delhi and compute 10 + 20', {
      language: 'en',
      signal: controller.signal,
      maxSteps: 5,
    });

    assert.equal(result.ok, false);
    assert.equal(result.auditLog.aborted, true);
    assert.ok(result.auditLog.cancelledCount > 0, 'Expected cancelledCount > 0 on aborted run');
    assert.match(result.auditLog.verificationVerdict, /^Cancelled:/);
    assert.ok(result.plan.subtasks.some((s) => s.status === 'cancelled'));
  });

  it('3. Supports AI DAG planning (useLlmPlanning: true) and rejects cyclic plans cleanly', async () => {
    const originalFetch = globalThis.fetch;
    try {
      // Valid 2-step acyclic DAG response from mocked Groq API
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('api.groq.com/openai/v1/chat/completions')) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      goalSummary: 'Calculate square root after checking math expression',
                      complexity: 'moderate',
                      subtasks: [
                        {
                          id: 'dag-1',
                          title: 'Compute base sum',
                          description: 'Evaluate 12 + 8',
                          assignedRole: 'executor',
                          requiredTool: 'calculate_math',
                          toolInput: { expression: '12 + 8' },
                          dependencies: [],
                        },
                        {
                          id: 'dag-2',
                          title: 'Compute double value',
                          description: 'Multiply result by 2',
                          assignedRole: 'executor',
                          requiredTool: 'calculate_math',
                          toolInput: { expression: '20 * 2' },
                          dependencies: ['dag-1'],
                        },
                      ],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const validPlan = await planAgentTask('Compute 12 + 8 then double it', {
        language: 'en',
        useLlmPlanning: true,
        scopedKeys: { customGroqKey: 'gsk_mock_valid_dag_test_key_123456' },
      });

      assert.equal(validPlan.planningStrategy, 'llm_assisted');
      assert.equal(validPlan.subtasks[0].id, 'dag-1');
      assert.deepEqual(validPlan.subtasks[1].dependencies, ['dag-1']);
      assert.equal(validPlan.subtasks[validPlan.subtasks.length - 1].assignedRole, 'verifier');

      // Cyclic DAG response should fail cycle check and cleanly fall back to deterministic_rules
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('api.groq.com/openai/v1/chat/completions')) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      goalSummary: 'Broken cycle plan',
                      complexity: 'moderate',
                      subtasks: [
                        {
                          id: 'cyc-a',
                          title: 'Step A',
                          description: 'Depends on B',
                          assignedRole: 'executor',
                          requiredTool: 'calculate_math',
                          toolInput: { expression: '1 + 1' },
                          dependencies: ['cyc-b'],
                        },
                        {
                          id: 'cyc-b',
                          title: 'Step B',
                          description: 'Depends on A',
                          assignedRole: 'executor',
                          requiredTool: 'calculate_math',
                          toolInput: { expression: '2 + 2' },
                          dependencies: ['cyc-a'],
                        },
                      ],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const fallbackPlan = await planAgentTask('What is the weather in Delhi?', {
        language: 'en',
        useLlmPlanning: true,
        scopedKeys: { customGroqKey: 'gsk_mock_cycle_dag_test_key_123456' },
      });
      assert.equal(fallbackPlan.planningStrategy, 'deterministic_rules');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('4. Hardens POST /api/agent/simulate-code against unauthenticated calls, bad input, and fake fallbacks', async () => {
    const anonRes = await apiJson('/api/agent/simulate-code', {
      method: 'POST',
      body: { code: 'console.log(1)', language: 'javascript' },
    });
    assert.equal(anonRes.status, 401);

    const badReq = await apiJson('/api/agent/simulate-code', {
      method: 'POST',
      token: TOKENS.validUser,
      body: { code: '', language: 'javascript' },
    });
    assert.equal(badReq.status, 400);
    assert.equal(badReq.json?.ok, false);

    // Temporarily clear server env provider keys & user keys to verify honest 503 failure instead of fake success
    const savedEnv = {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GROQ_API_KEY: process.env.GROQ_API_KEY,
      NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
      NVIDIA_NIM_API_KEY: process.env.NVIDIA_NIM_API_KEY,
    };
    try {
      delete process.env.GEMINI_API_KEY;
      delete process.env.GROQ_API_KEY;
      delete process.env.NVIDIA_API_KEY;
      delete process.env.NVIDIA_NIM_API_KEY;

      const unconfiguredRes = await apiJson('/api/agent/simulate-code', {
        method: 'POST',
        token: TOKENS.validUser,
        body: { code: 'console.log(42);', language: 'javascript' },
      });
      assert.equal(unconfiguredRes.status, 503);
      assert.equal(unconfiguredRes.json?.ok, false);
      assert.equal(unconfiguredRes.json?.status, 'error');
      assert.ok(
        !/Execution simulation completed/i.test(unconfiguredRes.text),
        'Must never return fabricated simulation success message'
      );
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('5. Ensures browse_device_files returns honest browser_restricted response with zero fabricated mock filenames', async () => {
    const res = await executeChatToolCall(
      'browse_device_files',
      { folder: 'DCIM' },
      { conversationId: 'conv-nonexistent-browser-test', userId: 'master-upgrade-test-uid', requireConfirmation: false }
    );
    assert.equal(res.status, 'browser_restricted');
    assert.equal(res.nativeStorageRestricted, true);
    assert.deepEqual(res.files, []);
    const serialized = JSON.stringify(res);
    assert.ok(!serialized.includes('IMG_20261125_0751.jpg'), 'Must not fabricate sample image filenames');
    assert.ok(!serialized.includes('Report_Tattva.pdf'), 'Must not fabricate sample PDF filenames');
  });

  it('6. Validates authToken inside liveWsProtocol start messages and rejects malformed payloads', () => {
    const valid = validateLiveWsClientMessage({
      type: 'start',
      model: 'gemini-3.8-live',
      voice: 'Kore',
      authToken: '  firebase-jwt-sample-token  ',
    });
    assert.equal(valid.ok, true);
    if (valid.ok && valid.message.type === 'start') {
      assert.equal(valid.message.authToken, 'firebase-jwt-sample-token');
    }

    const badAudio = validateLiveWsClientMessage({
      type: 'audio',
      data: 'not!valid!base64$$$',
    });
    assert.equal(badAudio.ok, false);
  });

  it('7. Enforces authentication on Socket.IO and rejects invalid authToken on raw /live-ws', async () => {
    // Socket.IO without token must fail handshake with Unauthorized
    await assert.rejects(async () => {
      await new Promise<void>((resolve, reject) => {
        const sock = ioClient(baseUrl, {
          transports: ['websocket'],
          reconnection: false,
          timeout: 3000,
        });
        sock.on('connect', () => {
          sock.disconnect();
          resolve();
        });
        sock.on('connect_error', (err) => {
          sock.disconnect();
          reject(err);
        });
      });
    }, /Unauthorized/i);

    // Raw /live-ws sending start with invalid Firebase authToken must return FIREBASE_AUTH_ERROR and close with 4001
    const wsOutcome = await new Promise<{ closeCode: number; errorCategory?: string }>((resolve, reject) => {
      const ws = new WebSocket(`${wsBaseUrl}/live-ws`);
      let errorCategory: string | undefined;
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('Timed out waiting for /live-ws rejection'));
      }, 4000);

      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            type: 'start',
            model: 'gemini-3.8-live',
            voice: 'Kore',
            authToken: TOKENS.badUser,
          })
        );
      });
      ws.on('message', (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          if (parsed?.error?.errorCategory) {
            errorCategory = parsed.error.errorCategory;
          }
        } catch {
          // ignore
        }
      });
      ws.on('close', (code) => {
        clearTimeout(timer);
        resolve({ closeCode: code, errorCategory });
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.equal(wsOutcome.closeCode, 4001);
    assert.equal(wsOutcome.errorCategory, 'FIREBASE_AUTH_ERROR');

    // Expired token on /live-ws must return FIREBASE_AUTH_ERROR and close with 4001
    const expiredOutcome = await new Promise<{ closeCode: number; errorCategory?: string }>((resolve, reject) => {
      const ws = new WebSocket(`${wsBaseUrl}/live-ws`);
      let errorCategory: string | undefined;
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('Timed out waiting for expired /live-ws rejection'));
      }, 4000);

      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            type: 'start',
            model: 'gemini-3.8-live',
            voice: 'Kore',
            authToken: TOKENS.expiredUser,
          })
        );
      });
      ws.on('message', (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          if (parsed?.error?.errorCategory) {
            errorCategory = parsed.error.errorCategory;
          }
        } catch {
          // ignore
        }
      });
      ws.on('close', (code) => {
        clearTimeout(timer);
        resolve({ closeCode: code, errorCategory });
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.equal(expiredOutcome.closeCode, 4001);
    assert.equal(expiredOutcome.errorCategory, 'FIREBASE_AUTH_ERROR');
  });

  it('8. Injects Three.js r170 importmap before modules and WebGL/RAF cleanup lifecycle into 3D runtime documents', () => {
    const sample3dHtml = `<!DOCTYPE html>
<html>
<head><title>Solar 3D</title></head>
<body>
  <canvas id="scene"></canvas>
  <script type="module">
    import * as THREE from 'three';
    const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('scene') });
    function animate() {
      requestAnimationFrame(animate);
    }
    animate();
  </script>
</body>
</html>`;

    const prepared = prepareRunnableHtmlDocument(sample3dHtml, {
      title: 'Solar 3D',
      enableConsoleBridge: true,
      includeBlankWatchdog: true,
    });

    const importMapIdx = prepared.indexOf('<script type="importmap">');
    const moduleIdx = prepared.indexOf('<script type="module">');
    assert.ok(importMapIdx !== -1, 'Expected importmap to be injected for Three.js');
    assert.ok(moduleIdx !== -1, 'Expected module script to be present');
    assert.ok(importMapIdx < moduleIdx, 'importmap must appear before module scripts');
    assert.ok(prepared.includes('__tattvaCleanup3d'), 'Expected 3D resource cleanup hook');
    assert.ok(prepared.includes('webglcontextlost'), 'Expected WebGL context lost handler');
    assert.ok(prepared.includes('pagehide'), 'Expected pagehide lifecycle cleanup hook');
    assert.ok(prepared.includes('cancelAllTrackedRafs'), 'Expected RAF cleanup tracker');
  });

  it('9. Applies burst rate limiting to /api/voice/normalize', async () => {
    resetRateLimitsForTests();
    let got429 = false;
    for (let i = 0; i < 40; i++) {
      const res = await apiJson('/api/voice/normalize', {
        method: 'POST',
        body: { text: 'hello world' },
      });
      if (res.status === 429) {
        got429 = true;
        break;
      }
    }
    assert.equal(got429, true, 'Expected burstRateLimitMiddleware on /api/voice/normalize to trigger HTTP 429');
  });

  it('10. Enforces live WebSocket guest policy, invalid token rejection, and resource limit cleanup', async () => {
    // 1. Guest can connect successfully to /live-ws without token
    const guestOutcome = await new Promise<{ opened: boolean; closeCode?: number }>((resolve, reject) => {
      const ws = new WebSocket(`${wsBaseUrl}/live-ws`);
      const timer = setTimeout(() => {
        ws.terminate();
        resolve({ opened: false });
      }, 3000);

      ws.on('open', () => {
        clearTimeout(timer);
        ws.close(1000);
        resolve({ opened: true });
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    assert.equal(guestOutcome.opened, true, 'Expected guest without token to successfully connect to /live-ws');

    // 2. Invalid token supplied in start message is rejected with 4001 and FIREBASE_AUTH_ERROR
    const invalidTokenOutcome = await new Promise<{ closeCode: number; errorCategory?: string }>((resolve, reject) => {
      const ws = new WebSocket(`${wsBaseUrl}/live-ws`);
      let errorCategory: string | undefined;
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('Timed out waiting for invalid token rejection'));
      }, 4000);

      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'start', model: 'gemini-3.8-live', authToken: 'invalid-token-xyz' }));
      });
      ws.on('message', (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          if (parsed?.error?.errorCategory) {
            errorCategory = parsed.error.errorCategory;
          }
        } catch {
          // ignore
        }
      });
      ws.on('close', (code) => {
        clearTimeout(timer);
        resolve({ closeCode: code, errorCategory });
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.equal(invalidTokenOutcome.closeCode, 4001);
    assert.equal(invalidTokenOutcome.errorCategory, 'FIREBASE_AUTH_ERROR');
  });
});

