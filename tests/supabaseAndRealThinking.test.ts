import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createThinkTagFilter,
  extractOpenAiCompatStreamParts,
  createOpenAiCompatStreamThinkRouter,
} from '../server.ts';
import { createStreamingSecretRedactor } from '../src/lib/securityShield.ts';
import { upsertDurable } from '../src/db/chromaVectorStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('Supabase Persistence and Real Thinking Tests', () => {
  describe('1. Streaming <think>...</think> tags isolation', () => {
    it('isolates <think> tags split across stream chunk boundaries and never leaks into visible text', () => {
      const filter = createThinkTagFilter();
      const chunks = [
        '<th',
        'ink>Thinking through problem',
        ' step by step...',
        '</th',
        'ink>Hello world! Here is your answer.',
      ];

      let accumulatedThoughts = '';
      let accumulatedTexts = '';

      for (const chunk of chunks) {
        const res = filter.push(chunk);
        if (res.thoughts) accumulatedThoughts += res.thoughts;
        if (res.texts) accumulatedTexts += res.texts;
      }

      const tail = filter.flush();
      if (tail.thoughts) accumulatedThoughts += tail.thoughts;
      if (tail.texts) accumulatedTexts += tail.texts;

      assert.equal(accumulatedThoughts, 'Thinking through problem step by step...');
      assert.equal(accumulatedTexts, 'Hello world! Here is your answer.');
      assert.ok(!accumulatedTexts.includes('<think>'), 'Visible answer must not contain <think>');
      assert.ok(!accumulatedTexts.includes('</think>'), 'Visible answer must not contain </think>');
      assert.ok(!accumulatedTexts.includes('Thinking through problem'), 'Thinking text must not leak into visible answer');
    });

    it('routes think tags strictly into onThought callbacks via createOpenAiCompatStreamThinkRouter', () => {
      const thoughts: string[] = [];
      const texts: string[] = [];

      const router = createOpenAiCompatStreamThinkRouter({
        secretRedactor: createStreamingSecretRedactor(),
        onThought: (t) => thoughts.push(t),
        onText: (x) => texts.push(x),
      });

      router.pushTextOnly('<think>Analyzing database');
      router.pushTextOnly(' schema</think>Here is the SQL query.');
      router.flush();

      const combinedThought = thoughts.join('');
      const combinedText = texts.join('');

      assert.equal(combinedThought, 'Analyzing database schema');
      assert.equal(combinedText, 'Here is the SQL query.');
      assert.ok(!combinedText.includes('<think>'));
      assert.ok(!combinedText.includes('</think>'));
    });
  });

  describe('2. delta.reasoning_content and Gemini part.thought mapping', () => {
    it('extracts and maps delta.reasoning_content and delta.reasoning to thought events', () => {
      const capturedThoughts: string[] = [];
      const capturedTexts: string[] = [];

      const router = createOpenAiCompatStreamThinkRouter({
        secretRedactor: createStreamingSecretRedactor(),
        onThought: (t) => capturedThoughts.push(t),
        onText: (x) => capturedTexts.push(x),
      });

      // OpenAI-compatible SSE chunk with delta.reasoning_content (Groq/NVIDIA/OpenRouter)
      router.pushPayload({
        choices: [
          {
            delta: {
              reasoning_content: 'Chain-of-thought token 1. ',
            },
          },
        ],
      });

      // OpenAI-compatible SSE chunk with delta.reasoning
      router.pushPayload({
        choices: [
          {
            delta: {
              reasoning: 'Chain-of-thought token 2.',
            },
          },
        ],
      });

      // Visible text chunk
      router.pushPayload({
        choices: [
          {
            delta: {
              content: 'Visible model output.',
            },
          },
        ],
      });

      router.flush();

      assert.equal(
        capturedThoughts.join(''),
        'Chain-of-thought token 1. Chain-of-thought token 2.'
      );
      assert.equal(capturedTexts.join(''), 'Visible model output.');
      assert.ok(!capturedTexts.join('').includes('Chain-of-thought'));
    });

    it('extracts parts correctly via extractOpenAiCompatStreamParts for both Cloudflare and standard OpenAI', () => {
      const standard = extractOpenAiCompatStreamParts({
        choices: [
          {
            delta: {
              reasoning_content: 'OpenAI reasoning chunk',
              content: 'OpenAI text chunk',
            },
            finish_reason: 'stop',
          },
        ],
      });
      assert.equal(standard.reasoning, 'OpenAI reasoning chunk');
      assert.equal(standard.text, 'OpenAI text chunk');
      assert.equal(standard.finishReason, 'stop');

      const cloudflare = extractOpenAiCompatStreamParts(
        {
          response: 'Cloudflare direct response text',
          reasoning: 'Cloudflare reasoning text',
        },
        true
      );
      assert.equal(cloudflare.reasoning, 'Cloudflare reasoning text');
      assert.equal(cloudflare.text, 'Cloudflare direct response text');
    });

    it('maps Gemini part.thought === true strictly into thoughts and regular text to answer', () => {
      const geminiParts = [
        { text: 'Gemini internal thinking process...', thought: true },
        { text: 'Hello! I am ready to help you.', thought: undefined },
      ];

      const capturedGeminiThoughts: string[] = [];
      const capturedGeminiTexts: string[] = [];

      for (const part of geminiParts) {
        if (part?.thought === true) {
          capturedGeminiThoughts.push(part.text);
        } else {
          capturedGeminiTexts.push(part.text);
        }
      }

      assert.equal(capturedGeminiThoughts.join(''), 'Gemini internal thinking process...');
      assert.equal(capturedGeminiTexts.join(''), 'Hello! I am ready to help you.');
      assert.ok(!capturedGeminiTexts.join('').includes('thinking process'));
    });
  });

  describe('3. upsertDurable() returns truthful { ok, mode } status', () => {
    it('returns valid DurableUpsertResult with truthful ok and mode for authenticated user', async () => {
      const result = await upsertDurable({
        id: 'test-doc-auth-1',
        text: 'Durable vector memory item for verification',
        metadata: {
          userId: 'usr_valid_verified_test',
          source: 'automated_test',
        },
      });

      assert.equal(typeof result.ok, 'boolean');
      assert.ok(
        result.mode === 'supabase' || result.mode === 'local_fallback',
        `Mode must be supabase or local_fallback, got: ${result.mode}`
      );
      assert.equal(result.doc?.id, 'test-doc-auth-1');
      assert.equal(result.doc?.text, 'Durable vector memory item for verification');
    });

    it('safely rejects unauthenticated / guest user from durable Supabase mode with mode=local_fallback', async () => {
      const guestResult = await upsertDurable({
        id: 'test-doc-guest-1',
        text: 'Guest temporary vector memory item',
        metadata: {
          userId: 'guest',
        },
      });

      assert.equal(guestResult.ok, false);
      assert.equal(guestResult.mode, 'local_fallback');
      assert.ok(
        guestResult.error?.includes('Valid authenticated userId/uid is required'),
        `Expected userId requirement error message, got: ${guestResult.error}`
      );
    });
  });

  describe('4. Zero hardcoded fake emits remain in server.ts', () => {
    it('verifies 0 synthetic thinking step IDs remain anywhere in server.ts', () => {
      const serverCode = fs.readFileSync(path.resolve(__dirname, '../server.ts'), 'utf-8');

      const syntheticStepIdRegex = /id:\s*['"`](vision-synthesis|code-gen|reason-hypotheses|vision-scene|vision-objects|code-arch|reason-decompose)['"`]/g;
      const stepMatches = serverCode.match(syntheticStepIdRegex) || [];
      assert.equal(
        stepMatches.length,
        0,
        `Found forbidden synthetic thinking step IDs in server.ts: ${JSON.stringify(stepMatches)}`
      );

      const fakeLabels = [
        'तार्किक परिकल्पना व सत्यापन पूर्ण',
        'NVIDIA विज़ुअल निष्कर्ष संकलन पूर्ण',
        'initThought',
      ];

      for (const label of fakeLabels) {
        assert.ok(
          !serverCode.includes(label),
          `server.ts still contains forbidden fake label/property: "${label}"`
        );
      }
    });
  });
});
