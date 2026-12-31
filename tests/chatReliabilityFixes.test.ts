/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Focused unit tests for the 3 chat-reliability fixes:
 * 1. Retry restricted strictly to the latest turn (never wipes later history).
 * 2. Retry preserves ALL attachments (audio, PDF, HD image, docs, fileUri) and exact MIME types.
 * 3. Premature ~2-word / length truncation detection + non-duplicating continuation merge.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isRetryAllowedForMessageIndex,
  buildRetryAttachmentsFromMessage,
  buildRetrySubmission,
  extractMimeTypeFromDataUrl,
} from '../src/lib/retryHelpers.ts';
import {
  detectPrematureTruncation,
  needsPrematureStopRecovery,
  buildContinuationPrompt,
  mergeCodeContinuationText,
  getGroqCodingMaxTokensCap,
} from '../src/server/chat/chatContinuationHelpers.ts';
import type { MobileChatMessage } from '../src/types.ts';

function makeMsg(overrides: Partial<MobileChatMessage> & { id: string; role: 'user' | 'model' }): MobileChatMessage {
  return {
    content: '',
    timestamp: '10:00',
    ...overrides,
  };
}

test('isRetryAllowedForMessageIndex only allows the latest turn', () => {
  const history: MobileChatMessage[] = [
    makeMsg({ id: 'u1', role: 'user', content: 'First question' }),
    makeMsg({ id: 'm1', role: 'model', content: 'First answer.' }),
    makeMsg({ id: 'u2', role: 'user', content: 'Second question' }),
    makeMsg({ id: 'm2', role: 'model', content: 'Second answer.' }),
  ];

  // Older turn must NEVER be retryable
  assert.equal(isRetryAllowedForMessageIndex(history, 0), false);
  assert.equal(isRetryAllowedForMessageIndex(history, 1), false);
  // Latest turn (user + trailing assistant) IS retryable
  assert.equal(isRetryAllowedForMessageIndex(history, 2), true);
  assert.equal(isRetryAllowedForMessageIndex(history, 3), true);
  // Out of bounds / empty
  assert.equal(isRetryAllowedForMessageIndex(history, -1), false);
  assert.equal(isRetryAllowedForMessageIndex(history, 4), false);
  assert.equal(isRetryAllowedForMessageIndex([], 0), false);

  // If latest message is a user message (e.g. failed/unanswered send), only that user message is retryable
  const trailingUser: MobileChatMessage[] = [
    ...history,
    makeMsg({ id: 'u3', role: 'user', content: 'Third question' }),
  ];
  assert.equal(isRetryAllowedForMessageIndex(trailingUser, 2), false);
  assert.equal(isRetryAllowedForMessageIndex(trailingUser, 3), false);
  assert.equal(isRetryAllowedForMessageIndex(trailingUser, 4), true);
});

test('buildRetrySubmission aborts safely on non-latest turns without returning a truncation index', () => {
  const history: MobileChatMessage[] = [
    makeMsg({ id: 'u1', role: 'user', content: 'Old question' }),
    makeMsg({ id: 'm1', role: 'model', content: 'Old answer.' }),
    makeMsg({ id: 'u2', role: 'user', content: 'Latest question' }),
    makeMsg({ id: 'm2', role: 'model', content: 'Latest answer.' }),
  ];

  assert.equal(buildRetrySubmission(history, 'u1'), null);
  assert.equal(buildRetrySubmission(history, 'm1'), null);
  assert.equal(buildRetrySubmission(history, 'missing'), null);

  const latestFromModel = buildRetrySubmission(history, 'm2');
  assert.ok(latestFromModel);
  assert.equal(latestFromModel.truncateToIndex, 2);
  assert.equal(latestFromModel.text, 'Latest question');

  const latestFromUser = buildRetrySubmission(history, 'u2');
  assert.ok(latestFromUser);
  assert.equal(latestFromUser.truncateToIndex, 2);
  assert.equal(latestFromUser.text, 'Latest question');
});

test('buildRetrySubmission preserves ALL attachments, HD data, exact mimeTypes, metadata, and prompt flags', () => {
  const history: MobileChatMessage[] = [
    makeMsg({ id: 'u1', role: 'user', content: 'Earlier message' }),
    makeMsg({ id: 'm1', role: 'model', content: 'Earlier reply.' }),
    makeMsg({
      id: 'u2',
      role: 'user',
      content: 'Analyze these files',
      imageUri: 'data:image/png;base64,THUMBNAIL_PNG',
      documentName: 'report.pdf, note.mp3',
      attachments: [
        {
          name: 'diagram-hd.png',
          mimeType: 'image/png',
          data: 'data:image/png;base64,FULL_HD_PNG_DATA',
          previewUrl: 'data:image/png;base64,THUMBNAIL_PNG',
          size: 452000,
        },
        {
          name: 'report.pdf',
          mimeType: 'application/pdf',
          data: 'data:application/pdf;base64,PDF_BASE64',
          size: 980000,
        },
        {
          name: 'voice-note.mp3',
          mimeType: 'audio/mpeg',
          fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/abc123',
          size: 210000,
        },
        {
          name: 'notes.txt',
          mimeType: 'text/plain',
          data: 'Exact document text content',
          size: 27,
        },
      ],
      requestOptions: {
        crossVerify: true,
        councilMode: true,
      },
    }),
    makeMsg({ id: 'm2', role: 'model', content: 'Incomplete answer.' }),
  ];

  const submission = buildRetrySubmission(history, 'm2');
  assert.ok(submission);
  assert.equal(submission.truncateToIndex, 2);
  assert.equal(submission.text, 'Analyze these files');
  assert.deepEqual(submission.options, { crossVerify: true, councilMode: true });
  assert.ok(submission.attachments);
  assert.equal(submission.attachments.length, 4);

  // HD PNG keeps original mimeType AND full HD data (not downgraded to thumbnail or image/jpeg)
  assert.equal(submission.attachments[0].mimeType, 'image/png');
  assert.equal(submission.attachments[0].data, 'data:image/png;base64,FULL_HD_PNG_DATA');
  assert.equal(submission.attachments[0].size, 452000);

  // PDF preserved
  assert.equal(submission.attachments[1].name, 'report.pdf');
  assert.equal(submission.attachments[1].mimeType, 'application/pdf');
  assert.equal(submission.attachments[1].data, 'data:application/pdf;base64,PDF_BASE64');

  // Audio preserved with fileUri
  assert.equal(submission.attachments[2].name, 'voice-note.mp3');
  assert.equal(submission.attachments[2].mimeType, 'audio/mpeg');
  assert.equal(submission.attachments[2].fileUri, 'https://generativelanguage.googleapis.com/v1beta/files/abc123');

  // Text document preserved
  assert.equal(submission.attachments[3].name, 'notes.txt');
  assert.equal(submission.attachments[3].mimeType, 'text/plain');
  assert.equal(submission.attachments[3].data, 'Exact document text content');
});

test('legacy imageUri-only retry derives real mimeType instead of hardcoding image/jpeg', () => {
  assert.equal(extractMimeTypeFromDataUrl('data:image/webp;base64,AAAA'), 'image/webp');
  assert.equal(extractMimeTypeFromDataUrl('data:application/pdf;base64,JVBERi0='), 'application/pdf');
  assert.equal(extractMimeTypeFromDataUrl('https://example.com/file.png'), null);

  const webpMsg = makeMsg({
    id: 'u1',
    role: 'user',
    content: 'Describe this',
    imageUri: 'data:image/webp;base64,WEBP_BYTES',
    documentName: 'photo.webp',
  });
  const attachments = buildRetryAttachmentsFromMessage(webpMsg);
  assert.deepEqual(attachments, [
    { data: 'data:image/webp;base64,WEBP_BYTES', mimeType: 'image/webp', name: 'photo.webp' },
  ]);
});

test('detectPrematureTruncation catches length cuts, ~2-word early stops, and skips complete short replies', () => {
  // Explicit finish_reason='length' on short prose triggers single-shot prose recovery
  const lengthStop = detectPrematureTruncation('Here is', 'length', { userPromptLength: 28 });
  assert.equal(lengthStop.truncated, true);
  assert.equal(lengthStop.reason, 'finish_reason_length');
  assert.equal(lengthStop.isSingleShotProse, true);

  // Explicit MAX_TOKENS (Gemini)
  assert.equal(needsPrematureStopRecovery('The main reason', 'MAX_TOKENS', { userPromptLength: 24 }), true);

  // Stream closed abnormally without finish_reason='stop' after a real prompt (~2 words)
  const earlyClose = detectPrematureTruncation('यह समस्या', undefined, { userPromptLength: 22 });
  assert.equal(earlyClose.truncated, true);
  assert.equal(earlyClose.reason, 'short_incomplete_output');
  assert.equal(earlyClose.isSingleShotProse, true);

  // Reasoning model burned budget thinking and emitted ~2 words without terminal punctuation
  const starvedReasoning = detectPrematureTruncation('Here are', 'stop', {
    userPromptLength: 35,
    reasoningChars: 1400,
  });
  assert.equal(starvedReasoning.truncated, true);
  assert.equal(starvedReasoning.reason, 'short_incomplete_output');
  assert.equal(starvedReasoning.isSingleShotProse, true);

  // Dangling syntax even with finish_reason='stop'
  const danglingColon = detectPrematureTruncation('Sure, here:', 'stop', { userPromptLength: 20 });
  assert.equal(danglingColon.truncated, true);

  // Complete short answers with normal stop MUST NOT trigger continuation
  assert.equal(detectPrematureTruncation('42.', 'stop', { userPromptLength: 20 }).truncated, false);
  assert.equal(detectPrematureTruncation('OK!', 'stop', { userPromptLength: 10 }).truncated, false);
  assert.equal(detectPrematureTruncation('New Delhi', 'stop', { userPromptLength: 29 }).truncated, false);
  assert.equal(detectPrematureTruncation('हाँ, बिल्कुल।', 'stop', { userPromptLength: 18 }).truncated, false);
});

test('buildContinuationPrompt uses prose instructions for prose and code instructions for HTML/fenced code', () => {
  const prosePrompt = buildContinuationPrompt('Here is');
  assert.doesNotMatch(prosePrompt, /<\/body><\/html>/i);
  assert.match(prosePrompt, /---CONTINUE_HERE---/);

  const codePrompt = buildContinuationPrompt('```html\n<div>Hello');
  assert.match(codePrompt, /Close the open markdown code fence/i);
  assert.match(codePrompt, /Do NOT restart from line 1/i);

  const htmlDocPrompt = buildContinuationPrompt('<!DOCTYPE html>\n<html><body><div>Hello');
  assert.match(htmlDocPrompt, /<\/body>, <\/html>/i);
});

test('mergeCodeContinuationText deduplicates short ~2-word seam overlaps cleanly', () => {
  assert.equal(
    mergeCodeContinuationText('Here is', 'Here is a complete explanation of photosynthesis.'),
    'Here is a complete explanation of photosynthesis.'
  );
  assert.equal(
    mergeCodeContinuationText('यह है', 'यह है भारत की राजधानी नई दिल्ली का संक्षिप्त विवरण।'),
    'यह है भारत की राजधानी नई दिल्ली का संक्षिप्त विवरण।'
  );
  assert.equal(
    mergeCodeContinuationText('Key points:', 'first, second, and third.'),
    'Key points: first, second, and third.'
  );
});

test('getGroqCodingMaxTokensCap gives Qwen vision enough headroom for reasoning + visible text', () => {
  assert.ok(getGroqCodingMaxTokensCap('qwen/qwen3.8-27b', false, true) >= 2048);
  assert.equal(getGroqCodingMaxTokensCap('qwen/qwen3.8-27b', true, true), 4096);
});
