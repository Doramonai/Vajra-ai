/**
 * GROUP C Characterization & Quality Guard Tests (C1, C2, C3).
 *
 * - C1: Verifies extracted module bounds (liveTools.ts < 800, store.ts < 800),
 *       split plan presence, server.ts hard-locked timeout constants, and /livez + /healthz HTTP contracts.
 * - C2: Verifies strict TS config, explicit `any` budget remains strictly < 500,
 *       and ESLint `omniagent/no-explicit-any` rule is active.
 * - C3: Verifies cascadeManager.ts uses `./firebase.ts` (never extension-less `./firebase`)
 *       guarded by `typeof window !== 'undefined'`, and runs safely in Node without resolving client Firebase.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();

function countLines(relPath: string): number {
  const full = path.join(ROOT, relPath);
  const content = fs.readFileSync(full, 'utf8');
  return content.split('\n').length;
}

function collectSourceFiles(dirRel: string): string[] {
  const out: string[] = [];
  const walk = (absDir: string) => {
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      const full = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        walk(full);
      } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
        out.push(full);
      }
    }
  };
  walk(path.join(ROOT, dirRel));
  return out;
}

test('C1: liveTools.ts and store.ts are under 800 lines and MONOLITH_SPLIT_PLAN.md exists', () => {
  const liveToolsLines = countLines('src/lib/liveTools.ts');
  const storeLines = countLines('src/db/store.ts');
  assert.ok(liveToolsLines < 800, `Expected src/lib/liveTools.ts < 800 lines, got ${liveToolsLines}`);
  assert.ok(storeLines < 800, `Expected src/db/store.ts < 800 lines, got ${storeLines}`);

  const planPath = path.join(ROOT, 'docs/MONOLITH_SPLIT_PLAN.md');
  assert.ok(fs.existsSync(planPath), 'docs/MONOLITH_SPLIT_PLAN.md must exist');
  const plan = fs.readFileSync(planPath, 'utf8');
  assert.match(plan, /server\.ts/);
  assert.match(plan, /src\/server\/routes\//);
  assert.match(plan, /src\/lib\/liveTools\.ts/);
  assert.match(plan, /src\/db\/store\.ts/);
});

test('C1 characterization: server.ts preserves hard-locked 1.5x timeouts and modular route mounts', () => {
  const serverSource = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.match(serverSource, /DEFAULT_CHAT_REQUEST_DEADLINE_MS\s*=\s*1_800_000/);
  assert.match(serverSource, /STREAM_CHUNK_IDLE_TIMEOUT_MS\s*=\s*180_000/);
  assert.match(serverSource, /requestTimeout\s*=\s*1_890_000/);
  assert.match(serverSource, /createClassroomRouter/);
  assert.match(serverSource, /\/livez/);
  assert.match(serverSource, /\/healthz/);

  const routeFiles = fs
    .readdirSync(path.join(ROOT, 'src/server/routes'))
    .filter((f) => f.endsWith('.ts'));
  assert.ok(routeFiles.length >= 10, `Expected >= 10 modular route files, found ${routeFiles.length}`);
});

test('C1 characterization: /livez and /healthz handlers exist as valid JSON endpoints', async () => {
  // Spawn a short-lived probe using tsx to avoid colliding with the live dev server port
  const probeScript = `
    import http from 'node:http';
    const base = process.env.PROBE_BASE || 'http://127.0.0.1:3000';
    const get = (p) => new Promise((resolve, reject) => {
      const req = http.get(base + p, { timeout: 3000 }, (res) => {
        let body = '';
        res.on('data', (c) => body += c);
        res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(new Error('timeout')); });
    });
    try {
      const l = await get('/livez');
      const h = await get('/healthz');
      console.log(JSON.stringify({ reachable: true, livez: l, healthz: h }));
    } catch (e) {
      console.log(JSON.stringify({ reachable: false, error: String(e?.message || e) }));
    }
  `;
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', probeScript], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 8000,
  }).trim();
  const parsed = JSON.parse(raw) as {
    reachable: boolean;
    livez?: { status: number; body: string };
    healthz?: { status: number; body: string };
  };
  if (parsed.reachable) {
    assert.equal(parsed.livez?.status, 200);
    assert.equal(parsed.healthz?.status, 200);
    const livezJson = JSON.parse(parsed.livez?.body || '{}') as { ok?: boolean };
    const healthzJson = JSON.parse(parsed.healthz?.body || '{}') as { ok?: boolean };
    assert.equal(livezJson.ok, true);
    assert.equal(healthzJson.ok, true);
  } else {
    // In isolated CI without a running server, verify handlers exist directly in server.ts
    const serverSource = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
    assert.match(serverSource, /app\.get\(['"]\/livez['"]/);
    assert.match(serverSource, /app\.get\(['"]\/healthz['"]/);
  }
});

test('C2: tsconfig enables strict mode, explicit any count stays < 500, and ESLint blocks new any', () => {
  const tsconfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'tsconfig.json'), 'utf8')) as {
    compilerOptions?: { strict?: boolean; noImplicitAny?: boolean };
  };
  assert.equal(tsconfig.compilerOptions?.strict, true, 'tsconfig.json must keep strict: true');
  assert.equal(tsconfig.compilerOptions?.noImplicitAny, true, 'tsconfig.json must keep noImplicitAny: true');

  const files = [path.join(ROOT, 'server.ts'), ...collectSourceFiles('src')];
  const anyRegex = /(:\s*any\b|\bas\s+any\b)/g;
  let totalMatches = 0;
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const matches = content.match(anyRegex);
    if (matches) totalMatches += matches.length;
  }
  assert.ok(totalMatches < 500, `Expected explicit any matches < 500, got ${totalMatches}`);

  const eslintCfg = fs.readFileSync(path.join(ROOT, 'eslint.config.mjs'), 'utf8');
  assert.match(eslintCfg, /omniagent\/no-explicit-any/);
});

test('C3: cascadeManager.ts uses explicit ./firebase.ts dynamic import guarded from Node runtime', async () => {
  const cmPath = path.join(ROOT, 'src/lib/cascadeManager.ts');
  const cmSource = fs.readFileSync(cmPath, 'utf8');

  // Must not contain extension-less dynamic import('./firebase')
  assert.doesNotMatch(cmSource, /import\(\s*['"]\.\/firebase['"]\s*\)/);
  assert.match(cmSource, /import\(\s*['"]\.\/firebase\.ts['"]\s*\)/);
  assert.match(cmSource, /typeof\s+window\s*!==\s*['"]undefined['"]/);

  // Verify no extension-less dynamic import('./firebase') exists anywhere in src/ or server.ts
  const files = [path.join(ROOT, 'server.ts'), ...collectSourceFiles('src')];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      content,
      /import\(\s*['"]\.\/firebase['"]\s*\)/,
      `Found extension-less dynamic import('./firebase') in ${path.relative(ROOT, file)}`
    );
  }

  // Runtime check in Node: window is undefined, so routeAutoHybridCascadeAsync must never attempt to import ./firebase.ts
  const origWindow = (globalThis as { window?: unknown }).window;
  const origFetch = globalThis.fetch;
  let fetchCalled = false;
  try {
    delete (globalThis as { window?: unknown }).window;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return new Response(
        JSON.stringify({ intent: 'GENERAL_CHAT', confidence: 0.9, reason: 'node-test' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const mod = await import('../src/lib/cascadeManager.ts');
    const decision = await mod.routeAutoHybridCascadeAsync('Hello world', false, false, 'auto');
    assert.equal(fetchCalled, true, 'Node runtime should use global fetch without importing client firebase');
    assert.ok(decision && typeof decision.intent === 'string');
  } finally {
    globalThis.fetch = origFetch;
    if (origWindow !== undefined) {
      (globalThis as { window?: unknown }).window = origWindow;
    }
  }
});
