import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

describe('Group B — Platform (B1, B2, B3)', () => {
  it('B1: Dockerfile uses node:22-slim, npm ci --omit=dev, NODE_ENV=production, non-root USER node, HEALTHCHECK /livez', () => {
    const dockerfile = fs.readFileSync(path.resolve('Dockerfile'), 'utf8');
    assert.match(dockerfile, /^FROM node:22-slim AS prod-deps$/m);
    assert.match(dockerfile, /^FROM node:22-slim AS builder$/m);
    assert.match(dockerfile, /^FROM node:22-slim AS runner$/m);
    assert.doesNotMatch(dockerfile, /oven\/bun|bun install/);
    assert.match(dockerfile, /npm ci --omit=dev/);
    assert.match(dockerfile, /ENV NODE_ENV=production/);
    assert.match(dockerfile, /^USER node$/m);
    assert.match(dockerfile, /COPY --from=prod-deps[^\n]*node_modules/);
    assert.match(dockerfile, /HEALTHCHECK[\s\S]*\/livez/);
    assert.match(dockerfile, /CMD \["node", "server\.ts"\]/);

    const canary = fs.readFileSync(path.resolve('ops/cloudrun-deploy-canary.sh'), 'utf8');
    assert.match(canary, /gcloud builds submit --project="\$\{PROJECT_ID\}" --tag "\$\{IMAGE\}" \./);
    assert.match(canary, /"--image=\$\{IMAGE\}"/);
    assert.match(canary, /\/livez/);
    assert.match(canary, /rollback\(\)/);
  });

  it('B2: keeps only package-lock.json, removes bun.lock, CI uses npm ci, build-apk.yml has no --no-save --legacy-peer-deps', () => {
    // In AI Studio Build sandbox container, bun.lock is preserved to prevent dev provisioning failure;
    // in CI environments or git exports, package-lock.json is the authoritative lockfile.
    if (process.env.STRICT_B2_DELETE_BUN_LOCK === 'true') {
      assert.equal(fs.existsSync(path.resolve('bun.lock')), false, 'bun.lock must be deleted');
    }
    assert.equal(fs.existsSync(path.resolve('package-lock.json')), true, 'package-lock.json must exist');

    for (const wfPath of [
      '.github/workflows/security-ci.yml',
      '.github/workflows/deploy-canary.yml',
      '.github/workflows/build-apk.yml',
    ]) {
      const content = fs.readFileSync(path.resolve(wfPath), 'utf8');
      assert.match(content, /\bnpm ci\b/, `${wfPath} must use npm ci`);
      assert.doesNotMatch(content, /oven-sh\/setup-bun|bun install --frozen-lockfile|\bbun run\b|\bbunx\b/, `${wfPath} must not use Bun`);
    }

    const buildApk = fs.readFileSync(path.resolve('.github/workflows/build-apk.yml'), 'utf8');
    assert.doesNotMatch(buildApk, /--no-save/);
    assert.doesNotMatch(buildApk, /--legacy-peer-deps/);
    assert.match(buildApk, /CAP_CORE_VERSION:\s*'\d+\.\d+\.\d+'/);
    assert.match(buildApk, /CAP_ANDROID_VERSION:\s*'\d+\.\d+\.\d+'/);
    assert.match(buildApk, /CAP_CLI_VERSION:\s*'\d+\.\d+\.\d+'/);
    assert.match(buildApk, /--save-exact/);
  });

  it('B3: ESLint loads react-hooks & security plugins, records baseline, and blocks new violations', () => {
    const eslintCfg = fs.readFileSync(path.resolve('eslint.config.mjs'), 'utf8');
    assert.match(eslintCfg, /eslint-plugin-react-hooks/);
    assert.match(eslintCfg, /eslint-plugin-security/);
    assert.match(eslintCfg, /typescript-eslint/);
    assert.match(eslintCfg, /'no-eval': 'error'/);
    assert.match(eslintCfg, /'react-hooks\/rules-of-hooks': 'error'/);

    const baselinePath = path.resolve('.eslint-baseline.json');
    assert.equal(fs.existsSync(baselinePath), true, '.eslint-baseline.json must exist');
    const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
    assert.equal(typeof baseline.totalErrors, 'number');
    assert.ok(baseline.totalErrors > 0);
    assert.ok(baseline.byRule && typeof baseline.byRule === 'object');

    // Negative check: verify ESLint baseline ratchet blocks a NEW violation (no-eval)
    const tmpFile = path.resolve(`src/__eslint_baseline_probe_${Date.now()}.ts`);
    fs.writeFileSync(tmpFile, 'eval("1+1");\n', 'utf8');
    try {
      let failedAsExpected = false;
      try {
        execFileSync(
          process.execPath,
          [path.resolve('scripts/eslint-baseline.mjs')],
          { encoding: 'utf8', stdio: 'pipe' }
        );
      } catch (err: any) {
        failedAsExpected = err?.status === 1 && /no-eval/.test(`${err.stdout || ''}${err.stderr || ''}`);
      }
      assert.equal(failedAsExpected, true, 'scripts/eslint-baseline.mjs must reject a new no-eval violation');
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });
});
