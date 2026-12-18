/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Regression tests for the OmniAgent Master Repair:
 * - Phase 1: antigravityClient.ts schema (top-level background), no fake IDs, no silent 'completed' defaults, HTTP 404 => ok:false
 * - Phase 2: SandpackRunner computeSandpackFilesKey hashes contents & dependency versions
 * - Phase 3: projectValidator.ts pre-preview checks with line numbers
 * - Phase 4: AndroidBridge.ts honest unsupported/in_app_only behavior & no mockFiles
 * - Phase 5: apiBase.ts relative path fallback when VITE_API_BASE_URL is unset
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  runAntigravityAgent,
  getAntigravityStatus,
} from '../src/lib/antigravityClient.ts';
import { validateDevLabProject } from '../src/utils/projectValidator.ts';
import { androidBridge } from '../src/bridge/AndroidBridge.ts';
import { apiUrl, getApiBaseUrl } from '../src/lib/apiBase.ts';

function mockFetchOnce(fn: typeof fetch): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = fn;
  return () => {
    globalThis.fetch = original;
  };
}

describe('Phase 1 — antigravityClient.ts schema & truthful failure handling', () => {
  it('sends background at top level of requestBody (NOT inside agent_config)', async () => {
    let capturedBody: any = null;
    const restore = mockFetchOnce(async (input, init) => {
      const rawBody =
        input instanceof Request
          ? await input.clone().text()
          : String(init?.body || '{}');
      capturedBody = JSON.parse(rawBody || '{}');
      return new Response(
        JSON.stringify({ id: 'inter-123', status: 'running' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    try {
      const res = await runAntigravityAgent({
        apiKey: 'test-key-123',
        instruction: 'Build a snake game',
        background: true,
      });
      assert.equal(res.ok, true);
      assert.equal(res.interactionId, 'inter-123');
      assert.equal(res.status, 'running');
      assert.equal(capturedBody.background, true);
      assert.equal('background' in (capturedBody.agent_config || {}), false);
    } finally {
      restore();
    }
  });

  it('returns ok:false + fallbackSuggested when interaction ID is missing (no fake agi_ ID)', async () => {
    const restore = mockFetchOnce(async () => {
      return new Response(JSON.stringify({ status: 'running' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    try {
      const res = await runAntigravityAgent({
        apiKey: 'test-key-123',
        instruction: 'Build a calculator',
        background: true,
      });
      assert.equal(res.ok, false);
      assert.equal(res.interactionId, undefined);
      assert.equal(res.fallbackSuggested, 'local_agent');
      assert.match(res.error || '', /missing interaction id/i);
    } finally {
      restore();
    }
  });

  it('does NOT default missing status to completed in runAntigravityAgent', async () => {
    const restore = mockFetchOnce(async () => {
      return new Response(JSON.stringify({ id: 'inter-456' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    try {
      const res = await runAntigravityAgent({
        apiKey: 'test-key-123',
        instruction: 'Build a timer',
        background: false,
      });
      assert.equal(res.ok, false);
      assert.equal(res.status, 'unknown');
    } finally {
      restore();
    }
  });

  it('NEVER treats HTTP 404 as success in getAntigravityStatus', async () => {
    const restore = mockFetchOnce(async () => {
      return new Response(JSON.stringify({ error: { message: 'Not found' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    try {
      const res = await getAntigravityStatus('test-key-123', 'inter-missing');
      assert.equal(res.ok, false);
      assert.equal(res.status, 'failed');
      assert.equal(res.httpStatus, 404);
      assert.match(res.error || '', /404/);
    } finally {
      restore();
    }
  });

  it('returns ok:false + status:unknown when getAntigravityStatus omits status', async () => {
    const restore = mockFetchOnce(async () => {
      return new Response(JSON.stringify({ id: 'inter-789', outputs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    try {
      const res = await getAntigravityStatus('test-key-123', 'inter-789');
      assert.equal(res.ok, false);
      assert.equal(res.status, 'unknown');
    } finally {
      restore();
    }
  });
});

describe('Phase 2 — SandpackRunner.tsx computeSandpackFilesKey', () => {
  it('changes key when file content changes and when dependency version changes', async () => {
    const { computeSandpackFilesKey } = await import('../src/components/SandpackRunner.tsx');
    const base = {
      canRunInSandpack: true,
      template: 'react-ts' as const,
      files: {
        '/App.tsx': { code: 'export default function App() { return <div>Hi</div>; }' },
      },
      dependencies: { react: '18.2.0' },
      externalResources: [],
      detectedPackages: [],
      recommendedMode: 'sandpack' as const,
    };
    const keyBase = computeSandpackFilesKey(base);
    const keyChangedContent = computeSandpackFilesKey({
      ...base,
      files: {
        '/App.tsx': { code: 'export default function App() { return <div>Hello!</div>; }' },
      },
    });
    const keyChangedDepVer = computeSandpackFilesKey({
      ...base,
      dependencies: { react: '18.3.1' },
    });

    assert.notEqual(keyBase, keyChangedContent);
    assert.notEqual(keyBase, keyChangedDepVer);
    assert.notEqual(keyChangedContent, keyChangedDepVer);
    assert.equal(keyBase, computeSandpackFilesKey(base));
  });
});

describe('Phase 3 — projectValidator.ts pre-preview validation', () => {
  it('rejects unclosed <script> tags and invalid package.json with line numbers', () => {
    const res = validateDevLabProject([
      {
        path: 'index.html',
        content: '<!DOCTYPE html>\n<html>\n<body>\n<script>\nconst x = 1;\n</body>\n</html>',
      },
      {
        path: 'package.json',
        content: '{ "name": "broken", }',
      },
    ]);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.file === 'index.html' && /script/i.test(e.message)));
    assert.ok(res.errors.some((e) => e.file === 'package.json'));
  });

  it('flags missing entry file and warns on TODO placeholders', () => {
    const missingEntry = validateDevLabProject([
      { path: 'notes.txt', content: 'hello' },
    ]);
    assert.equal(missingEntry.valid, false);

    const todoRes = validateDevLabProject([
      {
        path: 'index.html',
        content: '<!DOCTYPE html><html><body><script>\n// TODO: add sound\nconsole.log(1);\n</script></body></html>',
      },
    ]);
    assert.equal(todoRes.valid, true);
    assert.ok(todoRes.warnings.some((w) => w.file === 'index.html' && w.line === 2));
  });

  it('passes a clean self-contained HTML5 game', () => {
    const res = validateDevLabProject([
      {
        path: 'index.html',
        content:
          '<!DOCTYPE html><html><head><style>body{margin:0}</style></head><body><canvas id="c"></canvas><script>const c=document.getElementById("c");if(c){console.log("ready");}</script></body></html>',
      },
    ]);
    assert.equal(res.valid, true);
    assert.equal(res.errors.length, 0);
  });
});

describe('Phase 4 — AndroidBridge.ts honest unsupported/in_app_only behavior', () => {
  it('returns unsupported (success:false) for system hardware actions and removes mockFiles', async () => {
    for (const action of [
      'SET_BRIGHTNESS',
      'SET_VOLUME',
      'TOGGLE_WIFI',
      'TOGGLE_BLUETOOTH',
      'TOGGLE_POWER_SAVER',
      'BROWSE_FILES',
    ] as const) {
      const res = await androidBridge.executeCommand({ action });
      assert.equal(res.success, false, `${action} must not fake success`);
      assert.equal(res.unsupported, true, `${action} must set unsupported: true`);
      assert.equal(res.mode, 'unsupported', `${action} must set mode: unsupported`);
      if (action === 'BROWSE_FILES') {
        assert.deepEqual(res.data, [], 'BROWSE_FILES must never return mockFiles');
      }
    }
  });

  it('returns unsupported for TOGGLE_FLASHLIGHT when hardware torch is unavailable', async () => {
    const res = await androidBridge.executeCommand({
      action: 'TOGGLE_FLASHLIGHT',
      payload: { state: true },
    });
    assert.equal(res.success, false);
    assert.equal(res.unsupported, true);
  });

  it('marks SET_ALARM explicitly as in_app_only', async () => {
    const res = await androidBridge.executeCommand({
      action: 'SET_ALARM',
      payload: { time: '07:30', label: 'Morning' },
    });
    assert.equal(res.mode, 'in_app_only');
    assert.match(res.message || '', /in-app/i);
  });
});

describe('Phase 5 — apiBase.ts relative fallback', () => {
  it('returns relative /api paths when VITE_API_BASE_URL is unset', () => {
    assert.equal(getApiBaseUrl(), '');
    assert.equal(apiUrl('/api/users/sync'), '/api/users/sync');
    assert.equal(apiUrl('api/antigravity/run'), '/api/antigravity/run');
  });
});
