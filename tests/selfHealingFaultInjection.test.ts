/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * D2 + S7 + P4 + P5 Closed-Loop Self-Healing, Secret Rotation, Claims, SIEM & Drill Verification Suite
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProviderCircuitBreaker } from '../src/lib/circuitBreaker.ts';
import {
  saveUserProviderCredentials,
  getUserProviderCredentials,
  rotateLocalSettingsFileKeys,
} from '../src/lib/userProviderSettingsStore.ts';
import {
  setFirebaseCustomClaimsSetterForTests,
  setUserAdminClaims,
} from '../src/lib/firebase-admin.ts';
import {
  logSecurityEvent,
  getRecentSecurityEvents,
} from '../src/lib/securityHardening.ts';
import {
  observabilityMiddleware,
  renderPrometheusMetrics,
  resetObservabilityMetricsForTests,
} from '../src/lib/observability.ts';
import { runBackupRestoreDrill } from '../scripts/backup-restore-drill.ts';

describe('D2: Closed-Loop Self-Healing Fault-Injection & Security Operations', () => {
  it('trips circuit breaker on injected 429/503 faults, enters OPEN cooldown, probes HALF_OPEN, and auto-recovers to CLOSED', async () => {
    const breaker = new ProviderCircuitBreaker({
      failureThreshold: 3,
      failureWindowMs: 10_000,
      cooldownMs: 120,
      halfOpenMaxProbes: 1,
    });

    // Inject 3 transient 503 failures
    for (let i = 0; i < 3; i++) {
      await assert.rejects(
        () =>
          breaker.fire('gemini', async () => {
            const err: any = new Error('503 Service Unavailable');
            err.status = 503;
            throw err;
          }),
        /503/
      );
    }

    assert.equal(breaker.getSnapshot('gemini').state, 'OPEN');
    assert.equal(breaker.isOpen('gemini'), true);

    // Wait past cooldown window for HALF_OPEN recovery probe
    await new Promise((r) => setTimeout(r, 150));

    const recovered = await breaker.fire('gemini', async () => 'healthy-response');
    assert.equal(recovered, 'healthy-response');
    assert.equal(breaker.getSnapshot('gemini').state, 'CLOSED');
    assert.equal(breaker.isOpen('gemini'), false);
  });

  it('performs zero-downtime AES-256-GCM settings key rotation with SETTINGS_ENCRYPTION_SECRET_PREVIOUS', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omniagent-rot-'));
    const storePath = path.join(tmpDir, 'settings.json');
    const prevEnvPath = process.env.USER_PROVIDER_SETTINGS_PATH;
    const prevSecret = process.env.SETTINGS_ENCRYPTION_SECRET;
    const prevOldSecrets = process.env.SETTINGS_ENCRYPTION_SECRET_PREVIOUS;

    try {
      const oldSecret = 'old-settings-secret-alpha-32bytes-minimum-key';
      const newSecret = 'new-settings-secret-omega-32bytes-minimum-key';

      process.env.USER_PROVIDER_SETTINGS_PATH = storePath;
      process.env.SETTINGS_ENCRYPTION_SECRET = oldSecret;
      delete process.env.SETTINGS_ENCRYPTION_SECRET_PREVIOUS;

      saveUserProviderCredentials('rot_user_1', {
        geminiApiKey: 'AIzaRotateTestKey123456',
      });

      // Rotate primary secret while keeping oldSecret in _PREVIOUS
      process.env.SETTINGS_ENCRYPTION_SECRET = newSecret;
      process.env.SETTINGS_ENCRYPTION_SECRET_PREVIOUS = oldSecret;

      // Online decrypt must still succeed transparently before file re-encryption
      const beforeRotate = getUserProviderCredentials('rot_user_1');
      assert.equal(beforeRotate?.geminiApiKey, 'AIzaRotateTestKey123456');

      // Batch re-encrypt under new primary key
      const summary = rotateLocalSettingsFileKeys(storePath);
      assert.equal(summary.reencrypted, 1);
      assert.equal(summary.failed, 0);

      // Remove _PREVIOUS secret; record must now decrypt solely with newSecret
      delete process.env.SETTINGS_ENCRYPTION_SECRET_PREVIOUS;
      const afterRotate = getUserProviderCredentials('rot_user_1');
      assert.equal(afterRotate?.geminiApiKey, 'AIzaRotateTestKey123456');
    } finally {
      if (prevEnvPath === undefined) delete process.env.USER_PROVIDER_SETTINGS_PATH;
      else process.env.USER_PROVIDER_SETTINGS_PATH = prevEnvPath;
      if (prevSecret === undefined) delete process.env.SETTINGS_ENCRYPTION_SECRET;
      else process.env.SETTINGS_ENCRYPTION_SECRET = prevSecret;
      if (prevOldSecrets === undefined) delete process.env.SETTINGS_ENCRYPTION_SECRET_PREVIOUS;
      else process.env.SETTINGS_ENCRYPTION_SECRET_PREVIOUS = prevOldSecrets;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('sets Firebase Admin custom claims and records SIEM security audit events in ring buffer', async () => {
    let captured: { uid: string; claims: Record<string, any> } | null = null;
    setFirebaseCustomClaimsSetterForTests(async (uid, claims) => {
      captured = { uid, claims };
    });

    try {
      const res = await setUserAdminClaims('uid_admin_42', { admin: true, role: 'admin' });
      assert.equal(res.uid, 'uid_admin_42');
      assert.equal(captured?.claims.admin, true);
      assert.equal(captured?.claims.role, 'admin');
    } finally {
      setFirebaseCustomClaimsSetterForTests(null);
    }

    logSecurityEvent('TEST_SIEM_PROBE', {
      ip: '127.0.0.1',
      uid: 'uid_admin_42',
      severity: 'high',
      reason: 'Fault-injection audit test',
      path: '/api/admin/custom-claims',
    });
    const events = getRecentSecurityEvents(5);
    assert.ok(events.some((e) => e.event === 'TEST_SIEM_PROBE' && e.uid === 'uid_admin_42'));
  });

  it('propagates W3C traceparent headers and exports Prometheus latency metrics', () => {
    resetObservabilityMetricsForTests();
    const headers: Record<string, string> = {};
    const listeners: Record<string, Array<() => void>> = {};
    const mockReq: any = {
      method: 'POST',
      path: '/api/chat',
      originalUrl: '/api/chat',
      headers: {
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      },
    };
    const mockRes: any = {
      statusCode: 200,
      setHeader(k: string, v: string) {
        headers[k.toLowerCase()] = v;
      },
      on(ev: string, fn: () => void) {
        listeners[ev] = listeners[ev] || [];
        listeners[ev].push(fn);
      },
    };

    observabilityMiddleware(mockReq, mockRes, () => {});
    for (const fn of listeners.finish || []) fn();

    assert.equal(mockReq.traceId, '4bf92f3577b34da6a3ce929d0e0e4736');
    assert.match(headers['traceparent'], /^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-01$/);

    const metricsText = renderPrometheusMetrics();
    assert.ok(metricsText.includes('omniagent_http_requests_total 1'));
    assert.ok(metricsText.includes('omniagent_http_request_duration_seconds_count{route="/api/chat"} 1'));
  });

  it('passes encrypted Backup & Restore drill with SHA-256 and AES-256-GCM verification', async () => {
    const drill = await runBackupRestoreDrill();
    assert.equal(drill.ok, true);
    assert.equal(drill.verifiedSecretDecryption, true);
    assert.ok(drill.restoredVectors >= 1);
  });
});
