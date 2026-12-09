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
import { app, parseTrustProxySetting, configureExpressTrustProxy } from '../server.ts';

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

  it('5. Same-origin CORS validates request host and x-forwarded-host without wildcard leaks', () => {
    assert.equal(extractRequestHost({ 'x-forwarded-host': 'app.custom-domain.com, proxy.local', host: '127.0.0.1:3000' }), 'app.custom-domain.com');
    assert.equal(isAllowedCorsOriginForRequest('https://app.custom-domain.com', { 'x-forwarded-host': 'app.custom-domain.com', host: '127.0.0.1:3000' }), true);
    assert.equal(isAllowedCorsOriginForRequest('http://localhost:8080', { host: 'localhost:8080' }), true);
    assert.equal(isAllowedCorsOriginForRequest('https://evil-attacker.example', { host: 'app.custom-domain.com' }), false);
    assert.equal(isAllowedCorsOriginForRequest('https://app.custom-domain.com.evil.com', { 'x-forwarded-host': 'app.custom-domain.com' }), false);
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
      }
    });

    it('rejects >10MB JSON bodies globally (413) while permitting >10MB on media-heavy routes like /api/chat', async () => {
      const over10MbPayload = JSON.stringify({ data: 'x'.repeat(11 * 1024 * 1024) });

      const standardRouteRes = await fetch(`${baseUrl}/api/non-media-probe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: over10MbPayload,
      });
      assert.equal(standardRouteRes.status, 413);

      const chatRouteRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: over10MbPayload,
      });
      // Body parser must allow >10MB (under 60MB) so auth/validation runs instead of 413
      assert.notEqual(chatRouteRes.status, 413);
    });
  });
});
