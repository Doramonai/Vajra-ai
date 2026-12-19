import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractNpmPackagesFromCode,
  buildSandpackConfigFromFiles,
  buildSandpackConfigFromSnippet,
} from '../src/utils/sandpackAdapter.ts';

const ROOT = process.cwd();

test('Sandpack Adapter: extracts client npm dependencies and excludes react/react-dom/server-only packages', () => {
  const code = `
    import React, { useState } from 'react';
    import { Trophy, Play } from 'lucide-react';
    import confetti from 'canvas-confetti';
    import * as THREE from 'three';
    import { AreaChart } from 'recharts';
    import express from 'express';
    import './styles.css';
  `;
  const pkgs = extractNpmPackagesFromCode(code);
  assert.ok(pkgs.includes('lucide-react'));
  assert.ok(pkgs.includes('canvas-confetti'));
  assert.ok(pkgs.includes('three'));
  assert.ok(pkgs.includes('recharts'));
  assert.equal(pkgs.includes('react'), false);
  assert.equal(pkgs.includes('express'), false);
});

test('Sandpack Adapter: configures multi-file React + TS project with npm packages cleanly and strips server-only files', () => {
  const config = buildSandpackConfigFromFiles([
    {
      path: 'src/App.tsx',
      language: 'tsx',
      content: `
        import { useState } from 'react';
        import { Sparkles } from 'lucide-react';
        import confetti from 'canvas-confetti';
        export default function App() {
          const [count, setCount] = useState<number>(0);
          return <button onClick={() => { setCount(c => c + 1); confetti(); }}><Sparkles /> {count}</button>;
        }
      `,
    },
    {
      path: 'src/styles.css',
      language: 'css',
      content: 'body { margin: 0; }',
    },
    {
      path: 'server.ts',
      language: 'typescript',
      content: "import express from 'express'; const app = express(); app.listen(3000);",
    },
  ]);

  assert.equal(config.template, 'react-ts');
  assert.equal(config.recommendedMode, 'sandpack');
  assert.equal(config.canRunInSandpack, true);
  assert.ok(config.files['/App.tsx']);
  assert.ok(config.files['/styles.css']);
  assert.equal(config.files['/server.ts'], undefined);
  assert.ok(config.dependencies['lucide-react']);
  assert.ok(config.dependencies['canvas-confetti']);
  assert.ok(config.externalResources.includes('https://cdn.tailwindcss.com'));
});

test('Sandpack Adapter: defaults standalone HTML5 canvas game to fast html5 sandbox mode', () => {
  const htmlGame = `<!DOCTYPE html>
  <html>
    <body>
      <canvas id="game" width="800" height="500"></canvas>
      <script>
        const ctx = document.getElementById('game').getContext('2d');
        ctx.fillRect(0, 0, 50, 50);
      </script>
    </body>
  </html>`;
  const config = buildSandpackConfigFromFiles([
    { path: 'index.html', language: 'html', content: htmlGame },
  ], { target: 'game_3d' });

  assert.equal(config.recommendedMode, 'html5');
  assert.equal(config.canRunInSandpack, true);
  assert.equal(config.template, 'static');
});

test('Sandpack Adapter: detects Phaser/Three npm JS snippets for Sandpack and rejects Python/SQL snippets', () => {
  const phaserJs = `
    import Phaser from 'phaser';
    new Phaser.Game({ type: Phaser.AUTO, width: 640, height: 480 });
  `;
  const phaserCfg = buildSandpackConfigFromSnippet(phaserJs, 'javascript');
  assert.equal(phaserCfg.canRunInSandpack, true);
  assert.equal(phaserCfg.recommendedMode, 'sandpack');
  assert.equal(phaserCfg.template, 'vanilla');
  assert.ok(phaserCfg.dependencies.phaser);

  const pythonCfg = buildSandpackConfigFromSnippet('def add(a, b):\n    return a + b\nprint(add(1, 2))', 'python');
  assert.equal(pythonCfg.canRunInSandpack, false);

  const sqlCfg = buildSandpackConfigFromSnippet('SELECT id, name FROM users WHERE active = 1;', 'sql');
  assert.equal(sqlCfg.canRunInSandpack, false);
});

test('Security & CSP: server.ts allows Sandpack frames while keeping objectSrc none, and preview iframes omit allow-same-origin', () => {
  const serverCode = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  const devlabCode = fs.readFileSync(path.join(ROOT, 'src/server/routes/devlab.ts'), 'utf8');
  assert.match(serverCode, /https:\/\/\*\.codesandbox\.io/);
  assert.match(serverCode, /https:\/\/\*\.csb\.app/);
  assert.match(serverCode, /objectSrc:\s*\[\s*["']'none'["']\s*\]/);
  assert.match(serverCode, /baseUri:\s*\[\s*["']'self'["']\s*\]/);
  assert.match(devlabCode, /WASD\s*\/\s*Arrow/);
  assert.match(devlabCode, /Mobile On-Screen Touch (?:Buttons|Controls)/i);
  assert.match(devlabCode, /Auto-Fix|auto-fix|action:\s*['"]fix['"]|existingFiles/i);

  const previewFiles = [
    'src/components/CodeSandbox.tsx',
    'src/components/DevelopmentLab.tsx',
    'src/components/InChatArtifactWidget.tsx',
  ];
  for (const rel of previewFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(
      src.includes('allow-same-origin'),
      false,
      `${rel} must NEVER include allow-same-origin in preview iframe sandbox`
    );
  }
});
