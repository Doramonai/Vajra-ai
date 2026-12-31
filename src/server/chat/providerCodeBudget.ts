/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Flag-driven output token budgets, reasoning-effort headroom, and the
 * studio-grade code/game/app system directive shared across all 6 AI providers:
 * Gemini (incl. Flash-Lite), NVIDIA NIM, Groq, OpenRouter, Cloudflare Workers AI, and Sarvam.
 *
 * Rules:
 * - Zero keyword lists, zero stop-word lists, zero regex word-matching for intent/coding routing.
 * - Uses semantic task flags (`isLargeCodeTask`, `isCodingTask`, `isDeepThinkingMode`, `isCasualChat`)
 *   and model-capability identifiers only.
 */

export type ReasoningEffortLevel = 'low' | 'medium' | 'high';

export interface ProviderOutputBudget {
  maxTokens: number;
  retryMaxTokens: number;
}

const NVIDIA_HIGH_OUTPUT_MODEL_RE =
  /nemotron|deepseek|kimi|qwen|minimax|gpt-oss|glm|step-5|llama-3\.3-70b|llama-4/i;

const OPENROUTER_HIGH_OUTPUT_MODEL_RE =
  /deepseek|qwen|nemotron|kimi|glm|claude|gpt-5|gpt-4\.1|gemini|codestral|devstral|minimax|step-/i;

const CLOUDFLARE_HIGH_OUTPUT_MODEL_RE =
  /glm-4\.7|deepseek|qwen3|nemotron|kimi/i;

/**
 * Resolve model-appropriate maximum safe output tokens for substantial code/app/game builds
 * while preserving conservative retry ceilings for graceful HTTP 400/422 step-down.
 */
export function resolveHighOutputCodingBudget(
  provider: 'gemini' | 'nvidia' | 'openrouter' | 'cloudflare' | 'sarvam' | 'groq',
  modelId: string = ''
): ProviderOutputBudget {
  const m = String(modelId || '').toLowerCase();

  switch (provider) {
    case 'gemini': {
      const isFlashLite = m.includes('flash-lite');
      return {
        maxTokens: 65536,
        retryMaxTokens: isFlashLite ? 32768 : 65536,
      };
    }
    case 'nvidia': {
      if (NVIDIA_HIGH_OUTPUT_MODEL_RE.test(m)) {
        return { maxTokens: 32768, retryMaxTokens: 16384 };
      }
      return { maxTokens: 16384, retryMaxTokens: 8192 };
    }
    case 'openrouter': {
      if (OPENROUTER_HIGH_OUTPUT_MODEL_RE.test(m)) {
        return { maxTokens: 32768, retryMaxTokens: 16384 };
      }
      return { maxTokens: 16384, retryMaxTokens: 8192 };
    }
    case 'cloudflare': {
      if (CLOUDFLARE_HIGH_OUTPUT_MODEL_RE.test(m)) {
        return { maxTokens: 32768, retryMaxTokens: 16384 };
      }
      return { maxTokens: 16384, retryMaxTokens: 8192 };
    }
    case 'sarvam':
      return { maxTokens: 16384, retryMaxTokens: 8192 };
    case 'groq': {
      const isSmallGroq =
        /(?:^|\/)(?:llama-3\.1-8b|llama-3\.2-|llama3-8b|gemma|mixtral-8x7b)/i.test(m) ||
        /\b(?:8b|9b|instant)\b/i.test(m);
      return {
        maxTokens: isSmallGroq ? 8192 : 16384,
        retryMaxTokens: isSmallGroq ? 8192 : 16384,
      };
    }
  }
}

/**
 * Lean default output budgets for non-coding casual chat turns so latency and
 * token usage stay crisp while still preventing premature reasoning starvation.
 */
export function resolveLeanCasualMaxTokens(
  provider: 'gemini' | 'nvidia' | 'openrouter' | 'cloudflare' | 'sarvam' | 'groq',
  hasImage: boolean = false
): ProviderOutputBudget {
  if (provider === 'groq') {
    return hasImage
      ? { maxTokens: 2048, retryMaxTokens: 1536 }
      : { maxTokens: 3500, retryMaxTokens: 2048 };
  }
  return { maxTokens: 4096, retryMaxTokens: 2048 };
}

/**
 * Pure flag-driven reasoning-effort selector giving reasoning models planning headroom
 * on substantial code/app/game builds without wasting tokens on casual turns.
 */
export function resolveProviderReasoningEffort(params: {
  isLargeCodeTask: boolean;
  isDeepThinkingMode?: boolean;
  isCasualChat?: boolean;
  hasImage?: boolean;
  upperThinkingLevel?: string;
}): ReasoningEffortLevel {
  const {
    isLargeCodeTask,
    isDeepThinkingMode = false,
    isCasualChat = false,
    hasImage = false,
    upperThinkingLevel = '',
  } = params;

  if (isCasualChat || (hasImage && !isLargeCodeTask && !isDeepThinkingMode)) {
    return 'low';
  }
  const level = String(upperThinkingLevel || '').trim().toUpperCase();
  if (isDeepThinkingMode && (level === 'HIGH' || level === 'XHIGH')) {
    return 'high';
  }
  if (isDeepThinkingMode || isLargeCodeTask) {
    return 'medium';
  }
  return 'low';
}

/**
 * High-effort coding specification applied STRICTLY when generating complete
 * interactive apps, games, websites, or substantial code artifacts.
 * Never injected into casual or non-coding chat prompts.
 */
export const STUDIO_GRADE_APP_GAME_DIRECTIVE = `🏗️ [STUDIO-GRADE COMPLETE APP & GAME SPECIFICATION]:
- COMPLETE SINGLE-FILE DELIVERABLE: Ship ONE 100% finished, immediately runnable single-file HTML5 document (from \`<!DOCTYPE html>\` through complete closing \`</body></html>\`) with balanced tags, braces, and closing markdown fences.
- ZERO STUBS OR SHORTCUTS: Strictly forbid \`// TODO\`, \`/* rest of code */\`, \`...\`, skipped functions, or skeleton demos. Implement every control, mechanic, handler, and state transition in full.
- VISUAL CRAFT & RESPONSIVE LAYOUT: Build a cohesive, polished design system (CSS custom properties, crisp typography/contrast, depth/elevation, responsive Flexbox/CSS Grid for desktop and mobile with zero horizontal overflow) and purposeful smooth animations.
- AUDIO HOOKS (OPTIONAL / ZERO EXTERNAL ASSETS): When sound enhances an interactive app or game, synthesize clean Web Audio API (\`AudioContext\`) effects with a working Mute toggle and zero external audio URLs.
- ROBUST STATE & ERROR HANDLING: Initialize all code inside \`document.addEventListener('DOMContentLoaded', () => { ... });\`, use null-safe DOM queries, persist meaningful state in \`localStorage\` (wrapped in \`try/catch\`), and report errors/feedback inline (never \`window.alert\`).
- PLAYABLE GAME STANDARDS (when building a game): Include Start screen, Live Playing screen with real-time HUD (score, high score, level, lives/health as relevant), Pause/Resume toggle, Game Over screen with instant Restart, keyboard + responsive mobile touch controls, accurate collision/boundary logic, and clamped delta-time \`requestAnimationFrame\` loop.`;
