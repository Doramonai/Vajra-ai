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
  createSafeAuthInstance,
  FIREBASE_UNCONFIGURED_MESSAGE,
} from '../src/lib/firebase.ts';
import { stripLeakedLeadingThought, stripReasoningTags } from '../src/lib/modelResponseValidator.ts';
import { isAllowedCorsOrigin } from '../src/lib/securityShield.ts';
import { apiUrl, setRuntimeApiBaseUrl, clearRuntimeApiBaseUrl } from '../src/lib/apiBase.ts';
import { buildGeminiThinkingConfig } from '../server.ts';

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
    const optionalChatFiles = [
      'src/server/chat/chatRouter.ts',
      'src/server/chat/chatStreamFlow.ts',
      'src/server/chat/chatNonStreamFlow.ts',
    ]
      .map((rel) => path.join(repoRoot, rel))
      .filter((p) => fs.existsSync(p))
      .map((p) => fs.readFileSync(p, 'utf8'));

    const chatRouteStart = serverSrc.indexOf("app.post(['/chat', '/api/chat']");
    assert.ok(chatRouteStart >= 0, 'Expected /api/chat route in server.ts');
    const chatRouteEndMatch = serverSrc.slice(chatRouteStart + 100).search(/\napp\.(?:post|get|put|delete|patch)\(/);
    const serverChatRouteSlice =
      chatRouteEndMatch >= 0
        ? serverSrc.slice(chatRouteStart, chatRouteStart + 100 + chatRouteEndMatch)
        : serverSrc.slice(chatRouteStart);

    // Cover ALL 6 providers' user-facing streaming, non-streaming, fallback, and continuation paths
    const chatHandlerSlice = [serverChatRouteSlice, ...optionalChatFiles].join('\n');
    const combinedServerAndChatSrc = `${serverSrc}\n${chatHandlerSlice}`;

    assert.equal(
      /include_reasoning\s*[:=]\s*false/i.test(chatHandlerSlice),
      false,
      'User-facing chat handler must not force include_reasoning = false'
    );
    assert.equal(
      /reasoning_format\s*[:=]\s*['"]hidden['"]/i.test(chatHandlerSlice),
      false,
      'User-facing chat handler must not force reasoning_format = hidden'
    );
    assert.equal(
      /enable_thinking\s*:\s*false/i.test(chatHandlerSlice),
      false,
      'User-facing chat handler must not force enable_thinking: false'
    );
    assert.equal(
      /exclude\s*:\s*true/i.test(chatHandlerSlice),
      false,
      'User-facing chat handler must not exclude reasoning from responses'
    );
    assert.equal(
      /reasoningEffort\s*[:=]\s*['"]none['"]|reasoning_effort\s*[:=]\s*['"]none['"]|:\s*['"]none['"]\s*\)\s*;/i.test(chatHandlerSlice),
      false,
      'User-facing chat handler (incl. Sarvam streaming/non-streaming/continuation) must not force reasoningEffort none'
    );

    // OpenRouter helper must not return effort:'none' or exclude:true
    const chatHelpersSrc = fs.readFileSync(path.join(repoRoot, 'src/server/chat/chatContinuationHelpers.ts'), 'utf8');
    const orFnMatch = `${serverSrc}\n${chatHelpersSrc}`.match(/function buildOpenRouterReasoningPayload\([\s\S]*?\n\}/);
    assert.ok(orFnMatch, 'buildOpenRouterReasoningPayload must exist');
    assert.equal(orFnMatch[0].includes("effort: 'none'"), false);
    assert.equal(orFnMatch[0].includes('exclude: true'), false);

    // All 6 streaming done SSE events must include thought: accumulatedThought.trim() || undefined
    const thoughtInDoneMatches = chatHandlerSlice.match(/thought:\s*accumulatedThought\.trim\(\)\s*\|\|\s*undefined/g) || [];
    assert.equal(
      thoughtInDoneMatches.length,
      6,
      `Expected thought field on all 6 provider streaming done SSE events, found ${thoughtInDoneMatches.length}`
    );

    // User-facing Cloudflare chat & continuation calls must not suppress thinking
    const cfStreamStart = chatHandlerSlice.indexOf('const executeCloudflareStreamTier =');
    const cfStreamEnd = chatHandlerSlice.indexOf('const executeOpenRouterStreamTier =', cfStreamStart);
    assert.ok(cfStreamStart >= 0 && cfStreamEnd > cfStreamStart, 'Expected executeCloudflareStreamTier block');
    const cfChatSlice = chatHandlerSlice.slice(cfStreamStart, cfStreamEnd);
    assert.equal(cfChatSlice.includes('disableThinking: true'), false);
    assert.equal(cfChatSlice.includes('isShortCasualChat || !isDeepThinkingMode'), false);

    const cfNsStart = chatHandlerSlice.indexOf('const executeCloudflareNonStreamTier =');
    const cfNsEnd = chatHandlerSlice.indexOf('const executeOpenRouterNonStreamTier =', cfNsStart);
    assert.ok(cfNsStart >= 0 && cfNsEnd > cfNsStart, 'Expected executeCloudflareNonStreamTier block');
    const cfNsSlice = chatHandlerSlice.slice(cfNsStart, cfNsEnd);
    assert.equal(cfNsSlice.includes('disableThinking: true'), false);
    assert.equal(cfNsSlice.includes('isShortCasualChat || !isDeepThinkingMode'), false);

    // Non-streaming NVIDIA must not leak reasoning into visible content
    assert.equal(
      combinedServerAndChatSrc.includes('const reasoningFallback = stripThinkTags(extracted.reasoning)'),
      false,
      'NVIDIA non-stream must never dump raw reasoning prose into visible chat content'
    );

    // Non-streaming chat must pass thoughtSummary to finalizeChatOutput and return thought field
    assert.match(combinedServerAndChatSrc, /thoughtSummary:\s*nonStreamThought/);
    assert.match(combinedServerAndChatSrc, /thought:\s*nonStreamThought\.trim\(\)/);

    // Non-streaming continuation must extract reasoning into nonStreamThought
    assert.match(chatHandlerSlice, /extractInlineThoughtAndCleanText\(ext\.text \|\| '', ext\.reasoning \|\| ''\)/);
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

  it('returns includeThoughts: true for gemini-helium at both MEDIUM and LOW levels and flash-lite when explicitly requested', () => {
    const cfgMedium = buildGeminiThinkingConfig('gemini-helium', 'MEDIUM', true, false) as Record<string, unknown>;
    assert.equal(cfgMedium.includeThoughts, true);
    assert.ok(cfgMedium.thinkingLevel);

    const cfgLow = buildGeminiThinkingConfig('gemini-helium', 'LOW', true, false) as Record<string, unknown>;
    assert.equal(cfgLow.includeThoughts, true);
    assert.ok(cfgLow.thinkingLevel);

    const cfgLite = buildGeminiThinkingConfig('gemini-flash-lite-latest', 'LOW', true, false) as Record<string, unknown>;
    assert.equal(cfgLite.includeThoughts, true);
    assert.ok(cfgLite.thinkingLevel === 'MINIMAL' || cfgLite.thinkingLevel === 'LOW');

    const serverSrc = [
      'server.ts',
      'src/server/chat/chatRouter.ts',
      'src/server/chat/chatStreamFlow.ts',
      'src/server/chat/chatNonStreamFlow.ts',
    ]
      .map((rel) => path.join(repoRoot, rel))
      .filter((p) => fs.existsSync(p))
      .map((p) => fs.readFileSync(p, 'utf8'))
      .join('\n');
    assert.match(serverSrc, /const includeGemThoughts = !isVoiceCall && useThinking;/);
    assert.match(serverSrc, /const includeGemThoughtsNonStream = !isVoiceCall && useThinking;/);
    assert.match(serverSrc, /buildGeminiThinkingConfig\(mName, 'LOW', false, false\)/);
  });

  it('strips scratchpad and all reasoning tags from visible text cleanly', () => {
    const cleaned = stripReasoningTags('<scratchpad>internal plan</scratchpad>\nVisible reply');
    assert.equal(cleaned.trim(), 'Visible reply');
  });

  it('allows Capacitor https://localhost origin with credentials and Turnstile/Guest headers', () => {
    const prevFlag = process.env.ALLOW_CAPACITOR_ORIGINS;
    try {
      delete process.env.ALLOW_CAPACITOR_ORIGINS;
      assert.equal(isAllowedCorsOrigin('https://localhost', 'https://tattva.example.com'), true);
      assert.equal(isAllowedCorsOrigin('capacitor://localhost', 'https://tattva.example.com'), true);

      process.env.ALLOW_CAPACITOR_ORIGINS = 'false';
      assert.equal(isAllowedCorsOrigin('https://localhost', 'https://tattva.example.com'), false);
    } finally {
      if (prevFlag === undefined) delete process.env.ALLOW_CAPACITOR_ORIGINS;
      else process.env.ALLOW_CAPACITOR_ORIGINS = prevFlag;
    }

    const serverSrc = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');
    assert.match(serverSrc, /Access-Control-Allow-Credentials',\s*'true'/);
    assert.match(serverSrc, /X-Turnstile-Token/);
    assert.match(serverSrc, /X-Guest-Session/);
  });

  it('prepends configured API base URL cleanly without duplicate slashes', () => {
    const g = globalThis as { window?: unknown };
    const prevWindow = g.window;
    const store = new Map<string, string>();
    g.window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      },
    };
    try {
      setRuntimeApiBaseUrl('https://api.example.com///');
      assert.equal(apiUrl('/api/chat'), 'https://api.example.com/api/chat');
      assert.equal(apiUrl('//api/chat'), 'https://api.example.com/api/chat');
      assert.equal(apiUrl('api/chat'), 'https://api.example.com/api/chat');
      clearRuntimeApiBaseUrl();
      assert.equal(apiUrl('/api/chat'), '/api/chat');
    } finally {
      if (prevWindow === undefined) delete g.window;
      else g.window = prevWindow;
    }
  });

  it('safely returns null from createSafeAuthInstance when Firebase app is missing', () => {
    assert.equal(createSafeAuthInstance(null), null);
  });
});
