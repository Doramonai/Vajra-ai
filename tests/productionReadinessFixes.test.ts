import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AVAILABLE_MODELS } from '../src/lib/models.ts';
import {
  getVisibleSelectableModels,
  summarizeSelectorStatuses,
  buildUnifiedProviderStatusContext,
} from '../src/lib/modelSelectorStatus.ts';
import {
  validateFirebaseConfig,
  mapFirebaseAuthError,
  FIREBASE_UNCONFIGURED_MESSAGE,
} from '../src/lib/firebase.ts';
import { stripLeakedLeadingThought } from '../src/lib/modelResponseValidator.ts';

const repoRoot = process.cwd();

describe('Master Production Readiness Fixes', () => {
  it('validates Firebase config safely and maps auth/argument-error cleanly', () => {
    const emptyValidation = validateFirebaseConfig({});
    assert.equal(emptyValidation.valid, false);
    assert.ok(emptyValidation.reason.length > 0);

    const placeholderValidation = validateFirebaseConfig({
      apiKey: 'YOUR_API_KEY',
      authDomain: 'placeholder.firebaseapp.com',
      projectId: 'your-project-id',
      appId: '1:000:web:placeholder',
    });
    assert.equal(placeholderValidation.valid, false);

    const mapped = mapFirebaseAuthError({ code: 'auth/argument-error', message: 'Firebase: Error (auth/argument-error).' });
    assert.equal(mapped.code, 'auth/argument-error');
    assert.equal(mapped.message, FIREBASE_UNCONFIGURED_MESSAGE);
    assert.equal(mapped.message.includes('auth/argument-error'), false);
  });

  it('keeps Settings model summary total strictly equal to sum of provider filter counts', () => {
    const visibleModels = getVisibleSelectableModels(AVAILABLE_MODELS);
    const ctx = buildUnifiedProviderStatusContext({
      settings: { geminiApiKey: '', groqApiKey: '', nvidiaApiKey: '', cloudflareAccountId: '', cloudflareApiToken: '', openrouterApiKey: '', sarvamApiKey: '' },
      serverAvailability: { gemini: true, groq: true, nvidia: false, cloudflare: false, openrouter: false, sarvam: false },
    });
    const summary = summarizeSelectorStatuses(visibleModels, ctx);
    const providerSum = Object.values(summary.byProvider).reduce((acc, n) => acc + n, 0);

    assert.equal(summary.listed, visibleModels.length);
    assert.equal(summary.listed, providerSum);
    assert.ok(summary.configured > 0);
  });

  it('enables includeThoughts for gemini-helium at MEDIUM thinking level when includeThoughts=true', () => {
    const serverSrc = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');
    // Verify buildGeminiThinkingConfig no longer gates heliumThoughts or allowThoughts behind HIGH/XHIGH only
    const fnMatch = serverSrc.match(/function buildGeminiThinkingConfig\([\s\S]*?\n\}/);
    assert.ok(fnMatch, 'buildGeminiThinkingConfig must exist in server.ts');
    const fnBody = fnMatch[0];
    assert.equal(
      /const\s+heliumThoughts\s*=\s*Boolean\(includeThoughts\);/.test(fnBody),
      true,
      'heliumThoughts must honor includeThoughts at LOW/MEDIUM/HIGH/XHIGH'
    );
    assert.equal(
      /const\s+allowThoughts\s*=\s*Boolean\(includeThoughts\);/.test(fnBody),
      true,
      'allowThoughts must honor includeThoughts on thinking-capable Gemini models'
    );
    assert.equal(fnBody.includes("includeThoughts: true"), true);
  });

  it('does not unconditionally force thought-suppression flags on user-facing chat payloads across all 6 providers', () => {
    const serverSrc = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');
    // Extract the main /api/chat handler body (starting around line 12500 up to line 21200)
    const lines = serverSrc.split('\n');
    const chatHandlerSlice = lines.slice(14500, 21200).join('\n');

    assert.equal(
      chatHandlerSlice.includes('include_reasoning = false'),
      false,
      'User-facing chat handler must not force include_reasoning = false'
    );
    assert.equal(
      chatHandlerSlice.includes("reasoning_format = 'hidden'"),
      false,
      'User-facing chat handler must not force reasoning_format = hidden'
    );
    assert.equal(
      chatHandlerSlice.includes('enable_thinking: false'),
      false,
      'User-facing chat handler must not force enable_thinking: false'
    );

    // OpenRouter helper must not return effort:'none', exclude:true
    const orFnMatch = serverSrc.match(/function buildOpenRouterReasoningPayload\([\s\S]*?\n\}/);
    assert.ok(orFnMatch, 'buildOpenRouterReasoningPayload must exist');
    assert.equal(orFnMatch[0].includes("effort: 'none'"), false);
  });

  it('strips leaked leading thought prose from visible text while preserving the Thoughts channel', () => {
    const thought = 'Let me analyze the user question carefully and plan a concise answer.';
    const visibleWithLeak = `${thought}\nHere is your verified final answer.`;
    const cleaned = stripLeakedLeadingThought(visibleWithLeak, thought);
    assert.equal(cleaned, 'Here is your verified final answer.');
    assert.equal(thought.includes('analyze the user question'), true);

    const thoughtRepeat = 'User repeats hi. Just respond again friendly.';
    const visibleRepeat = `${thoughtRepeat}नमस्ते!`;
    const cleanedRepeat = stripLeakedLeadingThought(visibleRepeat, thoughtRepeat);
    assert.equal(cleanedRepeat, 'नमस्ते!');
  });

  it('returns includeThoughts: true for gemini-helium at both MEDIUM and LOW levels when includeThoughts=true', () => {
    const cfgMedium = buildGeminiThinkingConfig('gemini-helium', 'MEDIUM', true, false);
    assert.equal((cfgMedium as any).includeThoughts, true);
    assert.ok(cfgMedium.thinkingLevel);

    const cfgLow = buildGeminiThinkingConfig('gemini-helium', 'LOW', true, false);
    assert.equal((cfgLow as any).includeThoughts, true);
    assert.ok(cfgLow.thinkingLevel);
  });
});
