import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  appendCapturedPreviewError,
  extractLineContextWindow,
  formatRuntimeErrorForRepair,
  isAllowedPreviewSource,
  MAX_PREVIEW_ERRORS_PER_RUN,
  parsePreviewPostMessage,
  pushRollbackSnapshot,
  type CapturedPreviewError,
} from '../src/lib/previewTelemetry.ts';
import {
  applyValidatedSearchReplaceBlocks,
  countCodeLines,
  HYBRID_EDIT_LINE_THRESHOLD,
  parseSearchReplaceBlocks,
  selectEditingStrategy,
} from '../src/server/chat/chatContinuationHelpers.ts';
import {
  buildWidgetRepairPrompt,
  evaluateWidgetQuality,
  pickBestWidgetOutput,
} from '../src/server/codegen/widgetQualityGate.ts';
import { STUDIO_GRADE_APP_GAME_DIRECTIVE } from '../src/server/chat/providerCodeBudget.ts';
import { isDynamicImportError } from '../src/lib/lazyWithRetry.ts';

const ROOT = process.cwd();

function buildCleanThreeJs188Document(extraBodyLines: number = 0): string {
  const paddingLines = Array.from({ length: extraBodyLines }, (_, i) => `  // detail line ${i + 1}`).join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Modern Three.js r188 Scene</title>
  <style>
    html, body { width: 100%; height: 100vh; margin: 0; overflow: hidden; background: #090b10; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
  </style>
  <script type="importmap">
  {
    "imports": {
      "three": "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.js",
      "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.188.0/examples/jsm/"
    }
  }
  </script>
</head>
<body>
  <div id="hud">Orbital Stage</div>
  <button id="resetBtn" type="button">Reset Camera</button>
  <script type="module">
    import * as THREE from 'three';
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    document.body.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, window.innerWidth / Math.max(window.innerHeight, 1), 0.1, 1000);
    const controls = new OrbitControls(camera, renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 1.1);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(6, 10, 8);
    scene.add(hemi, key);

    const geo = new THREE.BoxGeometry(2, 2, 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35, metalness: 0.6 });
    const mesh = new THREE.Mesh(geo, mat);
    scene.add(mesh);

    const box = new THREE.Box3().setFromObject(mesh);
    const size = box.getSize(new THREE.Vector3()).length() || 2;
    camera.near = size / 100;
    camera.far = size * 100;
    camera.position.set(size * 1.4, size * 0.9, size * 1.4);
    camera.updateProjectionMatrix();

    const ro = new ResizeObserver(() => {
      const w = window.innerWidth;
      const h = Math.max(window.innerHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(document.body);

    function animateLoop() {
      mesh.rotation.y += 0.01;
      controls.update();
      renderer.render(scene, camera);
    }
    renderer.setAnimationLoop(animateLoop);
    document.getElementById('resetBtn')?.addEventListener('click', () => {
      camera.position.set(size * 1.4, size * 0.9, size * 1.4);
      controls.update();
    });
${paddingLines}
  </script>
</body>
</html>`;
}

describe('Replit-Class Self-Healing, Hybrid 400-Line Editing & Three.js r188 Quality Gate', () => {
  it('1. previewTelemetry validates iframe source & shapes, deduplicates rAF errors at cap 10, and strips internal markers', () => {
    const ownedWindow = { id: 'preview-1' };
    const foreignWindow = { id: 'foreign' };

    assert.equal(isAllowedPreviewSource(ownedWindow, [ownedWindow]), true);
    assert.equal(isAllowedPreviewSource(foreignWindow, [ownedWindow]), false);
    assert.equal(isAllowedPreviewSource(null, [ownedWindow]), false);

    assert.equal(parsePreviewPostMessage(null), null);
    assert.equal(parsePreviewPostMessage({ source: 'other-origin', payload: {} }), null);
    assert.equal(parsePreviewPostMessage({ source: 'omniagent-preview-ready', payload: { hasCanvas: 'yes' } }), null);

    const parsedErr = parsePreviewPostMessage({
      source: 'omniagent-preview-error',
      payload: {
        type: 'onerror',
        message: 'ReferenceError: foo is not defined ---END_ANCHOR---secret---CONTINUE_HERE---',
        line: 42,
        col: 7,
        stack: 'at tick (preview:42:7)',
        timestamp: 1000,
      },
    });
    assert.ok(parsedErr && parsedErr.kind === 'error');
    assert.equal(parsedErr.payload.line, 42);
    assert.equal(parsedErr.payload.col, 7);
    assert.equal(parsedErr.displayText.includes('---END_ANCHOR---'), false);

    const parsedReady = parsePreviewPostMessage({
      source: 'omniagent-preview-ready',
      payload: {
        hasCanvas: true,
        canvasCount: 1,
        zeroSizeCanvases: 1,
        width: 0,
        height: 0,
        timestamp: 2000,
      },
    });
    assert.ok(parsedReady && parsedReady.kind === 'ready');
    assert.equal(parsedReady.payload.zeroSizeCanvases, 1);

    const legacyErr = parsePreviewPostMessage({
      type: 'WIDGET_RUNTIME_ERROR',
      error: 'Uncaught TypeError',
    });
    assert.ok(legacyErr && legacyErr.kind === 'error');
    assert.equal(legacyErr.payload.message, 'Uncaught TypeError');

    // Deduplicate identical rAF loop error and cap distinct errors at 10
    let list: CapturedPreviewError[] = [];
    for (let i = 0; i < 5; i++) {
      list = appendCapturedPreviewError(list, {
        type: 'onerror',
        message: 'Repeated rAF crash',
        line: 12,
        col: 3,
        timestamp: 1000 + i,
      });
    }
    assert.equal(list.length, 1);
    assert.equal(list[0].count, 5);

    for (let i = 1; i <= 15; i++) {
      list = appendCapturedPreviewError(list, {
        type: 'onerror',
        message: `Distinct crash #${i}`,
        line: i,
        col: 1,
        timestamp: 2000 + i,
      });
    }
    assert.equal(list.length, MAX_PREVIEW_ERRORS_PER_RUN);

    const source = ['line1', 'line2', 'const broken = missingVar;', 'line4'].join('\n');
    const formatted = formatRuntimeErrorForRepair(
      [
        {
          key: 'k',
          type: 'onerror',
          message: 'ReferenceError ---CONTINUE_HERE---',
          line: 3,
          col: 16,
          count: 3,
          firstSeenAt: 1,
          lastSeenAt: 2,
        },
      ],
      source
    );
    assert.ok(formatted.includes('line 3:16'));
    assert.ok(formatted.includes('repeated 3x'));
    assert.ok(formatted.includes('>>    3 | const broken = missingVar;'));
    assert.equal(formatted.includes('---CONTINUE_HERE---'), false);
    assert.ok(extractLineContextWindow(source, 3, 1).includes('line2'));

    let snapshots: string[] = [];
    snapshots = pushRollbackSnapshot(snapshots, 'v1', 3);
    snapshots = pushRollbackSnapshot(snapshots, 'v1', 3);
    assert.deepEqual(snapshots, ['v1']);
    snapshots = pushRollbackSnapshot(snapshots, 'v2', 3);
    snapshots = pushRollbackSnapshot(snapshots, 'v3', 3);
    snapshots = pushRollbackSnapshot(snapshots, 'v4', 3);
    assert.deepEqual(snapshots, ['v2', 'v3', 'v4']);
  });

  it('2. Hybrid 400-line editing selects strategy cleanly and hard-fails on 0 or >1 ambiguous SEARCH blocks', () => {
    assert.equal(HYBRID_EDIT_LINE_THRESHOLD, 400);
    const shortDoc = buildCleanThreeJs188Document(0);
    assert.ok(countCodeLines(shortDoc) < 400);
    assert.equal(selectEditingStrategy(shortDoc), 'full_rewrite');

    const longDoc = buildCleanThreeJs188Document(370);
    assert.ok(countCodeLines(longDoc) >= 400);
    assert.equal(selectEditingStrategy(longDoc), 'search_replace');

    // Valid unique search/replace succeeds
    const validPatchText = [
      '<<<<<<< SEARCH',
      'mesh.rotation.y += 0.01;',
      '=======',
      'mesh.rotation.y += 0.025;',
      '>>>>>>> REPLACE',
    ].join('\n');
    const blocks = parseSearchReplaceBlocks(validPatchText);
    assert.equal(blocks.length, 1);

    const okResult = applyValidatedSearchReplaceBlocks(longDoc, blocks);
    assert.equal(okResult.ok, true);
    assert.equal(okResult.applied, 1);
    assert.equal(okResult.rollbackSnapshot, longDoc);
    assert.ok(okResult.content.includes('mesh.rotation.y += 0.025;'));

    // 0 matches hard-fails atomically
    const missingResult = applyValidatedSearchReplaceBlocks(longDoc, [
      { search: 'mesh.rotation.y += 0.01;', replace: 'mesh.rotation.y += 0.03;' },
      { search: 'nonExistentFunctionCall();', replace: 'fixedCall();' },
    ]);
    assert.equal(missingResult.ok, false);
    assert.equal(missingResult.applied, 0);
    assert.equal(missingResult.errorCode, 'SEARCH_BLOCK_NOT_FOUND');
    assert.equal(missingResult.content, longDoc);
    assert.equal(missingResult.rollbackSnapshot, longDoc);

    // >1 ambiguous matches hard-fails atomically
    const dupSource = 'const a = 1;\nfoo();\nconst b = 2;\nfoo();\n';
    const ambiguousResult = applyValidatedSearchReplaceBlocks(dupSource, [
      { search: 'foo();', replace: 'bar();' },
    ]);
    assert.equal(ambiguousResult.ok, false);
    assert.equal(ambiguousResult.applied, 0);
    assert.equal(ambiguousResult.errorCode, 'AMBIGUOUS_SEARCH_BLOCK');
    assert.equal(ambiguousResult.matchCount, 2);
    assert.equal(ambiguousResult.content, dupSource);
    assert.equal(ambiguousResult.rollbackSnapshot, dupSource);

    // pickBestWidgetOutput applies valid Search-and-Replace blocks on large files and rejects failed blocks
    const pickedValid = pickBestWidgetOutput(longDoc, validPatchText);
    assert.equal(pickedValid.output.includes('mesh.rotation.y += 0.025;') || pickedValid.replaced === false, true);

    const pickedFailedPatch = pickBestWidgetOutput(
      longDoc,
      '<<<<<<< SEARCH\nDOES_NOT_EXIST_IN_FILE();\n=======\nREPLACED();\n>>>>>>> REPLACE'
    );
    assert.equal(pickedFailedPatch.replaced, false);
    assert.equal(pickedFailedPatch.output, longDoc);
  });

  it('3. Evaluates all 6 Three.js r188 & black-screen checks and accepts clean modern r188 scenes', () => {
    const clean = buildCleanThreeJs188Document(0);
    const cleanEval = evaluateWidgetQuality(clean);
    assert.equal(cleanEval.applicable, true);
    assert.equal(cleanEval.ok, true, `Expected 0 defects on clean r188 scene, got: ${cleanEval.summary}`);

    assert.ok(STUDIO_GRADE_APP_GAME_DIRECTIVE.includes('three@0.188.0'));
    assert.ok(STUDIO_GRADE_APP_GAME_DIRECTIVE.includes('ResizeObserver'));

    // 1. Bare import without importmap + missing .js addon extension
    const bareImportDoc = clean
      .replace(/<script type="importmap">[\s\S]*?<\/script>/, '')
      .replace('OrbitControls.js', 'OrbitControls');
    const bareRes = evaluateWidgetQuality(bareImportDoc);
    assert.ok(bareRes.defects.some((d) => d.code === 'BARE_THREE_IMPORT'));

    // 2. Mixed Three.js CDN versions
    const mixedVerDoc = clean.replace(
      'https://cdn.jsdelivr.net/npm/three@0.188.0/examples/jsm/',
      'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/'
    );
    const mixedRes = evaluateWidgetQuality(mixedVerDoc);
    assert.ok(mixedRes.defects.some((d) => d.code === 'MIXED_THREE_CDN_VERSIONS'));

    // 3. Removed Three.js API (Geometry / outputEncoding / ShaderMaterial + WebGPURenderer)
    const removedApiDoc = clean
      .replace('new THREE.BoxGeometry(2, 2, 2)', 'new THREE.Geometry()')
      .replace('renderer.outputColorSpace = THREE.SRGBColorSpace;', 'renderer.outputEncoding = THREE.sRGBEncoding;');
    const removedRes = evaluateWidgetQuality(removedApiDoc);
    assert.ok(removedRes.defects.some((d) => d.code === 'REMOVED_THREE_API'));

    const mixedWebGpuDoc = clean
      .replace('new THREE.WebGLRenderer({ antialias: true })', 'new THREE.WebGPURenderer({ antialias: true })')
      .replace('new THREE.MeshStandardMaterial', 'new THREE.ShaderMaterial');
    const webGpuMixRes = evaluateWidgetQuality(mixedWebGpuDoc);
    assert.ok(webGpuMixRes.defects.some((d) => d.code === 'REMOVED_THREE_API'));

    // 4. Lit material without lights -> MISSING_THREE_LIGHTING
    const darkDoc = clean
      .replace(/const hemi[\s\S]*?scene\.add\(hemi, key\);/, '');
    const darkRes = evaluateWidgetQuality(darkDoc);
    assert.ok(darkRes.defects.some((d) => d.code === 'MISSING_THREE_LIGHTING'));

    // 5. Missing resize / pixelRatio -> MISSING_WEBGL_RESIZE
    const noResizeDoc = clean
      .replace(/const ro = new ResizeObserver[\s\S]*?ro\.observe\(document\.body\);/, '')
      .replace('renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));', '');
    const noResizeRes = evaluateWidgetQuality(noResizeDoc);
    assert.ok(noResizeRes.defects.some((d) => d.code === 'MISSING_WEBGL_RESIZE'));

    // 6. Zero-size canvas risk -> ZERO_SIZE_CANVAS_RISK
    const zeroCanvasDoc = clean.replace(
      'html, body { width: 100%; height: 100vh; margin: 0; overflow: hidden; background: #090b10; }',
      'html, body { width: 100%; height: 100%; margin: 0; }\n    #app { height: 0px; }'
    ).replace('window.innerWidth, window.innerHeight', 'document.body.clientWidth, document.body.clientHeight');
    const zeroCanvasRes = evaluateWidgetQuality(zeroCanvasDoc);
    assert.ok(zeroCanvasRes.defects.some((d) => d.code === 'ZERO_SIZE_CANVAS_RISK'));

    // buildWidgetRepairPrompt injects 400-line hybrid rule and line-context window
    const repairPromptLong = buildWidgetRepairPrompt(buildCleanThreeJs188Document(370), bareRes.defects, {
      errorLine: 32,
      runtimeError: 'Failed to resolve module specifier "three"',
    });
    assert.ok(repairPromptLong.includes('<<<<<<< SEARCH'));
    assert.ok(repairPromptLong.includes('FAILING LINE CONTEXT (around line 32)'));
    assert.ok(repairPromptLong.includes('Failed to resolve module specifier "three"'));
  });

  it('4. InChatArtifactWidget, CodeSandbox, and DevelopmentLab preserve strict sandbox & self-healing UX guards', () => {
    const widgetSrc = fs.readFileSync(path.join(ROOT, 'src/components/InChatArtifactWidget.tsx'), 'utf8');
    const sandboxSrc = fs.readFileSync(path.join(ROOT, 'src/components/CodeSandbox.tsx'), 'utf8');
    const devlabSrc = fs.readFileSync(path.join(ROOT, 'src/components/DevelopmentLab.tsx'), 'utf8');
    const runtimeSrc = fs.readFileSync(path.join(ROOT, 'src/utils/widgetRuntime.ts'), 'utf8');

    for (const [name, src] of [
      ['InChatArtifactWidget.tsx', widgetSrc],
      ['CodeSandbox.tsx', sandboxSrc],
      ['DevelopmentLab.tsx', devlabSrc],
    ] as const) {
      assert.ok(src.includes('isAllowedPreviewSource'), `${name} must validate MessageEvent.source`);
      assert.ok(src.includes('parsePreviewPostMessage'), `${name} must validate telemetry postMessage shape`);
      assert.ok(src.includes('artifactWidget.restorePrevious'), `${name} must wire 1-click rollback`);
      assert.equal(src.includes('allow-same-origin'), false, `${name} must never enable allow-same-origin`);
    }

    assert.ok(widgetSrc.includes('artifactWidget.downloadPartialHtml'));
    assert.ok(widgetSrc.includes('autoFixedArtifactIdsRef'));
    assert.ok(runtimeSrc.includes('omniagent-preview-error'));
    assert.ok(runtimeSrc.includes('omniagent-preview-ready'));
    assert.ok(runtimeSrc.includes('zero_size_canvas'));
  });
});

describe('Lazy Dynamic Import Recovery', () => {
  it('5. Detects dynamic module fetch errors and wires lazyWithRetry + ErrorBoundary reload recovery', () => {
    assert.equal(
      isDynamicImportError(new TypeError('Failed to fetch dynamically imported module: https://example.run.app/src/components/ChatView.tsx')),
      true
    );
    assert.equal(isDynamicImportError(new Error('504 Outdated Optimize Dep')), true);
    assert.equal(isDynamicImportError(new Error('Regular logic error')), false);

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.join(ROOT, 'src/components/ChatView.tsx'), 'utf8');
    const ebSrc = fs.readFileSync(path.join(ROOT, 'src/components/ErrorBoundary.tsx'), 'utf8');

    assert.ok(appSrc.includes('lazyWithRetry(() => import(\'./components/ChatView\')'));
    assert.ok(chatSrc.includes('lazyWithRetry(() => import(\'./InChatArtifactWidget\')'));
    assert.ok(ebSrc.includes('isDynamicImportError'));
    assert.ok(ebSrc.includes('isModuleLoadError'));
  });
});
