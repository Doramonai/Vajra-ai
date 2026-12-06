import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runFullDiagnosticsScan } from '../src/lib/diagnosticsEngine.ts';

test('Real workspace scan finds real files and 0 syntax errors', async () => {
  const result = await runFullDiagnosticsScan({
    rootDir: process.cwd(),
    envOverrides: {
      geminiCustomConfigured: true,
      groqCustomConfigured: true,
    },
  });

  assert.equal(result.ok, true);
  assert.ok(result.scannedFilesCount > 10, `Expected >10 scanned files, got ${result.scannedFilesCount}`);
  assert.equal(result.syntaxErrorsCount, 0, `Expected 0 syntax errors, got: ${JSON.stringify(result.issues)}`);
  assert.ok(result.stats.pythonFilesChecked >= 2, 'Expected Python files checked via ast');
  assert.ok(result.stats.jsonFilesChecked >= 2, 'Expected JSON config files checked');
  assert.ok(result.stats.tsFilesChecked >= 5, 'Expected TypeScript files checked');
  assert.equal(result.envStatus.GEMINI_API_KEY.configured, true);
  assert.equal(result.envStatus.GROQ_API_KEY.configured, true);
});

test('Scanner catches real Python AST, TypeScript, and JSON syntax errors with exact file and line numbers', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tattva-diag-test-'));
  try {
    await fs.writeFile(
      path.join(tmpDir, 'broken.py'),
      'x = 1\ny = 2\ndef bad_func(\n    return 42\n',
      'utf-8'
    );
    await fs.writeFile(
      path.join(tmpDir, 'bad.ts'),
      'export const ok = 1;\nexport const broken = ;\n',
      'utf-8'
    );
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      '{\n  "name": "test"\n  "bad": true\n}\n',
      'utf-8'
    );

    const result = await runFullDiagnosticsScan({
      rootDir: tmpDir,
      envOverrides: {
        geminiCustomConfigured: true,
        groqCustomConfigured: true,
      },
    });

    assert.equal(result.status, 'alert');
    assert.ok(result.alertsTriggered >= 3, `Expected >=3 alerts, got ${result.alertsTriggered}`);

    const pyIssue = result.issues.find((i) => i.file === 'broken.py' && i.category === 'python_ast_syntax');
    assert.ok(pyIssue, 'Expected Python AST syntax error for broken.py');
    assert.equal(pyIssue.line, 3);

    const tsIssue = result.issues.find((i) => i.file === 'bad.ts' && i.category === 'typescript_syntax');
    assert.ok(tsIssue, 'Expected TypeScript syntax error for bad.ts');
    assert.equal(tsIssue.line, 2);

    const jsonIssue = result.issues.find((i) => i.file === 'package.json' && i.category === 'json_syntax');
    assert.ok(jsonIssue, 'Expected JSON syntax error for package.json');
    assert.ok(jsonIssue.line >= 2 && jsonIssue.line <= 3);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Clean temporary project with zero errors produces zero syntax/runtime issues', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tattva-diag-clean-'));
  try {
    await fs.writeFile(path.join(tmpDir, 'clean.py'), 'def add(a, b):\n    return a + b\n', 'utf-8');
    await fs.writeFile(path.join(tmpDir, 'clean.ts'), 'export const add = (a: number, b: number) => a + b;\n', 'utf-8');
    await fs.writeFile(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'clean-app', dependencies: {} }, null, 2),
      'utf-8'
    );

    const result = await runFullDiagnosticsScan({
      rootDir: tmpDir,
      envOverrides: {
        geminiCustomConfigured: true,
        groqCustomConfigured: true,
      },
    });

    assert.equal(result.syntaxErrorsCount, 0);
    assert.equal(result.runtimeIssuesCount, 0);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
