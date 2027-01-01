import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { buildProjectZipWithJsZip } from '../src/utils/projectPackager';
import { STUDIO_GRADE_APP_GAME_DIRECTIVE } from '../src/server/chat/providerCodeBudget';
import { mapPathToMonacoLanguage } from '../src/components/IdeMonacoEditor';

const ROOT = process.cwd();

test('buildProjectZipWithJsZip creates a valid multi-file archive with safe path sanitization', async () => {
  const blob = await buildProjectZipWithJsZip([
    { path: '/index.html', content: '<!DOCTYPE html><html><body>Hello</body></html>' },
    { path: 'src/styles.css', content: ':root { --bg: #090b10; }' },
    { path: '../../evil/escape.js', content: 'console.log("safe");' },
  ]);

  assert.ok(blob.size > 0, 'ZIP blob should be non-empty');
  const buf = Buffer.from(await blob.arrayBuffer());
  const loaded = await JSZip.loadAsync(buf);
  const names = Object.entries(loaded.files)
    .filter(([, entry]) => !entry.dir)
    .map(([name]) => name)
    .sort();

  assert.deepEqual(names, ['evil/escape.js', 'index.html', 'src/styles.css']);
  assert.equal(await loaded.file('index.html')?.async('string'), '<!DOCTYPE html><html><body>Hello</body></html>');
  assert.equal(await loaded.file('src/styles.css')?.async('string'), ':root { --bg: #090b10; }');
  assert.equal(await loaded.file('evil/escape.js')?.async('string'), 'console.log("safe");');
});

test('DevelopmentLab and CodeSandbox preview iframes strictly keep allow-scripts without allow-same-origin', () => {
  const devLabSrc = fs.readFileSync(path.join(ROOT, 'src/components/DevelopmentLab.tsx'), 'utf8');
  const sandboxSrc = fs.readFileSync(path.join(ROOT, 'src/components/CodeSandbox.tsx'), 'utf8');

  const extractSandboxes = (src: string): string[] => {
    const matches = src.match(/sandbox="[^"]*"/g) || [];
    return matches;
  };

  const devLabSandboxes = extractSandboxes(devLabSrc);
  const codeSandboxes = extractSandboxes(sandboxSrc);

  assert.ok(devLabSandboxes.length >= 3, 'Expected desktop, tablet, and mobile preview iframes in DevelopmentLab');
  assert.ok(codeSandboxes.length >= 1, 'Expected preview iframe in CodeSandbox');

  for (const attr of [...devLabSandboxes, ...codeSandboxes]) {
    assert.ok(attr.includes('allow-scripts'), `Expected allow-scripts in ${attr}`);
    assert.ok(!attr.includes('allow-same-origin'), `Forbidden allow-same-origin found in ${attr}`);
  }
  for (const attr of codeSandboxes) {
    assert.ok(attr.includes('allow-modals'), `Expected allow-modals preserved in ${attr}`);
  }
});

test('STUDIO_GRADE_APP_GAME_DIRECTIVE defines modular architecture and state machine without fake line padding', () => {
  const requiredTokens = [
    'CONFIG',
    'AUDIO',
    'INPUT',
    'WORLD/ENTITIES',
    'PHYSICS',
    'RENDERER',
    'UI/HUD',
    'LOOP',
    'boot',
    'menu/start',
    'playing/active',
    'paused',
    'gameover/summary',
    'Settings drawer',
    'parallax',
    'contact shadows',
    'floating score popups',
    'particle bursts',
    'screen shake',
    'hit-stop',
    'AudioContext',
    'Mute',
    'teardown',
    'localStorage',
    'touch-hold',
    'swipe',
    'achievements',
    'focus-visible',
    'ARIA',
    '<!DOCTYPE html>',
    'DOMContentLoaded',
    'requestAnimationFrame',
    'window.alert',
    'roundRect',
    'quadraticCurveTo',
    'bezierCurveTo',
    'createLinearGradient',
    'const DPR = Math.min(window.devicePixelRatio || 1, 2);',
    'logicalW',
    'logicalH',
    'Math.min((now - lastTime) / 1000, 0.05)',
    'spawnTimer--',
    '360px',
  ];

  for (const token of requiredTokens) {
    assert.ok(
      STUDIO_GRADE_APP_GAME_DIRECTIVE.includes(token),
      `Missing directive blueprint token: ${token}`
    );
  }

  assert.doesNotMatch(
    STUDIO_GRADE_APP_GAME_DIRECTIVE,
    /\b(?:minimum|at least)\s+\d{3,}\s+lines\b/i,
    'Directive must not enforce fake line-count padding'
  );
  assert.ok(
    /never emit filler comments or bloated padding/i.test(STUDIO_GRADE_APP_GAME_DIRECTIVE),
    'Directive should explicitly forbid filler padding'
  );
});

test('DevelopmentLab and CodeSandbox integrate Monaco, DiffEditor, resizable panels, jszip, and mobile tabs', () => {
  const devLabSrc = fs.readFileSync(path.join(ROOT, 'src/components/DevelopmentLab.tsx'), 'utf8');
  const sandboxSrc = fs.readFileSync(path.join(ROOT, 'src/components/CodeSandbox.tsx'), 'utf8');
  const monacoSrc = fs.readFileSync(path.join(ROOT, 'src/components/IdeMonacoEditor.tsx'), 'utf8');

  for (const [name, src] of [
    ['DevelopmentLab.tsx', devLabSrc],
    ['CodeSandbox.tsx', sandboxSrc],
  ] as const) {
    assert.ok(src.includes("from 'react-resizable-panels'"), `${name} should use react-resizable-panels`);
    assert.ok(src.includes('IdeCodeEditor'), `${name} should use IdeCodeEditor`);
    assert.ok(src.includes('IdeDiffEditor'), `${name} should use IdeDiffEditor`);
    assert.ok(src.includes('buildProjectZipWithJsZip'), `${name} should export .zip via jszip helper`);
    assert.ok(src.includes('Accept Fix') && src.includes('Revert'), `${name} should provide Accept/Revert diff controls`);
  }

  for (const tabLabel of ["label: 'Files'", "label: 'Code'", "label: 'Preview'", "label: 'Console'"]) {
    assert.ok(devLabSrc.includes(tabLabel), `DevelopmentLab mobile tab switcher missing ${tabLabel}`);
  }

  assert.ok(monacoSrc.includes('EditorErrorBoundary'), 'IdeMonacoEditor must wrap Monaco in ErrorBoundary');
  assert.ok(monacoSrc.includes('FallbackCodeTextarea'), 'IdeMonacoEditor must include lightweight fallback textarea');
  assert.equal(mapPathToMonacoLanguage('src/App.tsx'), 'typescript');
  assert.equal(mapPathToMonacoLanguage('styles/main.css'), 'css');
  assert.equal(mapPathToMonacoLanguage('index.html'), 'html');
  assert.equal(mapPathToMonacoLanguage('data.json'), 'json');
});
