/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Regression tests for universal smooth streaming stability across all 6 active
 * providers (Gemini, Groq, NVIDIA NIM, OpenRouter, Cloudflare Workers AI, Sarvam AI)
 * and all 36 languages/scripts.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  parseUnifiedMessageBlocks,
  resolveMonotonicEffectiveContent,
  resolveStableTextDirection,
  splitGraphemeClusters,
  snapIndexToGraphemeBoundary,
  computeNextRevealIndex,
  shouldFlushRevealImmediately,
} from '../src/lib/streamingReveal.ts';

test('1. Block React keys stay identical across streaming growth and completion (zero prefix-/tail- switch)', () => {
  const step1 = 'पहला पैराग्राफ।\n\nदूसरा पैराग्राफ चल रहा';
  const step2 = 'पहला पैराग्राफ।\n\nदूसरा पैराग्राफ चल रहा है।\n\n```ts\nconst x = 1;\n';
  const step3 = 'पहला पैराग्राफ।\n\nदूसरा पैराग्राफ चल रहा है।\n\n```ts\nconst x = 1;\nconst y = 2;\n```\n\nअंतिम निष्कर्ष।';

  const b1 = parseUnifiedMessageBlocks(step1);
  const b2 = parseUnifiedMessageBlocks(step2);
  const b3 = parseUnifiedMessageBlocks(step3);

  // First paragraph keeps exact key throughout
  assert.equal(b1.allChunks[0].id, 'blk-txt-0');
  assert.equal(b2.allChunks[0].id, 'blk-txt-0');
  assert.equal(b3.allChunks[0].id, 'blk-txt-0');

  // Second paragraph keeps exact key when it moves from tail -> completed prefix
  assert.equal(b1.allChunks[1].id, 'blk-txt-1');
  assert.equal(b2.allChunks[1].id, 'blk-txt-1');
  assert.equal(b3.allChunks[1].id, 'blk-txt-1');

  // Code block keeps exact key when transitioning from unclosed -> closed
  assert.equal(b2.allChunks[2].type, 'code');
  assert.equal(b2.allChunks[2].id, 'blk-code-0');
  assert.equal(b2.allChunks[2].isClosed, false);
  assert.equal(b3.allChunks[2].type, 'code');
  assert.equal(b3.allChunks[2].id, 'blk-code-0');
  assert.equal(b3.allChunks[2].isClosed, true);

  // Trailing paragraph has deterministic offset key
  assert.equal(b3.allChunks[3].id, 'blk-txt-2');

  // Ensure FormattedMessage.tsx contains NO prefix-/tail- key switching and uses stable .streaming-caret
  const fmSrc = fs.readFileSync(path.resolve('src/components/FormattedMessage.tsx'), 'utf8');
  assert.doesNotMatch(fmSrc, /key=\{`prefix-/);
  assert.doesNotMatch(fmSrc, /key=\{`tail-/);
  assert.match(fmSrc, /streaming-caret/);
  assert.match(fmSrc, /resolveStableTextDirection/);
});

test('2. Monotonic effectiveContent prevents stale deferredContent regression on completion', () => {
  const prev = { id: 'ai-42', content: 'Complete streamed response with full answer.' };

  // When isStreaming flips true -> false while useDeferredValue is still stale
  const resolved = resolveMonotonicEffectiveContent(prev, {
    id: 'ai-42',
    content: 'Complete streamed response with full answer.',
    isStreaming: false,
    incomingDirectContent: 'Complete streamed response with full answer.',
    deferredContent: 'Complete streamed',
  });
  assert.equal(resolved, 'Complete streamed response with full answer.');

  // Even if a transient shorter prefix arrives for the same ID, never regress backward
  const guarded = resolveMonotonicEffectiveContent(prev, {
    id: 'ai-42',
    content: 'Complete streamed',
    isStreaming: false,
    incomingDirectContent: 'Complete streamed',
    deferredContent: 'Complete',
  });
  assert.equal(guarded, prev.content);

  // Genuine replacement for a different message ID or diverged content IS accepted
  const nextMsg = resolveMonotonicEffectiveContent(prev, {
    id: 'ai-43',
    content: 'New reply',
    isStreaming: true,
    incomingDirectContent: 'New reply',
    deferredContent: 'Complete streamed response with full answer.',
  });
  assert.equal(nextMsg, 'New reply');

  // Verify ChatView.tsx wires resolveMonotonicEffectiveContent and unified displayMessages list
  const cvSrc = fs.readFileSync(path.resolve('src/components/ChatView.tsx'), 'utf8');
  assert.match(cvSrc, /resolveMonotonicEffectiveContent/);
  assert.match(cvSrc, /displayMessages\.map\(/);
  assert.doesNotMatch(cvSrc, /const effectiveContent = msg\.isStreaming \? msg\.content : deferredContent;/);
});

test('3. Grapheme-safe slicing never splits Devanagari, Tamil, Bengali, Urdu/Arabic RTL, CJK, or ZWJ emojis', () => {
  const samples = [
    'नमस्ते! प्रज्ञा, क्षेत्र, और निर्णय — सब सही हैं।', // Devanagari conjuncts + matras
    'தமிழ் மொழி அறிமுகம் மற்றும் விளக்கம்',           // Tamil matras/ligatures
    'বাংলাদেশ ও পশ্চিমবঙ্গের সংস্কৃতি',                // Bengali conjuncts
    'السلام عليكم، یہ اردو تحریر ہے اور درست دکھائی دیتی ہے۔', // Arabic/Urdu RTL
    '日本語と漢字のストリーミング表示テスト',           // CJK
    'Family 👨‍👩‍👧‍👦 India 🇮🇳 Coder 👩🏽‍💻 done!', // Multi-codepoint ZWJ & flag emojis
  ];

  for (const sample of samples) {
    const expectedClusters = splitGraphemeClusters(sample);
    assert.ok(expectedClusters.length > 0);
    assert.equal(expectedClusters.join(''), sample);

    // Every single UTF-16 offset must snap to an exact cumulative cluster boundary
    const validBoundaries = new Set<number>([0]);
    let acc = 0;
    for (const c of expectedClusters) {
      acc += c.length;
      validBoundaries.add(acc);
    }

    for (let idx = 0; idx <= sample.length; idx++) {
      const snapped = snapIndexToGraphemeBoundary(sample, idx);
      assert.ok(
        snapped >= idx && validBoundaries.has(snapped),
        `Invalid grapheme snap for "${sample}" at idx=${idx} -> snapped=${snapped}`
      );
    }
  }

  // Stable RTL/LTR direction detection
  assert.equal(resolveStableTextDirection('السلام عليكم hello'), 'rtl');
  assert.equal(resolveStableTextDirection('یہ اردو جملہ ہے'), 'rtl');
  assert.equal(resolveStableTextDirection('नमस्ते दुनिया'), 'ltr');
  assert.equal(resolveStableTextDirection('Hello مرحبا'), 'ltr');
});

test('4. Adaptive smooth catch-up eases large bursts/single-chunk responses and flushes instantly on abort/error/hidden', () => {
  const bigBurst = 'तत्व AI एक बहुभाषी सहायक है।\n\n'.repeat(40); // ~1120 chars
  let cursor = 0;
  let frames = 0;

  while (cursor < bigBurst.length && frames < 40) {
    const next = computeNextRevealIndex(bigBurst, cursor, { elapsedFrameMs: 16.67 });
    assert.ok(next > cursor, 'Reveal cursor must advance strictly forward');
    cursor = next;
    frames++;
  }

  // Must NOT dump entire burst in 1 frame, and must finish crisply (~120–250ms = ~7–18 frames at 60fps)
  assert.equal(cursor, bigBurst.length);
  assert.ok(frames >= 5 && frames <= 20, `Expected smooth ~5–20 frames at 60fps, got ${frames}`);

  // Final drain finishes within ~165ms (~10 frames)
  let drainCursor = 0;
  let drainFrames = 0;
  let remainingMs = 165;
  while (drainCursor < bigBurst.length && drainFrames < 25) {
    drainCursor = computeNextRevealIndex(bigBurst, drainCursor, {
      elapsedFrameMs: 16.67,
      catchupRemainingMs: remainingMs,
      isFinalDrain: true,
    });
    remainingMs = Math.max(16.67, remainingMs - 16.67);
    drainFrames++;
  }
  assert.equal(drainCursor, bigBurst.length);
  assert.ok(drainFrames >= 3 && drainFrames <= 14, `Expected crisp drain, got ${drainFrames} frames`);

  // Instant flush predicates
  assert.equal(shouldFlushRevealImmediately({ aborted: true }), true);
  assert.equal(shouldFlushRevealImmediately({ isHiddenTab: true }), true);
  assert.equal(shouldFlushRevealImmediately({ isErrorReplacement: true }), true);
  assert.equal(shouldFlushRevealImmediately({ contentShrunkOrDiverged: true }), true);
  assert.equal(shouldFlushRevealImmediately({}), false);

  // Ensure App.tsx no longer double-buffers behind a 40ms setTimeout stall
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  assert.doesNotMatch(appSrc, /Math\.max\(0,\s*40\s*-\s*elapsed\)/);
});

test('5. Server SSE anti-buffering headers and TCP_NODELAY are active across all 6 active providers', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');

  // Anti-buffering SSE headers & socket nodelay
  assert.match(serverSrc, /res\.setHeader\('Content-Type',\s*'text\/event-stream; charset=utf-8'\)/);
  assert.match(serverSrc, /res\.setHeader\('Cache-Control',\s*'no-cache,\s*no-transform'\)/);
  assert.match(serverSrc, /res\.setHeader\('Connection',\s*'keep-alive'\)/);
  assert.match(serverSrc, /res\.setHeader\('X-Accel-Buffering',\s*'no'\)/);
  assert.match(serverSrc, /res\.socket\?\.setNoDelay\?\.\(true\)/);
  assert.match(serverSrc, /res\.flushHeaders\?\.\(\)/);

  // Compression skips SSE & /api/chat streams
  assert.match(serverSrc, /if\s*\(\(req\.path === '\/chat' \|\| req\.path === '\/api\/chat'\) && req\.body\?\.stream !== false\)/);

  // All 6 active providers emit SSE chunks inside /api/chat streaming flow
  for (const provider of ['Google Gemini', 'Groq', 'NVIDIA NIM', 'OpenRouter', 'Cloudflare Workers AI', 'Sarvam']) {
    assert.ok(
      serverSrc.includes(`provider: '${provider}'`),
      `Expected SSE streaming chunks for provider ${provider}`
    );
  }
});
