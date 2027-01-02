/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure structural quality gate for generated single-file HTML/Canvas apps and games.
 * Checks structural defects only (zero intent keyword lists, zero stop-word lists):
 *  - truncated HTML / unclosed <script> / </body> / </html> / open markdown fence
 *  - JavaScript syntax errors in inline <script> blocks (parsed via node:vm without execution)
 *  - mismatched capped-vs-raw window.devicePixelRatio buffer division
 *  - missing clamped delta-time (dt) handling in requestAnimationFrame loops
 *  - flat fillRect-only 2D Canvas rendering with zero curves and zero gradients
 */

import vm from 'node:vm';
import {
  applyValidatedSearchReplaceBlocks,
  countCodeLines,
  parseSearchReplaceBlocks,
  selectEditingStrategy,
} from '../chat/chatContinuationHelpers.ts';
import { extractLineContextWindow } from '../../lib/previewTelemetry.ts';

export type WidgetQualityDefectCode =
  | 'TRUNCATED_HTML'
  | 'JS_SYNTAX_ERROR'
  | 'MISMATCHED_DPR_SCALING'
  | 'MISSING_DT_LOOP'
  | 'FLAT_FILLRECT_CANVAS'
  | 'BARE_THREE_IMPORT'
  | 'MIXED_THREE_CDN_VERSIONS'
  | 'REMOVED_THREE_API'
  | 'MISSING_THREE_LIGHTING'
  | 'MISSING_WEBGL_RESIZE'
  | 'ZERO_SIZE_CANVAS_RISK';

export interface WidgetQualityDefect {
  code: WidgetQualityDefectCode;
  message: string;
  severity: 'critical' | 'quality';
  stage?: 'static' | 'runtime_guard';
}

export interface WidgetQualityResult {
  applicable: boolean;
  ok: boolean;
  defects: WidgetQualityDefect[];
  summary: string;
}

const FENCED_HTML_RE = /```(?:html|htm)\s*\n([\s\S]*?)(```|$)/i;
const RAW_HTML_DOC_RE = /<!DOCTYPE\s+html[\s\S]*/i;
const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

interface ExtractedHtmlCandidate {
  html: string;
  fenced: boolean;
  fenceClosed: boolean;
}

function extractHtmlCandidate(output: string): ExtractedHtmlCandidate | null {
  const raw = String(output || '');
  if (!raw.trim()) return null;

  const fencedMatch = FENCED_HTML_RE.exec(raw);
  if (fencedMatch) {
    const htmlBody = fencedMatch[1] || '';
    if (/(?:<!doctype\s+html|<html\b|<canvas\b|<script\b)/i.test(htmlBody)) {
      return {
        html: htmlBody,
        fenced: true,
        fenceClosed: fencedMatch[2] === '```',
      };
    }
  }

  const rawDocMatch = RAW_HTML_DOC_RE.exec(raw);
  if (rawDocMatch) {
    const htmlSlice = rawDocMatch[0] || '';
    return {
      html: htmlSlice,
      fenced: false,
      fenceClosed: true,
    };
  }

  if (/<canvas\b/i.test(raw) && /<script\b/i.test(raw)) {
    return {
      html: raw,
      fenced: false,
      fenceClosed: true,
    };
  }

  return null;
}

function isExecutableJsScriptTag(attrs: string): boolean {
  const normalized = String(attrs || '');
  if (/\bsrc\s*=/i.test(normalized)) return false;
  const typeMatch = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(normalized);
  if (!typeMatch) return true;
  const scriptType = (typeMatch[1] || typeMatch[2] || typeMatch[3] || '').trim().toLowerCase();
  if (!scriptType) return true;
  return (
    scriptType === 'text/javascript' ||
    scriptType === 'application/javascript' ||
    scriptType === 'text/ecmascript' ||
    scriptType === 'module'
  );
}

function extractInlineScripts(html: string): {
  scripts: string[];
  hasUnclosedScript: boolean;
} {
  const openCount = (html.match(/<script\b[^>]*>/gi) || []).length;
  const closeCount = (html.match(/<\/script\s*>/gi) || []).length;
  const scripts: string[] = [];

  SCRIPT_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null = SCRIPT_TAG_RE.exec(html);
  while (match !== null) {
    const attrs = match[1] || '';
    const body = match[2] || '';
    if (isExecutableJsScriptTag(attrs) && body.trim()) {
      scripts.push(body);
    }
    match = SCRIPT_TAG_RE.exec(html);
  }

  return {
    scripts,
    hasUnclosedScript: openCount > closeCount,
  };
}

function checkJsSyntax(scripts: string[]): string | null {
  for (const [i, code] of scripts.entries()) {
    try {
      // vm.Script parses syntax strictly without executing untrusted generated code
      new vm.Script(code, { filename: `widget-script-${i + 1}.js` });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      // ES module import/export syntax fails in classic vm.Script; treat only non-module syntax errors as defects
      if (/Cannot use import statement outside a module|Unexpected token 'export'/i.test(msg)) {
        continue;
      }
      return msg.slice(0, 180);
    }
  }
  return null;
}

function hasMismatchedDprScaling(js: string): boolean {
  const compact = js.replace(/\s+/g, '');
  const lower = compact.toLowerCase();
  const capsDpr =
    (lower.includes('math.min(') && lower.includes('devicepixelratio')) ||
    (lower.includes('math.min(') && lower.includes('dpr'));
  if (!capsDpr) return false;

  return (
    lower.includes('.width/window.devicepixelratio') ||
    lower.includes('.height/window.devicepixelratio') ||
    lower.includes('.width/devicepixelratio') ||
    lower.includes('.height/devicepixelratio') ||
    lower.includes('canvasw/window.devicepixelratio') ||
    lower.includes('canvash/window.devicepixelratio') ||
    lower.includes('canvasw/devicepixelratio') ||
    lower.includes('canvash/devicepixelratio') ||
    lower.includes('bufw/window.devicepixelratio') ||
    lower.includes('bufh/window.devicepixelratio')
  );
}

function hasMissingDtInRafLoop(js: string): boolean {
  if (!/\brequestAnimationFrame\s{0,4}\(/i.test(js)) return false;

  const hasFrameCountTimer =
    /\b(?:spawnTimer|enemyTimer|obstacleTimer|fireTimer|shotTimer|waveTimer|bulletTimer|dropTimer|coinTimer|itemTimer|coolTimer|cooldownTimer|frameTimer|tickTimer|timer|cooldown)\s{0,2}--/i.test(js);
  const hasDeltaTime =
    /\b(?:dt|delta|deltaTime|elapsed)\b\s{0,4}=/.test(js) ||
    /\/\s{0,4}1000\b/.test(js) ||
    /\*\s{0,4}0\.001\b/.test(js) ||
    /Math\.min\([^)]{0,80}0\.0\d/.test(js);

  if (hasFrameCountTimer && !hasDeltaTime) return true;
  if (!hasDeltaTime) return true;
  return false;
}

function hasFlatFillRectOnlyCanvas(html: string, js: string): boolean {
  const has2dCanvas =
    /<canvas\b/i.test(html) &&
    /getContext\s*\(\s*['"]2d['"]\s*\)/i.test(js);
  if (!has2dCanvas) return false;

  const fillRectMatches = js.match(/\.\s*fillRect\s*\(/g) || [];
  if (fillRectMatches.length < 2) return false;

  const hasCurves =
    /\.\s*(?:roundRect|quadraticCurveTo|bezierCurveTo|arc|arcTo|ellipse)\s*\(/.test(js);
  const hasGradients =
    /\.\s*(?:createLinearGradient|createRadialGradient|createConicGradient)\s*\(/.test(js);

  return !hasCurves && !hasGradients;
}

function hasBareThreeImportWithoutImportMap(html: string, js: string): boolean {
  let cursor = 0;
  let hasBareImport = false;
  let hasAddonMissingJsExt = false;
  while (cursor < js.length) {
    const idx = js.indexOf('from', cursor);
    if (idx === -1) break;
    const prevChar = idx > 0 ? js.charAt(idx - 1) : ' ';
    const isWordStart = !/[A-Za-z0-9_$]/.test(prevChar);
    if (isWordStart) {
      let pos = idx + 4;
      while (pos < js.length && (js.charAt(pos) === ' ' || js.charAt(pos) === '\t' || js.charAt(pos) === '\n' || js.charAt(pos) === '\r')) {
        pos++;
      }
      const quote = js.charAt(pos);
      if (quote === "'" || quote === '"') {
        const specStart = pos + 1;
        const specEnd = js.indexOf(quote, specStart);
        if (specEnd > specStart) {
          const spec = js.slice(specStart, specEnd);
          if (spec === 'three' || spec.startsWith('three/')) {
            const lookbackStart = Math.max(0, idx - 160);
            if (/\bimport\b/.test(js.slice(lookbackStart, idx))) {
              hasBareImport = true;
              if (
                (spec.startsWith('three/addons/') || spec.startsWith('three/examples/jsm/')) &&
                !/\.(?:js|mjs)$/i.test(spec)
              ) {
                hasAddonMissingJsExt = true;
              }
            }
          }
        }
      }
    }
    cursor = idx + 4;
  }
  if (!hasBareImport) return false;
  const hasImportMap = /<script\b[^>]*type\s*=\s*['"]importmap['"][^>]*>/i.test(html);
  return !hasImportMap || hasAddonMissingJsExt;
}

function hasMixedThreeCdnVersions(html: string): boolean {
  const versionTokens = new Set<string>();
  const urlMatches = html.match(/https?:\/\/[^\s"'<>`]+three[^\s"'<>`]+/gi) || [];
  for (const url of urlMatches) {
    const atVer = /three@(?:0\.)?(\d{1,4})/i.exec(url);
    if (atVer?.[1]) {
      versionTokens.add(atVer[1]);
      continue;
    }
    const rVer = /three\.js\/r(\d{1,4})/i.exec(url);
    if (rVer?.[1]) {
      versionTokens.add(rVer[1]);
      continue;
    }
    const slashVer = /three\.js\/(?:0\.)?(\d{1,4})/i.exec(url);
    if (slashVer?.[1]) {
      versionTokens.add(slashVer[1]);
    }
  }
  if (versionTokens.size > 1) return true;

  // Also flag mixing legacy global `examples/js/` scripts with ESM importmap/module three
  const usesLegacyExamplesJs = /three[^"'<>]*\/examples\/js\//i.test(html);
  const usesModuleThree =
    /<script\b[^>]*type\s*=\s*['"]importmap['"]/i.test(html) ||
    /\bfrom\s+['"]three(?:\/|['"])/.test(html);
  return usesLegacyExamplesJs && usesModuleThree;
}

function hasRemovedThreeApi(html: string, js: string): boolean {
  const usesThree = /\bTHREE\b|from\s+['"]three(?:\/|['"])|WebGLRenderer|WebGPURenderer/i.test(html + '\n' + js);
  if (!usesThree) return false;

  if (/\bnew\s+(?:THREE\.)?Geometry\s*\(/.test(js)) return true;
  if (/\bTHREE\.Face3\b/.test(js)) return true;
  if (/\.outputEncoding\b|\bTHREE\.sRGBEncoding\b|\bTHREE\.LinearEncoding\b/.test(js)) return true;
  if (/\.physicallyCorrectLights\b/.test(js)) return true;
  if (/\bWebGL1Renderer\b/.test(js)) return true;
  if (/examples\/js\//i.test(html)) return true;

  // Mixing GLSL ShaderMaterial / onBeforeCompile with WebGPURenderer fails (TSL required for WebGPU)
  if (
    /\bWebGPURenderer\b/.test(js) &&
    (/\bShaderMaterial\b|\bRawShaderMaterial\b|\.onBeforeCompile\b/.test(js))
  ) {
    return true;
  }

  return false;
}

function hasMissingThreeLighting(js: string): boolean {
  const usesLitMaterial =
    /\b(?:MeshStandardMaterial|MeshPhysicalMaterial|MeshPhongMaterial|MeshLambertMaterial)\s*\(/.test(js);
  if (!usesLitMaterial) return false;
  const hasLight =
    /\b(?:HemisphereLight|DirectionalLight|PointLight|AmbientLight|SpotLight|RectAreaLight)\s*\(/.test(js);
  return !hasLight;
}

function hasMissingWebGlResizeOrPixelRatio(js: string): boolean {
  if (!/\bWeb(?:GL|GPU)Renderer\s*\(/.test(js)) return false;
  const hasResize =
    /\bResizeObserver\b/.test(js) ||
    /\baddEventListener\s*\(\s*['"]resize['"]/.test(js) ||
    /\bonresize\s*=/.test(js);
  const hasPixelRatio = /\bsetPixelRatio\s*\(/.test(js);
  return !hasResize || !hasPixelRatio;
}

function hasZeroSizeCanvasRisk(html: string, js: string): boolean {
  const hasRendererOrCanvas =
    /\bWeb(?:GL|GPU)Renderer\s*\(/.test(js) || /<canvas\b/i.test(html);
  if (!hasRendererOrCanvas) return false;

  // Explicit 0px height on canvas/container CSS
  if (/(?:canvas|#app|#root|body)\s*\{[^}]*\b(?:height|min-height)\s*:\s*0(?:px|rem|em|%)?\s*[;}]/i.test(html)) {
    return true;
  }

  // `height: 100%` without `100vh`/`100dvh`/`min-height`, paired with container `.clientHeight` sizing lacking window.innerHeight fallback
  const usesPercentageFullHeight = /height\s*:\s*100%/i.test(html);
  const hasViewportAnchor = /\b(?:100vh|100dvh|min-height\s*:\s*(?:[1-9]\d+px|\d+vh))/i.test(html);
  const readsClientHeightWithoutWindowFallback =
    /\.clientHeight\b/.test(js) && !/\bwindow\.innerHeight\b/.test(js);
  if (usesPercentageFullHeight && !hasViewportAnchor && readsClientHeightWithoutWindowFallback) {
    return true;
  }

  return false;
}

/**
 * Evaluate structural quality of an LLM output containing a single-file HTML/Canvas widget.
 * Non-HTML prose/code responses return `{ applicable: false, ok: true, defects: [] }`.
 */
export function evaluateWidgetQuality(output: string): WidgetQualityResult {
  const candidate = extractHtmlCandidate(output);
  if (!candidate) {
    return {
      applicable: false,
      ok: true,
      defects: [],
      summary: 'No single-file HTML widget detected.',
    };
  }

  const { html, fenced, fenceClosed } = candidate;
  const defects: WidgetQualityDefect[] = [];
  const { scripts, hasUnclosedScript } = extractInlineScripts(html);
  const combinedJs = scripts.join('\n;\n');

  // 1. Truncation / unclosed HTML or <script>
  const hasDocStart = /<!doctype\s+html|<html\b/i.test(html);
  const missingBodyClose = hasDocStart && !/<\/body\s*>/i.test(html);
  const missingHtmlClose = hasDocStart && !/<\/html\s*>/i.test(html);
  if ((fenced && !fenceClosed) || hasUnclosedScript || missingBodyClose || missingHtmlClose) {
    const parts: string[] = [];
    if (fenced && !fenceClosed) parts.push('unclosed ```html fence');
    if (hasUnclosedScript) parts.push('unclosed <script> tag');
    if (missingBodyClose) parts.push('missing </body>');
    if (missingHtmlClose) parts.push('missing </html>');
    defects.push({
      code: 'TRUNCATED_HTML',
      message: `Truncated HTML document (${parts.join(', ')}).`,
      severity: 'critical',
      stage: 'static',
    });
  }

  // 2. Inline JavaScript syntax check (only when script tags are closed so we don't double-report)
  if (!hasUnclosedScript && scripts.length > 0) {
    const syntaxErr = checkJsSyntax(scripts);
    if (syntaxErr) {
      defects.push({
        code: 'JS_SYNTAX_ERROR',
        message: `Inline script syntax error: ${syntaxErr}`,
        severity: 'critical',
        stage: 'static',
      });
    }
  }

  // 3. Mismatched capped-vs-raw devicePixelRatio scaling
  if (combinedJs && hasMismatchedDprScaling(combinedJs)) {
    defects.push({
      code: 'MISMATCHED_DPR_SCALING',
      message: 'Canvas divides a DPR-capped buffer dimension by raw window.devicePixelRatio instead of using one shared DPR and logicalW/logicalH.',
      severity: 'quality',
    });
  }

  // 4. Missing clamped delta-time (dt) in requestAnimationFrame loop
  if (combinedJs && hasMissingDtInRafLoop(combinedJs)) {
    defects.push({
      code: 'MISSING_DT_LOOP',
      message: 'requestAnimationFrame loop lacks clamped delta-time (dt = Math.min((now - lastTime) / 1000, 0.05)) simulation.',
      severity: 'quality',
    });
  }

  // 5. Flat fillRect-only 2D Canvas with zero curves and zero gradients
  if (combinedJs && hasFlatFillRectOnlyCanvas(html, combinedJs)) {
    defects.push({
      code: 'FLAT_FILLRECT_CANVAS',
      message: '2D Canvas rendering uses only flat fillRect calls with zero curved silhouettes (roundRect/quadraticCurveTo/bezierCurveTo/arc) and zero gradients.',
      severity: 'quality',
    });
  }

  // 6. Bare Three.js ES module import without <script type="importmap"> or missing .js addon extension
  if (combinedJs && hasBareThreeImportWithoutImportMap(html, combinedJs)) {
    defects.push({
      code: 'BARE_THREE_IMPORT',
      message: 'Uses bare Three.js ESM import without a matching `<script type="importmap">` or omits required `.js` extension on `three/addons/...`. Pin `three@0.188.0` via one importmap.',
      severity: 'critical',
    });
  }

  // 7. Mixed Three.js CDN versions or mixing legacy examples/js/ with ES modules
  if (hasMixedThreeCdnVersions(html)) {
    defects.push({
      code: 'MIXED_THREE_CDN_VERSIONS',
      message: 'Mixes multiple Three.js CDN versions or mixes legacy `examples/js/` scripts with ES module imports. Pin ONE exact version (`three@0.188.0`) in a single importmap.',
      severity: 'critical',
    });
  }

  // 8. Removed/deprecated Three.js APIs or ShaderMaterial mixed with WebGPURenderer
  if (hasRemovedThreeApi(html, combinedJs)) {
    defects.push({
      code: 'REMOVED_THREE_API',
      message: 'Uses removed/deprecated Three.js API (`THREE.Geometry`, `Face3`, `outputEncoding`, `sRGBEncoding`, `physicallyCorrectLights`, `WebGL1Renderer`, `examples/js/`, or GLSL `ShaderMaterial` inside `WebGPURenderer`). Use `BufferGeometry`, `SRGBColorSpace`, and `WebGLRenderer`.',
      severity: 'critical',
    });
  }

  // 9. Three.js PBR/Phong/Lambert materials with zero lights (pitch-black scene)
  if (combinedJs && hasMissingThreeLighting(combinedJs)) {
    defects.push({
      code: 'MISSING_THREE_LIGHTING',
      message: 'Uses lit Three.js materials (Standard/Physical/Phong/Lambert) with zero lights. Add HemisphereLight + shadow-casting DirectionalLight + rim/accent light.',
      severity: 'quality',
    });
  }

  // 10. WebGLRenderer missing ResizeObserver / resize listener or setPixelRatio
  if (combinedJs && hasMissingWebGlResizeOrPixelRatio(combinedJs)) {
    defects.push({
      code: 'MISSING_WEBGL_RESIZE',
      message: 'Renderer is missing a `ResizeObserver`/`resize` listener (updating `camera.aspect` + `renderer.setSize`) and/or `renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))`.',
      severity: 'quality',
    });
  }

  // 11. Zero-size canvas container risk (0px height or clientHeight without viewport/fallback)
  if (combinedJs && hasZeroSizeCanvasRisk(html, combinedJs)) {
    defects.push({
      code: 'ZERO_SIZE_CANVAS_RISK',
      message: 'Canvas container risks collapsing to 0px height (`height: 100%` or `0` without `height: 100vh` / `window.innerHeight` fallback).',
      severity: 'quality',
    });
  }

  const ok = defects.length === 0;
  return {
    applicable: true,
    ok,
    defects,
    summary: ok
      ? 'HTML widget passed all structural checks.'
      : defects.map((d) => `${d.code}: ${d.message}`).join(' | '),
  };
}

export function hasCriticalWidgetDefect(result: WidgetQualityResult): boolean {
  return result.defects.some((d) => d.severity === 'critical');
}

function collectHtmlCodeInventory(source: string): {
  elementIds: Set<string>;
  functionNames: Set<string>;
  eventTypes: Set<string>;
} {
  const elementIds = new Set<string>();
  const idRe = /\bid\s*=\s*["']([a-zA-Z_][a-zA-Z0-9_:-]*)["']/g;
  let m: RegExpExecArray | null;
  while ((m = idRe.exec(source)) !== null) {
    if (m[1]) elementIds.add(m[1]);
  }

  const functionNames = new Set<string>();
  const fnRe = /\bfunction\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/g;
  while ((m = fnRe.exec(source)) !== null) {
    if (m[1]) functionNames.add(m[1]);
  }
  const assignedFnRe = /\b(?:const|let|var)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=\s*\(/g;
  while ((m = assignedFnRe.exec(source)) !== null) {
    if (m[1]) functionNames.add(m[1]);
  }
  const asyncFnRe = /\b(?:const|let|var)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=\s*async\s*\(/g;
  while ((m = asyncFnRe.exec(source)) !== null) {
    if (m[1]) functionNames.add(m[1]);
  }

  const eventTypes = new Set<string>();
  const evRe = /\.addEventListener\(\s*["']([a-zA-Z0-9_-]+)["']/g;
  while ((m = evRe.exec(source)) !== null) {
    if (m[1]) eventTypes.add(m[1]);
  }

  return { elementIds, functionNames, eventTypes };
}

/**
 * Structured context builder for large HTML/Canvas artifacts: never silently slices
 * away closing scripts, state, or `</body></html>`. Keeps head/styles, middle symbol
 * inventory, and the full active tail within provider token limits.
 */
export function buildStructuredRepairContext(
  originalOutput: string,
  maxChars: number = 48_000
): string {
  const raw = String(originalOutput || '');
  if (raw.length <= maxChars) return raw;

  const inventory = collectHtmlCodeInventory(raw);
  const headBudget = Math.floor(maxChars * 0.42);
  const tailBudget = Math.floor(maxChars * 0.48);

  const headPart = raw.slice(0, headBudget);
  const tailPart = raw.slice(-tailBudget);
  const omittedChars = Math.max(0, raw.length - headBudget - tailBudget);

  const invSummary = [
    `<!-- [STRUCTURAL INVENTORY OF FULL DRAFT (${raw.length} chars, ${omittedChars} middle chars summarized)]`,
    inventory.elementIds.size > 0 ? `PRESERVE ELEMENT IDS: ${Array.from(inventory.elementIds).slice(0, 60).join(', ')}` : '',
    inventory.functionNames.size > 0 ? `PRESERVE FUNCTIONS: ${Array.from(inventory.functionNames).slice(0, 60).join(', ')}` : '',
    inventory.eventTypes.size > 0 ? `PRESERVE EVENT LISTENERS: ${Array.from(inventory.eventTypes).slice(0, 30).join(', ')}` : '',
    '-->',
  ]
    .filter(Boolean)
    .join('\n');

  return [
    '<!-- [SECTION 1: HEAD, STYLES & INITIAL DOM] -->',
    headPart,
    '',
    invSummary,
    '',
    '<!-- [SECTION 2: ACTIVE TAIL LOGIC, HANDLERS & CLOSING TAGS — PRESERVE ALL] -->',
    tailPart,
  ].join('\n');
}

/**
 * Build a concise, targeted repair prompt using our 400-line hybrid editing strategy:
 * - < 400 lines: clean full-file rewrite from `<!DOCTYPE html>` through `</body></html>`
 * - >= 400 lines (when not structurally truncated): validated Search-and-Replace blocks
 *   (or complete document preserving full structure), plus numbered error line context.
 */
export function buildWidgetRepairPrompt(
  originalOutput: string,
  defects: WidgetQualityDefect[],
  options?: { maxContextChars?: number; errorLine?: number; runtimeError?: string }
): string {
  const defectBullets = defects.map((d, i) => `${i + 1}. [${d.code}] ${d.message}`).join('\n');
  const maxDraftChars = Math.max(12_000, options?.maxContextChars ?? 48_000);
  const trimmedDraft = buildStructuredRepairContext(originalOutput, maxDraftChars);
  const lineCount = countCodeLines(originalOutput);
  const hasTruncationDefect = defects.some((d) => d.code === 'TRUNCATED_HTML');
  const strategy = hasTruncationDefect ? 'full_rewrite' : selectEditingStrategy(originalOutput);

  const errorLineContext =
    options?.errorLine && options.errorLine > 0
      ? `\nFAILING LINE CONTEXT (around line ${options.errorLine}):\n${extractLineContextWindow(originalOutput, options.errorLine, 10)}\n`
      : '';
  const runtimeErrorLine = options?.runtimeError ? `\nRUNTIME ERROR TO FIX:\n${options.runtimeError}\n` : '';

  const outputFormatRule =
    strategy === 'search_replace'
      ? `- HYBRID EDITING STRATEGY (${lineCount} lines >= 400): Prefer exact Search-and-Replace blocks using:\n<<<<<<< SEARCH\n(exact unique lines from draft)\n=======\n(fixed replacement lines)\n>>>>>>> REPLACE\nEnsure EVERY SEARCH block matches strictly ONE unique location cleanly (or return the COMPLETE fixed \`\`\`html document if global structural edits are needed).`
      : `- HYBRID EDITING STRATEGY (${lineCount} lines < 400): Return the COMPLETE corrected single-file HTML document from \`<!DOCTYPE html>\` through \`</body></html>\` inside a single \`\`\`html code fence.`;

  return [
    'Perform ONE focused structural repair on the single-file HTML5 app/game below.',
    'Fix ALL of these detected defects while preserving EVERY working feature, element ID, CSS rule, game state, and event handler:',
    defectBullets,
    runtimeErrorLine,
    errorLineContext,
    'Requirements:',
    outputFormatRule,
    '- NEVER omit existing UI panels, HUD scoreboards, CSS rules, event handlers, or closing tags.',
    '- Use one shared `const DPR = Math.min(window.devicePixelRatio || 1, 2);` and shared `logicalW` / `logicalH` across `resize()`, `spawn()`, `update()`, and `draw()`.',
    '- Use clamped delta-time `const dt = Math.min((now - lastTime) / 1000, 0.05);` in `requestAnimationFrame` with zero `spawnTimer--` frame-count timers.',
    '- Use rich procedural Canvas shapes (`roundRect`, `quadraticCurveTo`, `bezierCurveTo`, `arc`, `ellipse`) with multi-stop gradients, shadows, highlights, and zero flat `fillRect`-only sprites.',
    '- For 3D / Three.js: pin ONE exact CDN version (`three@0.188.0`) in a single `<script type="importmap">` with `.js` extensions on `three/addons/...`, use `WebGLRenderer`, add `HemisphereLight` + key `DirectionalLight` + rim light + `ACESFilmicToneMapping` + `THREE.SRGBColorSpace`, set `html, body { width: 100%; height: 100vh; margin: 0; }`, drive animation via `renderer.setAnimationLoop(...)`, and wire `ResizeObserver` / `resize` + `setPixelRatio`.',
    '- For Charts/Graphs: use pinned Chart.js `4.4.3` CDN or crisp responsive SVG/Canvas charts with labeled axes, legends, and interactive tooltips.',
    '- Do NOT use `window.alert`, stubs, or `// TODO`. Return valid, syntactically clean JavaScript.',
    '',
    'DRAFT TO REPAIR:',
    trimmedDraft,
  ].join('\n');
}

function measureRetentionRatio(baseline: Set<string>, candidate: Set<string>): number {
  if (baseline.size === 0) return 1;
  let kept = 0;
  for (const item of baseline) {
    if (candidate.has(item)) kept++;
  }
  return kept / baseline.size;
}

/**
 * Select the best syntactically valid output between the original draft and a 1-shot repair attempt.
 * Never replaces a syntactically valid draft with a broken, truncated, or feature-stripped repair.
 */
export function pickBestWidgetOutput(
  original: string,
  repaired: string
): {
  output: string;
  replaced: boolean;
  originalResult: WidgetQualityResult;
  repairedResult: WidgetQualityResult;
} {
  const originalResult = evaluateWidgetQuality(original);
  const rawRepaired = String(repaired || '').trim();
  if (!rawRepaired) {
    return {
      output: original,
      replaced: false,
      originalResult,
      repairedResult: {
        applicable: false,
        ok: false,
        defects: [],
        summary: 'Empty repair output.',
      },
    };
  }

  let cleanRepaired = rawRepaired;
  const searchReplaceBlocks = parseSearchReplaceBlocks(rawRepaired);
  if (searchReplaceBlocks.length > 0) {
    const patchResult = applyValidatedSearchReplaceBlocks(original, searchReplaceBlocks);
    if (!patchResult.ok) {
      return {
        output: original,
        replaced: false,
        originalResult,
        repairedResult: {
          applicable: true,
          ok: false,
          defects: [],
          summary: patchResult.message || 'Search-and-Replace edit failed validation.',
        },
      };
    }
    cleanRepaired = patchResult.content;
  }

  const repairedResult = evaluateWidgetQuality(cleanRepaired);
  if (!repairedResult.applicable) {
    return { output: original, replaced: false, originalResult, repairedResult };
  }

  const origCritical = hasCriticalWidgetDefect(originalResult);
  const repCritical = hasCriticalWidgetDefect(repairedResult);

  // Never regress from syntactically valid to broken/truncated
  if (!origCritical && repCritical) {
    return { output: original, replaced: false, originalResult, repairedResult };
  }

  // Guard against degenerate/feature-stripped repairs when original had meaningful working handlers/IDs
  const origInv = collectHtmlCodeInventory(original);
  const repInv = collectHtmlCodeInventory(cleanRepaired);
  const idRetention = origInv.elementIds.size >= 3 ? measureRetentionRatio(origInv.elementIds, repInv.elementIds) : 1;
  const fnRetention = origInv.functionNames.size >= 4 ? measureRetentionRatio(origInv.functionNames, repInv.functionNames) : 1;
  const evRetention = origInv.eventTypes.size >= 2 ? measureRetentionRatio(origInv.eventTypes, repInv.eventTypes) : 1;

  if (!origCritical && (idRetention < 0.5 || fnRetention < 0.5 || evRetention < 0.5)) {
    return { output: original, replaced: false, originalResult, repairedResult };
  }
  if (!origCritical && original.length >= 4000 && cleanRepaired.length < original.length * 0.45) {
    return { output: original, replaced: false, originalResult, repairedResult };
  }

  // Strictly prefer fixing critical defects
  if (origCritical && !repCritical) {
    return { output: cleanRepaired, replaced: true, originalResult, repairedResult };
  }

  // Prefer fewer total defects when critical status matches
  if (repairedResult.defects.length < originalResult.defects.length) {
    return { output: cleanRepaired, replaced: true, originalResult, repairedResult };
  }

  return { output: original, replaced: false, originalResult, repairedResult };
}
