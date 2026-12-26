/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Backend security hardening test suite for Zod validation,
 * magic-byte binary inspection, and server timeouts.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  validateBody,
  verifyUploadedBufferSafety,
  sanitizeObjectDeep,
} from '../src/lib/securityHardening.ts';

test('Security Hardening: sanitizeObjectDeep strips prototype pollution keys', () => {
  const polluted = JSON.parse('{"__proto__": {"admin": true}, "constructor": {"prototype": 1}, "normal": "value"}');
  const sanitized = sanitizeObjectDeep(polluted);

  assert.equal(sanitized.normal, 'value');
  assert.equal((sanitized as Record<string, unknown>).__proto__, undefined);
  assert.equal((sanitized as Record<string, unknown>).constructor, undefined);
  assert.equal(({} as Record<string, unknown>).admin, undefined);
});

test('Security Hardening: validateBody Zod middleware enforces schema and rejects prototype pollution', async () => {
  const schema = z.object({
    prompt: z.string().min(1).max(1000),
    model: z.string().optional(),
  });

  const middleware = validateBody(schema);
  type MiddlewareReq = Parameters<typeof middleware>[0];
  type MiddlewareRes = Parameters<typeof middleware>[1];

  let nextCalled = false;
  const req = {
    body: {
      prompt: 'Hello world',
      model: 'gemini-3.5-flash',
      __proto__: { polluted: true },
    },
    ip: '127.0.0.1',
    path: '/api/chat',
  };

  const res = {
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: unknown) {
      return data;
    },
  };

  await middleware(req as unknown as MiddlewareReq, res as unknown as MiddlewareRes, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.body.prompt, 'Hello world');
  assert.equal('__proto__' in req.body, false);

  // Test invalid body rejection
  const invalidReq = {
    body: { prompt: '' },
    ip: '127.0.0.1',
    path: '/api/chat',
  };
  let errorResponse: { ok?: boolean; error?: string } | null = null;
  const errorRes = {
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: { ok?: boolean; error?: string }) {
      errorResponse = data;
      return data;
    },
  };

  let invalidNextCalled = false;
  await middleware(invalidReq as unknown as MiddlewareReq, errorRes as unknown as MiddlewareRes, () => {
    invalidNextCalled = true;
  });

  assert.equal(invalidNextCalled, false);
  assert.equal(errorResponse?.ok, false);
  assert.equal(errorResponse?.error, 'INVALID_REQUEST_BODY');
});

test('Security Hardening: verifyUploadedBufferSafety accepts valid PNG magic bytes and rejects spoofed script buffers', async () => {
  // Valid PNG 8-byte signature + IHDR chunk header
  const validPngBuffer = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
    0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
    0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82,
  ]);

  const pngCheck = await verifyUploadedBufferSafety(validPngBuffer, 'image/png');
  assert.equal(pngCheck.safe, true);
  assert.equal(pngCheck.detectedMime, 'image/png');

  // Spoofed script disguised as png
  const spoofedBuffer = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
  const spoofCheck = await verifyUploadedBufferSafety(spoofedBuffer, 'image/png');
  assert.equal(spoofCheck.safe, false);
  assert.match(spoofCheck.reason || '', /Executable script or active SVG payload|Disallowed detected MIME type|Magic byte/i);
});

test('Security Hardening: server configuration sets headersTimeout and requestTimeout correctly', () => {
  const serverCode = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverCode, /server\.headersTimeout\s*=\s*15000/);
  assert.match(serverCode, /server\.requestTimeout\s*=\s*1_020_000/);
  assert.match(serverCode, /server\.keepAliveTimeout\s*=\s*65000/);
});
