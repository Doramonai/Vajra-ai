import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

test('Phase 1 Security & Privacy: .user-feedback.json is ignored in .gitignore and .dockerignore', () => {
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  const dockerignore = fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8');

  assert.match(gitignore, /\.user-feedback\.json/);
  assert.match(dockerignore, /\.user-feedback\.json/);
});
