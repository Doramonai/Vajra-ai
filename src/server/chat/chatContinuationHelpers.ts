/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure /api/chat helpers extracted from server.ts:
 * - Groq coding max-token cap
 * - Auto code continuation detection, prompt building, overlap stripping & merging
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
    return isLargeCodeTask ? 4096 : 1536;
  }
  if (!isLargeCodeTask) {
    return 3500;
  }
  const isSmallerGroqModel =
    /(?:^|\/)(?:llama-3\.1-8b|llama-3\.2-|llama3-8b|gemma|mixtral-8x7b)/i.test(m) ||
    /\b(?:8b|9b|instant)\b/i.test(m);
  return isSmallerGroqModel ? 8192 : 16384;
}

export function needsAutoCodeContinuation(text: string, finishReason?: string | null): boolean {
  const trimmed = String(text || '').trimEnd();
  if (!trimmed) return false;
  const reason = String(finishReason || '').trim().toLowerCase();
  if (reason === 'length' || reason === 'max_tokens' || reason === 'max_output_tokens') {
    return true;
  }
  const fenceMatches = trimmed.match(/(?:^|\n)[ \t]*```/g);
  const hasUnclosedFence = Boolean(fenceMatches && fenceMatches.length % 2 === 1);
  if (hasUnclosedFence) return true;
  const startsHtml = /<!doctype\s+html|<html[\s>]/i.test(trimmed);
  const closesHtml = /<\/html\s*>/i.test(trimmed);
  if (startsHtml && !closesHtml) return true;
  const openScripts = (trimmed.match(/<script(?=[\s>])/gi) || []).length;
  const closeScripts = (trimmed.match(/<\/script\s*>/gi) || []).length;
  if (openScripts > closeScripts) return true;
  const openStyles = (trimmed.match(/<style(?=[\s>])/gi) || []).length;
  const closeStyles = (trimmed.match(/<\/style\s*>/gi) || []).length;
  if (openStyles > closeStyles) return true;
  if (/<body(?=[\s>])/i.test(trimmed) && !/<\/body\s*>/i.test(trimmed)) return true;
  // Detect mid-line / unbalanced-brace truncation inside code responses when stop fired early
  if (
    trimmed.length >= 500 &&
    /```(?:js|javascript|ts|typescript|tsx|jsx|html|css|python|widget|json|sql|bash|sh|c|cpp|go|rust|java|kotlin|php|swift)/i.test(
      trimmed
    )
  ) {
    const lastLine = trimmed.split(/\r?\n/).pop()?.trim() || '';
    if (/(?:[=:,(\[.]|=>|\{|\+|\-|\*|\/|&&|\|\||\?)\s*$/.test(lastLine)) return true;
  }
  return false;
}

export function buildCodeContinuationPrompt(accumulatedText: string): string {
  const tailSnippet = String(accumulatedText || '').slice(-600);
  return (
    `Your previous response stopped early before completing the code/HTML file. ` +
    `Continue seamlessly from the exact character where you stopped.\n` +
    `RULES:\n` +
    `- Do NOT repeat already-written lines, tags, explanations, or opening \`\`\` fences.\n` +
    `- STRICTLY FORBIDDEN: placeholder stubs ("// TODO", "/* rest of code */", "...", or truncated functions).\n` +
    `- Maintain mobile-responsive CSS, clean visual hierarchy, and error-free JavaScript.\n` +
    `- Output ONLY the remaining continuation with complete closing tags (</body></html> and closing \`\`\` if open).\n` +
    `Last ending characters of your output:\n` +
    `---END_ANCHOR---\n${tailSnippet}\n---CONTINUE_HERE---`
  );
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
  mandatoryOnlyExclude: boolean = false
): Record<string, boolean | string> {
  if (mandatoryOnlyExclude) {
    return { effort: 'low' };
  }
  if (!withReasoning) {
    return { effort: 'low' };
  }
  if (OPENROUTER_EFFORT_FREE_MODELS.test(modelId || '')) {
    return { effort: 'low' };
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

export function stripLeadingContinuationOverlap(accumulatedText: string, continuationChunk: string): string {
  let clean = String(continuationChunk || '');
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
  // Deduplicate exact character suffix/prefix overlap
  const maxCharCheck = Math.min(250, accumulatedText.length, clean.length);
  for (let len = maxCharCheck; len >= 8; len--) {
    const tail = accumulatedText.slice(-len);
    if (clean.startsWith(tail)) {
      clean = clean.slice(len);
      break;
    }
  }

  // Deduplicate exact line-suffix overlap (1..4 trailing lines repeated at start of continuation)
  const accLines = accumulatedText.replace(/\s+$/g, '').split(/\r?\n/);
  const contLines = clean.split(/\r?\n/);
  const maxCheck = Math.min(4, accLines.length, contLines.length);
  for (let overlap = maxCheck; overlap >= 1; overlap--) {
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
    (/^[ \t]*<\/?(?:div|section|script|style|body|html|header|footer|main|nav|button|article|card|!DOCTYPE|```)/i.test(
      deduped
    ) &&
      /[>};`]$/.test(accumulatedText.trimEnd()));
  return needsNewline ? `${accumulatedText}\n${deduped}` : `${accumulatedText}${deduped}`;
}
