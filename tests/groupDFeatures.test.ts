/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GROUP D Verification Suite:
 * D1: Self-healing closed loop (Detect -> Classify -> Act -> Verify + Rollback -> Record)
 * D2: DAG validation & wave property tests (fast-check), JSON trace persistence, GET /api/admin/agent/plans/:id, UI check
 * D3: Feature-flagged Live config (LIVE_NATIVE_SEARCH, LIVE_AFFECTIVE_DIALOG + model compatibility guard)
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as fc from 'fast-check';
import { app, resetRateLimitsForTests } from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';
import {
  executeClosedLoopSelfHealing,
  resetSelfHealingLoopStateForTests,
  detectSelfHealingIncidents,
  classifyIncidentToAction,
  type SelfHealingTelemetrySnapshot,
} from '../src/lib/selfHealingLoop.ts';
import {
  validatePlan,
  computeExecutionWaves,
  runAutonomousAgent,
  type AgentSubtask,
} from '../src/lib/autonomousAgentEngine.ts';
import {
  getAgentPlanTrace,
  clearAgentPlanTracesForTests,
} from '../src/lib/agentPlanTraceStore.ts';
import {
  buildLiveSessionConfig,
  supportsAffectiveDialogModel,
} from '../src/lib/liveConfigBuilder.ts';
import { LIVE_FUNCTION_DECLARATIONS } from '../src/lib/liveTools.ts';
import { PRIMARY_LIVE_MODEL } from '../src/lib/liveWsProtocol.ts';
import { liteLLMRouter } from '../src/lib/litellmRouter.ts';

let httpServer: http.Server;
let baseUrl = '';
let savedAdminSecret: string | undefined;

const TOKENS = {
  user: 'groupd-user-token-001',
  admin: 'groupd-admin-token-999',
};

function makeSnapshot(overrides: Partial<SelfHealingTelemetrySnapshot> = {}): SelfHealingTelemetrySnapshot {
  return {
    openCircuits: 0,
    exhaustedModels: 0,
    activeProviderHealthy: true,
    backupModelAvailable: true,
    proxyLogEntries: 4,
    pendingLoadRatio: 0.1,
    primaryKeyExhausted: false,
    hasBackupApiKey: true,
    dbAvailable: true,
    syntaxErrorsCount: 0,
    runtimeErrorsCount: 0,
    ...overrides,
  };
}

async function apiReq(
  routePath: string,
  options: { method?: string; token?: string; body?: Record<string, unknown> } = {}
): Promise<{ status: number; json: Record<string, unknown> | null; text: string }> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  let bodyPayload: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyPayload = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: options.method || (bodyPayload ? 'POST' : 'GET'),
    headers,
    body: bodyPayload,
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

describe('GROUP D: Self-Healing Closed Loop, DAG Property/Trace, and Live Feature Flags', () => {
  before(async () => {
    resetSelfHealingLoopStateForTests();
    clearAgentPlanTracesForTests();
    savedAdminSecret = process.env.ADMIN_API_SECRET;
    process.env.ADMIN_API_SECRET = 'groupd-test-admin-secret-42';

    setFirebaseTokenVerifierForTests(async (rawToken: string) => {
      if (rawToken === TOKENS.user) {
        return { uid: 'groupd-user', email: 'user@example.com', emailVerified: true, claims: {} };
      }
      if (rawToken === TOKENS.admin) {
        return { uid: 'groupd-admin', email: 'admin@example.com', emailVerified: true, claims: { admin: true } };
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
    resetSelfHealingLoopStateForTests();
    clearAgentPlanTracesForTests();
    liteLLMRouter.resetCircuitBreakers();
    setFirebaseTokenVerifierForTests(null);
    if (savedAdminSecret === undefined) {
      delete process.env.ADMIN_API_SECRET;
    } else {
      process.env.ADMIN_API_SECRET = savedAdminSecret;
    }
    if (httpServer) {
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  // =========================================================================
  // D1: Closed-Loop Self-Healing Fault-Injection Tests
  // =========================================================================
  describe('D1: Closed-Loop Self-Healing Pipeline', () => {
    it('runs Detect -> Classify -> Act -> Verify -> Record with measured recovery time on injected open circuit fault', async () => {
      let currentOpenCircuits = 3;
      let clockMs = 1_000_000;
      let rollbackCalled = false;
      const cooldowns = new Map<'circuit_reset' | 'model_failover' | 'cache_purge' | 'load_shedding' | 'backup_key', number>();

      const result = await executeClosedLoopSelfHealing({
        now: () => clockMs,
        cooldownMs: 30_000,
        cooldownState: cooldowns,
        detectSnapshot: () => makeSnapshot({ openCircuits: currentOpenCircuits }),
        reprobeSnapshot: () => {
          clockMs += 42; // Simulated 42ms recovery & re-probe measurement
          return makeSnapshot({ openCircuits: currentOpenCircuits });
        },
        handlers: {
          circuit_reset: {
            execute: () => {
              const prev = currentOpenCircuits;
              clockMs += 15;
              currentOpenCircuits = 0;
              return { detail: `Reset ${prev} circuits`, rollbackState: prev };
            },
            rollback: (_inc, prev) => {
              rollbackCalled = true;
              currentOpenCircuits = typeof prev === 'number' ? prev : 3;
            },
          },
        },
      });

      assert.equal(result.ok, true);
      assert.equal(result.overallOutcome, 'acted');
      assert.equal(result.codeEditBlocked, false);
      assert.equal(rollbackCalled, false);
      assert.equal(typeof result.measuredRecoveryTimeMs, 'number');
      assert.equal(result.measuredRecoveryTimeMs, 57);
      assert.equal(result.records.length, 1);
      assert.equal(result.records[0].action, 'circuit_reset');
      assert.equal(result.records[0].outcome, 'acted');
      assert.equal(result.records[0].beforeMetric, 3);
      assert.equal(result.records[0].afterMetric, 0);
      assert.equal(result.records[0].improved, true);
    });

    it('enforces cooldown and returns no_effect without re-executing handler inside cooldown window', async () => {
      let currentOpenCircuits = 2;
      let execCount = 0;
      let clockMs = 2_000_000;
      const cooldowns = new Map<'circuit_reset' | 'model_failover' | 'cache_purge' | 'load_shedding' | 'backup_key', number>();

      const runCycle = () =>
        executeClosedLoopSelfHealing({
          now: () => clockMs,
          cooldownMs: 30_000,
          cooldownState: cooldowns,
          detectSnapshot: () => makeSnapshot({ openCircuits: currentOpenCircuits }),
          reprobeSnapshot: () => makeSnapshot({ openCircuits: currentOpenCircuits }),
          handlers: {
            circuit_reset: {
              execute: () => {
                execCount += 1;
                currentOpenCircuits = 0;
                return { detail: 'Cleared circuits' };
              },
            },
          },
        });

      const first = await runCycle();
      assert.equal(first.overallOutcome, 'acted');
      assert.equal(execCount, 1);

      // Re-inject fault 5 seconds later (< 30s cooldown)
      clockMs += 5_000;
      currentOpenCircuits = 2;
      const second = await runCycle();
      assert.equal(second.overallOutcome, 'no_effect');
      assert.equal(execCount, 1, 'Handler must NOT re-execute while cooldown is active');
      assert.equal(second.records[0].reason, 'cooldown_active');
      assert.ok(second.records[0].cooldownAppliedMs > 0);
    });

    it('rolls back and escalates when re-probe metric does not improve', async () => {
      let circuitState = 2;
      let rolledBack = false;
      const cooldowns = new Map<'circuit_reset' | 'model_failover' | 'cache_purge' | 'load_shedding' | 'backup_key', number>();

      const result = await executeClosedLoopSelfHealing({
        cooldownState: cooldowns,
        detectSnapshot: () => makeSnapshot({ openCircuits: circuitState }),
        reprobeSnapshot: () => makeSnapshot({ openCircuits: circuitState }), // Fault persists!
        handlers: {
          circuit_reset: {
            execute: () => ({ detail: 'Attempted reset', rollbackState: { prev: circuitState } }),
            rollback: () => {
              rolledBack = true;
            },
          },
        },
      });

      assert.equal(result.ok, false);
      assert.equal(result.overallOutcome, 'escalated');
      assert.equal(result.measuredRecoveryTimeMs, null);
      assert.equal(rolledBack, true);
      assert.equal(result.records[0].rolledBack, true);
      assert.equal(result.records[0].outcome, 'escalated');
      assert.equal(result.records[0].reason, 'reprobe_no_improvement_rolled_back');
    });

    it('blocks automatic code edits and classifies syntax defects as advisory diffs requiring tests + PR', async () => {
      const blockedOverride = await executeClosedLoopSelfHealing({
        detectSnapshot: () => makeSnapshot(),
        reprobeSnapshot: () => makeSnapshot(),
        handlers: {},
        requestedActionOverride: 'auto_edit_code',
      });
      assert.equal(blockedOverride.ok, false);
      assert.equal(blockedOverride.overallOutcome, 'escalated');
      assert.equal(blockedOverride.codeEditBlocked, true);
      assert.equal(blockedOverride.records[0].action, 'advisory_diff_only');

      const incidents = detectSelfHealingIncidents(makeSnapshot({ syntaxErrorsCount: 2 }));
      const codeInc = incidents.find((i) => i.incidentClass === 'code_defect');
      assert.ok(codeInc);
      const classification = classifyIncidentToAction(codeInc);
      assert.equal(classification.allowListed, false);
      assert.equal(classification.action, 'advisory_diff_only');
    });

    it('POST /api/self-healing/execute-app-heal uses computed outcomes (acted/no_effect/escalated) with zero healed/OPTIMAL_AND_HEALED strings', async () => {
      resetRateLimitsForTests();

      // Inject a real open circuit on liteLLMRouter and run admin heal
      liteLLMRouter.recordFailure('llama-3.3-70b-versatile', new Error('Fault injection 503'), 503);
      liteLLMRouter.recordFailure('llama-3.3-70b-versatile', new Error('Fault injection 503'), 503);

      const healRes = await apiReq('/api/self-healing/execute-app-heal', {
        method: 'POST',
        token: TOKENS.admin,
      });

      assert.equal(healRes.status, 200);
      assert.ok(healRes.json);
      assert.equal(typeof healRes.json.overallOutcome, 'string');
      assert.ok(
        ['acted', 'no_effect', 'escalated'].includes(String(healRes.json.overallOutcome)),
        `Unexpected outcome: ${healRes.json.overallOutcome}`
      );
      assert.equal(healRes.text.includes('OPTIMAL_AND_HEALED'), false);
      assert.equal(/"status"\s*:\s*"healed"/i.test(healRes.text), false);

      // Disallowed requestedAction must be rejected with codeEditBlocked=true and outcome='escalated'
      const blockedRes = await apiReq('/api/self-healing/execute-app-heal', {
        method: 'POST',
        token: TOKENS.admin,
        body: { requestedAction: 'edit_production_code' },
      });
      assert.equal(blockedRes.status, 200);
      assert.equal(blockedRes.json?.overallOutcome, 'escalated');
      assert.equal(blockedRes.json?.codeEditBlocked, true);
    });
  });

  // =========================================================================
  // D2: DAG Property Tests (fast-check), Trace Persistence & Endpoint Tests
  // =========================================================================
  describe('D2: DAG Validation, fast-check Property Tests & Trace API', () => {
    it('fast-check: valid forward-edge DAGs always pass validatePlan and yield topological waves where dependencies precede dependents', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 6 }).chain((n) =>
            fc.tuple(
              fc.constant(n),
              fc.array(
                fc.tuple(
                  fc.integer({ min: 0, max: n - 1 }),
                  fc.integer({ min: 0, max: n - 1 })
                ),
                { maxLength: 10 }
              )
            )
          ),
          ([n, rawPairs]) => {
            const subtasks: AgentSubtask[] = Array.from({ length: n }, (_, i) => ({
              id: `node-${i}`,
              title: `Step ${i}`,
              description: `Execute step ${i}`,
              assignedRole: 'worker',
              dependencies: [],
              status: 'pending',
            }));

            for (const [a, b] of rawPairs) {
              const u = Math.min(a, b);
              const v = Math.max(a, b);
              if (u < v && !subtasks[v].dependencies.includes(`node-${u}`)) {
                subtasks[v].dependencies.push(`node-${u}`);
              }
            }

            const validation = validatePlan({ subtasks }, { maxDepthLimit: 10 });
            assert.equal(validation.valid, true, `Expected valid DAG, errors=${validation.errors.join(', ')}`);

            const waves = computeExecutionWaves({ subtasks }, { maxDepthLimit: 10 });
            const waveById = new Map<string, number>();
            waves.forEach((w, idx) => {
              for (const st of w) {
                assert.equal(waveById.has(st.id), false, `Duplicate subtask ${st.id} across waves`);
                waveById.set(st.id, idx);
              }
            });

            assert.equal(waveById.size, n, 'All subtasks must be scheduled across waves');

            for (const st of subtasks) {
              const myWave = waveById.get(st.id)!;
              for (const dep of st.dependencies) {
                const depWave = waveById.get(dep)!;
                assert.ok(
                  depWave < myWave,
                  `Dependency ${dep} (wave ${depWave}) must strictly precede ${st.id} (wave ${myWave})`
                );
              }
            }
          }
        ),
        { numRuns: 75 }
      );
    });

    it('fast-check: cyclic, self-loop, missing-dep, and duplicate-ID graphs are rejected by validatePlan and computeExecutionWaves', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 2, max: 6 }),
          fc.constantFrom<'cycle' | 'selfloop' | 'missing' | 'duplicate'>('cycle', 'selfloop', 'missing', 'duplicate'),
          (n, faultKind) => {
            const subtasks: AgentSubtask[] = Array.from({ length: n }, (_, i) => ({
              id: `bad-${i}`,
              title: `Step ${i}`,
              description: `Step ${i}`,
              assignedRole: 'worker',
              dependencies: i > 0 ? [`bad-${i - 1}`] : [],
              status: 'pending',
            }));

            if (faultKind === 'cycle') {
              subtasks[0].dependencies.push(`bad-${n - 1}`);
            } else if (faultKind === 'selfloop') {
              subtasks[0].dependencies.push('bad-0');
            } else if (faultKind === 'missing') {
              subtasks[0].dependencies.push('nonexistent-dep-id');
            } else {
              subtasks.push({ ...subtasks[0], dependencies: [] });
            }

            const validation = validatePlan({ subtasks }, { maxDepthLimit: 10 });
            assert.equal(validation.valid, false);
            assert.throws(() => computeExecutionWaves({ subtasks }, { maxDepthLimit: 10 }));
          }
        ),
        { numRuns: 60 }
      );
    });

    it('persists plan JSON trace from runAutonomousAgent, cites real tool observations in verifier, and serves GET /api/admin/agent/plans/:id', async () => {
      resetRateLimitsForTests();
      const agentRes = await runAutonomousAgent('Calculate 18 * 7 + 4', {
        language: 'en',
        maxSteps: 4,
        useLlmPlanning: false,
      });

      assert.ok(agentRes.plan.id);
      assert.ok(Array.isArray(agentRes.waves) && agentRes.waves.length >= 1);
      assert.ok(agentRes.auditLog.citedObservations.length >= 1, 'Verifier must cite recorded tool observations');
      assert.match(agentRes.auditLog.verificationVerdict, /Citations:\s*\[/i);

      const persisted = await getAgentPlanTrace(agentRes.plan.id);
      assert.ok(persisted, 'Trace must be persisted in store');
      assert.equal(persisted.id, agentRes.plan.id);
      assert.equal(persisted.steps.length, agentRes.steps.length);

      // Auth & RBAC on GET /api/admin/agent/plans/:id
      const unauth = await apiReq(`/api/admin/agent/plans/${encodeURIComponent(agentRes.plan.id)}`);
      assert.equal(unauth.status, 401);

      const nonAdmin = await apiReq(`/api/admin/agent/plans/${encodeURIComponent(agentRes.plan.id)}`, {
        token: TOKENS.user,
      });
      assert.equal(nonAdmin.status, 403);

      const invalidId = await apiReq('/api/admin/agent/plans/x', { token: TOKENS.admin });
      assert.equal(invalidId.status, 400);

      const missingId = await apiReq('/api/admin/agent/plans/plan_missing_trace_999', { token: TOKENS.admin });
      assert.equal(missingId.status, 404);

      const adminFetch = await apiReq(`/api/admin/agent/plans/${encodeURIComponent(agentRes.plan.id)}`, {
        token: TOKENS.admin,
      });
      assert.equal(adminFetch.status, 200);
      assert.equal(adminFetch.json?.ok, true);
      const trace = adminFetch.json?.trace as { id?: string; steps?: unknown[]; waves?: unknown[] } | undefined;
      assert.equal(trace?.id, agentRes.plan.id);
      assert.equal(trace?.steps?.length, agentRes.steps.length);
      assert.ok((trace?.waves?.length || 0) >= 1);
    });

    it('FoundationalModelStudio UI renders strictly from persisted JSON trace without simulated step timers', async () => {
      const uiSrc = await fs.readFile(
        path.join(process.cwd(), 'src', 'components', 'FoundationalModelStudio.tsx'),
        'utf8'
      );
      assert.equal(uiSrc.includes('simulatedInferenceStep'), false, 'Fake timer state must be removed');
      assert.equal(/setInterval\([^)]*simulatedInference/i.test(uiSrc), false);
      assert.equal(uiSrc.includes('/api/admin/agent/plans/'), true);
      assert.equal(uiSrc.includes('persistedTrace'), true);
    });
  });

  // =========================================================================
  // D3: Live Native Search & Affective Dialog Feature Flags
  // =========================================================================
  describe('D3: Feature-Flagged Gemini Live Config', () => {
    it('adds { googleSearch: {} } beside functionDeclarations when LIVE_NATIVE_SEARCH=true while retaining web_search fallback', () => {
      const cfgOff = buildLiveSessionConfig({
        sessionMode: 'voice',
        model: PRIMARY_LIVE_MODEL,
        functionDeclarations: LIVE_FUNCTION_DECLARATIONS,
        liveNativeSearchEnv: 'false',
        liveAffectiveDialogEnv: 'false',
      });
      assert.equal(cfgOff.tools?.length, 1);
      assert.ok(cfgOff.tools?.[0].functionDeclarations?.some((fn) => fn.name === 'web_search'));
      assert.equal(cfgOff.tools?.some((t) => Boolean(t.googleSearch)), false);

      const cfgOn = buildLiveSessionConfig({
        sessionMode: 'voice',
        model: PRIMARY_LIVE_MODEL,
        functionDeclarations: LIVE_FUNCTION_DECLARATIONS,
        liveNativeSearchEnv: 'true',
        liveAffectiveDialogEnv: 'false',
      });
      assert.equal(cfgOn.tools?.length, 2);
      assert.ok(cfgOn.tools?.[0].functionDeclarations?.some((fn) => fn.name === 'web_search'));
      assert.deepEqual(cfgOn.tools?.[1], { googleSearch: {} });
    });

    it('enables enableAffectiveDialog only on supported native-audio models and omits it on gemini-4-live / gemini-3.8-live / transcribe', () => {
      assert.equal(supportsAffectiveDialogModel('gemini-2.5-flash-native-audio-preview-12-2025'), true);
      assert.equal(supportsAffectiveDialogModel('gemini-4-live'), false);
      assert.equal(supportsAffectiveDialogModel('gemini-3.8-live'), false);
      assert.equal(supportsAffectiveDialogModel('gemini-3.8-live-extended-thinking'), false);
      assert.equal(supportsAffectiveDialogModel('gemini-3.5-transcribe-live'), false);

      const supportedCfg = buildLiveSessionConfig({
        sessionMode: 'voice',
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        functionDeclarations: LIVE_FUNCTION_DECLARATIONS,
        liveAffectiveDialogEnv: 'true',
      });
      assert.equal(supportedCfg.enableAffectiveDialog, true);

      const gemini4Cfg = buildLiveSessionConfig({
        sessionMode: 'voice',
        model: 'gemini-4-live',
        functionDeclarations: LIVE_FUNCTION_DECLARATIONS,
        liveAffectiveDialogEnv: 'true',
      });
      assert.equal('enableAffectiveDialog' in gemini4Cfg, false);

      const g38ExtCfg = buildLiveSessionConfig({
        sessionMode: 'voice',
        model: 'gemini-3.8-live-extended-thinking',
        functionDeclarations: LIVE_FUNCTION_DECLARATIONS,
        liveAffectiveDialogEnv: 'true',
      });
      assert.equal('enableAffectiveDialog' in g38ExtCfg, false);
    });
  });
});
