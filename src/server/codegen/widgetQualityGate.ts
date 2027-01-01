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

export type WidgetQualityDefectCode =
  | 'TRUNCATED_HTML'
  | 'JS_SYNTAX_ERROR'
  | 'MISMATCHED_DPR_SCALING'
  | 'MISSING_DT_LOOP'
  | 'FLAT_FILLRECT_CANVAS';

export interface WidgetQualityDefect {
  code: WidgetQualityDefectCode;
  message: string;
  severity: 'critical' | 'quality';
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

/**
 * Build a concise, targeted single-shot repair prompt fixing ONLY detected structural defects.
 */
export function buildWidgetRepairPrompt(
  originalOutput: string,
  defects: WidgetQualityDefect[]
): string {
  const defectBullets = defects.map((d, i) => `${i + 1}. [${d.code}] ${d.message}`).join('\n');
  const maxDraftChars = 24_000;
  const trimmedDraft =
    originalOutput.length > maxDraftChars
      ? `${originalOutput.slice(0, maxDraftChars)}\n<!-- ...draft truncated for repair context... -->`
      : originalOutput;

  return [
    'Perform ONE focused structural repair on the single-file HTML5 app/game below.',
    'Fix ALL of these detected defects while preserving every working feature, control, and visual detail:',
    defectBullets,
    '',
    'Requirements:',
    '- Return the COMPLETE corrected single-file HTML document from `<!DOCTYPE html>` through `</body></html>` inside a single ```html code fence.',
    '- Use one shared `const DPR = Math.min(window.devicePixelRatio || 1, 2);` and shared `logicalW` / `logicalH` across `resize()`, `spawn()`, `update()`, and `draw()`.',
    '- Use clamped delta-time `const dt = Math.min((now - lastTime) / 1000, 0.05);` in `requestAnimationFrame` with zero `spawnTimer--` frame-count timers.',
    '- Use rich procedural Canvas shapes (`roundRect`, `quadraticCurveTo`, `bezierCurveTo`, `arc`, `ellipse`) with multi-stop gradients, shadows, highlights, and zero flat `fillRect`-only sprites.',
    '- Do NOT use `window.alert`, stubs, or `// TODO`. Return valid, syntactically clean JavaScript.',
    '',
    'DRAFT TO REPAIR:',
    trimmedDraft,
  ].join('\n');
}

/**
 * Select the best syntactically valid output between the original draft and a 1-shot repair attempt.
 * Never replaces a syntactically valid draft with a broken or truncated repair.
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
  const cleanRepaired = String(repaired || '').trim();
  if (!cleanRepaired) {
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
