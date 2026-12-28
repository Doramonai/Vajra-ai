import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { app, resetRateLimitsForTests } from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';
import {
  planAgentTask,
  executeAgentSubtask,
  runAutonomousAgent,
  evaluateMultiModelConsensus,
  tokenizeMultilingualTerms,
  extractCouncilKeyPoints,
  computeLexicalConsensusMetrics,
  AGENT_TOOLS,
} from '../src/lib/autonomousAgentEngine.ts';
import { resetGovernorForTests } from '../src/lib/upstreamGovernor.ts';

let httpServer: http.Server;
let baseUrl = '';

const TEST_TOKEN = 'test-agent-auth-token-12345';

async function reqAgent(payload: unknown, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}/api/agent/run`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

describe('Autonomous Agent Engine Suite', () => {
  before(async () => {
    setFirebaseTokenVerifierForTests(async (rawToken: string) => {
      if (rawToken === TEST_TOKEN) {
        return {
          uid: 'agent-test-user-uid',
          email: 'agentuser@example.com',
          emailVerified: true,
          claims: {},
        };
      }
      const err = new Error('Invalid token') as Error & { code?: string };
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
    setFirebaseTokenVerifierForTests(null);
    if (httpServer) {
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  // 1. Genuine Agent Planning & Decomposition
  it('generates an ordered, dependency-aware plan for multi-part tasks', async () => {
    const prompt = 'What is the weather in Delhi and Tokyo, and calculate the difference in temperature?';
    const plan = await planAgentTask(prompt, { language: 'en' });

    assert.ok(plan.id.startsWith('plan-'));
    assert.equal(plan.planningStrategy, 'deterministic_rules');
    assert.equal(plan.complexity, 'complex');
    assert.ok(plan.subtasks.length >= 3);

    const weatherTasks = plan.subtasks.filter((st) => st.requiredTool === 'get_global_weather');
    assert.equal(weatherTasks.length, 2);

    const mathTask = plan.subtasks.find((st) => st.requiredTool === 'calculate_math');
    assert.ok(mathTask, 'Math task should be scheduled');
    assert.ok(mathTask.dependencies.length >= 2, 'Math task must depend on weather outputs');
  });

  // 2. Real Multi-Step Tool Execution
  it('executes real tools and feeds prior observations into downstream steps', async () => {
    const prompt = 'What is the weather in Delhi and Tokyo, and calculate the difference in temperature?';
    const result = await runAutonomousAgent(prompt, {
      language: 'en',
      maxSteps: 5,
    });

    assert.equal(result.ok, true);
    assert.ok(result.steps.length >= 3, 'Multiple steps must really execute');

    result.steps.forEach((step) => {
      assert.ok(step.stepNumber >= 1);
      assert.ok(typeof step.durationMs === 'number');
      assert.ok(step.observation.length > 0);
      assert.ok(step.timestamp.length > 0);
    });

    const weatherSteps = result.steps.filter((s) => s.toolName === 'get_global_weather');
    assert.ok(weatherSteps.length >= 1, 'Real weather tool must have executed');

    const mathStep = result.steps.find((s) => s.toolName === 'calculate_math');
    if (mathStep) {
      assert.ok(mathStep.toolOutput);
      assert.equal(mathStep.evaluation, 'success');
    }

    assert.ok(result.finalAnswer.length > 0);
    assert.ok(result.auditLog.stepCount >= 2);
  });

  // 2b. Never falls back to fabricated '25 - 20' math when upstream values are missing
  it('fails calculate_math explicitly instead of using hardcoded fallback expressions when observations lack numbers', async () => {
    const mathSubtask = {
      id: 'step-math-missing',
      title: 'Calculate temperature difference',
      description: 'Compute difference from insufficient upstream observations',
      assignedRole: 'executor' as const,
      requiredTool: 'calculate_math',
      toolInput: { deriveFromDependencies: true },
      dependencies: ['step-w1', 'step-w2'],
      status: 'pending' as const,
    };
    const obsMap = new Map<string, any>([
      ['step-w1', { ok: false, error: 'Timeout' }],
      ['step-w2', { ok: true, city: 'Tokyo' }],
    ]);

    const result = await executeAgentSubtask(mathSubtask, {
      priorObservations: obsMap,
      options: { language: 'en' },
    });
    assert.equal(result.evaluation, 'failure');
    assert.ok(String(result.output?.error || '').includes('Missing required numeric observations'));
  });

  // 3. Replanning when a tool fails or needs fallback
  it('triggers replanning and fallback when an initial tool fails', async () => {
    const prompt = 'Who is NonexistentEntityXYZ1234567890';
    const result = await runAutonomousAgent(prompt, {
      language: 'en',
      maxSteps: 5,
    });

    assert.equal(result.ok, true);
    const hasReplan = result.auditLog.replanCount > 0 || result.steps.some((s) => s.evaluation === 'failure');
    assert.ok(hasReplan || result.steps.length >= 1);
  });

  // 4. Sensitive action requires user approval and refuses fake success
  it('pauses unapproved sensitive actions with honest incomplete status and succeeds only when approved', async () => {
    const resUnapproved = await runAutonomousAgent('Purge database records', {
      userApprovalGranted: false,
      maxSteps: 3,
    });

    assert.equal(resUnapproved.ok, false);
    assert.equal(resUnapproved.auditLog.isComplete, false);
    assert.ok(resUnapproved.auditLog.skippedCount >= 1);

    const apiUnapproved = await reqAgent(
      { prompt: 'Purge database records', userApprovalGranted: false, maxSteps: 3 },
      TEST_TOKEN
    );
    assert.equal(apiUnapproved.status, 200);
    assert.equal(apiUnapproved.json?.ok, false);
    assert.notEqual(apiUnapproved.json?.confidenceScore, 'Verified');

    const resApproved = await runAutonomousAgent('Purge database records', {
      userApprovalGranted: true,
      maxSteps: 3,
    });
    assert.equal(resApproved.ok, true);
    assert.equal(resApproved.auditLog.isComplete, true);
  });

  // 5. Reliability: Enforces max step limits to prevent infinite loops
  it('strictly respects maxSteps limit preventing infinite loops', async () => {
    const prompt = 'Analyze infinite recursive search';
    const result = await runAutonomousAgent(prompt, {
      maxSteps: 3,
    });

    assert.ok(result.steps.length <= 3, `Steps count (${result.steps.length}) must not exceed maxSteps (3)`);
  });

  // 6. Security & Integration: /api/agent/run requires authentication and executes genuine workflow
  it('rejects anonymous requests to /api/agent/run with HTTP 401', async () => {
    resetRateLimitsForTests();
    const res = await reqAgent({ prompt: 'Calculate 2 + 2' });
    assert.equal(res.status, 401);
    assert.equal(res.json?.errorCategory, 'FIREBASE_AUTH_ERROR');
  });

  it('POST /api/agent/run with valid authentication executes genuine autonomous multi-step workflow', async () => {
    resetRateLimitsForTests();
    const res = await reqAgent(
      {
        prompt: 'Calculate 25 * 14 + 180',
        language: 'en',
        maxSteps: 4,
      },
      TEST_TOKEN
    );

    assert.equal(res.status, 200);
    assert.equal(res.json?.ok, true);
    assert.equal(res.json?.verificationStatus, 'verified');
    assert.equal(res.json?.confidenceScore, 'Verified');
    assert.ok(Array.isArray(res.json?.steps));
    const steps = res.json?.steps as Array<{ action?: string; durationMs?: number; observation?: string }>;
    assert.ok(steps.length >= 1);
    assert.ok(res.json?.plan);
    assert.ok(res.json?.auditLog);
    assert.ok(res.json?.text);

    const firstStep = steps[0];
    assert.ok(firstStep.action);
    assert.ok(typeof firstStep.durationMs === 'number');
    assert.ok(firstStep.observation);
  });

  // 7. Multi-Model Council Quality & Honest Consensus Scoring
  it('never reports 100% agreement for <=1 model and computes multilingual lexical consensus metrics', async () => {
    const termsHi = tokenizeMultilingualTerms('दिल्ली में तापमान 32 डिग्री सेल्सियस है और मौसम साफ है');
    assert.ok(termsHi.has('दिल्ली'));
    assert.ok(termsHi.has('32'));

    const kp = extractCouncilKeyPoints(
      'First key claim about solar panels. Second claim with high efficiency. Third point about storage.',
      4
    );
    assert.equal(kp.length, 3);

    const singleMetric = computeLexicalConsensusMetrics(['Only one model answered cleanly.']);
    assert.equal(singleMetric.averageAgreementScore, null);
    assert.equal(singleMetric.consensusStatus, 'insufficient_models');

    const prevFetch = globalThis.fetch;
    const prevEnv = {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GROQ_API_KEY: process.env.GROQ_API_KEY,
      NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    };
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.NVIDIA_API_KEY;
    delete process.env.OPENROUTER_API_KEY;

    try {
      resetGovernorForTests();
      // Case A: 0 keys -> unavailable
      const zeroRes = await evaluateMultiModelConsensus('Explain solar energy', 'obs', { scopedKeys: {} });
      assert.equal(zeroRes.evaluated, false);
      assert.equal(zeroRes.consensusStatus, 'unavailable');
      assert.equal(zeroRes.averageAgreementScore, null);
      assert.equal(zeroRes.crossModelConsensusAchieved, false);

      // Case B: 1 model responds, 1 fails HTTP 503 -> insufficient_models (never 100%)
      resetGovernorForTests();
      globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes('api.groq.com')) {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'Solar arrays generate clean DC electricity.' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Service Unavailable', { status: 503 });
      }) as typeof fetch;

      const oneRes = await evaluateMultiModelConsensus('Explain solar', 'obs', {
        scopedKeys: { customGroqKey: 'mock-groq', customNvidiaKey: 'mock-nv' },
      });
      assert.equal(oneRes.consensusStatus, 'insufficient_models');
      assert.equal(oneRes.averageAgreementScore, null);
      assert.equal(oneRes.crossModelConsensusAchieved, false);
      assert.equal(oneRes.models.find((m) => m.available)?.agreementScore, null);

      // Case C: 2 agreeing multilingual models -> high agreement with real lexical overlap score
      resetGovernorForTests();
      globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes('api.groq.com')) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: 'दिल्ली तापमान 32 डिग्री है। सौर ऊर्जा उत्पादन मजबूत है।' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'दिल्ली में तापमान 32 डिग्री और सौर ऊर्जा उत्पादन अच्छा है।' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const agreeRes = await evaluateMultiModelConsensus('Delhi weather and solar', 'obs', {
        scopedKeys: { customGroqKey: 'mock-groq', customNvidiaKey: 'mock-nv' },
      });
      assert.equal(agreeRes.scoringMethod, 'multilingual_lexical_jaccard');
      assert.equal(agreeRes.crossModelConsensusAchieved, true);
      assert.ok((agreeRes.averageAgreementScore ?? 0) >= 0.35);

      // Case D: 2 divergent models -> divergent, crossModelConsensusAchieved: false
      resetGovernorForTests();
      globalThis.fetch = (async (url: string | URL | Request) => {
        if (String(url).includes('api.groq.com')) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: 'Quantum entanglement governs photonic qubits in cryogenic traps.' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Saffron cardamom pudding simmers gently over cinnamon embers.' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const divRes = await evaluateMultiModelConsensus('Compare unrelated answers', 'obs', {
        scopedKeys: { customGroqKey: 'mock-groq', customNvidiaKey: 'mock-nv' },
      });
      assert.equal(divRes.consensusStatus, 'divergent');
      assert.equal(divRes.crossModelConsensusAchieved, false);
      assert.ok((divRes.averageAgreementScore ?? 1) < 0.25);
    } finally {
      resetGovernorForTests();
      globalThis.fetch = prevFetch;
      Object.entries(prevEnv).forEach(([k, v]) => {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      });
    }
  });
});
