import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  isAnimation3DIntent,
  is3DGraphOrSurfaceIntent,
  isGraphOrChartIntent,
  isInteractiveCalculatorToolIntent,
  isCalculationIntent,
  isAppBuildIntent,
} from '../src/lib/intentDetection.ts';
import { routeAutoHybridCascade } from '../src/lib/cascadeManager.ts';
import { detectWidgetCategory } from '../src/utils/artifactDetector.ts';
import { prepareRunnableHtmlDocument } from '../src/utils/widgetRuntime.ts';

const ROOT = process.cwd();

test('ChatView top bar omits Briefing and YouTube buttons; SidebarDrawer + App host both cleanly', () => {
  const chatView = fs.readFileSync(path.join(ROOT, 'src/components/ChatView.tsx'), 'utf8');
  const sidebar = fs.readFileSync(path.join(ROOT, 'src/components/SidebarDrawer.tsx'), 'utf8');
  const appTsx = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

  assert.doesNotMatch(chatView, /setIsBriefingOpen/, 'ChatView should no longer host Briefing modal state');
  assert.doesNotMatch(chatView, /setIsYouTubeHubOpen/, 'ChatView should no longer host YouTube button state');
  assert.doesNotMatch(chatView, /Morning Executive Briefing/, 'ChatView top bar should not render Briefing button');
  assert.doesNotMatch(chatView, /YouTube Hub/, 'ChatView top bar should not render YouTube button');

  assert.match(sidebar, /onOpenBriefing/, 'SidebarDrawer should accept onOpenBriefing');
  assert.match(sidebar, /Daily Executive Briefing/, 'SidebarDrawer should render Daily Executive Briefing button');
  assert.match(sidebar, /onOpenYouTubeLab/, 'SidebarDrawer should accept onOpenYouTubeLab');
  assert.match(sidebar, /YouTube Lab/, 'SidebarDrawer should render YouTube Lab button');

  assert.match(appTsx, /showMorningBriefing/, 'App.tsx should manage MorningBriefingModal visibility');
  assert.match(appTsx, /onOpenBriefing=\{\(\) => setShowMorningBriefing\(true\)\}/, 'App.tsx should wire onOpenBriefing into SidebarDrawer');
  assert.match(appTsx, /onOpenYouTubeLab=\{\(\) => setShowYouTubeLab\(true\)\}/, 'App.tsx should wire onOpenYouTubeLab into SidebarDrawer');
});

test('3D scenes, 3D surface plots, 2D graphs/charts, and pure calculations are strictly disambiguated', () => {
  // 1. 3D scenes & 3D surface plots -> ANIMATION_3D
  assert.equal(isAnimation3DIntent('Create an interactive 3D solar system with Three.js'), true);
  assert.equal(isAnimation3DIntent('सौर मंडल का 3D एनिमेशन बनाओ'), true);
  assert.equal(is3DGraphOrSurfaceIntent('Plot a 3D surface graph of z = sin(x) * cos(y)'), true);
  assert.equal(isAnimation3DIntent('Plot a 3D surface graph of z = sin(x) * cos(y)'), true);
  assert.equal(routeAutoHybridCascade('Build a 3D Three.js solar system scene', false, false, 'auto').intent, 'ANIMATION_3D');
  assert.equal(routeAutoHybridCascade('Plot a 3D graph z = x^2 + y^2', false, false, 'auto').intent, 'ANIMATION_3D');

  // 2. 2D Data charts & mathematical function graphs -> GRAPH_CHART (NEVER ANIMATION_3D)
  const chartQueries = [
    'Create a bar chart of India GDP growth 2020-2025',
    'Plot a 2D graph of y = x^2 - 4x + 3',
    'Draw graph of sin(x) and cos(x)',
    'Show a pie chart comparing solar power vs wind power',
    'सौर ऊर्जा और पवन ऊर्जा का बार चार्ट और ग्राफ बनाओ',
  ];
  for (const q of chartQueries) {
    assert.equal(isGraphOrChartIntent(q), true, `Expected GRAPH_CHART for: ${q}`);
    assert.equal(isAnimation3DIntent(q), false, `Must NOT route 2D graph/chart to 3D: ${q}`);
    assert.equal(isAppBuildIntent(q), false, `Must NOT route 2D graph/chart to APP_BUILD: ${q}`);
    assert.equal(routeAutoHybridCascade(q, false, false, 'auto').intent, 'GRAPH_CHART');
  }

  // 3. Direct math calculations vs interactive calculator tools -> CALCULATION (NEVER ANIMATION_3D / GRAPH_CHART)
  assert.equal(isCalculationIntent('calculate 15% of 2400'), true);
  assert.equal(isInteractiveCalculatorToolIntent('calculate 15% of 2400'), false);
  assert.equal(isInteractiveCalculatorToolIntent('Build an EMI calculator for home loan'), true);
  assert.equal(isAnimation3DIntent('solve x^2 - 5x + 6 = 0'), false);
  assert.equal(isGraphOrChartIntent('solve x^2 - 5x + 6 = 0'), false);
  assert.equal(routeAutoHybridCascade('calculate 15% of 2400', false, false, 'auto').intent, 'CALCULATION');
});

test('detectWidgetCategory separates Chart.js charts from Three.js 3D simulations even with solar/animation keywords', () => {
  const chartCode = `
    <!DOCTYPE html><html><head><title>Solar Power Growth Graph</title>
    <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"></script></head>
    <body><canvas id="c"></canvas><script>new Chart(document.getElementById('c'), { type: 'bar', data: {} });</script></body></html>
  `;
  assert.equal(detectWidgetCategory(chartCode, 'Solar Power Growth Graph'), 'chart');

  const threeCode = `
    <!DOCTYPE html><html><head><script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js"}}</script></head>
    <body><script type="module">import * as THREE from 'three'; const r = new THREE.WebGLRenderer();</script></body></html>
  `;
  assert.equal(detectWidgetCategory(threeCode, '4K 3D Solar System'), 'simulation');
});

test('prepareRunnableHtmlDocument injects Three.js r170 importmap, touch-action none, and WebGL context recovery without FPS overlay clutter', () => {
  const minimalThreeHtml = `
    <!DOCTYPE html>
    <html>
      <head><title>3D Orbit Test</title></head>
      <body>
        <script type="module">
          import * as THREE from 'three';
          import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
          const renderer = new THREE.WebGLRenderer();
        </script>
      </body>
    </html>
  `;
  const compiled = prepareRunnableHtmlDocument(minimalThreeHtml, { title: '3D Orbit Test' });
  assert.match(compiled, /<script type="importmap">/);
  assert.match(compiled, /three@0\.170\.0\/build\/three\.module\.js/);
  assert.match(compiled, /touch-action:\s*none\s*!important/);
  assert.match(compiled, /webglcontextlost/);
  assert.match(compiled, /webglcontextrestored/);
  assert.match(compiled, /window\.__tattva3dEnv/);
  assert.doesNotMatch(compiled, /__v3d_perf_hud/, 'Top-right FPS HUD overlay should not clutter 3D WebGL stage');
});
