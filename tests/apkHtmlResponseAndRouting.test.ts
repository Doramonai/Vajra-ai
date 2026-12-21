import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { parseNonSseChatResponse } from '../src/lib/chatStreamRecovery.ts';
import {
  formatSafeApiErrorDiagnostic,
  diagnoseApiBaseConfig,
  isAiStudioDevProxyOrigin,
} from '../src/lib/apiBase.ts';
import { isAllowedCorsOrigin } from '../src/lib/securityShield.ts';

describe('APK Post-Login HTML Response Failure & API Routing Safeguards', () => {
  it('flags HTTP 200 HTML SPA response as non-retryable INVALID_HTML_RESPONSE with safe diagnostics', () => {
    let caught: any = null;
    try {
      parseNonSseChatResponse('<!doctype html><html><body>SPA</body></html>', {
        ok: true,
        status: 200,
        contentType: 'text/html; charset=utf-8',
        endpoint: 'https://localhost/api/chat?token=SUPER_SECRET_NEVER_LOG',
        isNativeApk: true,
        apiBaseUrl: '',
      });
    } catch (err) {
      caught = err;
    }

    assert.ok(caught, 'Expected HTML response to throw');
    assert.equal(caught.code, 'INVALID_HTML_RESPONSE');
    assert.equal(caught.nonRetryable, true);
    assert.equal(caught.httpStatus, 200);
    assert.equal(caught.responseContentType, 'text/html');
    assert.match(caught.message, /HTTP 200 \| text\/html \| https:\/\/localhost\/api\/chat/);
    assert.match(caught.message, /VITE_API_BASE_URL/);
    assert.ok(!caught.message.includes('SUPER_SECRET_NEVER_LOG'), 'Query tokens must never leak in diagnostics');
  });

  it('flags localhost VITE_API_BASE_URL inside native APK builds', () => {
    let caught: any = null;
    try {
      parseNonSseChatResponse('<!DOCTYPE html><html></html>', {
        ok: true,
        status: 200,
        contentType: 'text/html',
        endpoint: 'http://127.0.0.1:3000/api/chat',
        isNativeApk: true,
        apiBaseUrl: 'http://127.0.0.1:3000',
      });
    } catch (err) {
      caught = err;
    }

    assert.ok(caught);
    assert.match(caught.message, /localhost API URL/);
  });

  it('formats safe diagnostics without leaking query parameters', () => {
    const diag = formatSafeApiErrorDiagnostic({
      status: 502,
      contentType: 'text/html; charset=UTF-8',
      endpoint: 'https://api.example.com/api/chat?apiKey=secret123',
    });
    assert.equal(diag, ' [HTTP 502 | text/html | https://api.example.com/api/chat]');
    assert.ok(!diag.includes('secret123'));
  });

  it('diagnoseApiBaseConfig defaults cleanly on non-browser web/node environments', () => {
    const d = diagnoseApiBaseConfig('/api/chat');
    assert.equal(d.targetUrl, '/api/chat');
    assert.equal(d.isNativeApk, false);
    assert.equal(d.isRelative, true);
    assert.equal(d.issue, undefined);
  });

  it('allows strictly localhost Capacitor/Ionic origins in CORS and blocks arbitrary hosts', () => {
    assert.equal(isAllowedCorsOrigin('capacitor://localhost', ''), true);
    assert.equal(isAllowedCorsOrigin('ionic://localhost', ''), true);
    assert.equal(isAllowedCorsOrigin('capacitor://evil.example.com', ''), false);
    assert.equal(isAllowedCorsOrigin('ionic://attacker.org', ''), false);
    assert.equal(isAllowedCorsOrigin('capacitor://localhost:9999', ''), false);
  });

  it('prevents PWA Workbox from serving index.html for /api/* routes', () => {
    const viteCfg = fs.readFileSync('vite.config.ts', 'utf8');
    assert.ok(viteCfg.includes('navigateFallbackDenylist: [/^\\/api\\//'), 'Missing Workbox navigateFallbackDenylist for /api/');
    assert.match(viteCfg, /handler:\s*'NetworkOnly'/);
  });

  it('guards production SPA catch-all against /api/* and wires adaptive Helium thinking in /api/chat', () => {
    const srv = fs.readFileSync('server.ts', 'utf8');
    assert.match(srv, /if\s*\(req\.path === '\/api' \|\| req\.path\.startsWith\('\/api\/'\)\)/);
    assert.match(srv, /API_ROUTE_NOT_FOUND/);
    const calls = srv.match(/resolveAdaptiveHeliumThinkingLevel\(/g) || [];
    assert.ok(calls.length >= 2, `Expected resolveAdaptiveHeliumThinkingLevel wired into streaming & non-streaming chat paths, found ${calls.length}`);
  });

  it('allows exact portless Capacitor/Ionic app-container origins even with ALLOWED_ORIGINS set while blocking arbitrary origins', () => {
    const strictWebOrigins = 'https://ais-pre-example.run.app,https://app.example.com';
    assert.equal(isAllowedCorsOrigin('https://localhost', strictWebOrigins), true);
    assert.equal(isAllowedCorsOrigin('http://localhost', strictWebOrigins), true);
    assert.equal(isAllowedCorsOrigin('capacitor://localhost', strictWebOrigins), true);
    assert.equal(isAllowedCorsOrigin('ionic://localhost', strictWebOrigins), true);
    assert.equal(isAllowedCorsOrigin('https://evil.run.app', strictWebOrigins), false);
    assert.equal(isAllowedCorsOrigin('https://localhost:9999', strictWebOrigins), false);
  });

  it('detects private ais-dev-*.run.app URLs and guides APK builds away from Google Login HTML proxies', () => {
    assert.equal(isAiStudioDevProxyOrigin('https://ais-dev-abc123.asia-southeast1.run.app'), true);
    assert.equal(isAiStudioDevProxyOrigin('https://ais-pre-abc123.asia-southeast1.run.app'), false);

    let caught: any = null;
    try {
      parseNonSseChatResponse('<!doctype html><html><title>Sign in</title></html>', {
        ok: true,
        status: 200,
        contentType: 'text/html',
        endpoint: 'https://ais-dev-abc123.asia-southeast1.run.app/api/chat',
        isNativeApk: true,
        apiBaseUrl: 'https://ais-dev-abc123.asia-southeast1.run.app',
      });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught);
    assert.equal(caught.code, 'INVALID_HTML_RESPONSE');
    assert.match(caught.message, /ais-dev-\*/);
  });

  it('exposes APK client headers in server CORS and rejects ais-dev-* in build-apk workflow', () => {
    const srv = fs.readFileSync('server.ts', 'utf8');
    assert.match(srv, /cf-turnstile-response/);
    assert.match(srv, /Idempotency-Key/);
    assert.match(srv, /x-nvidia-api-key/);

    const wf = fs.readFileSync('.github/workflows/build-apk.yml', 'utf8');
    assert.match(wf, /ais-dev-/);
    assert.match(wf, /androidScheme/);
  });

  it('does not unconditionally label non-fallback chat errors as Cascade Fallback in App.tsx', () => {
    const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
    assert.match(appSrc, /'API Config Error'/);
    assert.match(appSrc, /detectedIsFallback\s*\?\s*'Cascade Fallback'/);
  });
});
