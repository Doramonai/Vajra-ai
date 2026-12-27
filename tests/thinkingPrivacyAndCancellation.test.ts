import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createLinkedAbortController } from '../server.ts';
import {
  extractOpenAiChoiceContent,
  stripReasoningTags,
  stripLeakedLeadingThought,
} from '../src/lib/modelResponseValidator.ts';
import { resolveEmptyChatResponseMessage } from '../src/lib/chatStreamRecovery.ts';
import {
  AVAILABLE_MODELS,
  BACKGROUND_ONLY_MODEL_IDS,
  resolveModelProviderCompatibility,
} from '../src/lib/models.ts';
import {
  cacheRecentConversations,
  loadCachedConversations,
  setOfflineQueueAdapterForTests,
} from '../src/lib/offlineCache.ts';
import { SSEParser } from '../src/lib/sseParser.ts';

const repoRoot = process.cwd();

describe('Thinking privacy enforcement across backend, storage, and UI', () => {
  it('server.ts routes thoughts through dedicated type:thought SSE channel and never promotes them into visible text', () => {
    const serverSrc = [
      fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8'),
      fs.readFileSync(path.join(repoRoot, 'src/server/chat/chatRouter.ts'), 'utf8'),
      fs.readFileSync(path.join(repoRoot, 'src/server/chat/chatStreamFlow.ts'), 'utf8'),
      fs.readFileSync(path.join(repoRoot, 'src/server/chat/chatNonStreamFlow.ts'), 'utf8'),
    ].join('\n');
    assert.equal(
      /type:\s*['"]thought_delta['"]/.test(serverSrc),
      false,
      'server.ts must not emit legacy SSE thought_delta events'
    );
    assert.equal(
      /type:\s*['"]thought['"]/.test(serverSrc),
      true,
      'server.ts must emit thoughts through the dedicated type:thought SSE channel'
    );
    assert.equal(
      /accumulatedText\s*=\s*accumulatedThought/.test(serverSrc),
      false,
      'server.ts must never promote accumulatedThought into visible accumulatedText'
    );
    assert.equal(
      /const\s+includeGemThoughts\s*=\s*!isVoiceCall\s*&&\s*useThinking\s*;/.test(serverSrc),
      true,
      'server.ts must enable includeGemThoughts for non-voice thinking chat calls'
    );
    const responseThoughtSummaryMatches = serverSrc.match(/thoughtSummary:\s*accumulatedThought\s*\|\|\s*undefined/g) || [];
    assert.equal(
      responseThoughtSummaryMatches.length,
      0,
      'server.ts must not include raw thoughtSummary in SSE/JSON response payloads'
    );
  });

  it('UI keeps thought channel strictly inside collapsible Thoughts tab without legacy thoughtSummary or agentThoughts', () => {
    const processStepsSrc = fs.readFileSync(path.join(repoRoot, 'src/components/ProcessStepsIndicator.tsx'), 'utf8');
    const chatViewSrc = fs.readFileSync(path.join(repoRoot, 'src/components/ChatView.tsx'), 'utf8');
    const devLabSrc = fs.readFileSync(path.join(repoRoot, 'src/components/DevelopmentLab.tsx'), 'utf8');
    const typesSrc = fs.readFileSync(path.join(repoRoot, 'src/types.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.tsx'), 'utf8');

    assert.equal(processStepsSrc.includes('thoughtSummary'), false);
    assert.equal(processStepsSrc.includes('>Thoughts<'), true);
    assert.equal(processStepsSrc.includes('role="tabpanel"'), true);
    assert.equal(chatViewSrc.includes('thoughtSummary'), false);
    assert.equal(chatViewSrc.includes('thought={msg.thought}'), true);
    assert.equal(devLabSrc.includes('agentThoughts'), false);
    assert.equal(typesSrc.includes('thoughtSummary'), false);
    assert.equal(typesSrc.includes('thought?: string;'), true);
    assert.equal(appSrc.includes('accumulatedThought'), false);
    assert.equal(appSrc.includes('thoughtSummary'), false);
  });

  it('offlineCache strips legacy thoughtSummary fields on both write and read', async () => {
    const mem = new Map<string, any>();
    setOfflineQueueAdapterForTests({
      async getItem(key) {
        return mem.get(key) ?? null;
      },
      async setItem(key, value) {
        mem.set(key, value);
      },
      async removeItem(key) {
        mem.delete(key);
      },
    });
    try {
      const legacySession = {
        id: 'sess-legacy',
        title: 'Legacy',
        createdAt: '2026-01-01T00:00:00.000Z',
        messages: [
          {
            id: 'm1',
            role: 'assistant',
            content: 'Hello!',
            timestamp: '2026-01-01T00:00:01.000Z',
            thoughtSummary: 'SECRET INTERNAL CHAIN OF THOUGHT',
            thought: 'SECRET THOUGHT',
            rawThought: 'SECRET RAW THOUGHT',
          },
        ],
      } as unknown as Parameters<typeof cacheRecentConversations>[1][number];
      await cacheRecentConversations('user-a', [legacySession]);
      const storedRaw = JSON.stringify(Array.from(mem.values()));
      assert.equal(storedRaw.includes('SECRET INTERNAL CHAIN OF THOUGHT'), false);
      assert.equal(storedRaw.includes('SECRET THOUGHT'), false);
      assert.equal(storedRaw.includes('SECRET RAW THOUGHT'), false);
      assert.equal(storedRaw.includes('thoughtSummary'), false);
      assert.equal(storedRaw.includes('thought'), false);
      assert.equal(storedRaw.includes('rawThought'), false);

      // Also simulate pre-existing legacy entry loaded directly from IndexedDB
      mem.set('cached_sessions_user-b', {
        updatedAt: '2026-01-01T00:00:00.000Z',
        sessions: [legacySession],
      });
      const loaded = await loadCachedConversations('user-b');
      assert.ok(loaded && loaded.length === 1);
      const loadedMsg = loaded[0].messages[0] as unknown as Record<string, unknown>;
      assert.equal('thoughtSummary' in loadedMsg, false);
      assert.equal('thought' in loadedMsg, false);
      assert.equal('rawThought' in loadedMsg, false);
    } finally {
      setOfflineQueueAdapterForTests(null);
    }
  });

  it('extractOpenAiChoiceContent never copies reasoning_content into visible text', () => {
    const nonStream = extractOpenAiChoiceContent(
      {
        choices: [
          {
            message: {
              content: '',
              reasoning_content: 'Internal reasoning step 1, 2, 3',
            },
          },
        ],
      },
      false
    );
    assert.equal(nonStream.text, '');
    assert.ok(nonStream.reasoning.includes('Internal reasoning'));

    const streamDelta = extractOpenAiChoiceContent(
      {
        choices: [
          {
            delta: {
              reasoning: 'Hidden thought token',
            },
          },
        ],
      },
      true
    );
    assert.equal(streamDelta.text, '');
    assert.ok(streamDelta.reasoning.includes('Hidden thought token'));
  });

  it('stripReasoningTags and stripLeakedLeadingThought scrub all reasoning wrappers and echoed prefixes', () => {
    const raw =
      '<think>secret1</think><THOUGHT>secret2</THOUGHT><reasoning>secret3</reasoning><analysis>secret4</analysis><internal_thought>secret5</internal_thought><chain_of_thought>secret6</chain_of_thought>Final Answer';
    assert.equal(stripReasoningTags(raw).trim(), 'Final Answer');
    assert.equal(
      stripLeakedLeadingThought('User says hi. Reply warmly.\nNamaste!', 'User says hi. Reply warmly.'),
      'Namaste!'
    );
  });

  it('resolveEmptyChatResponseMessage classifies reasoning-only responses without storing thought text', () => {
    const msg = resolveEmptyChatResponseMessage({ hasReasoningOnly: true, reasoningChars: 512 });
    assert.match(msg, /thinking tokens/);
    assert.equal(msg.includes('512'), false);
  });

  it('SSEParser handles split UTF-8/JSON frames and ignores [DONE] cleanly', () => {
    const parser = new SSEParser();
    const out1 = parser.push('data: {"text":"नमस्');
    assert.equal(out1.length, 0);
    const out2 = parser.push('ते"}\n\ndata: [DONE]\n\n');
    assert.equal(out2.length, 2);
    assert.equal(JSON.parse(out2[0].data).text, 'नमस्ते');
    assert.equal(out2[1].data, '[DONE]');
  });
});

describe('Cancellation and timeout safety', () => {
  it('createLinkedAbortController aborts immediately if parentSignal is already aborted', () => {
    const parent = new AbortController();
    parent.abort(new Error('already disconnected'));
    const { controller, cleanup } = createLinkedAbortController(parent.signal, 5000, 'timeout');
    try {
      assert.equal(controller.signal.aborted, true);
      assert.match(String(controller.signal.reason?.message || controller.signal.reason), /already disconnected/);
    } finally {
      cleanup();
    }
  });

  it('createLinkedAbortController propagates parent abort (client disconnect / deadline)', () => {
    const parent = new AbortController();
    const { controller, cleanup } = createLinkedAbortController(parent.signal, 60_000, 'timeout');
    try {
      assert.equal(controller.signal.aborted, false);
      parent.abort(new Error('Request wall-clock deadline exceeded'));
      assert.equal(controller.signal.aborted, true);
      assert.match(String(controller.signal.reason?.message || controller.signal.reason), /deadline exceeded/);
    } finally {
      cleanup();
    }
  });

  it('createLinkedAbortController aborts on timeout when upstream never responds', async () => {
    const parent = new AbortController();
    const { controller, cleanup } = createLinkedAbortController(parent.signal, 25, 'Upstream stalled (25ms)');
    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(controller.signal.aborted, true);
      assert.match(String(controller.signal.reason?.message || controller.signal.reason), /Upstream stalled/);
    } finally {
      cleanup();
    }
  });

  it('server.ts wires clientAbortController.signal to all provider paths and removes dead NVIDIA controller', () => {
    const serverSrc = [
      fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8'),
      fs.readFileSync(path.join(repoRoot, 'src/server/chat/chatRouter.ts'), 'utf8'),
      fs.readFileSync(path.join(repoRoot, 'src/server/chat/chatStreamFlow.ts'), 'utf8'),
      fs.readFileSync(path.join(repoRoot, 'src/server/chat/chatNonStreamFlow.ts'), 'utf8'),
    ].join('\n');
    assert.equal(serverSrc.includes('abortSignal: clientAbortController.signal'), true);
    const linkedMatches = serverSrc.match(/createLinkedAbortController\(/g) || [];
    assert.ok(linkedMatches.length >= 6, `Expected >=6 createLinkedAbortController usages, found ${linkedMatches.length}`);
    const cfSignalMatches = serverSrc.match(/signal:\s*clientAbortController\.signal/g) || [];
    assert.ok(cfSignalMatches.length >= 10, `Expected >=10 signal: clientAbortController.signal usages, found ${cfSignalMatches.length}`);
    assert.equal(serverSrc.includes('iterator.return?.(undefined).catch?.(() => {});'), true);
    assert.equal(serverSrc.includes('contIter.return?.(undefined).catch?.(() => {});'), true);
  });
});

describe('Model registry invariants', () => {
  it('keeps prompt guard background-only, zero duplicates, and aliases gemini-4-helium cleanly', () => {
    const ids = AVAILABLE_MODELS.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length, 'AVAILABLE_MODELS must have no duplicate IDs');
    assert.equal(ids.includes('meta-llama/llama-prompt-guard-2-86m'), false);
    assert.equal(BACKGROUND_ONLY_MODEL_IDS.has('meta-llama/llama-prompt-guard-2-86m'), true);
    assert.equal(ids.includes('gemini-4-helium'), false);
    assert.equal(resolveModelProviderCompatibility('gemini-4-helium').normalizedId, 'gemini-helium');
    assert.equal(resolveModelProviderCompatibility('gemini-3.6-flash').normalizedId, 'gemini-3.6-flash');
    assert.equal(resolveModelProviderCompatibility('meta-llama/llama-prompt-guard-2-86m').supported, false);
  });
});
