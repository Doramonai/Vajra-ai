/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pre-preview static validation pass for Development Studio / Sandpack projects.
 * Catches missing entry files, unclosed tags, unbalanced braces, invalid package.json,
 * missing local relative imports, and leftover TODO/stub placeholders with line numbers.
 */

export interface ProjectValidationIssue {
  severity: 'error' | 'warning';
  file: string;
  line?: number;
  message: string;
}

export interface ProjectValidationResult {
  valid: boolean;
  errors: ProjectValidationIssue[];
  warnings: ProjectValidationIssue[];
  summary: string;
}

function findLineNumber(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * Strips single-line/multi-line comments and string/template literals while preserving newlines
 * so brace balancing doesn't trigger false positives on strings or comments.
 */
function stripJsStringsAndComments(code: string): string {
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
        if (code.charAt(i) === '\\') {
          i += 2;
          continue;
        }
        if (code.charAt(i) === '\n') out += '\n';
        if (code.charAt(i) === quote) {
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

function checkBalancedBraces(content: string, filePath: string, issues: ProjectValidationIssue[]) {
  const cleaned = stripJsStringsAndComments(content);
  const stack: Array<{ ch: string; line: number }> = [];
  const getExpectedOpen = (ch: string): string | null =>
    ch === '}' ? '{' : ch === ']' ? '[' : ch === ')' ? '(' : null;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned.charAt(i);
    if (ch === '{' || ch === '[' || ch === '(') {
      stack.push({ ch, line: findLineNumber(cleaned, i) });
    } else {
      const expectedOpen = getExpectedOpen(ch);
      if (!expectedOpen) continue;
      const top = stack.at(-1);
      if (!top) {
        issues.push({
          severity: 'error',
          file: filePath,
          line: findLineNumber(cleaned, i),
          message: `Unexpected closing delimiter "${ch}" without matching opening "${expectedOpen}".`,
        });
        return;
      }
      if (top.ch !== expectedOpen) {
        issues.push({
          severity: 'error',
          file: filePath,
          line: findLineNumber(cleaned, i),
          message: `Mismatched delimiter "${ch}": expected closing "${top.ch === '{' ? '}' : top.ch === '[' ? ']' : ')'}" for "${top.ch}" opened on line ${top.line}.`,
        });
        return;
      }
      stack.pop();
    }
  }
  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    issues.push({
      severity: 'error',
      file: filePath,
      line: unclosed.line,
      message: `Unbalanced delimiters: ${stack.length} unclosed delimiter(s), starting with "${unclosed.ch}" on line ${unclosed.line}.`,
    });
  }
}

export function validateDevLabProject(
  files: Array<{ path: string; language?: string; content: string }>,
  previewHtml?: string
): ProjectValidationResult {
  const errors: ProjectValidationIssue[] = [];
  const warnings: ProjectValidationIssue[] = [];
  const list = Array.isArray(files) ? files.filter((f) => f && f.path) : [];

  if (list.length === 0 && !(previewHtml && previewHtml.trim())) {
    errors.push({
      severity: 'error',
      file: 'project',
      message: 'No project files or previewHtml were generated.',
    });
    return { valid: false, errors, warnings, summary: '1 error: empty project' };
  }

  const normalizedPaths = new Set(list.map((f) => f.path.replace(/^\.?\//, '').toLowerCase()));
  const hasEntryFile =
    Boolean(previewHtml && previewHtml.trim().length > 40) ||
    list.some((f) =>
      /(?:^|\/)(?:index\.html|app\.(?:tsx|jsx|js)|main\.(?:tsx|jsx|ts|js)|index\.(?:tsx|jsx|ts|js))$/i.test(
        f.path
      )
    );
  if (!hasEntryFile) {
    errors.push({
      severity: 'error',
      file: 'project',
      message: 'Missing entry file (expected index.html, src/App.tsx, or index.js).',
    });
  }

  for (const f of list) {
    const p = f.path.replace(/^\.?\//, '');
    const lower = p.toLowerCase();
    const content = typeof f.content === 'string' ? f.content : '';

    if (!content.trim()) {
      warnings.push({ severity: 'warning', file: p, message: 'File is empty.' });
      continue;
    }

    // 1. JSON / package.json validation
    if (lower.endsWith('.json')) {
      try {
        const parsed = JSON.parse(content);
        if (lower.endsWith('package.json') && parsed && typeof parsed !== 'object') {
          errors.push({ severity: 'error', file: p, line: 1, message: 'package.json must be a JSON object.' });
        }
      } catch (err: any) {
        errors.push({
          severity: 'error',
          file: p,
          message: `Invalid JSON: ${String(err?.message || err).slice(0, 140)}`,
        });
      }
      continue;
    }

    // 2. HTML tag balance checks
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      const openScripts = (content.match(/<script\b/gi) || []).length;
      const closeScripts = (content.match(/<\/script>/gi) || []).length;
      if (openScripts > closeScripts) {
        const lastIdx = content.toLowerCase().lastIndexOf('<script');
        errors.push({
          severity: 'error',
          file: p,
          line: findLineNumber(content, lastIdx),
          message: `Unclosed <script> tag (${openScripts} opened, ${closeScripts} closed).`,
        });
      }

      const openStyles = (content.match(/<style\b/gi) || []).length;
      const closeStyles = (content.match(/<\/style>/gi) || []).length;
      if (openStyles > closeStyles) {
        const lastIdx = content.toLowerCase().lastIndexOf('<style');
        errors.push({
          severity: 'error',
          file: p,
          line: findLineNumber(content, lastIdx),
          message: `Unclosed <style> tag (${openStyles} opened, ${closeStyles} closed).`,
        });
      }

      // Check inline <script> blocks for balanced braces
      const scriptBlockRegex = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
      let sm: RegExpExecArray | null;
      while ((sm = scriptBlockRegex.exec(content)) !== null) {
        const body = sm[1] || '';
        if (body.trim()) {
          checkBalancedBraces(body, p, errors);
        }
      }
    }

    // 3. JS / TS / JSX / TSX brace balance & local relative import checks
    if (/\.(?:js|jsx|ts|tsx|mjs)$/i.test(lower)) {
      checkBalancedBraces(content, p, errors);

      const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
      const relImportRegex = /\bfrom\s+['"](\.[^'"]+)['"]/g;
      const relBareImportRegex = /\bimport\s+['"](\.[^'"]+)['"]/g;
      const matches: Array<{ spec: string; index: number }> = [];
      let im: RegExpExecArray | null;
      while ((im = relImportRegex.exec(content)) !== null) {
        matches.push({ spec: im[1], index: im.index });
      }
      while ((im = relBareImportRegex.exec(content)) !== null) {
        matches.push({ spec: im[1], index: im.index });
      }
      for (const { spec, index } of matches) {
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
        if (!candidates.some((c) => normalizedPaths.has(c))) {
          warnings.push({
            severity: 'warning',
            file: p,
            line: findLineNumber(content, index),
            message: `Relative import "${spec}" not found in generated files.`,
          });
        }
      }
    }

    // 4. Placeholder / TODO stub warnings
    const todoMatch = content.match(/\/\/\s*(?:TODO|FIXME|PLACEHOLDER)\b/i);
    if (todoMatch && todoMatch.index !== undefined) {
      warnings.push({
        severity: 'warning',
        file: p,
        line: findLineNumber(content, todoMatch.index),
        message: `Leftover placeholder comment "${todoMatch[0].trim()}".`,
      });
    }
  }

  // Also check standalone previewHtml when not identical to index.html
  if (previewHtml && previewHtml.trim() && !list.some((f) => f.path.toLowerCase().endsWith('.html'))) {
    const openScripts = (previewHtml.match(/<script\b/gi) || []).length;
    const closeScripts = (previewHtml.match(/<\/script>/gi) || []).length;
    if (openScripts > closeScripts) {
      errors.push({
        severity: 'error',
        file: 'previewHtml',
        line: findLineNumber(previewHtml, previewHtml.toLowerCase().lastIndexOf('<script')),
        message: `Unclosed <script> tag in previewHtml (${openScripts} opened, ${closeScripts} closed).`,
      });
    }
  }

  const valid = errors.length === 0;
  const summary =
    errors.length > 0
      ? `${errors.length} error(s)${warnings.length ? `, ${warnings.length} warning(s)` : ''} found`
      : warnings.length > 0
      ? `Valid (${warnings.length} warning(s))`
      : 'All validation checks passed';

  return { valid, errors, warnings, summary };
}
