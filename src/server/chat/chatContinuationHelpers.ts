/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure /api/chat helpers extracted from server.ts:
 * - Groq coding max-token cap
 * - Structural code/HTML artifact completeness analyzer (tag stack + brace lexer)
 * - Auto code/prose continuation detection, tail-anchor prompt building, overlap stripping & merging
 * - Token-limit step-down calculation
 * - OpenRouter reasoning payload & non-recoverable error classification
 */

export function getGroqCodingMaxTokensCap(
  modelId: string,
  isLargeCodeTask: boolean,
  hasImageVision: boolean = false
): number {
  const m = String(modelId || '').toLowerCase();
  if (hasImageVision && m === 'qwen/qwen3.8-27b') {
    return isLargeCodeTask ? 4096 : 2048;
  }
  if (!isLargeCodeTask) {
    return 3500;
  }
  const isSmallerGroqModel =
    /(?:^|\/)(?:llama-3\.1-8b|llama-3\.2-|llama3-8b|gemma|mixtral-8x7b)/i.test(m) ||
    /\b(?:8b|9b|instant)\b/i.test(m);
  return isSmallerGroqModel ? 8192 : 16384;
}

export type PrematureTruncationReason =
  | 'finish_reason_length'
  | 'unclosed_code_or_markup'
  | 'mid_line_code_cut'
  | 'incomplete_json_or_css'
  | 'missing_game_init'
  | 'short_incomplete_output'
  | 'none';

export interface PrematureTruncationCheck {
  truncated: boolean;
  reason: PrematureTruncationReason;
  isSingleShotProse: boolean;
}

export interface CodeArtifactCompletenessReport {
  complete: boolean;
  unclosedFence: boolean;
  midTagCutoff: boolean;
  missingClosingTags: string[];
  braceBalance: number;
  parenBalance: number;
  bracketBalance: number;
  incompleteCss: boolean;
  incompleteJson: boolean;
  missingRuntimeEntry: boolean;
  lineCount: number;
  tailAnchor: string;
}

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const TRACKED_HTML_CONTAINER_TAGS = new Set([
  'html', 'head', 'body', 'script', 'style', 'svg', 'canvas', 'table', 'form',
]);

function hasCodeOrMarkupStructure(text: string): boolean {
  return /<!doctype\s+html|<html[\s>]|<script[\s>]|<style[\s>]|<body[\s>]|<svg[\s>]|```/i.test(text);
}

/**
 * Character-by-character JS/TS/CSS/JSON delimiter scanner that skips strings,
 * template literals, single-line comments, and multi-line comments.
 */
function scanCodeDelimiterBalance(code: string): { braces: number; parens: number; brackets: number } {
  let braces = 0;
  let parens = 0;
  let brackets = 0;
  let i = 0;
  const len = code.length;
  let state: 'code' | 'single' | 'double' | 'template' | 'line_comment' | 'block_comment' = 'code';

  while (i < len) {
    const ch = code.charAt(i);
    const next = i + 1 < len ? code.charAt(i + 1) : '';

    if (state === 'line_comment') {
      if (ch === '\n' || ch === '\r') state = 'code';
      i++;
      continue;
    }
    if (state === 'block_comment') {
      if (ch === '*' && next === '/') {
        state = 'code';
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (state === 'single') {
      if (ch === '\\') { i += 2; continue; }
      if (ch === "'") state = 'code';
      i++;
      continue;
    }
    if (state === 'double') {
      if (ch === '\\') { i += 2; continue; }
      if (ch === '"') state = 'code';
      i++;
      continue;
    }
    if (state === 'template') {
      if (ch === '\\') { i += 2; continue; }
      if (ch === '`') {
        state = 'code';
        i++;
        continue;
      }
      // Track `${ ... }` expressions lightly without getting stuck on inner quotes
      if (ch === '$' && next === '{') {
        braces++;
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    // state === 'code'
    if (ch === '/' && next === '/') {
      state = 'line_comment';
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      state = 'block_comment';
      i += 2;
      continue;
    }
    if (ch === "'") { state = 'single'; i++; continue; }
    if (ch === '"') { state = 'double'; i++; continue; }
    if (ch === '`') { state = 'template'; i++; continue; }
    if (ch === '{') braces++;
    else if (ch === '}') braces = Math.max(0, braces - 1);
    else if (ch === '(') parens++;
    else if (ch === ')') parens = Math.max(0, parens - 1);
    else if (ch === '[') brackets++;
    else if (ch === ']') brackets = Math.max(0, brackets - 1);
    i++;
  }

  return { braces, parens, brackets };
}

/**
 * Pure structural analyzer for HTML/XML/JS/TS/JSX/CSS code artifacts.
 * Respects HTML comments, raw <script>/<style> bodies, void elements, self-closing tags,
 * string literals, and code comments (zero keyword lists or stop-word lists).
 */
export function analyzeCodeArtifactCompleteness(text: string): CodeArtifactCompletenessReport {
  const source = String(text || '');
  const trimmed = source.trimEnd();
  const lines = trimmed ? trimmed.split(/\r?\n/) : [];
  const tailAnchor = lines.slice(-30).join('\n').slice(-1000);

  if (!trimmed) {
    return {
      complete: true,
      unclosedFence: false,
      midTagCutoff: false,
      missingClosingTags: [],
      braceBalance: 0,
      parenBalance: 0,
      bracketBalance: 0,
      incompleteCss: false,
      incompleteJson: false,
      missingRuntimeEntry: false,
      lineCount: 0,
      tailAnchor: '',
    };
  }

  const fenceMatches = trimmed.match(/(?:^|\n)[ \t]*```/g);
  const unclosedFence = Boolean(fenceMatches && fenceMatches.length % 2 === 1);

  let midTagCutoff = false;
  let braceBalance = 0;
  let parenBalance = 0;
  let bracketBalance = 0;
  const tagStack: string[] = [];

  // Extract the primary markup/code region when HTML or script/style tags exist
  const hasHtmlMarkup = /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<script[\s>]|<style[\s>]|<svg[\s>]|<canvas[\s>]/i.test(trimmed);
  if (hasHtmlMarkup) {
    let i = 0;
    const len = trimmed.length;
    let rawModeTag: 'script' | 'style' | null = null;
    let rawStartIdx = 0;

    while (i < len) {
      if (rawModeTag) {
        const closeRe = rawModeTag === 'script' ? /<\/script\s*>/ig : /<\/style\s*>/ig;
        closeRe.lastIndex = i;
        const closeMatch = closeRe.exec(trimmed);
        if (!closeMatch) {
          // Unclosed <script> or <style> extending to end of truncated output
          const bodySlice = trimmed.slice(rawStartIdx);
          const delims = scanCodeDelimiterBalance(bodySlice);
          braceBalance += delims.braces;
          parenBalance += delims.parens;
          bracketBalance += delims.brackets;
          break;
        }
        const bodySlice = trimmed.slice(rawStartIdx, closeMatch.index);
        const delims = scanCodeDelimiterBalance(bodySlice);
        braceBalance += delims.braces;
        parenBalance += delims.parens;
        bracketBalance += delims.brackets;
        // Pop matching open tag
        const popIdx = tagStack.lastIndexOf(rawModeTag);
        if (popIdx !== -1) tagStack.splice(popIdx, 1);
        rawModeTag = null;
        i = closeMatch.index + closeMatch[0].length;
        continue;
      }

      const lt = trimmed.indexOf('<', i);
      if (lt === -1) break;

      // Skip HTML comment
      if (trimmed.startsWith('<!--', lt)) {
        const commentEnd = trimmed.indexOf('-->', lt + 4);
        if (commentEnd === -1) {
          midTagCutoff = true;
          break;
        }
        i = commentEnd + 3;
        continue;
      }

      // Skip doctype
      if (trimmed.slice(lt, lt + 9).toLowerCase() === '<!doctype') {
        const gt = trimmed.indexOf('>', lt + 9);
        if (gt === -1) {
          midTagCutoff = true;
          break;
        }
        i = gt + 1;
        continue;
      }

      // Find closing '>' respecting quoted attribute values
      let j = lt + 1;
      let attrQuote: '"' | "'" | null = null;
      let foundGt = -1;
      while (j < len) {
        const c = trimmed.charAt(j);
        if (attrQuote) {
          if (c === attrQuote) attrQuote = null;
        } else if (c === '"' || c === "'") {
          attrQuote = c;
        } else if (c === '>') {
          foundGt = j;
          break;
        }
        j++;
      }

      if (foundGt === -1) {
        // Check if this truly looks like an HTML tag start (not `a < b` comparison)
        const nextAfterLt = trimmed.charAt(lt + 1);
        if (/[a-zA-Z/!]/.test(nextAfterLt)) {
          midTagCutoff = true;
        }
        break;
      }

      const tagContent = trimmed.slice(lt + 1, foundGt).trim();
      if (tagContent.startsWith('/')) {
        const closeNameMatch = /^\/\s*([a-zA-Z][a-zA-Z0-9-]*)/.exec(tagContent);
        if (closeNameMatch) {
          const closeName = closeNameMatch[1].toLowerCase();
          if (TRACKED_HTML_CONTAINER_TAGS.has(closeName)) {
            const popIdx = tagStack.lastIndexOf(closeName);
            if (popIdx !== -1) tagStack.splice(popIdx, 1);
          }
        }
      } else {
        const openNameMatch = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(tagContent);
        if (openNameMatch) {
          const openName = openNameMatch[1].toLowerCase();
          const isSelfClosing = tagContent.endsWith('/') || VOID_HTML_TAGS.has(openName);
          if (!isSelfClosing && TRACKED_HTML_CONTAINER_TAGS.has(openName)) {
            tagStack.push(openName);
            if (openName === 'script' || openName === 'style') {
              rawModeTag = openName;
              rawStartIdx = foundGt + 1;
            }
          }
        }
      }

      i = foundGt + 1;
    }
  } else if (/```(?:js|javascript|ts|typescript|tsx|jsx|css|json|java|c|cpp|go|rust|kotlin|php|swift)\b/i.test(trimmed)) {
    // Check delimiter balance on fenced non-HTML code blocks
    const blockRe = /```(?:js|javascript|ts|typescript|tsx|jsx|css|json|java|c|cpp|go|rust|kotlin|php|swift)[a-zA-Z0-9:_-]*[ \t]*\r?\n([\s\S]*?)(?:\r?\n```[ \t]*(?=\r?\n|$)|$)/gi;
    let m: RegExpExecArray | null;
    while ((m = blockRe.exec(trimmed)) !== null) {
      const delims = scanCodeDelimiterBalance(m[1] || '');
      braceBalance += delims.braces;
      parenBalance += delims.parens;
      bracketBalance += delims.brackets;
    }
  }

  // Check incomplete CSS rules inside <style> blocks or fenced CSS
  let incompleteCss = false;
  const styleBlockRe = /<style\b[^>]*>([\s\S]*?)(?:<\/style\s*>|$)/gi;
  let styleMatch: RegExpExecArray | null;
  while ((styleMatch = styleBlockRe.exec(trimmed)) !== null) {
    const cssBody = (styleMatch[1] || '').trim();
    if (!cssBody) continue;
    const cssDelims = scanCodeDelimiterBalance(cssBody);
    if (cssDelims.braces > 0 || cssDelims.parens > 0) {
      incompleteCss = true;
      break;
    }
    const lastCssLine = cssBody.split(/\r?\n/).pop()?.trim() || '';
    if (lastCssLine && !lastCssLine.endsWith('}') && !lastCssLine.endsWith('*/') && /:\s*[^};]*$/.test(lastCssLine)) {
      incompleteCss = true;
      break;
    }
  }

  // Check fenced JSON blocks for syntax/truncation
  let incompleteJson = false;
  const jsonFenceRe = /```json[ \t]*\r?\n([\s\S]*?)(?:\r?\n```[ \t]*(?=\r?\n|$)|$)/gi;
  let jsonMatch: RegExpExecArray | null;
  while ((jsonMatch = jsonFenceRe.exec(trimmed)) !== null) {
    const jsonCandidate = (jsonMatch[1] || '').trim();
    if (!jsonCandidate) continue;
    try {
      JSON.parse(jsonCandidate);
    } catch {
      incompleteJson = true;
      break;
    }
  }

  // Check whether an HTML5 interactive canvas game defines a loop/init handler without any runtime entry/listener kick-off
  let missingRuntimeEntry = false;
  if (hasHtmlMarkup && /<canvas\b/i.test(trimmed)) {
    const scriptBlockRe = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script\s*>/gi;
    const closedScripts: string[] = [];
    let scriptM: RegExpExecArray | null;
    while ((scriptM = scriptBlockRe.exec(trimmed)) !== null) {
      if (scriptM[1]) closedScripts.push(scriptM[1]);
    }
    const combinedClosedJs = closedScripts.join('\n');
    const declMatches = combinedClosedJs.match(/\bfunction\s+(?:init|initGame|startGame|loop|animate|gameLoop)\s*\(/g) || [];
    const callMatches = combinedClosedJs.match(/\b(?:init|initGame|startGame|loop|animate|gameLoop)\s*\(/g) || [];
    if (
      combinedClosedJs.length > 120 &&
      declMatches.length > 0 &&
      callMatches.length <= declMatches.length &&
      !/requestAnimationFrame\s*\(|DOMContentLoaded|addEventListener\s*\(|window\.onload/.test(
        combinedClosedJs
      )
    ) {
      missingRuntimeEntry = true;
    }
  }

  const missingClosingTags = [...tagStack].reverse().map((tag) => `</${tag}>`);
  const complete =
    !unclosedFence &&
    !midTagCutoff &&
    missingClosingTags.length === 0 &&
    braceBalance === 0 &&
    parenBalance === 0 &&
    bracketBalance === 0 &&
    !incompleteCss &&
    !incompleteJson &&
    !missingRuntimeEntry;

  return {
    complete,
    unclosedFence,
    midTagCutoff,
    missingClosingTags,
    braceBalance,
    parenBalance,
    bracketBalance,
    incompleteCss,
    incompleteJson,
    missingRuntimeEntry,
    lineCount: lines.length,
    tailAnchor,
  };
}

function endsWithNaturalBoundary(trimmed: string): boolean {
  // Natural sentence/block terminators across Latin, Devanagari, CJK, and structured closures
  if (/[.!?।॥…:;)\]}>"'`।。！？；：）］｝」』]$/u.test(trimmed)) return true;
  if (/<\/[a-z][a-z0-9-]*\s*>$/i.test(trimmed)) return true;
  return false;
}

function hasUnbalancedInlineStructure(trimmed: string): boolean {
  const openParens = (trimmed.match(/\(/g) || []).length;
  const closeParens = (trimmed.match(/\)/g) || []).length;
  if (openParens > closeParens) return true;
  const openBrackets = (trimmed.match(/\[/g) || []).length;
  const closeBrackets = (trimmed.match(/\]/g) || []).length;
  if (openBrackets > closeBrackets) return true;
  const openBraces = (trimmed.match(/\{/g) || []).length;
  const closeBraces = (trimmed.match(/\}/g) || []).length;
  if (openBraces > closeBraces) return true;
  const boldMarkers = (trimmed.match(/\*\*/g) || []).length;
  if (boldMarkers % 2 === 1) return true;
  const inlineTicks = (trimmed.replace(/```/g, '').match(/`/g) || []).length;
  if (inlineTicks % 2 === 1) return true;
  return false;
}

/**
 * Pure structural detector for truncated or prematurely stopped chat model output.
 * Uses finish_reason, HTML tag stack, code delimiter balance, length/token count,
 * and sentence boundaries (zero keyword lists, zero stop-word lists, zero regex word-matching).
 */
export function detectPrematureTruncation(
  text: string,
  finishReason?: string | null,
  options?: { userPromptLength?: number; reasoningChars?: number }
): PrematureTruncationCheck {
  const trimmed = String(text || '').trimEnd();
  if (!trimmed) {
    return { truncated: false, reason: 'none', isSingleShotProse: false };
  }

  const reason = String(finishReason || '').trim().toLowerCase();
  const hasCode = hasCodeOrMarkupStructure(trimmed);

  // 1. Explicit token-limit cutoff from provider
  if (reason === 'length' || reason === 'max_tokens' || reason === 'max_output_tokens') {
    return { truncated: true, reason: 'finish_reason_length', isSingleShotProse: !hasCode };
  }

  // 2. Structural code/HTML artifact completeness check (tag stack, mid-tag cut, braces, fences, CSS/JSON, runtime init)
  if (hasCode) {
    const report = analyzeCodeArtifactCompleteness(trimmed);
    if (report.unclosedFence || report.midTagCutoff || report.missingClosingTags.length > 0) {
      return { truncated: true, reason: 'unclosed_code_or_markup', isSingleShotProse: false };
    }
    if (report.incompleteCss || report.incompleteJson) {
      return { truncated: true, reason: 'incomplete_json_or_css', isSingleShotProse: false };
    }
    if (report.braceBalance > 0 || report.parenBalance > 0 || report.bracketBalance > 0) {
      return { truncated: true, reason: 'mid_line_code_cut', isSingleShotProse: false };
    }
    if (report.missingRuntimeEntry) {
      return { truncated: true, reason: 'missing_game_init', isSingleShotProse: false };
    }
  }

  // 3. Mid-line / dangling-operator cut inside longer code responses
  if (
    trimmed.length >= 500 &&
    /```(?:js|javascript|ts|typescript|tsx|jsx|html|css|python|widget|json|sql|bash|sh|c|cpp|go|rust|java|kotlin|php|swift)/i.test(
      trimmed
    )
  ) {
    const lastLine = trimmed.split(/\r?\n/).pop()?.trim() || '';
    if (/(?:[=:,(\[.]|=>|\{|\+|\-|\*|\/|&&|\|\||\?)\s*$/.test(lastLine)) {
      return { truncated: true, reason: 'mid_line_code_cut', isSingleShotProse: false };
    }
  }

  // 4. Abnormally short / mid-thought early stop (e.g. ~2 words) after a real prompt
  const userPromptLen = options?.userPromptLength ?? 0;
  const reasoningChars = options?.reasoningChars ?? 0;
  const tokens = trimmed.trim().split(/\s+/).filter(Boolean);
  const wordCount = tokens.length;
  const isNaturalStop = reason === 'stop' || reason === 'end_turn';
  const endsCleanly = endsWithNaturalBoundary(trimmed.trim());
  const endsWithDanglingPunct = /[,;:\-=+/\\({[—–]$/.test(trimmed.trim());
  const unbalancedInline = hasUnbalancedInlineStructure(trimmed.trim());

  if (trimmed.length <= 80 && wordCount <= 8) {
    if (!isNaturalStop && userPromptLen >= 8 && !endsCleanly) {
      return { truncated: true, reason: 'short_incomplete_output', isSingleShotProse: !hasCode };
    }
    if (endsWithDanglingPunct || unbalancedInline) {
      return { truncated: true, reason: 'short_incomplete_output', isSingleShotProse: !hasCode };
    }
    if (reasoningChars > 0 && userPromptLen >= 12 && wordCount <= 5 && trimmed.length <= 45 && !endsCleanly) {
      return { truncated: true, reason: 'short_incomplete_output', isSingleShotProse: !hasCode };
    }
  }

  return { truncated: false, reason: 'none', isSingleShotProse: false };
}

export function needsAutoCodeContinuation(
  text: string,
  finishReason?: string | null,
  options?: { userPromptLength?: number; reasoningChars?: number }
): boolean {
  return detectPrematureTruncation(text, finishReason, options).truncated;
}

export function needsPrematureStopRecovery(
  text: string,
  finishReason?: string | null,
  options?: { userPromptLength?: number; reasoningChars?: number }
): boolean {
  return detectPrematureTruncation(text, finishReason, options).truncated;
}

export function buildCodeContinuationPrompt(accumulatedText: string): string {
  const report = analyzeCodeArtifactCompleteness(accumulatedText);
  const tailSnippet = report.tailAnchor || String(accumulatedText || '').slice(-1000);
  const closureHints: string[] = [];
  if (report.midTagCutoff) {
    closureHints.push('Finish the truncated HTML tag/attribute currently open at the end.');
  }
  if (report.missingClosingTags.length > 0) {
    closureHints.push(`Unclosed tags that MUST be closed in order: ${report.missingClosingTags.join(', ')}`);
  }
  if (report.braceBalance > 0) {
    closureHints.push(`Unclosed curly braces "{": ${report.braceBalance} remaining.`);
  }
  if (report.parenBalance > 0) {
    closureHints.push(`Unclosed parentheses "(": ${report.parenBalance} remaining.`);
  }
  if (report.unclosedFence) {
    closureHints.push('Close the open markdown code fence (```) at the very end.');
  }
  const hintsBlock = closureHints.length > 0 ? `\nMISSING CLOSURES:\n- ${closureHints.join('\n- ')}\n` : '';

  return (
    `Your previous response stopped early at line ${report.lineCount} before completing the code/HTML artifact. ` +
    `Continue STRICTLY from the exact character where you stopped.\n` +
    hintsBlock +
    `RULES:\n` +
    `- Do NOT restart from line 1, do NOT output <!DOCTYPE html> or <html> again, and do NOT repeat already-written lines.\n` +
    `- Do NOT emit opening \`\`\` fences or meta-commentary.\n` +
    `- STRICTLY FORBIDDEN: placeholder stubs ("// TODO", "/* rest of code */", "...", or truncated functions).\n` +
    `- Output ONLY the remaining continuation with complete closing tags and balanced braces.\n` +
    `Last ending characters of your output:\n` +
    `---END_ANCHOR---\n${tailSnippet}\n---CONTINUE_HERE---`
  );
}

export function buildTextContinuationPrompt(accumulatedText: string): string {
  const tailSnippet = String(accumulatedText || '').slice(-400);
  return (
    `Your previous answer stopped abruptly before finishing. ` +
    `Continue seamlessly from the exact character where you left off to give a complete answer.\n` +
    `RULES:\n` +
    `- Do NOT repeat words, phrases, or sentences already written.\n` +
    `- Do NOT add meta-commentary like "Continuing from where we left off".\n` +
    `- Match the language and tone of your previous partial answer.\n` +
    `- Output ONLY the remaining continuation.\n` +
    `Last characters already sent:\n` +
    `---END_ANCHOR---\n${tailSnippet}\n---CONTINUE_HERE---`
  );
}

export function buildContinuationPrompt(accumulatedText: string): string {
  return hasCodeOrMarkupStructure(String(accumulatedText || ''))
    ? buildCodeContinuationPrompt(accumulatedText)
    : buildTextContinuationPrompt(accumulatedText);
}

const TOKEN_LIMIT_ERROR_RE =
  /max_tokens|max.?completion|context.?length|token.?limit|exceeds?\s+(?:model|context)?\s*(?:limit|window)|too\s+many\s+tokens/i;

export function getNextSteppedDownMaxTokens(currentMaxTokens: number, errText: string): number | null {
  if (!TOKEN_LIMIT_ERROR_RE.test(errText || '')) return null;
  if (currentMaxTokens > 16384) return 16384;
  if (currentMaxTokens > 8192) return 8192;
  return null;
}

const OPENROUTER_EFFORT_FREE_MODELS = /(?:^|\/)(?:glm|nemotron-3-ultra|free$|openrouter\/free)/i;

export function isOpenRouterReasoningFreeModel(modelId: string): boolean {
  return /nemotron|glm|gemma-4|flint|lfm|liquid|reasoning|openrouter\/free/i.test(modelId || '');
}

export function buildOpenRouterReasoningPayload(
  modelId: string,
  withReasoning: boolean,
  mandatoryOnlyExclude: boolean = false,
  preferredEffort: 'low' | 'medium' | 'high' = 'low'
): Record<string, boolean | string> {
  if (mandatoryOnlyExclude) {
    return { effort: preferredEffort };
  }
  if (!withReasoning) {
    return { effort: 'low' };
  }
  if (OPENROUTER_EFFORT_FREE_MODELS.test(modelId || '')) {
    return { effort: preferredEffort };
  }
  return { enabled: true };
}

export function isOpenRouterNonRecoverableError(status: number, errText: string = ''): boolean {
  if (status === 401 || status === 403 || status === 404 || status === 410 || status === 429 || status >= 500) {
    return true;
  }
  const lower = String(errText || '').toLowerCase();
  return (
    lower.includes('no endpoints found') ||
    lower.includes('not a valid model') ||
    lower.includes('model_not_found') ||
    lower.includes('degraded function') ||
    lower.includes('cannot be invoked') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('insufficient credits')
  );
}

/**
 * Structural guard: checks if continuation text repeats any leading paragraph from accumulatedText.
 * Strips verbatim duplicated opening paragraph(s) (e.g., repeated apology/preamble).
 */
export function stripDuplicateLeadingParagraphs(accumulatedText: string, continuationChunk: string): string {
  if (!accumulatedText || !continuationChunk) return continuationChunk;
  const accParas = accumulatedText
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 10);
  if (accParas.length === 0) return continuationChunk;

  let clean = continuationChunk;
  while (clean.trim().length > 0) {
    const contParas = clean.split(/\r?\n\s*\r?\n/);
    if (contParas.length <= 1) {
      if (accParas.slice(0, 2).some((p) => p === contParas[0].trim())) {
        return '';
      }
      break;
    }
    const firstContPara = contParas[0].trim();
    const matchesLeadingAcc = accParas.slice(0, 2).some((p) => p === firstContPara);
    if (matchesLeadingAcc) {
      contParas.shift();
      clean = contParas.join('\n\n').trimStart();
    } else {
      break;
    }
  }
  return clean;
}

/**
 * Structural guard: deduplicates verbatim duplicate consecutive leading paragraphs in merged text.
 */
export function deduplicateVerbatimLeadingParagraphs(text: string): string {
  if (!text) return '';
  const paras = text.split(/\r?\n\s*\r?\n/);
  if (paras.length >= 2 && paras[0].trim().length >= 10 && paras[0].trim() === paras[1].trim()) {
    paras.shift();
    return paras.join('\n\n');
  }
  return text;
}

/**
 * Strips duplicate overlap when a model restarts slightly earlier or even restarts
 * from line 1 (`<!DOCTYPE html>` / `<html`) on a long truncated code artifact.
 */
export function stripLeadingContinuationOverlap(accumulatedText: string, continuationChunk: string): string {
  let clean = String(continuationChunk || '');
  if (!clean) return '';

  // Strip verbatim duplicated opening paragraph(s) (e.g. repeated apology preamble)
  clean = stripDuplicateLeadingParagraphs(accumulatedText, clean);
  if (!clean) return '';

  // Strip accidental conversational continuation preambles if present at start
  clean = clean.replace(
    /^\s*(?:Here is the (?:rest|continuation)[^\n]*:\s*\n+|Continuing from where we left off[^\n]*:\s*\n+)/i,
    ''
  );

  // If accumulatedText already has an unclosed ``` fence and continuation starts with a duplicate opener, strip it
  const fenceMatches = accumulatedText.match(/(?:^|\n)[ \t]*```/g);
  const hasOpenFence = Boolean(fenceMatches && fenceMatches.length % 2 === 1);
  if (hasOpenFence) {
    clean = clean.replace(/^\s*```[a-zA-Z0-9:_-]*[ \t]*\r?\n/, '');
  }

  // Guard against accidental restart from line 1 on HTML documents:
  // locate the longest trailing anchor inside the restarted continuation and keep ONLY the new suffix.
  const accHasDocStart = /<!doctype\s+html|<html[\s>]/i.test(accumulatedText);
  const contWithoutFence = clean.trimStart().startsWith('```')
    ? clean.trimStart().slice(clean.trimStart().indexOf('\n') + 1)
    : clean;
  const contRestartsDoc = /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(contWithoutFence);
  if (accHasDocStart && contRestartsDoc) {
    const accNorm = accumulatedText.replace(/\r\n/g, '\n').trimEnd();
    const contNorm = clean.replace(/\r\n/g, '\n');
    const anchorCandidates: string[] = [];
    for (const sliceLen of [400, 240, 140, 80, 40]) {
      if (accNorm.length >= sliceLen) {
        anchorCandidates.push(accNorm.slice(-sliceLen));
      }
    }
    const accLinesAll = accNorm.split('\n');
    for (const lineWin of [12, 6, 3, 2, 1]) {
      if (accLinesAll.length >= lineWin) {
        const joined = accLinesAll.slice(-lineWin).join('\n').trimEnd();
        if (joined.length >= 16) anchorCandidates.push(joined);
      }
    }
    for (const anchor of anchorCandidates) {
      const idx = contNorm.indexOf(anchor);
      if (idx !== -1) {
        const afterAnchor = contNorm.slice(idx + anchor.length);
        // Reject if the anchor matched at the start with no real continuation beyond it
        if (!afterAnchor.trim()) return '';
        return afterAnchor;
      }
    }
    // Restarted HTML document with no verifiable overlap anchor: do NOT duplicate the entire document
    return '';
  }

  // Deduplicate exact character suffix/prefix overlap (supports long ~532-line seams up to 2000 chars)
  const accTrimmedEnd = accumulatedText.trimEnd();
  const minOverlapLen = accTrimmedEnd.length <= 60 ? 3 : 8;
  const maxCharCheck = Math.min(2000, accumulatedText.length, clean.length);
  for (let len = maxCharCheck; len >= minOverlapLen; len--) {
    const tail = accumulatedText.slice(-len);
    if (clean.startsWith(tail)) {
      clean = clean.slice(len);
      break;
    }
  }

  // If continuation repeated a very short partial answer verbatim (ignoring leading whitespace)
  if (accTrimmedEnd.length >= 2 && accTrimmedEnd.length <= 60) {
    const cleanTrimStart = clean.trimStart();
    if (cleanTrimStart.startsWith(accTrimmedEnd)) {
      clean = cleanTrimStart.slice(accTrimmedEnd.length);
    }
  }

  // Deduplicate multi-line suffix/prefix overlap (1..40 trailing lines repeated at start of continuation)
  const accLines = accumulatedText.replace(/\s+$/g, '').split(/\r?\n/);
  const contLines = clean.split(/\r?\n/);
  const maxLineOverlap = Math.min(40, accLines.length, contLines.length);
  for (let overlap = maxLineOverlap; overlap >= 1; overlap--) {
    const tailSlice = accLines.slice(-overlap).map((l) => l.trimEnd()).join('\n');
    const headSlice = contLines.slice(0, overlap).map((l) => l.trimEnd()).join('\n');
    if (tailSlice.length >= 8 && tailSlice === headSlice) {
      clean = contLines.slice(overlap).join('\n');
      break;
    }
  }

  return clean;
}

export function mergeCodeContinuationText(accumulatedText: string, continuationChunk: string): string {
  const deduped = stripLeadingContinuationOverlap(accumulatedText, continuationChunk);
  if (!deduped) return accumulatedText;
  const needsNewline =
    accumulatedText.length > 0 &&
    !/[\r\n]$/.test(accumulatedText) &&
    !/^[\r\n]/.test(deduped) &&
    (/^[ \t]*<\/?(?:div|section|script|style|body|html|header|footer|main|nav|button|article|card|svg|canvas|!DOCTYPE|```)/i.test(
      deduped
    ) &&
      /[>};`]$/.test(accumulatedText.trimEnd()));
  if (needsNewline) return deduplicateVerbatimLeadingParagraphs(`${accumulatedText}\n${deduped}`);
  const needsSpaceAfterPunct =
    accumulatedText.length > 0 &&
    /[,;:]$/.test(accumulatedText) &&
    /^[\p{L}\p{N}]/u.test(deduped);
  const merged = needsSpaceAfterPunct ? `${accumulatedText} ${deduped}` : `${accumulatedText}${deduped}`;
  return deduplicateVerbatimLeadingParagraphs(merged);
}

function summarizeShortFallbackReason(rawReason?: string | null, preferredLang?: string): string {
  const lowerLang = typeof preferredLang === 'string' ? preferredLang.toLowerCase() : '';
  const isHindi = lowerLang === 'hi' || (lowerLang.startsWith('hi-') && lowerLang !== 'hi-latn');
  const clean = String(rawReason || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) {
    return isHindi ? 'ऑटो-फ़ॉलबैक' : 'auto-fallback';
  }
  const statusMatch = /\b(429|500|502|503|504|408|400|401|403)\b/.exec(clean);
  if (statusMatch) {
    const code = statusMatch[1];
    if (code === '429') return isHindi ? 'HTTP 429 कोटा/रेट लिमिट' : 'HTTP 429 rate limit';
    if (code === '503') return isHindi ? 'HTTP 503 अस्थायी रूप से अनुपलब्ध' : 'HTTP 503 unavailable';
    if (code === '504' || code === '408') return isHindi ? `HTTP ${code} टाइमआउट` : `HTTP ${code} timeout`;
    return `HTTP ${code}`;
  }
  if (/timeout|timed out/i.test(clean)) {
    return isHindi ? 'टाइमआउट' : 'timeout';
  }
  if (/rate.?limit|quota|exhausted|cooldown/i.test(clean)) {
    return isHindi ? 'कोटा/रेट लिमिट' : 'rate limit';
  }
  if (/overload|unavailable|capacity|high demand/i.test(clean)) {
    return isHindi ? 'अधिक लोड / अनुपलब्ध' : 'overloaded';
  }
  if (/empty|zero visible/i.test(clean)) {
    return isHindi ? 'खाली आउटपुट' : 'empty response';
  }
  if (/governor/i.test(clean)) {
    return isHindi ? 'रेट गार्ड कूलडाउन' : 'rate guard cooldown';
  }
  return clean.length > 72 ? `${clean.slice(0, 69)}...` : clean;
}

/**
 * Formats a concise human-readable Activity transition subtitle: `from → to (reason)`.
 * Never exposes internal continuation markers or raw multiline payloads.
 */
export function formatAutoFallbackTransitionDetail(
  fromLabel: string,
  toLabel: string,
  rawReason?: string | null,
  preferredLang?: string
): string {
  const fromClean = String(fromLabel || '').replace(/[\r\n]+/g, ' ').trim() || 'Primary model';
  const toClean = String(toLabel || '').replace(/[\r\n]+/g, ' ').trim() || 'Fallback model';
  const reason = summarizeShortFallbackReason(rawReason, preferredLang);
  return `${fromClean} → ${toClean} (${reason})`;
}

/**
 * Returns true when a streaming coding/HTML response already emitted substantial code
 * (>= 400 chars) and then hit a recoverable mid-stream upstream 503 / drop / timeout
 * before closing tags, so the server preserves partial code and attempts automatic
 * hidden continuation hops from the tail anchor.
 */
export function shouldAttemptMidStreamRecovery(
  partialText: string,
  err?: unknown,
  httpStatus?: number
): boolean {
  const trimmed = String(partialText || '').trim();
  if (trimmed.length < 400) return false;
  if (!hasCodeOrMarkupStructure(trimmed)) return false;
  const trunc = detectPrematureTruncation(trimmed, null);
  if (!trunc.truncated) return false;

  if (httpStatus === 401 || httpStatus === 403) return false;
  const errMsg =
    err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : String(err || '');
  if (/client disconnect|request cancelled|user abort|invalid api key|unauthorized|forbidden/i.test(errMsg)) {
    return false;
  }
  if (httpStatus === 503 || httpStatus === 502 || httpStatus === 504 || httpStatus === 429 || httpStatus === 408) {
    return true;
  }
  if (/503|502|504|429|overload|unavailable|timeout|timed out|reset|econnreset|socket|terminated|interrupted|stream|network|fetch failed|premature|aborted|high demand/i.test(errMsg)) {
    return true;
  }
  return !httpStatus || httpStatus >= 500;
}

export const HYBRID_EDIT_LINE_THRESHOLD = 400;

export type EditingStrategy = 'full_rewrite' | 'search_replace';

export interface SearchReplaceBlock {
  search: string;
  replace: string;
}

export interface SearchReplaceApplyResult {
  ok: boolean;
  applied: number;
  content: string;
  rollbackSnapshot: string;
  errorCode?:
    | 'NO_PATCH_BLOCKS'
    | 'INVALID_SEARCH_BLOCK'
    | 'SEARCH_BLOCK_NOT_FOUND'
    | 'AMBIGUOUS_SEARCH_BLOCK';
  failedBlockIndex?: number;
  matchCount?: number;
  message?: string;
}

export function countCodeLines(source: string): number {
  const raw = String(source || '');
  if (!raw) return 0;
  return raw.split(/\r?\n/).length;
}

/**
 * Replit/Cursor/Aider-style size-aware editing policy:
 * - Files/artifacts < 400 lines: prefer full-file rewrite for clean atomic consistency.
 * - Files/artifacts >= 400 lines: prefer targeted Search-and-Replace blocks to avoid
 *   costly full rewrites or mid-file truncations.
 */
export function selectEditingStrategy(source: string): EditingStrategy {
  return countCodeLines(source) < HYBRID_EDIT_LINE_THRESHOLD ? 'full_rewrite' : 'search_replace';
}

export function countExactOccurrences(haystack: string, needle: string): number {
  if (!needle || !haystack) return 0;
  let count = 0;
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, pos);
    if (found === -1) break;
    count++;
    pos = found + Math.max(1, needle.length);
  }
  return count;
}

/**
 * Parses `<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE` patch blocks without
 * backtracking regexes.
 */
export function parseSearchReplaceBlocks(rawOutput: string): SearchReplaceBlock[] {
  const normalized = String(rawOutput || '').replace(/\r\n/g, '\n');
  if (!normalized.includes('<<<<<<< SEARCH')) return [];

  const lines = normalized.split('\n');
  const blocks: SearchReplaceBlock[] = [];
  let mode: 'idle' | 'search' | 'replace' = 'idle';
  let searchLines: string[] = [];
  let replaceLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '<<<<<<< SEARCH') {
      mode = 'search';
      searchLines = [];
      replaceLines = [];
      continue;
    }
    if (mode === 'search' && trimmed === '=======') {
      mode = 'replace';
      continue;
    }
    if (mode === 'replace' && trimmed === '>>>>>>> REPLACE') {
      blocks.push({
        search: searchLines.join('\n'),
        replace: replaceLines.join('\n'),
      });
      mode = 'idle';
      searchLines = [];
      replaceLines = [];
      continue;
    }
    if (mode === 'search') {
      searchLines.push(line);
    } else if (mode === 'replace') {
      replaceLines.push(line);
    }
  }

  return blocks;
}

/**
 * Atomically validates and applies Search-and-Replace blocks.
 * HARD FAIL RULE: Every block must match strictly 1 unique occurrence; 0 matches or
 * >1 ambiguous matches fail cleanly with `applied: 0` and return the unmutated
 * `rollbackSnapshot` without ever claiming partial success.
 */
export function applyValidatedSearchReplaceBlocks(
  source: string,
  blocks: ReadonlyArray<SearchReplaceBlock>
): SearchReplaceApplyResult {
  const rollbackSnapshot = String(source || '');
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return {
      ok: false,
      applied: 0,
      content: rollbackSnapshot,
      rollbackSnapshot,
      errorCode: 'NO_PATCH_BLOCKS',
      message: 'No Search-and-Replace blocks were provided.',
    };
  }

  const useCrlf = rollbackSnapshot.includes('\r\n');
  let working = rollbackSnapshot.replace(/\r\n/g, '\n');

  for (const [idx, block] of blocks.entries()) {
    const searchNeedle = String(block?.search ?? '').replace(/\r\n/g, '\n');
    const replaceText = String(block?.replace ?? '').replace(/\r\n/g, '\n');

    if (!searchNeedle.trim()) {
      return {
        ok: false,
        applied: 0,
        content: rollbackSnapshot,
        rollbackSnapshot,
        errorCode: 'INVALID_SEARCH_BLOCK',
        failedBlockIndex: idx,
        message: `Search-and-Replace block #${idx + 1} has an empty SEARCH section.`,
      };
    }

    const matchCount = countExactOccurrences(working, searchNeedle);
    if (matchCount === 0) {
      return {
        ok: false,
        applied: 0,
        content: rollbackSnapshot,
        rollbackSnapshot,
        errorCode: 'SEARCH_BLOCK_NOT_FOUND',
        failedBlockIndex: idx,
        matchCount: 0,
        message: `Search-and-Replace block #${idx + 1} matched 0 occurrences; edit rejected to prevent corruption.`,
      };
    }

    if (matchCount > 1) {
      return {
        ok: false,
        applied: 0,
        content: rollbackSnapshot,
        rollbackSnapshot,
        errorCode: 'AMBIGUOUS_SEARCH_BLOCK',
        failedBlockIndex: idx,
        matchCount,
        message: `Search-and-Replace block #${idx + 1} matched ${matchCount} occurrences (>1 unambiguous match required).`,
      };
    }

    const matchAt = working.indexOf(searchNeedle);
    working =
      working.slice(0, matchAt) +
      replaceText +
      working.slice(matchAt + searchNeedle.length);
  }

  const finalContent = useCrlf ? working.replace(/\n/g, '\r\n') : working;
  return {
    ok: true,
    applied: blocks.length,
    content: finalContent,
    rollbackSnapshot,
  };
}


