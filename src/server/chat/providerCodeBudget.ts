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

export interface UpstreamTimeouts {
  connectTimeoutMs: number;
  firstChunkTimeoutMs: number;
  timeoutMs: number;
}

const NVIDIA_HIGH_OUTPUT_MODEL_RE =
  /nemotron|deepseek|kimi|qwen|minimax|gpt-oss|glm|step-5|llama-3\.3-70b|llama-4/i;

const OPENROUTER_HIGH_OUTPUT_MODEL_RE =
  /deepseek|qwen|nemotron|kimi|glm|claude|gpt-5|gpt-4\.1|gemini|codestral|devstral|minimax|step-/i;

const CLOUDFLARE_HIGH_OUTPUT_MODEL_RE =
  /glm-4\.7|deepseek|qwen3|nemotron|kimi/i;

/**
 * Capability-only reasoning/thinking model detector (zero intent keywords).
 */
export function isLikelyReasoningModelId(
  provider: 'gemini' | 'nvidia' | 'openrouter' | 'cloudflare' | 'sarvam' | 'groq',
  modelId: string = ''
): boolean {
  const m = String(modelId || '').toLowerCase();
  if (!m) return false;
  switch (provider) {
    case 'gemini':
      return /gemini-4-|gemini-3|gemini-helium|thinking|-pro\b/i.test(m);
    case 'nvidia':
      return /nemotron|deepseek|qwen|kimi|gpt-oss|glm|thinking|reason/i.test(m);
    case 'openrouter':
      return /deepseek|qwen|nemotron|kimi|gpt-oss|glm|\bo1\b|\bo3\b|\bo4\b|thinking|reason|\br1\b/i.test(m);
    case 'cloudflare':
      return /deepseek|qwen3|nemotron|kimi|glm-4\.7|qwq|reason/i.test(m);
    case 'groq':
      return /gpt-oss|qwen3|deepseek|qwq|reason/i.test(m);
    case 'sarvam':
      return /sarvam-m|think|reason/i.test(m);
  }
}

/**
 * Centralized upstream timeout ceilings shared identically across all 6 providers.
 * - connectTimeoutMs: 200s standard / 240s large code or deep-thinking
 * - firstChunkTimeoutMs: 240s non-reasoning / 360s reasoning or thinking models
 * - timeoutMs: 300s standard (420s if reasoning model needs >300s first chunk) / 980s large code or deep-thinking
 */
export function resolveUpstreamTimeouts(params: {
  isLargeCodeTask: boolean;
  isDeepThinkingMode?: boolean;
  isReasoningModel?: boolean;
}): UpstreamTimeouts {
  const {
    isLargeCodeTask,
    isDeepThinkingMode = false,
    isReasoningModel = false,
  } = params;
  const isHeavyTask = Boolean(isLargeCodeTask || isDeepThinkingMode);
  const connectTimeoutMs = isHeavyTask ? 240_000 : 200_000;
  const firstChunkTimeoutMs = isReasoningModel ? 360_000 : 240_000;
  const timeoutMs = isHeavyTask
    ? 980_000
    : isReasoningModel
      ? 420_000
      : 300_000;
  return {
    connectTimeoutMs,
    firstChunkTimeoutMs,
    timeoutMs,
  };
}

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
 * Pure flag-driven reasoning-effort selector giving reasoning models full 'high'
 * planning headroom on large code/game/app builds and HIGH/XHIGH deep thinking
 * while keeping casual chat / non-coding image turns fast at 'low'.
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
  if (isLargeCodeTask || (isDeepThinkingMode && (level === 'HIGH' || level === 'XHIGH'))) {
    return 'high';
  }
  if (isDeepThinkingMode) {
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
- ZERO STUBS OR SHORTCUTS: Strictly forbid \`// TODO\`, \`/* rest of code */\`, \`...\`, skipped functions, dead/unused control handlers, or skeleton demos. Implement every control, mechanic, handler, and state transition in full — never emit filler comments or bloated padding.
- CLEAN INTERNAL MODULE ARCHITECTURE: Organize the script cleanly into clearly labeled logical modules inside the single self-contained HTML file: \`CONFIG\` (constants, palettes, physics tuning, level tables), \`AUDIO\` (Web Audio API synth engine), \`INPUT\` (unified keyboard, pointer, tap, continuous touch-hold/swipe), \`WORLD/ENTITIES\` (state, procedural scenery, entity factories, pickups/power-ups), \`PHYSICS\` (fixed/clamped dt integration, fair hitbox collisions, boundary clamping, wave/level progression), \`RENDERER\` (layered canvas/UI draw pipeline), \`UI/HUD\` (overlays, settings drawer, accessible controls, achievements/stats summary), and \`LOOP\` (boot, resize, frame driver, reset, pause/resume).
- COHESIVE DESIGN TOKEN SYSTEM & ACCESSIBILITY: Define semantic CSS custom properties (\`:root\` tokens for surface elevation layers, foreground ink, borders, primary/accent, semantic states, radii, and type scale) with dark/light surface elevation harmony, smooth micro-interactions (hover/active/press transitions), crisp WCAG-friendly contrast, visible \`:focus-visible\` rings, and semantic ARIA labels/roles on interactive controls.
- EXPLICIT STATE MACHINE & SETTINGS: Implement an explicit state machine (\`boot\` -> \`menu/start\` -> \`playing/active\` -> \`paused\` -> \`gameover/summary\`) with guarded transitions, a clean Settings drawer (sound mute toggle, difficulty or theme selector), and a stats/achievements summary on completion or Game Over. Persist high score, preferences, and unlocked progress in \`localStorage\` wrapped in \`try/catch\`.
- LAYERED PROCEDURAL VISUAL ENGINE (ZERO FLAT FILLRECT-ONLY SPRITES): For Canvas games/apps, render crafted vector silhouettes using \`roundRect\`, \`quadraticCurveTo\`, \`bezierCurveTo\`, \`arc\`, or \`ellipse\`; layer multi-stop gradients (\`createLinearGradient\` / \`createRadialGradient\`), parallax backgrounds, weather or atmospheric depth (fog, mist, stars, rain, dust motes), dynamic lighting/headlights/taillights with glow cones, ground contact shadows, floating score popups, particle bursts on impact/score/boost, subtle screen shake, and brief hit-stop juice. Never ship flat rectangle-only cars, ships, characters, or obstacles.
- SINGLE SHARED DPR & LOGICAL COORDINATE SYSTEM: Define one shared \`const DPR = Math.min(window.devicePixelRatio || 1, 2);\` and shared \`logicalW\` / \`logicalH\` state reused identically across \`resize()\`, \`spawn()\`, \`update()\`, and \`draw()\`. Never divide a DPR-capped canvas buffer (\`canvas.width\`, \`canvas.height\`) by raw \`window.devicePixelRatio\`.
- CLAMPED DELTA-TIME SIMULATION: Drive every \`requestAnimationFrame\` loop with strict clamped delta time (\`const dt = Math.min((now - lastTime) / 1000, 0.05);\`, handling first frame cleanly). Never use frame-count decrements like \`spawnTimer--\` or frame-rate-dependent speeds/physics.
- DEDICATED WEB AUDIO API SYNTHESIZER MODULE: Build a self-contained \`AudioContext\` synthesizer module (ambient bed/engine hum/effect cues such as click, collect, hit, level-up, game-over) unlocked cleanly on first user gesture, controlled by a working Mute toggle, using zero external audio URLs, and performing clean oscillator/gain/node stop & teardown on Pause, Reset, and Game Over.
- MULTI-INPUT CONTROLLER & FAIR PROGRESSION: On \`reset()\` and \`start()\`, spawn the player centered in the active stage/lane immediately (never at \`x: 0, y: 0\`). Wire responsive keyboard, tap, pointer, continuous touch-hold, and swipe controls with zero dead handlers, forgiving fair collision hitboxes, escalating difficulty levels, varied pickups/power-ups, combo/streak feedback, and instant Restart.
- RESPONSIVE MOBILE-FIRST HUD (~360px): Use Flexbox/CSS Grid with zero horizontal overflow so compact, non-overlapping HUD badges, settings triggers, and touch buttons fit comfortably on ~360px mobile viewports as well as desktop.
- ROBUST INITIALIZATION & ERROR HANDLING: Initialize all code inside \`document.addEventListener('DOMContentLoaded', () => { ... });\`, use null-safe DOM queries, wrap \`localStorage\` access in \`try/catch\`, and report errors/feedback inline (never \`window.alert\`).
- PLAYABLE GAME STANDARDS (when building a game): Include Start screen, Live Playing screen with real-time HUD (score, high score, level, lives/health as relevant), Pause/Resume toggle, Settings drawer, Game Over / Summary screen with stats/achievements and instant Restart, responsive mobile touch + keyboard controls, and accurate collision/boundary logic.`;
