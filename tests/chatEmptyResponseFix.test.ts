/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Regression tests for Chat Empty Response Fix:
 * - Prevents silent 0-chunk failures on HTTP 200 JSON responses from OpenAI-compat upstreams
 * - Ensures buffered SSE or fullText-only payloads recover cleanly on frontend
 * - Verifies timeout/anti-buffering & empty-sanitization invariants in server.ts and src/App.tsx
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { SSEParser } from '../src/lib/sseParser.ts';
import {
  extractErrorTextFromPayload,
  inspectOpenAiCompatHttp200Body,
  parseNonSseChatResponse,
  resolveEmptyChatResponseMessage,
} from '../src/lib/chatStreamRecovery.ts';

describe('Chat Empty Response Fix — SSE & JSON Recovery', () => {
  it('inspectOpenAiCompatHttp200Body detects HTTP 200 JSON error payloads instead of dropping stream', () => {
    const res = inspectOpenAiCompatHttp200Body(
      JSON.stringify({
        error: { message: 'Model capacity temporarily overloaded', code: 503 },
      })
    );
    assert.equal(res.kind, 'error');
    if (res.kind === 'error') {
      assert.equal(res.message, 'Model capacity temporarily overloaded');
      assert.equal(res.code, 503);
    }
  });

  it('inspectOpenAiCompatHttp200Body extracts visible text and reasoning from non-stream HTTP 200 JSON choice', () => {
    const res = inspectOpenAiCompatHttp200Body(
      JSON.stringify({
        choices: [
          {
            message: {
              content: 'Final rendered code',
              reasoning_content: 'Step 1 think',
            },
            finish_reason: 'stop',
          },
        ],
      })
    );
    assert.equal(res.kind, 'choice');
    if (res.kind === 'choice') {
      assert.equal(res.text, 'Final rendered code');
      assert.equal(res.reasoning, 'Step 1 think');
      assert.equal(res.finishReason, 'stop');
    }
  });

  it('inspectOpenAiCompatHttp200Body recovers SSE chunks even when upstream omits text/event-stream header', () => {
    const sseBody = [
      'data: {"choices":[{"delta":{"content":"Hello "}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"world!"},"finish_reason":"stop"}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const res = inspectOpenAiCompatHttp200Body(sseBody);
    assert.equal(res.kind, 'choice');
    if (res.kind === 'choice') {
      assert.equal(res.text, 'Hello world!');
      assert.equal(res.finishReason, 'stop');
    }
  });

  it('parseNonSseChatResponse recovers buffered SSE events when proxy strips Content-Type', () => {
    const rawSse = [
      ': keepalive',
      '',
      'data: {"text":"नमस्ते "}',
      '',
      'data: {"done":true,"fullText":"नमस्ते दुनिया","model":"openai/gpt-oss-120b"}',
      '',
    ].join('\r\n');

    const parsed = parseNonSseChatResponse(rawSse, {
      ok: true,
      status: 200,
      contentType: 'text/plain',
    });
    assert.equal(parsed.kind, 'sse_events');
    if (parsed.kind === 'sse_events') {
      assert.equal(parsed.events.length, 2);
      assert.equal(parsed.events[0].text, 'नमस्ते ');
      assert.equal(parsed.events[1].fullText, 'नमस्ते दुनिया');
    }
  });

  it('parseNonSseChatResponse handles fullText-only JSON and JSON error payloads without returning empty text silently', () => {
    const fullTextOnly = parseNonSseChatResponse(
      JSON.stringify({ fullText: 'Complete portfolio code', model: 'gemini-helium' }),
      { ok: true, status: 200, contentType: 'application/json' }
    );
    assert.equal(fullTextOnly.kind, 'json');
    if (fullTextOnly.kind === 'json') {
      assert.equal(fullTextOnly.data.text, 'Complete portfolio code');
      assert.equal(fullTextOnly.errorMessage, undefined);
    }

    const errJson = parseNonSseChatResponse(
      JSON.stringify({ error: { message: 'All providers saturated' } }),
      { ok: true, status: 200, contentType: 'application/json' }
    );
    assert.equal(errJson.kind, 'json');
    if (errJson.kind === 'json') {
      assert.equal(errJson.data.text, '');
      assert.equal(errJson.errorMessage, 'All providers saturated');
    }

    assert.throws(
      () =>
        parseNonSseChatResponse('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>', {
          ok: false,
          status: 502,
          contentType: 'text/html',
        }),
      /HTTP 502/
    );
  });

  it('SSEParser handles CRLF chunks split across network reads and trailing buffer via finish()', () => {
    const parser = new SSEParser();
    const part1 = parser.push('data: {"text":"Part 1"}\r');
    assert.equal(part1.length, 0);
    const part2 = parser.push('\n\r\ndata: {"done":true,"fullText":"Part 1"}');
    assert.equal(part2.length, 1);
    assert.equal(JSON.parse(part2[0].data).text, 'Part 1');
    const flushed = parser.finish();
    assert.equal(flushed.length, 1);
    assert.equal(JSON.parse(flushed[0].data).done, true);
  });

  it('resolveEmptyChatResponseMessage surfaces real stream error or thinking-only diagnostic before falling back', () => {
    assert.equal(
      resolveEmptyChatResponseMessage({
        sseStreamError: 'Provider rate limit exceeded',
        reasoningChars: 12,
      }),
      'Provider rate limit exceeded'
    );
    assert.match(
      resolveEmptyChatResponseMessage({
        sseStreamError: undefined,
        hasReasoningOnly: true,
        reasoningChars: 42,
      }),
      /thinking tokens/
    );
    assert.equal(
      resolveEmptyChatResponseMessage({}),
      'AI मॉडल से कोई प्रतिक्रिया प्राप्त नहीं हुई (Empty response)'
    );
    assert.equal(
      extractErrorTextFromPayload({ message: 'Stream failed' }, { allowMessageWhenEmpty: true }),
      'Stream failed'
    );
  });

  it('server.ts and src/App.tsx enforce SSE anti-buffering, >240s requestTimeout, and non-empty sanitization guards', () => {
    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    const optionalChatFiles = [
      'src/server/chat/chatRouter.ts',
      'src/server/chat/chatStreamFlow.ts',
      'src/server/chat/chatNonStreamFlow.ts',
    ]
      .map((p) => path.resolve(p))
      .filter((p) => fs.existsSync(p))
      .map((p) => fs.readFileSync(p, 'utf8'));
    const chatHandlerSrc = [serverSrc, ...optionalChatFiles].join('\n');
    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');

    const timeoutMatch = serverSrc.match(/server\.requestTimeout\s*=\s*([\d_]+)/);
    assert.ok(timeoutMatch, 'Expected server.requestTimeout assignment');
    const timeoutVal = Number(timeoutMatch[1].replaceAll('_', ''));
    assert.ok(timeoutVal > 240_000, `Expected server.requestTimeout > 240_000, got ${timeoutVal}`);
    assert.match(chatHandlerSrc, /X-Accel-Buffering',\s*'no'/);
    assert.match(chatHandlerSrc, /no-cache,\s*no-transform/);
    assert.match(chatHandlerSrc, /inspectOpenAiCompatHttp200Body/);
    assert.match(chatHandlerSrc, /if\s*\(!safeGroqText\.trim\(\)\)/);
    assert.match(chatHandlerSrc, /if\s*\(!safeNvText\.trim\(\)\)/);
    assert.match(chatHandlerSrc, /if\s*\(!safeGeminiText\.trim\(\)\)/);
    assert.match(chatHandlerSrc, /if\s*\(!safeCfText\.trim\(\)\)/);
    assert.match(chatHandlerSrc, /if\s*\(!safeOrText\.trim\(\)\)/);

    assert.match(appSrc, /new SSEParser\(\)/);
    assert.match(appSrc, /parseNonSseChatResponse\(/);
    assert.match(appSrc, /resolveEmptyChatResponseMessage\(/);

    const recoverySrc = fs.readFileSync(path.resolve('src/lib/chatStreamRecovery.ts'), 'utf8');
    assert.doesNotMatch(recoverySrc, /circuitBreaker|opossum/);
  });
});
