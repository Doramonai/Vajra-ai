import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  app,
  server,
  resetRateLimitsForTests,
  validateProductionStartupConfig,
} from '../server.ts';
import {
  isAllowedCorsOrigin,
  isAllowedCorsOriginForRequest,
} from '../src/lib/securityShield.ts';
import { validateDeployConfig } from '../scripts/validate-deploy-config.ts';

function sendRawChunkedRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    bodyBytes: number;
    chunkBytes?: number;
  }
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method: options.method,
        path: options.path,
        headers: {
          'Content-Type': 'application/json',
          'Transfer-Encoding': 'chunked',
          ...(options.headers || {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('error', (err: any) => {
      // If server rejects early with 413/401 and closes socket mid-stream, ignore write EPIPE/ECONNRESET
      if (err?.code === 'EPIPE' || err?.code === 'ECONNRESET') {
        return;
      }
      reject(err);
    });

    const chunkSize = options.chunkBytes || 64 * 1024;
    const prefix = '{"data":"';
    const suffix = '"}';
    const innerLen = Math.max(0, options.bodyBytes - prefix.length - suffix.length);

    let finished = false;
    req.on('response', () => {
      finished = true;
    });

    const writeAll = async () => {
      try {
        if (!finished) req.write(prefix);
        let remaining = innerLen;
        const block = 'a'.repeat(chunkSize);
        while (remaining > 0 && !finished && !req.destroyed) {
          const toWrite = remaining >= chunkSize ? block : 'a'.repeat(remaining);
          const ok = req.write(toWrite);
          remaining -= toWrite.length;
          if (!ok) {
            await new Promise<void>((r) => {
              const onDone = () => {
                req.off('drain', onDone);
                req.off('close', onDone);
                req.off('response', onDone);
                r();
              };
              req.once('drain', onDone);
              req.once('close', onDone);
              req.once('response', onDone);
            });
          }
        }
        if (!finished && !req.destroyed) {
          req.write(suffix);
          req.end();
        }
      } catch {
        // Ignore socket closed early on 401/413 rejection
      }
    };

    void writeAll();
  });
}

function sendWsUpgrade(
  port: number,
  upgradePath: string,
  origin: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      method: 'GET',
      path: upgradePath,
      headers: {
        Host: `127.0.0.1:${port}`,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
        Origin: origin,
      },
    });
    let resolved = false;
    req.on('response', (res) => {
      if (!resolved) {
        resolved = true;
        resolve(`HTTP/${res.httpVersion} ${res.statusCode} ${res.statusMessage}`);
        res.resume();
        req.destroy();
      }
    });
    req.on('upgrade', (_res, socket) => {
      if (!resolved) {
        resolved = true;
        socket.destroy();
        resolve('HTTP/1.1 101 Switching Protocols');
      }
    });
    req.on('error', (err) => {
      if (!resolved) {
        resolved = true;
        reject(err);
      }
    });
    req.end();
  });
}

describe('Group A — Security Leftovers (A1, A2, A3)', () => {
  let httpServer: http.Server;
  let port = 0;
  const adminSecret = 'group-a-test-admin-secret-1234567890';
  let prevAdminSecret: string | undefined;

  before(async () => {
    prevAdminSecret = process.env.ADMIN_API_SECRET;
    process.env.ADMIN_API_SECRET = adminSecret;
    resetRateLimitsForTests();
    httpServer = http.createServer(app);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    port = (httpServer.address() as AddressInfo).port;
  });

  after(async () => {
    if (prevAdminSecret === undefined) delete process.env.ADMIN_API_SECRET;
    else process.env.ADMIN_API_SECRET = prevAdminSecret;
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  describe('A1 — Pre-parser auth verification, per-IP limiter, and verified-identity body caps', () => {
    it('rejects a fake Bearer token + 60 MB Content-Length immediately with 401 without buffering', async () => {
      resetRateLimitsForTests();
      const started = Date.now();
      const result = await new Promise<{ status: number; body: string; elapsedMs: number }>(
        (resolve, reject) => {
          const req = http.request(
            {
              hostname: '127.0.0.1',
              port,
              method: 'POST',
              path: '/api/chat',
              headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer fake-attacker-token-xyz',
                'Content-Length': String(60 * 1024 * 1024),
              },
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on('data', (c) => chunks.push(Buffer.from(c)));
              res.on('end', () => {
                resolve({
                  status: res.statusCode || 0,
                  body: Buffer.concat(chunks).toString('utf8'),
                  elapsedMs: Date.now() - started,
                });
              });
            }
          );
          req.on('error', (err: any) => {
            if (err?.code === 'EPIPE' || err?.code === 'ECONNRESET') return;
            reject(err);
          });
          // Send only 16 bytes — server MUST reject before reading the advertised 60 MB
          req.write('{"message":"hi"}');
        }
      );

      assert.equal(result.status, 401);
      assert.match(result.body, /FIREBASE_AUTH_ERROR/);
      assert.ok(result.elapsedMs < 5000, `Expected immediate 401 without buffering, took ${result.elapsedMs}ms`);
    });

    it('caps chunked bodies with NO Content-Length header based on verified identity', async () => {
      resetRateLimitsForTests();

      // 1. Anonymous chat > 256 KB -> 413
      const anonChat = await sendRawChunkedRequest(port, {
        method: 'POST',
        path: '/api/chat',
        bodyBytes: 300 * 1024,
      });
      assert.equal(anonChat.status, 413, `Expected 413 for chunked anon chat >256KB, got ${anonChat.status}: ${anonChat.body}`);
      assert.match(anonChat.body, /PAYLOAD_TOO_LARGE/);

      // 2. Anonymous non-chat > 1 MB -> 413
      const anonOther = await sendRawChunkedRequest(port, {
        method: 'POST',
        path: '/api/non-media-probe',
        bodyBytes: 1200 * 1024,
      });
      assert.equal(anonOther.status, 413, `Expected 413 for chunked anon non-chat >1MB, got ${anonOther.status}: ${anonOther.body}`);
      assert.match(anonOther.body, /PAYLOAD_TOO_LARGE/);

      // 3. Verified signed-in non-media accepts > 1 MB (1.2 MB) -> NOT 413 (hits 404 route not found)
      const signedInUnder10Mb = await sendRawChunkedRequest(port, {
        method: 'POST',
        path: '/api/non-media-probe',
        headers: { 'x-internal-token': adminSecret },
        bodyBytes: 1200 * 1024,
      });
      assert.equal(signedInUnder10Mb.status, 404, `Expected signed-in non-media 1.2MB to pass body parser, got ${signedInUnder10Mb.status}`);

      // 4. Verified signed-in non-media > 10 MB -> 413
      const signedInOver10Mb = await sendRawChunkedRequest(port, {
        method: 'POST',
        path: '/api/non-media-probe',
        headers: { 'x-internal-token': adminSecret },
        bodyBytes: 11 * 1024 * 1024,
      });
      assert.equal(signedInOver10Mb.status, 413, `Expected 413 for signed-in non-media >10MB, got ${signedInOver10Mb.status}`);
      assert.match(signedInOver10Mb.body, /PAYLOAD_TOO_LARGE/);

      // 5. Verified signed-in media route accepts > 10 MB (11 MB) -> NOT 413
      const signedInMediaOver10Mb = await sendRawChunkedRequest(port, {
        method: 'POST',
        path: '/api/transcribe',
        headers: { 'x-internal-token': adminSecret },
        bodyBytes: 11 * 1024 * 1024,
      });
      assert.notEqual(
        signedInMediaOver10Mb.status,
        413,
        `Expected verified signed-in media route 11MB to bypass 10MB cap, got ${signedInMediaOver10Mb.status}`
      );
      assert.notEqual(signedInMediaOver10Mb.status, 401);

      // 6. Compact governance/MCP/workspace routes reject >1 MB even when verified signed in
      for (const compactPath of ['/api/enterprise/inspect', '/api/mcp/servers', '/api/workspaces']) {
        const compactOver1Mb = await sendRawChunkedRequest(port, {
          method: 'POST',
          path: compactPath,
          headers: { 'x-internal-token': adminSecret },
          bodyBytes: 1200 * 1024,
        });
        assert.equal(
          compactOver1Mb.status,
          413,
          `Expected 413 for compact control route ${compactPath} >1MB, got ${compactOver1Mb.status}: ${compactOver1Mb.body}`
        );
      }

      // 7. Admin/diagnostics/self-healing routes reject spoofed client identity headers and isAdmin flags
      for (const adminPath of ['/api/diagnostics/scan', '/api/self-healing/execute-app-heal']) {
        const spoofedAdminRes = await fetch(`http://127.0.0.1:${port}${adminPath}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': 'spoofed-admin-uid',
            'x-user-email': 'admin@example.com',
          },
          body: JSON.stringify({ userId: 'spoofed-admin-uid', isAdmin: true }),
        });
        assert.ok(
          spoofedAdminRes.status === 401 || spoofedAdminRes.status === 403,
          `Expected 401/403 on ${adminPath} for spoofed client headers, got ${spoofedAdminRes.status}`
        );
      }
    });

    it('runs the per-IP global rate limiter BEFORE body parsers', async () => {
      const prevMax = process.env.GLOBAL_RATE_LIMIT_MAX;
      process.env.GLOBAL_RATE_LIMIT_MAX = '20';
      resetRateLimitsForTests();
      try {
        for (let i = 0; i < 20; i++) {
          const r = await fetch(`http://127.0.0.1:${port}/api/non-media-probe`, { method: 'GET' });
          assert.equal(r.status, 404, `Expected request ${i + 1}/20 to pass rate limit`);
        }

        // 21st request carries an oversized >256KB body — MUST be blocked by 429 BEFORE body-limit 413
        const req21 = await fetch(`http://127.0.0.1:${port}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: 'x'.repeat(300 * 1024) }),
        });
        assert.equal(req21.status, 429, `Expected 429 from pre-parser per-IP limiter, got ${req21.status}`);
      } finally {
        if (prevMax === undefined) delete process.env.GLOBAL_RATE_LIMIT_MAX;
        else process.env.GLOBAL_RATE_LIMIT_MAX = prevMax;
        resetRateLimitsForTests();
      }
    });
  });

  describe('A2 — Strict CORS startup gate, wildcard drop outside dev, and /live-ws enforcement', () => {
    it('refuses to boot in production when ALLOWED_ORIGINS is empty unless ALLOW_DEFAULT_ORIGINS=true', () => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevEnc = process.env.SETTINGS_ENCRYPTION_SECRET;
      const prevAdmin = process.env.ADMIN_API_SECRET;
      const prevAllowed = process.env.ALLOWED_ORIGINS;
      const prevAllowDefault = process.env.ALLOW_DEFAULT_ORIGINS;

      try {
        process.env.NODE_ENV = 'production';
        process.env.SETTINGS_ENCRYPTION_SECRET = 'prod-strong-enc-secret-group-a-9999999999';
        process.env.ADMIN_API_SECRET = 'prod-strong-admin-secret-group-a-99999999';
        delete process.env.ALLOWED_ORIGINS;
        delete process.env.ALLOW_DEFAULT_ORIGINS;

        assert.throws(() => validateProductionStartupConfig(), /ALLOWED_ORIGINS/i);

        // Deploy config validator also flags empty ALLOWED_ORIGINS as error in production
        const deployCheck = validateDeployConfig({
          NODE_ENV: 'production',
          SETTINGS_ENCRYPTION_SECRET: 'prod-strong-enc-secret-group-a-9999999999',
          ADMIN_API_SECRET: 'prod-strong-admin-secret-group-a-99999999',
          TOOL_CONFIRMATION_SECRET: 'prod-strong-tool-secret-group-a-999999999',
          GEMINI_API_KEY: 'test-key-present',
        });
        assert.equal(deployCheck.ok, false);
        assert.ok(deployCheck.findings.some((f) => f.key === 'ALLOWED_ORIGINS' && f.level === 'error'));

        // Explicit ALLOW_DEFAULT_ORIGINS=true escape hatch allows boot
        process.env.ALLOW_DEFAULT_ORIGINS = 'true';
        assert.deepEqual(validateProductionStartupConfig(), { ok: true });

        // Explicit ALLOWED_ORIGINS allow-list allows boot without ALLOW_DEFAULT_ORIGINS
        delete process.env.ALLOW_DEFAULT_ORIGINS;
        process.env.ALLOWED_ORIGINS = 'https://tattva.example.com';
        assert.deepEqual(validateProductionStartupConfig(), { ok: true });
      } finally {
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
        if (prevEnc === undefined) delete process.env.SETTINGS_ENCRYPTION_SECRET;
        else process.env.SETTINGS_ENCRYPTION_SECRET = prevEnc;
        if (prevAdmin === undefined) delete process.env.ADMIN_API_SECRET;
        else process.env.ADMIN_API_SECRET = prevAdmin;
        if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
        else process.env.ALLOWED_ORIGINS = prevAllowed;
        if (prevAllowDefault === undefined) delete process.env.ALLOW_DEFAULT_ORIGINS;
        else process.env.ALLOW_DEFAULT_ORIGINS = prevAllowDefault;
      }
    });

    it('drops wildcard defaults (*.run.app, *.web.app, *.firebaseapp.com, *.google.com, *.googleusercontent.com) outside development', () => {
      const wildcards = [
        'https://my-service-123.run.app',
        'https://phishing.web.app',
        'https://other.firebaseapp.com',
        'https://sub.google.com',
        'https://sub.googleusercontent.com',
      ];
      for (const origin of wildcards) {
        assert.equal(
          isAllowedCorsOrigin(origin, '', null, { nodeEnv: 'production', allowDefaultOrigins: false }),
          false,
          `Expected ${origin} to be rejected in production when ALLOWED_ORIGINS is empty`
        );
        assert.equal(
          isAllowedCorsOrigin(origin, '', null, { nodeEnv: 'staging', allowDefaultOrigins: false }),
          false,
          `Expected ${origin} to be rejected in staging when ALLOWED_ORIGINS is empty`
        );
        assert.equal(
          isAllowedCorsOrigin(origin, '', null, { nodeEnv: 'production', allowDefaultOrigins: true }),
          true,
          `Expected ${origin} to be allowed when ALLOW_DEFAULT_ORIGINS=true`
        );
        assert.equal(
          isAllowedCorsOrigin(origin, '', null, { nodeEnv: 'development', allowDefaultOrigins: false }),
          true,
          `Expected ${origin} to remain allowed in development`
        );
      }

      // Same-origin request host still works
      assert.equal(
        isAllowedCorsOriginForRequest(
          'https://tattva.example.com',
          { host: 'tattva.example.com' },
          '',
          { nodeEnv: 'production', allowDefaultOrigins: false }
        ),
        true
      );
    });

    it('rejects disallowed origins on /live-ws upgrade with 403', async () => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevAllowed = process.env.ALLOWED_ORIGINS;
      const prevAllowDefault = process.env.ALLOW_DEFAULT_ORIGINS;
      let livePort = 0;
      await new Promise<void>((resolve) => {
        if (server.listening) {
          livePort = (server.address() as AddressInfo).port;
          return resolve();
        }
        server.listen(0, '127.0.0.1', () => {
          livePort = (server.address() as AddressInfo).port;
          resolve();
        });
      });

      try {
        process.env.NODE_ENV = 'production';
        delete process.env.ALLOWED_ORIGINS;
        delete process.env.ALLOW_DEFAULT_ORIGINS;

        const resp = await sendWsUpgrade(livePort, '/live-ws', 'https://attacker.run.app');
        assert.match(resp, /^HTTP\/1\.1 403\b/);
      } finally {
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
        if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
        else process.env.ALLOWED_ORIGINS = prevAllowed;
        if (prevAllowDefault === undefined) delete process.env.ALLOW_DEFAULT_ORIGINS;
        else process.env.ALLOW_DEFAULT_ORIGINS = prevAllowDefault;
        await new Promise<void>((resolve) => {
          if (!server.listening) return resolve();
          server.close(() => resolve());
        });
      }
    });
  });

  describe('A3 — Repo/export ignore rules & Firebase Web key restriction documentation', () => {
    it('excludes .aistudio and .gmp_cache in both .gitignore and .dockerignore', () => {
      const gitignore = fs.readFileSync(path.resolve('.gitignore'), 'utf8');
      const dockerignore = fs.readFileSync(path.resolve('.dockerignore'), 'utf8');

      assert.match(gitignore, /^\.aistudio\/?$/m);
      assert.match(gitignore, /^\.gmp_cache\/?$/m);
      assert.match(dockerignore, /^\.aistudio\/?$/m);
      assert.match(dockerignore, /^\.gmp_cache\/?$/m);
    });

    it('documents HTTP referrer and API restrictions for the Firebase web API key in DEPLOYMENT.md', () => {
      const deploymentMd = fs.readFileSync(path.resolve('DEPLOYMENT.md'), 'utf8');
      assert.match(deploymentMd, /Application restrictions/i);
      assert.match(deploymentMd, /Identity Toolkit API/i);
      assert.match(deploymentMd, /Token Service API/i);
      assert.match(deploymentMd, /ALLOWED_ORIGINS/);
      assert.match(deploymentMd, /ALLOW_DEFAULT_ORIGINS/);
    });
  });
});
