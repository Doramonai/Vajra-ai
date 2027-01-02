/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Static Quality Validator for AI-Generated Web Apps & 2D/3D Games (Section 4).
 * Enforces:
 * - Entry point existence & non-empty files
 * - Valid package.json JSON
 * - Balanced braces / brackets / parentheses (ignoring strings & comments)
 * - Unclosed HTML <script> / <style> tags
 * - Relative import resolution
 * - Zero truncated output / TODO / placeholder stubs
 * - Game polish contract (requestAnimationFrame, restart/reset handler, cleanup logic)
 * - Strict max 2 auto-repair pass cap
 */

export const MAX_AUTO_REPAIR_PASSES = 2;

export type QualityIssueSeverity = 'error' | 'warning';

export type ValidationLayer = 'static' | 'runtime';

export interface GameQualityIssue {
  code:
    | 'EMPTY_PROJECT'
    | 'MISSING_ENTRY'
    | 'EMPTY_FILE'
    | 'INVALID_JSON'
    | 'UNBALANCED_BRACES'
    | 'UNBALANCED_PARENS'
    | 'UNBALANCED_BRACKETS'
    | 'UNCLOSED_TAG'
    | 'MISSING_IMPORT'
    | 'TRUNCATED_STUB'
    | 'MISSING_GAME_LOOP'
    | 'MISSING_CONTROLS'
    | 'MISSING_RESIZE_HANDLER'
    | 'MISSING_DELTA_TIME'
    | 'MISSING_HUD_OR_SCORE'
    | 'MISSING_RESTART_HANDLER'
    | 'MISSING_CLEANUP';
  severity: QualityIssueSeverity;
  layer?: ValidationLayer;
  file: string;
  line?: number;
  message: string;
}

export interface RuntimeVerificationStatus {
  executed: boolean;
  layer: 'runtime';
  checks: Array<{ name: string; status: 'passed' | 'failed' | 'not_run'; detail?: string }>;
}

export interface GameQualityValidationResult {
  valid: boolean;
  isGame: boolean;
  validationLayer: 'static';
  runtimeVerification: RuntimeVerificationStatus;
  errors: GameQualityIssue[];
  warnings: GameQualityIssue[];
  entryPoint: string | null;
  summary: string;
}

export function createStaticOnlyRuntimeStatus(): RuntimeVerificationStatus {
  return {
    executed: false,
    layer: 'runtime',
    checks: [
      { name: 'browser_canvas_boot', status: 'not_run', detail: 'Requires live browser/DOM runtime' },
      { name: 'input_dispatch_and_hud_update', status: 'not_run', detail: 'Requires live browser/DOM runtime' },
    ],
  };
}

export interface ValidatableFile {
  path: string;
  language?: string;
  content: string;
}

export function shouldContinueAutoRepair(
  currentPass: number,
  maxPasses: number = MAX_AUTO_REPAIR_PASSES
): boolean {
  const safeMax = Math.min(Math.max(1, maxPasses), MAX_AUTO_REPAIR_PASSES);
  return currentPass < safeMax;
}

function lineAt(text: string, idx: number): number {
  let line = 1;
  for (let i = 0; i < idx && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function stripStringsAndComments(code: string): string {
  let out = '';
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code.charAt(i);
    const next = code.charAt(i + 1);
    if (ch === '/' && next === '/') {
      while (i < n && code.charAt(i) !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(code.charAt(i) === '*' && code.charAt(i + 1) === '/')) {
        if (code.charAt(i) === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i++;
      while (i < n) {
        const cur = code.charAt(i);
        if (cur === '\\') {
          i += 2;
          continue;
        }
        if (cur === '\n') out += '\n';
        if (cur === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function checkDelimiters(code: string, file: string, errors: GameQualityIssue[]): void {
  const cleaned = stripStringsAndComments(code);
  let braces = 0;
  let parens = 0;
  let brackets = 0;
  let braceLine = 1;
  let parenLine = 1;
  let bracketLine = 1;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned.charAt(i);
    if (ch === '{') {
      if (braces === 0) braceLine = lineAt(cleaned, i);
      braces++;
    } else if (ch === '}') {
      braces--;
      if (braces < 0) {
        errors.push({
          code: 'UNBALANCED_BRACES',
          severity: 'error',
          file,
          line: lineAt(cleaned, i),
          message: 'Unexpected closing "}" without matching "{".',
        });
        braces = 0;
      }
    } else if (ch === '(') {
      if (parens === 0) parenLine = lineAt(cleaned, i);
      parens++;
    } else if (ch === ')') {
      parens--;
      if (parens < 0) {
        errors.push({
          code: 'UNBALANCED_PARENS',
          severity: 'error',
          file,
          line: lineAt(cleaned, i),
          message: 'Unexpected closing ")" without matching "(".',
        });
        parens = 0;
      }
    } else if (ch === '[') {
      if (brackets === 0) bracketLine = lineAt(cleaned, i);
      brackets++;
    } else if (ch === ']') {
      brackets--;
      if (brackets < 0) {
        errors.push({
          code: 'UNBALANCED_BRACKETS',
          severity: 'error',
          file,
          line: lineAt(cleaned, i),
          message: 'Unexpected closing "]" without matching "[".',
        });
        brackets = 0;
      }
    }
  }

  if (braces > 0) {
    errors.push({
      code: 'UNBALANCED_BRACES',
      severity: 'error',
      file,
      line: braceLine,
      message: `Unbalanced braces: ${braces} unclosed "{" detected.`,
    });
  }
  if (parens > 0) {
    errors.push({
      code: 'UNBALANCED_PARENS',
      severity: 'error',
      file,
      line: parenLine,
      message: `Unbalanced parentheses: ${parens} unclosed "(" detected.`,
    });
  }
  if (brackets > 0) {
    errors.push({
      code: 'UNBALANCED_BRACKETS',
      severity: 'error',
      file,
      line: bracketLine,
      message: `Unbalanced brackets: ${brackets} unclosed "[" detected.`,
    });
  }
}

const TRUNCATED_STUB_PATTERN =
  /\/\/\s*(?:TODO|FIXME|PLACEHOLDER|\.\.\.\s*rest\s+of\s+code|\.\.\.\s*rest\s+of\s+the\s+code|implement\s+here|add\s+remaining)|\/\*\s*(?:TODO|FIXME|\.\.\.)\s*\*\//i;

const ENTRY_PRIORITY_REGEX = [
  /^index\.html$/i,
  /^src\/app\.(?:tsx|jsx|js)$/i,
  /^app\.(?:tsx|jsx|js)$/i,
  /^src\/main\.(?:tsx|jsx|ts|js)$/i,
  /^index\.(?:tsx|jsx|ts|js)$/i,
];

export function validateGameOrAppProject(
  files: ValidatableFile[],
  options: { target?: string; isGame?: boolean; strictImports?: boolean } = {}
): GameQualityValidationResult {
  const list = Array.isArray(files) ? files.filter((f) => f && typeof f.path === 'string' && f.path.trim()) : [];
  const errors: GameQualityIssue[] = [];
  const warnings: GameQualityIssue[] = [];
  const target = String(options.target || '').toLowerCase();
  const isGame =
    Boolean(options.isGame) ||
    target.includes('game') ||
    list.some((f) => /<canvas\b|requestAnimationFrame|THREE\.Scene/i.test(f.content || ''));

  if (list.length === 0) {
    errors.push({
      code: 'EMPTY_PROJECT',
      severity: 'error',
      file: 'project',
      message: 'No project files were provided.',
    });
    return {
      valid: false,
      isGame,
      validationLayer: 'static',
      runtimeVerification: createStaticOnlyRuntimeStatus(),
      errors,
      warnings,
      entryPoint: null,
      summary: '1 error: empty project',
    };
  }

  const normalizedMap = new Set(list.map((f) => f.path.replace(/^\.?\//, '').toLowerCase()));
  let entryPoint: string | null = null;
  for (const re of ENTRY_PRIORITY_REGEX) {
    const found = list.find((f) => re.test(f.path.replace(/^\.?\//, '')));
    if (found) {
      entryPoint = found.path.replace(/^\.?\//, '');
      break;
    }
  }
  if (!entryPoint) {
    errors.push({
      code: 'MISSING_ENTRY',
      severity: 'error',
      file: 'project',
      message: 'Missing entry point (expected index.html, src/App.tsx, App.tsx, or index.js).',
    });
  }

  let combinedCode = '';

  for (const f of list) {
    const p = f.path.replace(/^\.?\//, '');
    const lower = p.toLowerCase();
    const content = typeof f.content === 'string' ? f.content : '';
    combinedCode += `\n${content}`;

    if (!content.trim()) {
      errors.push({
        code: 'EMPTY_FILE',
        severity: 'error',
        file: p,
        message: 'File is empty.',
      });
      continue;
    }

    if (lower.endsWith('.json')) {
      try {
        const parsed = JSON.parse(content);
        if (lower.endsWith('package.json') && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))) {
          errors.push({
            code: 'INVALID_JSON',
            severity: 'error',
            file: p,
            line: 1,
            message: 'package.json must be a JSON object.',
          });
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push({
          code: 'INVALID_JSON',
          severity: 'error',
          file: p,
          message: `Invalid JSON: ${msg.slice(0, 140)}`,
        });
      }
      continue;
    }

    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      const openScripts = (content.match(/<script\b/gi) || []).length;
      const closeScripts = (content.match(/<\/script>/gi) || []).length;
      if (openScripts > closeScripts) {
        errors.push({
          code: 'UNCLOSED_TAG',
          severity: 'error',
          file: p,
          line: lineAt(content, content.toLowerCase().lastIndexOf('<script')),
          message: `Unclosed <script> tag (${openScripts} opened, ${closeScripts} closed).`,
        });
      }
      const openStyles = (content.match(/<style\b/gi) || []).length;
      const closeStyles = (content.match(/<\/style>/gi) || []).length;
      if (openStyles > closeStyles) {
        errors.push({
          code: 'UNCLOSED_TAG',
          severity: 'error',
          file: p,
          line: lineAt(content, content.toLowerCase().lastIndexOf('<style')),
          message: `Unclosed <style> tag (${openStyles} opened, ${closeStyles} closed).`,
        });
      }
      const scriptBlockRegex = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
      let sm: RegExpExecArray | null;
      while ((sm = scriptBlockRegex.exec(content)) !== null) {
        if (sm[1]?.trim()) {
          checkDelimiters(sm[1], p, errors);
        }
      }
    }

    if (/\.(?:js|jsx|ts|tsx|mjs)$/i.test(lower)) {
      checkDelimiters(content, p, errors);

      const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
      const lines = content.split('\n');
      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const lineText = lines.at(lineIdx) ?? '';
        const importPos = lineText.search(/\bimport\b/);
        if (importPos === -1) continue;
        const afterImport = lineText.slice(importPos);
        const quoteMatch = /['"](\.[^'"\r\n]+)['"]/.exec(afterImport);
        if (!quoteMatch || !quoteMatch[1]) continue;
        const spec = quoteMatch[1];
        const parts = (dir ? `${dir}/${spec}` : spec).split('/');
        const stack: string[] = [];
        for (const seg of parts) {
          if (!seg || seg === '.') continue;
          if (seg === '..') stack.pop();
          else stack.push(seg);
        }
        const resolvedBase = stack.join('/').toLowerCase();
        const candidates = [
          resolvedBase,
          `${resolvedBase}.ts`,
          `${resolvedBase}.tsx`,
          `${resolvedBase}.js`,
          `${resolvedBase}.jsx`,
          `${resolvedBase}.css`,
          `${resolvedBase}/index.ts`,
          `${resolvedBase}/index.tsx`,
          `${resolvedBase}/index.js`,
        ];
        if (!candidates.some((c) => normalizedMap.has(c))) {
          const issue: GameQualityIssue = {
            code: 'MISSING_IMPORT',
            severity: options.strictImports ? 'error' : 'warning',
            file: p,
            line: lineIdx + 1,
            message: `Relative import "${spec}" does not match any generated file.`,
          };
          if (options.strictImports) errors.push(issue);
          else warnings.push(issue);
        }
      }
    }

    const stubMatch = content.match(TRUNCATED_STUB_PATTERN);
    if (stubMatch && stubMatch.index !== undefined) {
      errors.push({
        code: 'TRUNCATED_STUB',
        severity: 'error',
        file: p,
        line: lineAt(content, stubMatch.index),
        message: `Truncated/placeholder stub detected: "${stubMatch[0].trim()}".`,
      });
    }
  }

  if (isGame) {
    if (!/\brequestAnimationFrame\b/.test(combinedCode)) {
      warnings.push({
        code: 'MISSING_GAME_LOOP',
        severity: 'warning',
        layer: 'static',
        file: entryPoint || 'project',
        message: 'Game project does not call requestAnimationFrame for its main loop.',
      });
    } else if (!/\b(?:dt|deltaTime|clock\.getDelta|lastTime)\b/i.test(combinedCode)) {
      warnings.push({
        code: 'MISSING_DELTA_TIME',
        severity: 'warning',
        layer: 'static',
        file: entryPoint || 'project',
        message: 'Animation loop does not reference delta-time simulation timing.',
      });
    }
    if (!/(?:keydown|keyup|pointerdown|touchstart|mousedown|onkeydown|onpointerdown|OrbitControls)/i.test(combinedCode)) {
      warnings.push({
        code: 'MISSING_CONTROLS',
        severity: 'warning',
        layer: 'static',
        file: entryPoint || 'project',
        message: 'Game/interactive canvas is missing keyboard or pointer/touch input wiring.',
      });
    }
    if (!/(?:resize|ResizeObserver)/i.test(combinedCode)) {
      warnings.push({
        code: 'MISSING_RESIZE_HANDLER',
        severity: 'warning',
        layer: 'static',
        file: entryPoint || 'project',
        message: 'Canvas/WebGL project is missing a responsive resize handler.',
      });
    }
    if (!/\b(?:score|Score|hud|HUD|lives|health)\b/.test(combinedCode)) {
      warnings.push({
        code: 'MISSING_HUD_OR_SCORE',
        severity: 'warning',
        layer: 'static',
        file: entryPoint || 'project',
        message: 'Game project is missing an explicit HUD/score display element or variable.',
      });
    }
    if (!/\b(?:restart|resetGame|handleRestart|startGame|playAgain|reset)\b/i.test(combinedCode)) {
      warnings.push({
        code: 'MISSING_RESTART_HANDLER',
        severity: 'warning',
        layer: 'static',
        file: entryPoint || 'project',
        message: 'Game project is missing an explicit restart/reset handler.',
      });
    }
    if (!/\b(?:cancelAnimationFrame|removeEventListener|dispose\s*\(|clearInterval)\b/.test(combinedCode)) {
      warnings.push({
        code: 'MISSING_CLEANUP',
        severity: 'warning',
        layer: 'static',
        file: entryPoint || 'project',
        message: 'Game project is missing explicit cleanup (cancelAnimationFrame/removeEventListener/dispose).',
      });
    }
  }

  const valid = errors.length === 0;
  return {
    valid,
    isGame,
    validationLayer: 'static',
    runtimeVerification: createStaticOnlyRuntimeStatus(),
    errors,
    warnings,
    entryPoint,
    summary: valid
      ? warnings.length > 0
        ? `Static checks valid with ${warnings.length} warning(s) (runtime checks not run)`
        : 'All static quality checks passed'
      : `${errors.length} error(s), ${warnings.length} warning(s)`,
  };
}
