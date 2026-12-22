import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  planAgentTask,
  detectPromptAmbiguity,
  validateAgentPlanDag,
  executeAgentSubtask,
  runAutonomousAgent,
  type AgentTaskPlan,
} from '../../src/lib/autonomousAgentEngine.ts';
import { classifyChatToolRisk } from '../../src/lib/toolSecurity.ts';
import { SemanticCacheManager } from '../../src/lib/semanticCache.ts';
import {
  saveLongTermMemory,
  getLongTermPersistentMemory,
  deleteUserMemories,
  setNeuralEmbedderOverrideForTests,
} from '../../src/db/store.ts';
import { AVAILABLE_MODELS, getModelCapabilities } from '../../src/lib/models.ts';
import { liteLLMRouter } from '../../src/lib/litellmRouter.ts';
import { explainCascadeDecision } from '../../src/lib/cascadeManager.ts';
import { evaluateDevLabBuildQuality } from '../../src/server/routes/devlab.ts';

describe('Intelligence & Agent Architecture Optimization Evals', () => {
  const TEST_UID = `eval-intel-${Date.now()}`;

  before(() => {
    setNeuralEmbedderOverrideForTests(null);
  });

  after(async () => {
    try {
      await deleteUserMemories(TEST_UID);
    } catch {
      // cleanup best-effort
    }
  });

  it('1. Compound multi-intent planner decomposes math + weather + currency without drops or duplicate steps', async () => {
    const planA = await planAgentTask(
      'Calculate 15 * 8, check weather in Jaipur, and convert 100 USD to INR',
      { useLlmPlanning: false }
    );
    const toolsA = planA.subtasks.map((s) => s.requiredTool).filter(Boolean);
    assert.equal(toolsA.filter((t) => t === 'get_global_weather').length, 1, 'Weather step must not duplicate');
    assert.equal(toolsA.includes('calculate_math'), true);
    assert.equal(toolsA.includes('get_currency'), true);

    const weatherStep = planA.subtasks.find((s) => s.requiredTool === 'get_global_weather');
    assert.equal(String(weatherStep?.toolInput?.location || '').toLowerCase(), 'jaipur');
    const currencyStep = planA.subtasks.find((s) => s.requiredTool === 'get_currency');
    assert.equal(currencyStep?.toolInput?.amount, 100);
    assert.equal(currencyStep?.toolInput?.from, 'USD');
    assert.equal(currencyStep?.toolInput?.to, 'INR');

    const dagA = validateAgentPlanDag(planA);
    assert.equal(dagA.valid, true, `DAG invalid: cycle=${dagA.hasCycle}, depth=${dagA.maxDepth}, badTools=${dagA.invalidTools.join(',')}`);

    const planB = await planAgentTask(
      'Find news about ISRO, check Bitcoin price, and convert 50 EUR to INR',
      { useLlmPlanning: false }
    );
    const toolsB = planB.subtasks.map((s) => s.requiredTool).filter(Boolean);
    assert.equal(toolsB.includes('web_search'), true);
    assert.equal(toolsB.includes('get_market_prices'), true);
    assert.equal(toolsB.includes('get_currency'), true);
  });

  it('2. Dependent math directives chain upstream subtask outputs cleanly', async () => {
    const plan = await planAgentTask('Convert 100 USD to INR and multiply the result by 2', {
      useLlmPlanning: false,
    });
    const curr = plan.subtasks.find((s) => s.requiredTool === 'get_currency');
    const depMath = plan.subtasks.find((s) => s.requiredTool === 'calculate_math' && s.dependencies.length > 0);
    assert.ok(curr, 'Expected currency subtask');
    assert.ok(depMath, 'Expected dependent calculate_math subtask');
    assert.equal(depMath.dependencies.includes(curr.id), true);
    assert.equal(depMath.toolInput?.__op, 'multiply');
    assert.equal(depMath.toolInput?.__operand, 2);

    const priorObservations = new Map();
    priorObservations.set(curr.id, {
      subtaskId: curr.id,
      status: 'completed' as const,
      toolResult: { convertedAmount: 8400, from: 'USD', to: 'INR' },
      durationMs: 5,
      evaluation: 'success' as const,
      attempts: 1,
    });
    const mathExec = await executeAgentSubtask(depMath, {
      priorObservations,
      options: {},
    });
    assert.equal(mathExec.evaluation, 'success');
    assert.equal((mathExec.output as any)?.result, 16800);
  });

  it('3. Ambiguity detector flags underspecified prompts and DAG validator catches cycles/unknown tools/depth', async () => {
    const convAmbig = detectPromptAmbiguity('Convert USD');
    assert.equal(convAmbig.needsClarification, true);
    assert.ok(convAmbig.clarificationQuestions.length > 0);

    const weatherAmbig = detectPromptAmbiguity('Check weather tomorrow');
    assert.equal(weatherAmbig.needsClarification, true);

    const compareAmbig = detectPromptAmbiguity('Compare the two');
    assert.equal(compareAmbig.needsClarification, true);

    const planAmbig = await planAgentTask('Check weather tomorrow', { useLlmPlanning: false });
    assert.equal(planAmbig.needsClarification, true);

    // Cyclic DAG detection
    const cyclicPlan: AgentTaskPlan = {
      taskId: 'cyc-1',
      originalGoal: 'cycle test',
      complexity: 'moderate',
      summary: 'cyclic',
      createdAt: Date.now(),
      subtasks: [
        {
          id: 'a',
          title: 'Step A',
          description: 'A',
          assignedRole: 'researcher',
          dependencies: ['b'],
          status: 'pending',
        },
        {
          id: 'b',
          title: 'Step B',
          description: 'B',
          assignedRole: 'analyst',
          dependencies: ['a'],
          status: 'pending',
        },
      ],
    };
    const cycRes = validateAgentPlanDag(cyclicPlan);
    assert.equal(cycRes.valid, false);
    assert.equal(cycRes.hasCycle, true);

    // Depth limit > 6 detection + unregistered tool detection
    const deepSubtasks = Array.from({ length: 8 }, (_, idx) => ({
      id: `d${idx}`,
      title: `Step ${idx}`,
      description: `D${idx}`,
      assignedRole: 'executor' as const,
      requiredTool: idx === 7 ? 'non_existent_evil_tool' : 'calculate_math',
      dependencies: idx > 0 ? [`d${idx - 1}`] : [],
      status: 'pending' as const,
    }));
    const deepRes = validateAgentPlanDag({
      taskId: 'deep-1',
      originalGoal: 'deep test',
      complexity: 'complex',
      summary: 'deep',
      createdAt: Date.now(),
      subtasks: deepSubtasks,
    });
    assert.equal(deepRes.valid, false);
    assert.ok(deepRes.maxDepth > 6);
    assert.equal(classifyChatToolRisk('get_datetime'), 'read_only');
  });

  it('4. Autonomous agent executes multi-step deterministic tools with custom generator cleanly', async () => {
    const res = await runAutonomousAgent('Calculate 25 * 4 and check current time in Asia/Kolkata', {
      useLlmPlanning: false,
      generateTextFn: async () => ({
        text: '25 multiplied by 4 equals 100, and the current Asia/Kolkata datetime was verified via tool output.',
        model: 'test-deterministic-mock',
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(res.auditLog.toolsInvoked.includes('calculate_math'), true);
    assert.equal(
      res.auditLog.toolsInvoked.includes('get_datetime') || res.auditLog.toolsInvoked.includes('get_global_datetime'),
      true
    );
    assert.equal(res.finalAnswer.includes('100'), true);
  });

  it('5. SemanticCache blocks polarity reversals, altered numbers, and volatile live fuzzy hits while allowing safe paraphrases', async () => {
    const cache = SemanticCacheManager.getInstance();
    cache.clear();
    const scope = { userId: 'eval-cache-u1', workspaceId: 'ws-eval', searchEnabled: false };

    await cache.set(
      'Please do NOT delete the production branch after merge',
      'gemini-3-flash-preview',
      'Keep production branch safe.',
      scope
    );
    const reversedPolarity = await cache.get(
      'Please do delete the production branch after merge',
      'gemini-3-flash-preview',
      { similarityThreshold: 0.75, ...scope }
    );
    assert.equal(reversedPolarity.hit, false, 'Opposite polarity must never hit cache');

    await cache.set(
      'Show React 18 hooks migration guide for legacy components',
      'gemini-3-flash-preview',
      'React 18 guide.',
      scope
    );
    const alteredNumber = await cache.get(
      'Show React 19 hooks migration guide for legacy components',
      'gemini-3-flash-preview',
      { similarityThreshold: 0.75, ...scope }
    );
    assert.equal(alteredNumber.hit, false, 'Changed version number must never hit cache');

    await cache.set(
      'Tokyo weather forecast details and sky visibility index',
      'gemini-3-flash-preview',
      'Old forecast',
      scope
    );
    const volatileMiss = await cache.get(
      'What is the current weather forecast in Tokyo today',
      'gemini-3-flash-preview',
      { similarityThreshold: 0.5, ...scope }
    );
    assert.equal(volatileMiss.hit, false, 'Volatile live query must skip fuzzy cache');

    await cache.set(
      'Explain TCP three way handshake briefly',
      'gemini-3-flash-preview',
      'SYN, SYN-ACK, ACK.',
      scope
    );
    const validParaphrase = await cache.get(
      'explain tcp three way handshake briefly please',
      'gemini-3-flash-preview',
      { similarityThreshold: 0.8, ...scope }
    );
    assert.equal(validParaphrase.hit, true);
  });

  it('6. Long-term memory supersedes contradictory preferences and suppresses unrelated noise hits', async () => {
    await deleteUserMemories(TEST_UID);
    await saveLongTermMemory({
      userId: TEST_UID,
      sessionId: 's-mem-1',
      userQuery: 'My favorite color is blue',
      aiResponse: 'Noted: your favorite color is blue.',
      skipNeuralEmbed: true,
    });
    await new Promise((r) => setTimeout(r, 15));
    await saveLongTermMemory({
      userId: TEST_UID,
      sessionId: 's-mem-2',
      userQuery: 'Actually my favorite color is green',
      aiResponse: 'Updated: your favorite color is now green.',
      skipNeuralEmbed: true,
    });
    await saveLongTermMemory({
      userId: TEST_UID,
      sessionId: 's-mem-3',
      userQuery: 'PostgreSQL B-Tree index tuning guide',
      aiResponse: 'Use composite indexes aligned with equality predicates first.',
      skipNeuralEmbed: true,
    });

    const prefRes = await getLongTermPersistentMemory(TEST_UID, 'What is my favorite color?');
    assert.ok(prefRes.items.length >= 1);
    assert.equal(
      prefRes.items[0].userQuery.includes('green'),
      true,
      `Expected latest non-superseded preference green first, got: ${prefRes.items[0]?.userQuery}`
    );
    assert.equal(Boolean(prefRes.items[0].isSuperseded), false);
    const oldBlue = prefRes.items.find((i) => i.userQuery.includes('blue'));
    if (oldBlue) {
      assert.equal(oldBlue.isSuperseded, true);
    }
    assert.equal(
      prefRes.items.some((i) => i.userQuery.includes('PostgreSQL')),
      false,
      'Unrelated SQL record should be suppressed from favorite color lookup'
    );

    const unrelatedRes = await getLongTermPersistentMemory(
      TEST_UID,
      'Quantum entanglement photon polarization experiment'
    );
    assert.equal(unrelatedRes.items.length, 0, 'Unrelated query should return 0 noise memories');
  });

  it('7. Routing & Model Capabilities preserve v25 Sarvam-last order, 100% token metadata, and capability filtering', () => {
    assert.equal(AVAILABLE_MODELS.length > 0, true);
    for (const m of AVAILABLE_MODELS) {
      assert.notEqual(m.id, 'gemini-4-helium');
      assert.equal(Number.isFinite(m.contextWindow) && (m.contextWindow || 0) >= 8192, true, `${m.id} needs contextWindow`);
      assert.equal(Number.isFinite(m.maxOutputTokens) && (m.maxOutputTokens || 0) >= 2048, true, `${m.id} needs maxOutputTokens`);
      const caps = getModelCapabilities(m.id);
      assert.ok(caps);
    }

    const cfA4b = getModelCapabilities('@cf/google/gemma-4-26b-a4b-it');
    assert.equal(cfA4b?.contextWindow, 131_072);
    assert.equal(cfA4b?.maxOutputTokens, 16_384);

    const autoModels = liteLLMRouter.getEligibleModels('general-chat', 'auto');
    const providers = autoModels.map((id) => getModelCapabilities(id).tier);
    assert.equal(providers.includes('sarvam'), true, 'Sarvam must be registered in liteLLMRouter');
    const firstSarvamIdx = providers.indexOf('sarvam');
    const nonSarvamAfterSarvam = providers.slice(firstSarvamIdx).some((p) => p !== 'sarvam');
    assert.equal(nonSarvamAfterSarvam, false, 'Sarvam MUST remain strictly last in Auto-Cascade');

    const chatAliasModels = liteLLMRouter.getEligibleModels('chat', 'auto');
    assert.equal(chatAliasModels.length, autoModels.length);

    const visionCap = liteLLMRouter.getEligibleModelsForCapabilities('general-chat', 'auto', { requireVision: true });
    assert.equal(visionCap.candidates.length > 0, true);
    assert.equal(visionCap.candidates.every((id) => getModelCapabilities(id).supportsVision), true);
    assert.ok(visionCap.decisionReason.includes('requireVision'));

    const longToolsCap = liteLLMRouter.getEligibleModelsForCapabilities('coding', 'auto', {
      requireTools: true,
      minContextWindow: 200_000,
    });
    assert.equal(longToolsCap.candidates.every((id) => getModelCapabilities(id).contextWindow >= 200_000), true);

    const cascadeNote = explainCascadeDecision(
      {
        intent: 'CODING',
        targetEndpoint: '/api/chat',
        recommendedModel: 'gemini-3.8-flash',
        confidence: 0.91,
        reason: 'Coding request',
      },
      { requiredContextTokens: 160_000 }
    );
    assert.equal(cascadeNote.recommendedModel, 'gemini-helium');
  });

  it('8. DevLab build quality evaluator flags broken HTML/stubs and accepts valid playable builds', () => {
    const brokenReport = evaluateDevLabBuildQuality(
      {
        previewHtml: `<!DOCTYPE html><html><body><canvas id="g"></canvas><script>function loop() { // TODO: finish game \n</script></body></html>`,
        files: [],
      },
      { target: 'game_3d', isGame: true }
    );
    assert.equal(brokenReport.valid, false);
    assert.ok(brokenReport.errors.some((e) => e.code === 'UNBALANCED_BRACES' || e.code === 'TRUNCATED_STUB'));

    const cleanReport = evaluateDevLabBuildQuality(
      {
        previewHtml: `<!DOCTYPE html><html><body><canvas id="g"></canvas><script>
          let rafId = 0;
          function restart() { cancelAnimationFrame(rafId); loop(); }
          function loop() { rafId = requestAnimationFrame(loop); }
          loop();
        </script></body></html>`,
        files: [{ path: 'index.html', language: 'html', content: '<!DOCTYPE html><html></html>' }],
      },
      { target: 'game_3d', isGame: true }
    );
    assert.equal(cleanReport.valid, true);
    assert.equal(cleanReport.errors.length, 0);
    assert.equal(cleanReport.warnings.length, 0);
  });
});
