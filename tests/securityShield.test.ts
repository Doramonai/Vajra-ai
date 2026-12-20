import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  assertSafePublicUrl,
  safeFetchPublicUrl,
  sanitizeAiOutboundLinks,
  extractRequestHost,
  isAllowedCorsOrigin,
  isAllowedCorsOriginForRequest,
} from '../src/lib/securityShield.ts';
import { redactLogPayload } from '../src/lib/logger.ts';
import { getArcjetStatus } from '../src/lib/arcjetGuard.ts';
import { computeLexicalConsensusMetrics } from '../src/lib/autonomousAgentEngine.ts';
import { encryptVaultPayload, decryptVaultPayload } from '../src/utils/encryptedVault.ts';
import { app, parseTrustProxySetting, configureExpressTrustProxy, resetRateLimitsForTests } from '../server.ts';

describe('Security Shield Hardening Unit & Middleware Suite', () => {
  it('1. assertSafePublicUrl fails closed on DNS errors, empty records, and timeouts unless allowDnsFailureForOfflineTest is true', async () => {
    const failedLookup = await assertSafePublicUrl('https://unresolvable.example.com/resource', {
      dnsLookupFn: async () => {
        throw new Error('ENOTFOUND');
      },
    });
    assert.equal(failedLookup.safe, false);
    assert.match(failedLookup.reason || '', /DNS resolution failed/i);

    const emptyLookup = await assertSafePublicUrl('https://empty-dns.example.com/resource', {
      dnsLookupFn: async () => [],
    });
    assert.equal(emptyLookup.safe, false);
    assert.match(emptyLookup.reason || '', /DNS resolution failed/i);

    const offlineTestBypass = await assertSafePublicUrl('https://offline-unit-test.example.com/resource', {
      dnsLookupFn: async () => {
        throw new Error('EAI_AGAIN');
      },
      allowDnsFailureForOfflineTest: true,
    });
    assert.equal(offlineTestBypass.safe, true);

    const rebindingPrivate = await assertSafePublicUrl('https://rebind.example.com/hook', {
      dnsLookupFn: async () => [{ address: '169.254.169.254' }],
      allowDnsFailureForOfflineTest: true,
    });
    assert.equal(rebindingPrivate.safe, false);
  });

  it('2. assertSafePublicUrl enforces DNS lookup timeout (fail closed)', async () => {
    const timedOut = await assertSafePublicUrl('https://slow-dns.example.com/data', {
      dnsLookupFn: () => new Promise(() => {}),
    });
    assert.equal(timedOut.safe, false);
    assert.match(timedOut.reason || '', /DNS resolution failed or timed out/i);
  });

  it('3. safeFetchPublicUrl blocks 302 redirect hops to internal/metadata IPs, excessive redirects, and oversized bodies', async () => {
    await assert.rejects(
      () =>
        safeFetchPublicUrl(
          'https://public-redirect.example.com/start',
          {},
          {
            dnsLookupFn: async () => [{ address: '93.184.216.34' }],
            fetchImpl: async () =>
              new Response(null, {
                status: 302,
                headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
              }),
          }
        ),
      /private|loopback|disallowed|reserved|Blocked/i
    );

    await assert.rejects(
      () =>
        safeFetchPublicUrl(
          'https://loop-hop.example.com/0',
          {},
          {
            maxRedirects: 3,
            dnsLookupFn: async () => [{ address: '93.184.216.34' }],
            fetchImpl: async (url) =>
              new Response(null, {
                status: 302,
                headers: { Location: `${String(url)}-next` },
              }),
          }
        ),
      /Exceeded maximum redirect hops/i
    );

    const oversizedRes = await safeFetchPublicUrl(
      'https://large-body.example.com/blob',
      {},
      {
        maxResponseBytes: 2048,
        dnsLookupFn: async () => [{ address: '93.184.216.34' }],
        fetchImpl: async () => new Response('A'.repeat(4096), { status: 200 }),
      }
    );
    await assert.rejects(() => oversizedRes.text(), /exceeds maximum allowed size/i);

    const validRes = await safeFetchPublicUrl(
      'https://valid-hop.example.com/step1',
      {},
      {
        dnsLookupFn: async () => [{ address: '93.184.216.34' }],
        fetchImpl: async (url) => {
          if (String(url).endsWith('/step1')) {
            return new Response(null, { status: 302, headers: { Location: 'https://valid-hop.example.com/final' } });
          }
          return new Response('ok-payload', { status: 200 });
        },
      }
    );
    assert.equal(await validRes.text(), 'ok-payload');
  });

  it('blocks DNS rebinding when DNS records change between validation and connection', async () => {
    let callCount = 0;
    const dnsLookupFn = async () => {
      callCount++;
      if (callCount === 1) {
        // Initial validation check returns safe public IP
        return [{ address: '93.184.216.34' }];
      }
      // Re-validation between validation and connection switches to private/internal IP (DNS rebinding attack)
      return [{ address: '169.254.169.254' }];
    };

    await assert.rejects(
      () =>
        safeFetchPublicUrl(
          'https://dns-rebind-attack.example.com/target',
          {},
          {
            dnsLookupFn,
            allowDnsFailureForOfflineTest: true,
            fetchImpl: async () => new Response('should-not-reach', { status: 200 }),
          }
        ),
      /private|loopback|disallowed|reserved|Blocked|rebinding/i
    );
  });

  it('4. sanitizeAiOutboundLinks strips dangerous schemes while preserving https://, data:image/, and code blocks', () => {
    const imgData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const raw = [
      'Safe link: [Docs](https://developer.mozilla.org/en-US/)',
      `Safe image: ![pixel](${imgData})`,
      'Evil JS: [Click me](javascript:alert(document.cookie))',
      'Evil VBS: [Legacy](vbscript:msgbox(1))',
      'Evil HTML Data: [Phish](data:text/html,<script>alert(1)</script>)',
      'Obfuscated JS: [Sneaky](java\u0000script:alert(1))',
      'HTML Attr: <a href="javascript:alert(2)">bad</a>',
      'Bare URI: visit javascript:alert(3) now',
      '```js\nconst example = "javascript:void(0)";\n```',
    ].join('\n');

    const cleaned = sanitizeAiOutboundLinks(raw);
    assert.ok(cleaned.includes('[Docs](https://developer.mozilla.org/en-US/)'));
    assert.ok(cleaned.includes(imgData));
    assert.ok(!cleaned.includes('](javascript:'));
    assert.ok(!cleaned.includes('](vbscript:'));
    assert.ok(!cleaned.includes('](data:text/html'));
    assert.ok(!cleaned.includes('href="javascript:'));
    assert.ok(!cleaned.includes('visit javascript:alert(3)'));
    assert.ok(cleaned.includes('Click me'));
    assert.ok(cleaned.includes('href="#blocked"'));
    assert.ok(cleaned.includes('const example = "javascript:void(0)";'));
  });

  it('5. Same-origin CORS validates request host and gates x-forwarded-host on TRUST_PROXY', () => {
    assert.equal(extractRequestHost({ 'x-forwarded-host': 'spoofed.attacker.com', host: '127.0.0.1:3000' }), '127.0.0.1:3000');
    assert.equal(extractRequestHost({ 'x-forwarded-host': 'app.custom-domain.com, proxy.local', host: '127.0.0.1:3000' }, { trustProxy: true }), 'app.custom-domain.com');
    assert.equal(isAllowedCorsOriginForRequest('https://app.custom-domain.com', { 'x-forwarded-host': 'app.custom-domain.com', host: '127.0.0.1:3000' }, undefined, { trustProxy: true }), true);
    assert.equal(isAllowedCorsOriginForRequest('https://app.custom-domain.com', { 'x-forwarded-host': 'app.custom-domain.com', host: '127.0.0.1:3000' }), false);
    assert.equal(isAllowedCorsOriginForRequest('http://localhost:8080', { host: 'localhost:8080' }), true);
    assert.equal(isAllowedCorsOriginForRequest('https://evil-attacker.example', { host: 'app.custom-domain.com' }), false);
    assert.equal(isAllowedCorsOriginForRequest('https://app.custom-domain.com.evil.com', { 'x-forwarded-host': 'app.custom-domain.com' }, undefined, { trustProxy: true }), false);
    assert.equal(isAllowedCorsOrigin('null'), false);
    assert.equal(isAllowedCorsOrigin('https://my-app-123.aistudio.google.com'), true);
  });

  it('6. configureExpressTrustProxy never defaults to true and uses 1 on Cloud Run (K_SERVICE) else false', () => {
    const prevTrustProxy = app.get('trust proxy');
    try {
      assert.equal(parseTrustProxySetting(undefined), false);
      assert.equal(parseTrustProxySetting(''), false);
      assert.notEqual(parseTrustProxySetting('true'), true);
      assert.deepEqual(parseTrustProxySetting('true'), ['loopback', 'linklocal', 'uniquelocal']);

      assert.equal(configureExpressTrustProxy({} as NodeJS.ProcessEnv), false);
      assert.equal(app.get('trust proxy'), false);

      assert.equal(configureExpressTrustProxy({ K_SERVICE: 'omniagent-prod' } as NodeJS.ProcessEnv), 1);
      assert.equal(app.get('trust proxy'), 1);

      assert.equal(configureExpressTrustProxy({ K_SERVICE: 'omniagent-prod', TRUST_PROXY: 'false' } as NodeJS.ProcessEnv), false);
      assert.equal(configureExpressTrustProxy({ TRUST_PROXY: 'true' } as NodeJS.ProcessEnv) === true, false);
    } finally {
      app.set('trust proxy', prevTrustProxy);
    }
  });

  describe('7. Dynamic CSP frameAncestors/formAction and scoped 10MB/60MB JSON limits', () => {
    let httpServer: http.Server;
    let baseUrl = '';

    before(async () => {
      httpServer = http.createServer(app);
      await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
      const addr = httpServer.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    after(async () => {
      if (httpServer) {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    });

    it('enforces preview frame-ancestors + form-action self in dev and strict self-only in standalone production', async () => {
      const prevNodeEnv = process.env.NODE_ENV;
      const prevPreviewFlag = process.env.ENABLE_PREVIEW_IFRAMES;
      const prevKService = process.env.K_SERVICE;
      try {
        process.env.NODE_ENV = 'development';
        delete process.env.ENABLE_PREVIEW_IFRAMES;
        const devHealth = await fetch(`${baseUrl}/api/health`);
        assert.equal(devHealth.status, 200);
        assert.equal(devHealth.headers.get('x-frame-options'), null);
        const devCsp = devHealth.headers.get('content-security-policy') || '';
        assert.ok(devCsp.includes("form-action 'self'"));
        assert.ok(devCsp.includes('frame-ancestors'));
        assert.ok(devCsp.includes('https://aistudio.google.com'));

        process.env.NODE_ENV = 'production';
        delete process.env.ENABLE_PREVIEW_IFRAMES;
        delete process.env.K_SERVICE;
        const prodHealth = await fetch(`${baseUrl}/api/health`);
        assert.equal(prodHealth.status, 200);
        assert.equal(prodHealth.headers.get('x-frame-options'), 'SAMEORIGIN');
        const prodCsp = prodHealth.headers.get('content-security-policy') || '';
        assert.ok(prodCsp.includes("form-action 'self'"));
        assert.ok(prodCsp.includes("frame-ancestors 'self'"));
        assert.ok(!prodCsp.includes('https://aistudio.google.com'));
      } finally {
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
        if (prevPreviewFlag === undefined) delete process.env.ENABLE_PREVIEW_IFRAMES;
        else process.env.ENABLE_PREVIEW_IFRAMES = prevPreviewFlag;
        if (prevKService === undefined) delete process.env.K_SERVICE;
        else process.env.K_SERVICE = prevKService;
      }
    });

    it('rejects >10MB JSON bodies globally (413) and rejects unauthenticated >256KB /api/chat bodies before buffering (413)', async () => {
      const over10MbPayload = JSON.stringify({ data: 'x'.repeat(11 * 1024 * 1024) });
      const over256KbPayload = JSON.stringify({ data: 'x'.repeat(300 * 1024) });

      const standardRouteRes = await fetch(`${baseUrl}/api/non-media-probe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: over10MbPayload,
      });
      assert.equal(standardRouteRes.status, 413);

      const unauthChatRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: over256KbPayload,
      });
      assert.equal(unauthChatRes.status, 413);
      const bodyJson: any = await unauthChatRes.json().catch(() => ({}));
      assert.equal(bodyJson.code, 'PAYLOAD_TOO_LARGE');

      const authChatProbeRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer probe-token-for-limit-check' },
        body: over10MbPayload,
      });
      // Pre-parser allows Bearer media requests above 10MB (up to 60MB) so auth verification rejects invalid token instead of 413
      assert.notEqual(authChatProbeRes.status, 413);
    });
  });

  describe('8. Enterprise Rate Limiter (rate-limiter-flexible), /healthz, /readyz & Redacted Logging', () => {
    let httpServer: http.Server;
    let baseUrl = '';

    before(async () => {
      httpServer = http.createServer(app);
      await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
      const addr = httpServer.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    after(async () => {
      if (httpServer) {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    });

    it('enforces expensiveAiRateLimiter burst blocking with Retry-After and X-RateLimit-Remaining headers', async () => {
      const prevGuestMax = process.env.GUEST_AI_RATE_LIMIT_MAX;
      process.env.GUEST_AI_RATE_LIMIT_MAX = '3';
      resetRateLimitsForTests();
      try {
        for (let i = 1; i <= 3; i++) {
          const res = await fetch(`${baseUrl}/api/generate-image`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          });
          assert.notEqual(res.status, 429, `Request ${i} should not be throttled`);
          assert.ok(res.headers.get('x-ratelimit-remaining') !== null, 'Must expose X-RateLimit-Remaining header');
        }

        const blocked = await fetch(`${baseUrl}/api/generate-image`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.equal(blocked.status, 429);
        assert.equal(blocked.headers.get('x-ratelimit-remaining'), '0');
        assert.ok(Number(blocked.headers.get('retry-after')) >= 1, '429 must include Retry-After seconds');
      } finally {
        if (prevGuestMax === undefined) delete process.env.GUEST_AI_RATE_LIMIT_MAX;
        else process.env.GUEST_AI_RATE_LIMIT_MAX = prevGuestMax;
        resetRateLimitsForTests();
      }
    });

    it('serves fast /healthz liveness and /readyz readiness probes without leaking secrets', async () => {
      const liveness = await fetch(`${baseUrl}/healthz`);
      assert.equal(liveness.status, 200);
      const liveJson: any = await liveness.json();
      assert.equal(liveJson.ok, true);
      assert.equal(liveJson.status, 'alive');

      const readiness = await fetch(`${baseUrl}/readyz`);
      assert.ok(readiness.status === 200 || readiness.status === 503);
      const readyText = await readiness.text();
      const readyJson = JSON.parse(readyText);
      assert.equal(typeof readyJson.ready, 'boolean');
      assert.ok(readyJson.rateLimiter && (readyJson.rateLimiter.backend === 'memory' || readyJson.rateLimiter.backend === 'redis'));
      assert.ok(Array.isArray(readyJson.circuitBreakers));
      assert.ok(!/AIza[0-9A-Za-z\-_]{15,}|gsk_[0-9A-Za-z\-_]{10,}|nvapi-[0-9A-Za-z\-_]{10,}/.test(readyText));
    });

    it('blocks redirect-hop SSRF to localhost / loopback and redacts secret keys in structured logs', async () => {
      await assert.rejects(
        () =>
          safeFetchPublicUrl(
            'https://public-host.example.com/start',
            {},
            {
              dnsLookupFn: async () => [{ address: '93.184.216.34' }],
              fetchImpl: async () =>
                new Response(null, {
                  status: 302,
                  headers: { Location: 'http://127.0.0.1:3000/api/health/manager' },
                }),
            }
          ),
        /private|loopback|disallowed|Blocked/i
      );

      const redacted: any = redactLogPayload({
        headers: {
          authorization: 'Bearer secret-jwt-token-123456',
          'x-gemini-api-key': 'AIzaSyFakeSecretValueForTesting123456',
        },
        apiKey: 'gsk_fakeSecretGroqToken999999999',
        msg: 'Failed upstream Bearer another-token-abcdef123456 with key gsk_inlineSecretValue9876543210',
      });
      assert.equal(redacted.apiKey, '[REDACTED]');
      assert.equal(redacted.headers.authorization, '[REDACTED]');
      assert.ok(!JSON.stringify(redacted).includes('AIzaSyFakeSecretValueForTesting123456'));
      assert.ok(!JSON.stringify(redacted).includes('gsk_fakeSecretGroqToken999999999'));
      assert.ok(!JSON.stringify(redacted).includes('gsk_inlineSecretValue9876543210'));
    });

    it('gracefully skips Arcjet when ARCJET_KEY is unset and handles /api/chat/cross-verify safely', async () => {
      const prevArcjet = process.env.ARCJET_KEY;
      delete process.env.ARCJET_KEY;
      try {
        assert.equal(getArcjetStatus().enabled, false);
        const badCross = await fetch(`${baseUrl}/api/chat/cross-verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: 'test prompt' }),
        });
        assert.equal(badCross.status, 401);

        const metrics = computeLexicalConsensusMetrics([
          'भारत की राजधानी नई दिल्ली है और यह यमुना नदी के किनारे स्थित है।',
          'नई दिल्ली भारत की राजधानी है जो यमुना नदी के तट पर बसी है।',
        ]);
        assert.ok(typeof metrics.averageAgreementScore === 'number' && metrics.averageAgreementScore > 0.3);
      } finally {
        if (prevArcjet !== undefined) process.env.ARCJET_KEY = prevArcjet;
        resetRateLimitsForTests();
      }
    });

    it('encrypts and decrypts zero-knowledge .tattva.enc vault payloads with PBKDF2 + AES-GCM', async () => {
      const samplePayload = {
        version: 1 as const,
        appName: 'तत्व AI',
        exportedAt: '2026-12-10T00:00:00.000Z',
        writingStyleCard: 'साफ़ और संक्षिप्त हिंदी',
        sessions: [
          {
            id: 's-1',
            title: 'टेस्ट सत्र',
            createdAt: '2026-12-10T00:00:00.000Z',
            updatedAt: '2026-12-10T00:00:00.000Z',
            messages: [
              { id: 'm-1', role: 'user' as const, content: 'नमस्ते', timestamp: '10:00' },
              { id: 'm-2', role: 'model' as const, content: 'नमस्ते दोस्त!', timestamp: '10:01' },
            ],
          },
        ],
      };

      const encrypted = await encryptVaultPayload(samplePayload, 'StrongPass#2026');
      assert.equal(encrypted.format, 'tattva-vault-v1');
      assert.equal(encrypted.cipher, 'AES-256-GCM');
      assert.ok(!encrypted.ciphertext.includes('नमस्ते'));

      const decrypted = await decryptVaultPayload(JSON.stringify(encrypted), 'StrongPass#2026');
      assert.equal(decrypted.sessions.length, 1);
      assert.equal(decrypted.sessions[0].messages[1].content, 'नमस्ते दोस्त!');
      assert.equal(decrypted.writingStyleCard, 'साफ़ और संक्षिप्त हिंदी');

      await assert.rejects(
        () => decryptVaultPayload(encrypted, 'WrongPass999'),
        /गलत पासवर्ड|क्षतिग्रस्त/
      );
    });
  });
});
