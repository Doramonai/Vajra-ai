/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Focused unit tests for the 2 code-artifact reliability fixes:
 * 1. Auto-Fix changes persist cleanly in the owning message/session across re-mount / reload
 *    without corrupting unrelated messages or sibling artifacts in the same turn.
 * 2. Long (~532-line) truncated HTML/script/JS artifacts with unclosed tags or braces are
 *    detected structurally and stitched seamlessly without duplicating lines or restarting from line 1.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  replaceArtifactCodeInMessageContent,
  applyArtifactFixToMessages,
  persistArtifactFixToSessionList,
} from '../src/lib/artifactPersistence.ts';
import {
  analyzeCodeArtifactCompleteness,
  detectPrematureTruncation,
  buildCodeContinuationPrompt,
  stripLeadingContinuationOverlap,
  mergeCodeContinuationText,
} from '../src/server/chat/chatContinuationHelpers.ts';
import { detectInChatArtifacts } from '../src/utils/artifactDetector.ts';
import type { ChatSession, MobileChatMessage } from '../src/types.ts';

function buildLongTruncatedHtml(lineCount: number = 532): {
  truncatedHtml: string;
  overlappingTail: string;
  expectedCompleteHtml: string;
} {
  const lines: string[] = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="UTF-8">',
    '  <title>Interactive Particle Lab</title>',
    '  <style>',
    '    body { margin: 0; background: #0a0f1c; color: #f8fafc; font-family: sans-serif; }',
    '  </style>',
    '</head>',
    '<body>',
    '  <canvas id="scene"></canvas>',
    '  <script>',
    '    const canvas = document.getElementById("scene");',
    '    const ctx = canvas.getContext("2d");',
    '    function renderLoop() {',
  ];

  // Fill body so the truncated document hits ~532 lines with unclosed {, <script>, <body>, </html>
  while (lines.length < lineCount) {
    lines.push(`      ctx.fillRect(${lines.length % 300}, ${(lines.length * 3) % 200}, 2, 2); // frame step ${lines.length}`);
  }

  const truncatedHtml = lines.join('\n');
  // Simulate a continuation that repeats the last 10 lines before closing properly
  const repeatedLines = lines.slice(-10);
  const completionTailLines = [
    '      requestAnimationFrame(renderLoop);',
    '    }',
    '    renderLoop();',
    '  </script>',
    '</body>',
    '</html>',
  ];

  const overlappingTail = [...repeatedLines, ...completionTailLines].join('\n');
  const expectedCompleteHtml = [...lines, ...completionTailLines].join('\n');

  return { truncatedHtml, overlappingTail, expectedCompleteHtml };
}

test('Auto-Fix persists in owning session/message across JSON round-trip (refresh/re-mount) without touching siblings', () => {
  const brokenHtml = `<!DOCTYPE html>
<html>
<head><title>Counter</title></head>
<body>
  <button id="btn">0</button>
  <script>
    const btn = document.getElementById('btn');
    btn.addEventListener('click', () => { btn.textContent = brokenVar++; });
  </script>
</body>
</html>`;

  const fixedHtml = `<!DOCTYPE html>
<html>
<head><title>Counter</title></head>
<body>
  <button id="btn">0</button>
  <script>
    let count = 0;
    const btn = document.getElementById('btn');
    btn.addEventListener('click', () => { btn.textContent = String(++count); });
  </script>
</body>
</html>`;

  const siblingCode = `console.log("sibling artifact must stay untouched");`;

  const initialMsg: MobileChatMessage = {
    id: 'model-100',
    role: 'model',
    timestamp: '10:05',
    content: `Here is your widget:\n\n\`\`\`html\n${brokenHtml}\n\`\`\`\n\nAnd a helper snippet:\n\n\`\`\`js\n${siblingCode}\n\`\`\``,
    artifacts: [
      {
        id: 'art-widget-1',
        type: 'widget',
        title: 'Counter',
        language: 'html',
        rawContent: brokenHtml,
        previewHtml: brokenHtml,
      },
      {
        id: 'art-code-2',
        type: 'code',
        title: 'Helper',
        language: 'js',
        rawContent: siblingCode,
      },
    ],
  };

  const unrelatedMsg: MobileChatMessage = {
    id: 'model-099',
    role: 'model',
    timestamp: '10:01',
    content: `Earlier reply:\n\n\`\`\`html\n${brokenHtml}\n\`\`\``,
  };

  const sessions: ChatSession[] = [
    {
      id: 'session-other',
      title: 'Other chat',
      createdAt: '2026-12-31T00:00:00Z',
      updatedAt: '2026-12-31T00:00:00Z',
      messages: [unrelatedMsg],
    },
    {
      id: 'session-active',
      title: 'Active chat',
      createdAt: '2026-12-31T00:00:00Z',
      updatedAt: '2026-12-31T00:00:00Z',
      messages: [
        { id: 'user-1', role: 'user', timestamp: '10:04', content: 'Build counter' },
        initialMsg,
      ],
    },
  ];

  const { sessions: updatedSessions, updated } = persistArtifactFixToSessionList(sessions, 'session-active', {
    messageId: 'model-100',
    artifactId: 'art-widget-1',
    previousRawContent: brokenHtml,
    fixedRawContent: fixedHtml,
    title: 'Counter',
    language: 'html',
  });
  assert.equal(updated, true);

  // Simulate persistence round-trip (IndexedDB / localStorage reload + component re-mount)
  const reloadedSessions: ChatSession[] = JSON.parse(JSON.stringify(updatedSessions));

  const reloadedActiveMsg = reloadedSessions[1].messages[1];
  const parsedAfterReload = detectInChatArtifacts(reloadedActiveMsg.content, false);
  assert.equal(parsedAfterReload.artifacts.length, 1);
  assert.equal(parsedAfterReload.artifacts[0].rawContent.includes('let count = 0;'), true);
  assert.equal(parsedAfterReload.artifacts[0].rawContent.includes('brokenVar'), false);

  // Sibling snippet in the same message MUST remain untouched
  assert.equal(reloadedActiveMsg.content.includes(siblingCode), true);
  assert.equal(reloadedActiveMsg.artifacts?.[1].rawContent, siblingCode);
  assert.equal(reloadedActiveMsg.artifacts?.[0].rawContent, fixedHtml);
  assert.equal(reloadedActiveMsg.artifacts?.[0].previewHtml, fixedHtml);

  // Other session and unrelated messages MUST remain untouched
  assert.equal(reloadedSessions[0].messages[0].content.includes('brokenVar'), true);
});

test('replaceArtifactCodeInMessageContent closes previously unclosed fence and preserves prose', () => {
  const truncated = `Generated app:\n\n\`\`\`html\n<!DOCTYPE html>\n<html><body><script>const x = 1;`;
  const repaired = `<!DOCTYPE html>\n<html><body><script>const x = 1;</script></body></html>`;

  const res = replaceArtifactCodeInMessageContent(truncated, `<!DOCTYPE html>\n<html><body><script>const x = 1;`, repaired, {
    language: 'html',
  });
  assert.equal(res.replaced, true);
  assert.match(res.updatedContent, /^Generated app:/);
  assert.match(res.updatedContent, /<\/script><\/body><\/html>\n```$/);
});

test('532-line truncated HTML/script artifact is detected structurally and stitched without duplication', () => {
  const { truncatedHtml, overlappingTail, expectedCompleteHtml } = buildLongTruncatedHtml(532);

  const before = analyzeCodeArtifactCompleteness(truncatedHtml);
  assert.equal(before.lineCount, 532);
  assert.equal(before.complete, false);
  assert.deepEqual(before.missingClosingTags, ['</script>', '</body>', '</html>']);
  assert.equal(before.braceBalance, 1);

  const truncCheck = detectPrematureTruncation(truncatedHtml, 'stop');
  assert.equal(truncCheck.truncated, true);
  assert.equal(truncCheck.reason, 'unclosed_code_or_markup');
  assert.equal(truncCheck.isSingleShotProse, false);

  // Continuation prompt must name the exact missing closing tags and forbid restarting from line 1
  const contPrompt = buildCodeContinuationPrompt(truncatedHtml);
  assert.match(contPrompt, /line 532/);
  assert.match(contPrompt, /<\/script>, <\/body>, <\/html>/);
  assert.match(contPrompt, /Do NOT restart from line 1/);

  // Stitch continuation repeating the last 10 lines -> zero duplicated lines!
  const stitched = mergeCodeContinuationText(truncatedHtml, overlappingTail);
  assert.equal(stitched, expectedCompleteHtml);

  const after = analyzeCodeArtifactCompleteness(stitched);
  assert.equal(after.complete, true);
  assert.deepEqual(after.missingClosingTags, []);
  assert.equal(after.braceBalance, 0);
  assert.equal(detectPrematureTruncation(stitched, 'stop').truncated, false);

  // Verify no line was duplicated at the seam
  const step530Count = (stitched.match(/\/\/ frame step 530/g) || []).length;
  assert.equal(step530Count, 1);
});

test('stripLeadingContinuationOverlap handles accidental line-1 restart on long HTML without duplicating doc', () => {
  const { truncatedHtml, expectedCompleteHtml } = buildLongTruncatedHtml(532);
  // Model ignores instruction and restarts from <!DOCTYPE html> all the way through the closing tags
  const restartedFullDoc = `\`\`\`html\n${expectedCompleteHtml}\n\`\`\``;

  const deduped = stripLeadingContinuationOverlap(truncatedHtml, restartedFullDoc);
  assert.ok(deduped.includes('requestAnimationFrame(renderLoop);'));
  assert.equal(/<!doctype html>/i.test(deduped), false);

  const stitched = mergeCodeContinuationText(truncatedHtml, restartedFullDoc);
  assert.equal((stitched.match(/<!DOCTYPE html>/gi) || []).length, 1);
  assert.equal((stitched.match(/\/\/ frame step 530/g) || []).length, 1);
  assert.ok(stitched.includes('</html>'));
});

test('analyzeCodeArtifactCompleteness ignores braces inside strings/comments and catches mid-tag cutoffs', () => {
  const completeWithStrings = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><link rel="stylesheet" href="a.css"></head>
<body>
  <img src="x.png">
  <br>
  <script>
    // Unmatched brace in comment: {{{
    const template = "}}}}{{{{";
    const ok = { a: 1, b: [2, 3] };
    console.log(ok);
  </script>
</body>
</html>`;
  const reportOk = analyzeCodeArtifactCompleteness(completeWithStrings);
  assert.equal(reportOk.complete, true);

  const midTagHtml = `<!DOCTYPE html>\n<html><body><div class="card-container`;
  const reportMidTag = analyzeCodeArtifactCompleteness(midTagHtml);
  assert.equal(reportMidTag.complete, false);
  assert.equal(reportMidTag.midTagCutoff, true);

  const unclosedFenceJs = '```ts\nexport function run() {\n  const x = [1, 2, 3];';
  const reportJs = analyzeCodeArtifactCompleteness(unclosedFenceJs);
  assert.equal(reportJs.complete, false);
  assert.equal(reportJs.unclosedFence, true);
  assert.equal(reportJs.braceBalance, 1);
});

test('applyArtifactFixToMessages leaves non-matching messages untouched by reference', () => {
  const untouched: MobileChatMessage = { id: 'm1', role: 'model', timestamp: '09:00', content: 'Hello!' };
  const result = applyArtifactFixToMessages([untouched], {
    messageId: 'does-not-exist',
    previousRawContent: 'old',
    fixedRawContent: 'new',
  });
  assert.equal(result.updated, false);
  assert.equal(result.messages[0], untouched);
});
