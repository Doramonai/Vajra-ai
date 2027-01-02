/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular Development Labs & Code Simulator Router (v20)
 * Exposes authenticated, rate-limited endpoints:
 * - POST /api/devlab/build
 * - POST /api/agent/simulate-code
 */

import express from 'express';
import type { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { extractDevLabProjectFromOutput } from '../../lib/devlabParser.ts';
import type { CloudflareCredentials } from '../../lib/cloudflareGateway.ts';
import {
  validateGameOrAppProject,
  type GameQualityValidationResult,
  type ValidatableFile,
} from '../../lib/gameQualityValidator.ts';
import { sanitizeErrorMessage } from '../../lib/securityShield.ts';
import { governedFetch } from '../../lib/upstreamGovernor.ts';
import {
  applyValidatedSearchReplaceBlocks,
  countCodeLines,
  selectEditingStrategy,
  type SearchReplaceBlock,
} from '../chat/chatContinuationHelpers.ts';
import { buildStructuredRepairContext } from '../codegen/widgetQualityGate.ts';
import {
  acquireIdempotencyKey,
  completeIdempotencyKey,
  extractIdempotencyKey,
  failIdempotencyKey,
  heartbeatIdempotencyKey,
  releaseIdempotencyKey,
} from '../state/idempotency.ts';

export function evaluateDevLabBuildQuality(
  project: {
    files?: Array<{ path?: string; language?: string; content?: string }>;
    previewHtml?: string;
  },
  options: { target?: string; isGame?: boolean } = {}
): GameQualityValidationResult {
  const validatableFiles: ValidatableFile[] = [];
  const rawFiles = Array.isArray(project.files) ? project.files : [];
  for (const f of rawFiles) {
    if (f && typeof f.path === 'string' && typeof f.content === 'string') {
      validatableFiles.push({
        path: f.path,
        language: f.language,
        content: f.content,
      });
    }
  }
  const hasIndexHtml = validatableFiles.some((f) => /^index\.html?$/i.test(f.path.replace(/^\.?\//, '')));
  if (typeof project.previewHtml === 'string' && project.previewHtml.trim()) {
    validatableFiles.push({
      path: hasIndexHtml ? 'preview.html' : 'index.html',
      language: 'html',
      content: project.previewHtml,
    });
  }
  return validateGameOrAppProject(validatableFiles, {
    target: options.target,
    isGame: options.isGame,
    strictImports: false,
  });
}

export const devlabBuildSchema = z
  .object({
    prompt: z.string().min(1, 'Prompt is required to build a Dev Lab project.').max(100000),
    buildTarget: z.string().max(40).optional(),
    model: z.string().max(120).optional(),
    existingFiles: z
      .array(
        z
          .object({
            path: z.string().max(300).optional(),
            name: z.string().max(300).optional(),
            language: z.string().max(60).optional(),
            content: z.string().max(200_000).optional(),
          })
          .passthrough()
      )
      .max(40)
      .optional(),
    projectName: z.string().max(160).optional(),
    action: z.enum(['build', 'refine', 'fix']).optional(),
    errorLogs: z.string().max(20000).optional(),
  })
  .passthrough();

export const simulateCodeRequestSchema = z.object({
  code: z.string().trim().min(1).max(32000),
  language: z.string().trim().min(1).max(40).default('javascript'),
});

export interface DevLabScopedCredentials {
  customGeminiKey?: string;
  customGroqKey?: string;
  customNvidiaKey?: string;
  customCfAccountId?: string;
  customCfApiToken?: string;
}

export interface DevLabRouterDeps {
  burstRateLimitMiddleware: express.RequestHandler;
  expensiveAiRateLimitMiddleware: express.RequestHandler;
  requireAuthMiddleware: express.RequestHandler;
  resolveRequestScopedCredentialsAsync: (req: express.Request) => Promise<DevLabScopedCredentials>;
  resolveGeminiApiKey: (customKey?: string) => string;
  resolveGroqApiKey: (customKey?: string) => string;
  resolveNvidiaApiKey: (customKey?: string) => string;
  resolveCloudflareCredentials: (accountId?: string, apiToken?: string) => CloudflareCredentials;
  inspectPromptWithLlamaGuard: (
    prompt: string,
    clientGroqKey?: string,
    clientCfCreds?: CloudflareCredentials
  ) => Promise<{ isSafe: boolean; modelUsed?: string } | null>;
  callCloudflareChatModel: (
    model: string,
    messages: Array<{ role: string; content: unknown }>,
    creds: CloudflareCredentials,
    options?: {
      maxTokens?: number;
      temperature?: number;
      timeoutMs?: number;
      stream?: boolean;
      disableThinking?: boolean;
    }
  ) => Promise<Response>;
  extractCloudflareTextFromJson: (j: unknown) => string;
  getAiClient: (customKey?: string) => GoogleGenAI;
  buildGeminiThinkingConfig: (
    model: string,
    requestedLevel?: string,
    includeThoughts?: boolean,
    allowHigh?: boolean
  ) => Record<string, unknown> | undefined;
  extractJsonObjectSafe: (rawText: string) => Record<string, unknown> | null;
  stripThinkTags: (text: string) => string;
  RELAXED_SAFETY_SETTINGS: unknown;
  CASCADE_MODELS: string[];
  GROQ_CHAT_MODELS: string[];
  NVIDIA_CHAT_MODELS: readonly string[];
  CLOUDFLARE_CHAT_MODELS: readonly string[];
}

export function createDevLabRouter(deps: DevLabRouterDeps): express.Router {
  const router = express.Router();

  // Standalone Replit + Google AI Studio Style Development Lab Builder Endpoint
  router.post(
    '/devlab/build',
    deps.burstRateLimitMiddleware,
    deps.expensiveAiRateLimitMiddleware,
    deps.requireAuthMiddleware,
    async (req, res) => {
      const startTime = Date.now();
      const reqMeta = req as express.Request & {
        requestId?: string;
        id?: string;
        user?: { uid?: string };
        userId?: string;
      };
      const requestId = String(reqMeta.requestId || reqMeta.id || '');
      let idemStorageKey: string | undefined;
      let idemFingerprint: string | undefined;
      let idemOwnerId: string | undefined;
      let idemHeartbeat: ReturnType<typeof setInterval> | null = null;
      const stopIdemHeartbeat = () => {
        if (idemHeartbeat) {
          clearInterval(idemHeartbeat);
          idemHeartbeat = null;
        }
      };
      try {
        const parsed = devlabBuildSchema.safeParse(req.body && typeof req.body === 'object' ? req.body : {});
        if (!parsed.success) {
          return res.status(400).json({
            ok: false,
            requestId,
            error: 'Prompt is required to build a Dev Lab project.',
            details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          });
        }
        const {
          prompt,
          buildTarget = 'mobile_apk',
          model = 'auto',
          existingFiles = [],
          projectName,
          action = 'build',
          errorLogs = '',
        } = parsed.data;

        if (!prompt.trim()) {
          return res.status(400).json({
            ok: false,
            requestId,
            error: 'Prompt is required to build a Dev Lab project.',
            details: [{ path: 'prompt', message: 'Prompt cannot be empty.' }],
          });
        }

        const rawIdemKey = extractIdempotencyKey(req);
        if (rawIdemKey) {
          const userId = String(reqMeta.user?.uid || reqMeta.userId || 'anonymous');
          const idem = await acquireIdempotencyKey('devlab_build', userId, rawIdemKey, parsed.data);
          if (idem.action === 'conflict') {
            return res.status(409).json({
              ok: false,
              requestId,
              error: 'Idempotency-Key conflict: request payload mismatch.',
            });
          }
          if (idem.action === 'in_progress') {
            if (idem.retryAfterSeconds) {
              res.setHeader('Retry-After', String(idem.retryAfterSeconds));
            }
            return res.status(409).json({
              ok: false,
              duplicate: true,
              requestId,
              error: 'Duplicate Dev Lab build with this Idempotency-Key is already in progress.',
            });
          }
          if (idem.action === 'replay') {
            res.setHeader('x-idempotent-replay', 'true');
            return res.status(idem.httpStatus || 200).json(idem.body);
          }
          idemStorageKey = idem.storageKey;
          idemFingerprint = idem.fingerprint;
          idemOwnerId = idem.ownerId;
          // Extend lease periodically for long-running Gemini Helium multi-file builds
          idemHeartbeat = setInterval(() => {
            void heartbeatIdempotencyKey(idemStorageKey, idemOwnerId, 90);
          }, 30_000);
          if (typeof (idemHeartbeat as { unref?: () => void }).unref === 'function') {
            (idemHeartbeat as { unref: () => void }).unref();
          }
          const origJson = res.json.bind(res);
          res.json = ((payload: unknown) => {
            stopIdemHeartbeat();
            const keyToClose = idemStorageKey;
            const fpToClose = idemFingerprint;
            const ownerToClose = idemOwnerId;
            idemStorageKey = undefined;
            if (keyToClose && fpToClose) {
              if (res.statusCode >= 200 && res.statusCode < 300) {
                void completeIdempotencyKey(
                  keyToClose,
                  fpToClose,
                  res.statusCode,
                  payload,
                  300,
                  ownerToClose
                );
              } else {
                void releaseIdempotencyKey(keyToClose, ownerToClose);
              }
            }
            return origJson(payload);
          }) as typeof res.json;
        }

        const cleanPrompt = prompt.trim();
        const scopedCreds = await deps.resolveRequestScopedCredentialsAsync(req);
        const resolvedNvidiaKey = deps.resolveNvidiaApiKey(scopedCreds.customNvidiaKey);
        const clientGroqKey = deps.resolveGroqApiKey(scopedCreds.customGroqKey);
        const resolvedGeminiKey = deps.resolveGeminiApiKey(scopedCreds.customGeminiKey);

        const devlabClientAbort = new AbortController();
        const abortDevlab = () => {
          try {
            devlabClientAbort.abort();
          } catch {}
        };
        req.on('aborted', abortDevlab);
        req.on('close', () => {
          if (!req.complete && !res.writableEnded) abortDevlab();
        });
        res.on('close', () => {
          if (!res.writableEnded) abortDevlab();
        });

        const devlabCfCredsPre = deps.resolveCloudflareCredentials(
          scopedCreds.customCfAccountId,
          scopedCreds.customCfApiToken
        );
        // Llama Safety Guard check
        if (clientGroqKey || devlabCfCredsPre.accountId) {
          const guardResult = await deps
            .inspectPromptWithLlamaGuard(cleanPrompt, clientGroqKey, devlabCfCredsPre)
            .catch(() => null);
          if (guardResult && guardResult.isSafe === false) {
            return res.status(400).json({
              ok: false,
              error: `प्रॉम्प्ट सुरक्षा नीति द्वारा अस्वीकृत (${guardResult.modelUsed || 'Safety Guard'})। कृपया वैध सॉफ़्टवेयर इंजीनियरिंग प्रॉम्प्ट दर्ज करें।`,
              code: 'PROMPT_BLOCKED',
            });
          }
        }

        const validTargets = new Set(['mobile_apk', 'web_app', 'fullstack', 'game_3d', 'slides', 'widget']);
        const target = validTargets.has(buildTarget) ? buildTarget : 'web_app';

        const isGameRequest =
          target === 'game_3d' ||
          /\b(?:game|arcade|shooter|racing|puzzle|platformer|rpg|tetris|snake|pong|chess|tic[\s-]?tac|flappy|breakout|brick|pacman|runner|survivor|zombie|spaceship|fighting|2d\s+game|3d\s+game|phaser|tower\s+defense)\b/i.test(
            cleanPrompt
          );

        const isReactOrSandpackRequest =
          /\b(?:react|tsx|jsx|lucide-react|recharts|framer-motion|phaser|tailwind\s+dashboard|multi-file)\b/i.test(
            cleanPrompt
          ) ||
          (Array.isArray(existingFiles) &&
            existingFiles.some((f) => /\.(?:tsx|jsx)$/i.test(String(f?.path || ''))));

        const targetSpec =
          target === 'mobile_apk'
            ? 'Mobile-first Android App UI ready for Capacitor/Gradle APK bundling (viewport-fit, touch controls, responsive cards, localStorage persistence, working interactive buttons/charts).'
            : target === 'game_3d'
            ? '4K PBR Three.js r188 ES Module 3D Scene or Game Engine using ONE <script type="importmap"> (pinned three@0.188.0 + mandatory .js extensions on three/addons/..., default WebGLRenderer, Box3 framing near = size/100 far = size*100, explicit height: 100vh + ResizeObserver, setAnimationLoop, SRGBColorSpace, ACESFilmicToneMapping, HemisphereLight + DirectionalLight, PCFSoftShadowMap, webglcontextlost/webglcontextrestored recovery, composite 3-12 part THREE.Group models, OrbitControls, ONE collapsible bottom HUD dock with zero backdrop-filter over WebGL).'
            : target === 'slides'
            ? 'Interactive Presentation Deck with a JSON `slides` array (`[{ "title": "...", "bullets": ["..."] }]`, 5-8 slides) AND a runnable 16:9 interactive HTML slide viewer in `previewHtml`.'
            : target === 'fullstack'
            ? 'Replit/AI-Studio Grade Full-Stack / React Application with multiple clean project files (`src/App.tsx`, `styles.css`, `package.json`, `index.html`, `server.ts`, `README.md`) AND a complete self-contained runnable HTML preview UI in `previewHtml` (zero COOP/COEP headers).'
            : target === 'widget'
            ? 'Interactive Calculator / Chart.js 2D Graph or Cartesian Function Plotter / 3D Three.js or Canvas Simulation widget in a crisp runnable single-file HTML document.'
            : 'Modern responsive Interactive Web Application in dark-slate aesthetic (#08090C / #111318) with Tailwind CSS styling and complete runnable code with zero TODOs or stubs.';

        const gameRulesBlock = isGameRequest
          ? `
PRO GAME RUNTIME & GAME-FEEL RULES (MANDATORY FOR THIS GAME REQUEST):
- Complete Playable Loop: Crisp Start Screen overlay (title, controls hint, glowing "Play / Start Game" button), live HUD (Score, Best Score stored safely in try/catch localStorage, Health/Lives, Level/Wave, Combo/Multiplier, Pause & Sound Mute toggles), and a polished Game Over / Victory screen with final score, stats, and 1-click "Play Again / Restart" button that cleanly resets ALL state, arrays, projectiles, and timers.
- Responsive Canvas Scaling: Auto-size <canvas> smoothly to fill desktop & mobile viewports using explicit 100vh container sizing + ResizeObserver/window resize with clamped devicePixelRatio (Math.min(devicePixelRatio || 1, 2)) and delta-time capped animation loop (Math.min(dt, 0.05)). Never leave a 0x0 or clipped canvas.
- Tight Controls & Juice: Smooth acceleration/friction, accurate hitbox/circle collision detection, screen shake on hit, particle explosions/sparks, floating score popups, progressive wave difficulty, and crisp visual contrast (dark neon/atmospheric background + vibrant foreground entities).
- Dual Controls (Keyboard + Mobile Touch): Bind BOTH keyboard controls (WASD / Arrow Keys / Space / P pause, calling e.preventDefault() on game keys) AND responsive Mobile On-Screen Touch Controls (>=44px hit targets, pointerdown/pointerup/touchstart with touch-action: none) so the game plays effortlessly on phones and desktops.
- Zero Broken Assets: Use self-contained HTML5 <canvas> procedural graphics + synthesized Web Audio API sound effects (safe AudioContext unlocked on first user gesture inside try/catch) OR verified Three.js r188 ESM CDN / Phaser via Sandpack. NEVER reference dead local file paths like "/assets/player.png" or external .mp3 URLs.`
          : '';

        const reactSandpackBlock = isReactOrSandpackRequest
          ? `
REACT / SANDPACK MULTI-FILE RULES:
- Include runnable "src/App.tsx" (default export React component), "styles.css", and valid "package.json" (listing exact packages imported such as "lucide-react", "recharts", "framer-motion", "canvas-confetti", "three", "phaser") inside "files" so Sandpack Live Runtime bundles and hot-reloads cleanly in the browser, PLUS a valid self-contained "previewHtml".`
          : '';

        const maxExistingChars = action === 'build' ? 16_000 : 80_000;
        const primaryExistingContent = String(existingFiles?.[0]?.content || '');
        const existingStrategy = primaryExistingContent ? selectEditingStrategy(primaryExistingContent) : 'full_rewrite';
        const existingSummary =
          Array.isArray(existingFiles) && existingFiles.length > 0
            ? `\nExisting files to refine/upgrade (Primary file strategy: ${existingStrategy}, ${countCodeLines(primaryExistingContent)} lines):\n${existingFiles
                .slice(0, 8)
                .map((f) => {
                  const contentStr = String(f.content || '');
                  const contextStr = contentStr.length > maxExistingChars
                    ? buildStructuredRepairContext(contentStr, maxExistingChars)
                    : contentStr;
                  return `--- ${f.path} ---\n${contextStr}`;
                })
                .join('\n')}`
            : '';

        const errorSummary = errorLogs
          ? `\nRuntime Console / Debug Diagnostics To Fix:\n${String(errorLogs).slice(0, 4500)}`
          : action === 'fix'
          ? '\nDebug Mode Active: Audit all HTML tags, DOM element IDs, CSS styling, JavaScript event bindings, TypeScript imports, canvas sizing, and Three.js importmap so the preview runs cleanly with zero errors.'
          : '';

        const systemPrompt = `You are OmniAgent Development Labs — a world-class Replit + Google AI Studio full-stack software architect, 4K 3D WebGL engineer, Pro 2D/3D Game developer, and Android APK studio.
Task Mode: ${action === 'fix' ? 'BUG FIX & REPAIR (Analyze errors, repair syntax/DOM/React/Three.js/module issues, and deliver working code with zero console errors or blank screens)' : action === 'refine' ? 'CODE REFINEMENT (Upgrade features cleanly while preserving working code)' : 'PROJECT BUILD (Write complete, deeply engineered, production-grade code — never minimal demos)'}
Build target: ${target} (${targetSpec})
${projectName ? `Existing project name: ${projectName}` : ''}

Respond with ONLY valid JSON matching this exact schema (no markdown commentary outside JSON):
{
  "projectTitle": "Short Crisp App Title",
  "summary": "1-2 clear sentences describing what was built or repaired",
  "target": "${target}",
  "files": [
    { "path": "index.html", "language": "html", "content": "<!DOCTYPE html>..." }
  ],
  "previewHtml": "<!DOCTYPE html>...complete self-contained runnable HTML + <style> + <script>...",
  "slides": []
}

CRITICAL QUALITY RULES:
1. "previewHtml" MUST be a complete single-file runnable HTML document with inline <style> and <script> (CDN links allowed: Tailwind https://cdn.tailwindcss.com, Chart.js https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js; for 3D use ONE <script type="importmap"> FIRST in <head> BEFORE <script type="module"> pinning ONE exact Three.js version: "three": "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.js" and "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.188.0/examples/jsm/", with mandatory .js extensions on every addon import).
2. STRICT CSP & INTERACTIVITY SAFETY (MANDATORY): NEVER use inline HTML event attributes such as \`onclick="..."\`, \`onchange="..."\`, \`oninput="..."\`, \`onsubmit="..."\`, or \`onkeydown="..."\` — our secure preview sandbox blocks inline event attributes! ALWAYS bind every button, tab, modal, menu, toggle, slider, and form inside \`<script>\` using \`addEventListener(...)\` after checking elements exist. NEVER leave dead links (\`href="#"\`, \`href="about.html"\`, \`href="/contact"\`) — use \`href="#section-id"\` with smooth \`scrollIntoView\` or button listeners. ALWAYS call \`e.preventDefault()\` on every \`<form>\` submit and show inline success feedback.
3. For 3D / Three.js scenes (including game_3d): default to THREE.WebGLRenderer (never mix GLSL ShaderMaterial with WebGPURenderer; never use examples/js/, global THREE.OrbitControls, THREE.Geometry, outputEncoding, sRGBEncoding, or physicallyCorrectLights). Prevent all 5 black-screen bugs: (a) HemisphereLight + DirectionalLight + rim light with lit materials; (b) THREE.Box3 camera framing (near = Math.max(0.01, size/100), far = Math.max(1000, size*100)); (c) explicit non-zero viewport height (height: 100vh) + ResizeObserver updating camera.aspect, updateProjectionMatrix(), renderer.setSize, setPixelRatio; (d) continuous renderer.setAnimationLoop(...); (e) texture.colorSpace = THREE.SRGBColorSpace + ACESFilmicToneMapping + FogExp2 + composite 3-12 part THREE.Group models + OrbitControls + ONE collapsible bottom Cinema HUD dock (zero backdrop-filter over WebGL, ZERO pulsing dots).
4. PORTFOLIO / LANDING PAGE / DASHBOARD ART DIRECTION: Use a distinctive editorial design system (CSS variables, crisp typography hierarchy, generous whitespace, high-contrast buttons & text, mobile-responsive layout). Include real interactive state — sticky navbar with working mobile menu drawer, hero with working CTA buttons, filterable project/card grid + working detail modal (closeable via button, backdrop, and Escape), skills/metrics section, working dark/light theme toggle, validated contact form with inline confirmation banner, and footer. Never output bare wireframe HTML, unstyled text, or fake buttons.
5. Zero \`alert()\`/\`confirm()\`/\`prompt()\`, zero placeholder comments like "// TODO" or "...", zero stub functions. Wrap all fetch/network/storage/history/audio/API calls in \`try/catch\`. Double-check every DOM ID, variable name, closing brace, and closing \`</script>\` tag so JSON and HTML never truncate.
6. For target "slides", populate "slides" with 5-8 crisp slides AND include an interactive slide viewer in "previewHtml".
7. Include clean modular files in "files" (e.g., "index.html", "styles.css", "app.js", plus "server.ts", "src/App.tsx", "package.json", "README.md" for fullstack/React, or "manifest.webmanifest" for mobile_apk). Keep "files" concise and valid — do NOT put duplicate broken local \`<script src="app.js">\` tags inside "previewHtml".${gameRulesBlock}${reactSandpackBlock}`;

        const userMessage = `${action === 'fix' ? 'Fix broken code / runtime error / blank preview' : 'Build request'}: ${cleanPrompt}${errorSummary}${existingSummary}`;
        const nvidiaChatList = [...deps.NVIDIA_CHAT_MODELS] as string[];
        const requestedModel = typeof model === 'string' && model.trim() ? model.trim() : 'auto';

        const parseDevLabOutputSafely = (rawText: string) => {
          const parsedObj = deps.extractJsonObjectSafe(rawText);
          // Support structured Search-and-Replace `edits` when refining/fixing >= 400-line files
          if (
            parsedObj &&
            Array.isArray(parsedObj.edits) &&
            parsedObj.edits.length > 0 &&
            Array.isArray(existingFiles) &&
            existingFiles.length > 0 &&
            !parsedObj.previewHtml &&
            !Array.isArray(parsedObj.files)
          ) {
            const patchedFiles = existingFiles.map((f) => ({
              path: String(f.path || f.name || 'index.html'),
              language: String(f.language || 'html'),
              content: String(f.content || ''),
            }));
            for (const editEntry of parsedObj.edits as Array<{ path?: string; blocks?: SearchReplaceBlock[]; search?: string; replace?: string }>) {
              const targetPath = String(editEntry?.path || patchedFiles[0]?.path || '');
              const idx = patchedFiles.findIndex((pf) => pf.path === targetPath);
              if (idx === -1) {
                return { isUsable: false, projectTitle: '', summary: '', files: [], previewHtml: '', slides: [] };
              }
              const blocks: SearchReplaceBlock[] = Array.isArray(editEntry?.blocks)
                ? editEntry.blocks
                : editEntry?.search !== undefined
                ? [{ search: String(editEntry.search || ''), replace: String(editEntry.replace || '') }]
                : [];
              const targetFile = patchedFiles.at(idx);
              if (!targetFile) {
                return { isUsable: false, projectTitle: '', summary: '', files: [], previewHtml: '', slides: [] };
              }
              const patchRes = applyValidatedSearchReplaceBlocks(targetFile.content, blocks);
              if (!patchRes.ok) {
                return { isUsable: false, projectTitle: '', summary: '', files: [], previewHtml: '', slides: [] };
              }
              targetFile.content = patchRes.content;
            }
            const htmlFile = patchedFiles.find((f) => /\.html?$/i.test(f.path));
            return {
              isUsable: true,
              projectTitle: String(parsedObj.projectTitle || projectName || 'Interactive Project'),
              summary: String(parsedObj.summary || 'Applied validated Search-and-Replace fixes.'),
              files: patchedFiles,
              previewHtml: htmlFile?.content || '',
              slides: [],
            };
          }

          const result = extractDevLabProjectFromOutput(
            rawText,
            target,
            projectName || cleanPrompt.slice(0, 48)
          );
          return {
            isUsable: result.isUsable,
            projectTitle: result.projectTitle,
            summary: result.summary,
            files: result.files,
            previewHtml: result.previewHtml,
            slides: result.slides,
          };
        };

        const isExplicitCloudflare = requestedModel !== 'auto' && requestedModel.startsWith('@cf/');
        const isExplicitGroq =
          requestedModel !== 'auto' &&
          !isExplicitCloudflare &&
          (deps.GROQ_CHAT_MODELS.includes(requestedModel) ||
            requestedModel.startsWith('openai/') ||
            requestedModel.startsWith('qwen/'));
        const isExplicitNvidia =
          requestedModel !== 'auto' &&
          !isExplicitCloudflare &&
          (nvidiaChatList.includes(requestedModel) ||
            requestedModel.startsWith('nvidia/') ||
            requestedModel.startsWith('poolside/') ||
            requestedModel.startsWith('minimaxai/') ||
            requestedModel.startsWith('meta/') ||
            requestedModel.startsWith('stepfun-ai/') ||
            requestedModel.startsWith('mistralai/') ||
            requestedModel.startsWith('moonshotai/'));
        const isExplicitGemini =
          requestedModel !== 'auto' &&
          (requestedModel.startsWith('gemini-') || deps.CASCADE_MODELS.includes(requestedModel));

        const isRichUiRequest =
          /\b(?:portfolio|landing\s*page|website|web\s*app|dashboard|saas|e-?commerce|store|shop|agency|resume|cv|blog|portal|clone|admin\s*panel|analytics)\b/i.test(
            cleanPrompt
          ) || /पोर्टफोलियो|वेबसाइट|लैंडिंग|डैशबोर्ड|ऐप/.test(cleanPrompt);

        const isComplexBuild = Boolean(
          isGameRequest ||
            isRichUiRequest ||
            target === 'game_3d' ||
            target === 'fullstack' ||
            target === 'web_app' ||
            isReactOrSandpackRequest ||
            action === 'fix'
        );

        const devlabCfCreds = deps.resolveCloudflareCredentials(
          scopedCreds.customCfAccountId,
          scopedCreds.customCfApiToken
        );

        let tierOrder: Array<'groq' | 'nvidia' | 'gemini' | 'cloudflare'> =
          isComplexBuild && resolvedGeminiKey
            ? ['gemini', 'nvidia', 'groq', 'cloudflare']
            : ['groq', 'nvidia', 'gemini', 'cloudflare'];
        let groqOrder = [...deps.GROQ_CHAT_MODELS];
        let nvidiaOrder = ['poolside/laguna-xs-2.1', ...nvidiaChatList.filter((m) => m !== 'poolside/laguna-xs-2.1')];
        let geminiOrder = [...deps.CASCADE_MODELS];
        let cloudflareOrder: string[] = [...deps.CLOUDFLARE_CHAT_MODELS];

        if (isExplicitGroq) {
          tierOrder = ['groq', 'nvidia', 'gemini', 'cloudflare'];
          groqOrder = [requestedModel, ...groqOrder.filter((m) => m !== requestedModel)];
        } else if (isExplicitNvidia) {
          tierOrder = ['nvidia', 'gemini', 'groq', 'cloudflare'];
          nvidiaOrder = [requestedModel, ...nvidiaOrder.filter((m) => m !== requestedModel)];
        } else if (isExplicitGemini) {
          tierOrder = ['gemini', 'nvidia', 'groq', 'cloudflare'];
          geminiOrder = [requestedModel, ...geminiOrder.filter((m) => m !== requestedModel)];
        } else if (isExplicitCloudflare) {
          tierOrder = ['cloudflare', 'groq', 'nvidia', 'gemini'];
          cloudflareOrder = [requestedModel, ...cloudflareOrder.filter((m) => m !== requestedModel)];
        }

        const totalBuildDeadline = startTime + 225_000;
        const remainingBudgetMs = () => Math.max(0, totalBuildDeadline - Date.now());
        const attemptLogs: string[] = [];

        let builtProject: ReturnType<typeof parseDevLabOutputSafely> | null = null;
        let modelUsed = '';
        let providerUsed = '';

        for (const tier of tierOrder) {
          if (builtProject || devlabClientAbort.signal.aborted || remainingBudgetMs() < 8_000) break;

          if (tier === 'groq' && clientGroqKey) {
            for (const m of groqOrder) {
              if (builtProject || devlabClientAbort.signal.aborted || remainingBudgetMs() < 8_000) break;
              const perCallTimeout = Math.min(75_000, remainingBudgetMs());
              const callGroqOnce = async (maxTokens: number) => {
                const ctrl = new AbortController();
                const onAbort = () => ctrl.abort();
                devlabClientAbort.signal.addEventListener('abort', onAbort, { once: true });
                const t = setTimeout(() => ctrl.abort(), perCallTimeout);
                try {
                  return await fetch('https://api.groq.com/openai/v1/chat/completions', {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${clientGroqKey}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      model: m,
                      messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: userMessage },
                      ],
                      temperature: 0.3,
                      max_tokens: maxTokens,
                    }),
                    signal: ctrl.signal,
                  });
                } finally {
                  clearTimeout(t);
                  devlabClientAbort.signal.removeEventListener('abort', onAbort);
                }
              };
              try {
                let r = await callGroqOnce(16000);
                if (r.status === 400 && !devlabClientAbort.signal.aborted) {
                  r = await callGroqOnce(8192);
                }
                if (r.ok) {
                  const j = (await r.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
                  const content = j?.choices?.[0]?.message?.content;
                  if (content && String(content).trim()) {
                    const candidate = parseDevLabOutputSafely(String(content));
                    if (candidate.isUsable) {
                      builtProject = candidate;
                      modelUsed = m;
                      providerUsed = 'Groq';
                    } else {
                      attemptLogs.push(`Groq ${m}: unusable/truncated output`);
                    }
                  } else {
                    attemptLogs.push(`Groq ${m}: empty content`);
                  }
                } else {
                  attemptLogs.push(`Groq ${m}: HTTP ${r.status}`);
                }
              } catch (e: unknown) {
                attemptLogs.push(`Groq ${m}: ${(e instanceof Error ? e.message : String(e)).slice(0, 60)}`);
              }
            }
          } else if (tier === 'nvidia' && resolvedNvidiaKey) {
            for (const m of nvidiaOrder) {
              if (builtProject || devlabClientAbort.signal.aborted || remainingBudgetMs() < 8_000) break;
              const perCallTimeout = Math.min(120_000, remainingBudgetMs());
              const callNvidiaOnce = async (maxTokens: number) => {
                const ctrl = new AbortController();
                const onAbort = () => ctrl.abort();
                devlabClientAbort.signal.addEventListener('abort', onAbort, { once: true });
                const t = setTimeout(() => ctrl.abort(), perCallTimeout);
                try {
                  return await governedFetch('https://integrate.api.nvidia.com/v1/chat/completions', {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${resolvedNvidiaKey}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      model: m,
                      messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: userMessage },
                      ],
                      temperature: 0.3,
                      max_tokens: maxTokens,
                    }),
                    signal: ctrl.signal,
                  }, { provider: 'nvidia', model: m, callerSignal: devlabClientAbort.signal });
                } finally {
                  clearTimeout(t);
                  devlabClientAbort.signal.removeEventListener('abort', onAbort);
                }
              };
              try {
                let r = await callNvidiaOnce(16384);
                if (r.status === 400 && !devlabClientAbort.signal.aborted) {
                  r = await callNvidiaOnce(8192);
                }
                if (r.ok) {
                  const j = (await r.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
                  const content = j?.choices?.[0]?.message?.content;
                  if (content && String(content).trim()) {
                    const candidate = parseDevLabOutputSafely(String(content));
                    if (candidate.isUsable) {
                      builtProject = candidate;
                      modelUsed = m;
                      providerUsed = 'NVIDIA NIM';
                    } else {
                      attemptLogs.push(`NVIDIA ${m}: unusable/truncated output`);
                    }
                  } else {
                    attemptLogs.push(`NVIDIA ${m}: empty content`);
                  }
                } else {
                  attemptLogs.push(`NVIDIA ${m}: HTTP ${r.status}`);
                }
              } catch (e: unknown) {
                attemptLogs.push(`NVIDIA ${m}: ${(e instanceof Error ? e.message : String(e)).slice(0, 60)}`);
              }
            }
          } else if (tier === 'gemini' && resolvedGeminiKey) {
            const ai = deps.getAiClient(resolvedGeminiKey);
            for (const m of geminiOrder) {
              if (builtProject || devlabClientAbort.signal.aborted || remainingBudgetMs() < 8_000) break;
              const isFlagshipReasoning = m === 'gemini-helium' || m === 'gemini-4-hydrogen';
              const timeoutMs = Math.min(isFlagshipReasoning ? 180_000 : 95_000, remainingBudgetMs());
              const desiredLevel =
                m === 'gemini-helium'
                  ? (isComplexBuild || isGameRequest || target === 'fullstack' || target === 'game_3d' || target === 'web_app' || action === 'fix'
                      ? 'HIGH'
                      : 'MEDIUM')
                  : isFlagshipReasoning
                  ? isComplexBuild
                    ? 'HIGH'
                    : 'MEDIUM'
                  : 'LOW';
              const runGeminiBuild = async (level: string, ms: number) => {
                const cfg: Record<string, unknown> = {
                  systemInstruction: systemPrompt,
                  safetySettings: deps.RELAXED_SAFETY_SETTINGS,
                  maxOutputTokens: m === 'gemini-helium' ? 65536 : isFlagshipReasoning ? 32768 : 16384,
                };
                const thinkCfg = deps.buildGeminiThinkingConfig(m, level, false, level === 'HIGH');
                if (thinkCfg) cfg.thinkingConfig = thinkCfg;
                let timer: ReturnType<typeof setTimeout> | undefined;
                try {
                  return await Promise.race([
                    ai.models.generateContent({ model: m, contents: userMessage, config: cfg }),
                    new Promise<never>((_, rej) => {
                      timer = setTimeout(
                        () => rej(new Error(`Timeout after ${Math.round(ms / 1000)}s on ${m}`)),
                        ms
                      );
                    }),
                  ]);
                } finally {
                  if (timer) clearTimeout(timer);
                }
              };
              try {
                let resp = await runGeminiBuild(desiredLevel, timeoutMs);
                let rawOut = resp?.text ? resp.text.trim() : '';
                let candidate = rawOut ? parseDevLabOutputSafely(rawOut) : null;
                if (
                  (!candidate || !candidate.isUsable) &&
                  isFlagshipReasoning &&
                  desiredLevel === 'HIGH' &&
                  !devlabClientAbort.signal.aborted &&
                  remainingBudgetMs() > 35_000
                ) {
                  const retryLevel = 'MEDIUM';
                  attemptLogs.push(`Gemini ${m} (HIGH): retrying with ${retryLevel}`);
                  resp = await runGeminiBuild(retryLevel, Math.min(120_000, remainingBudgetMs()));
                  rawOut = resp?.text ? resp.text.trim() : '';
                  candidate = rawOut ? parseDevLabOutputSafely(rawOut) : null;
                }
                if (candidate && candidate.isUsable) {
                  builtProject = candidate;
                  modelUsed = m;
                  providerUsed = 'Google Gemini';
                } else {
                  attemptLogs.push(`Gemini ${m}: ${rawOut ? 'unusable/truncated output' : 'empty response'}`);
                }
              } catch (e: unknown) {
                attemptLogs.push(`Gemini ${m}: ${(e instanceof Error ? e.message : String(e)).slice(0, 80)}`);
              }
            }
          } else if (tier === 'cloudflare' && devlabCfCreds.accountId && devlabCfCreds.apiToken) {
            for (const m of cloudflareOrder) {
              if (builtProject || devlabClientAbort.signal.aborted || remainingBudgetMs() < 8_000) break;
              try {
                const r = await deps.callCloudflareChatModel(
                  m,
                  [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userMessage },
                  ],
                  devlabCfCreds,
                  {
                    maxTokens: 8192,
                    temperature: 0.3,
                    timeoutMs: Math.min(65_000, remainingBudgetMs()),
                    stream: false,
                    disableThinking: true,
                  }
                );
                if (r.ok) {
                  const j: unknown = await r.json().catch(() => ({}));
                  const content = deps.extractCloudflareTextFromJson(j);
                  if (content && content.trim()) {
                    const candidate = parseDevLabOutputSafely(content.trim());
                    if (candidate.isUsable) {
                      builtProject = candidate;
                      modelUsed = m;
                      providerUsed = 'Cloudflare Workers AI';
                    } else {
                      attemptLogs.push(`Cloudflare ${m}: unusable/truncated output`);
                    }
                  }
                } else {
                  attemptLogs.push(`Cloudflare ${m}: HTTP ${r.status}`);
                }
              } catch (e: unknown) {
                attemptLogs.push(`Cloudflare ${m}: ${(e instanceof Error ? e.message : String(e)).slice(0, 60)}`);
              }
            }
          }
        }

        if (!builtProject) {
          if (attemptLogs.length > 0) {
            console.warn('[DevLab Build Failed Attempts]:', attemptLogs.slice(0, 8).join(' | '));
          }
          const keyToRelease = idemStorageKey;
          idemStorageKey = undefined;
          await releaseIdempotencyKey(keyToRelease, idemOwnerId);
          return res.status(503).json({
            ok: false,
            requestId,
            error: 'सभी AI मॉडल वर्तमान में व्यस्त हैं या वैध प्रोजेक्ट आउटपुट नहीं दे सके। कृपया पुनः प्रयास करें।',
            diagnostics: attemptLogs.slice(0, 5),
          });
        }

        let qualityReport = evaluateDevLabBuildQuality(builtProject, {
          target,
          isGame: isGameRequest,
        });
        let autoRepaired = false;

        // Bounded 1-pass deterministic repair when static validation detects critical structural errors
        if (
          !qualityReport.valid &&
          action !== 'fix' &&
          !devlabClientAbort.signal.aborted &&
          remainingBudgetMs() > 18_000
        ) {
          const repairHints = qualityReport.errors
            .slice(0, 6)
            .map((e) => `- [${e.code}] ${e.file}${e.line ? `:${e.line}` : ''}: ${e.message}`)
            .join('\n');
          const fullPreviewHtml = String(builtProject.previewHtml || '');
          const repairContextHtml =
            fullPreviewHtml.length > 48_000
              ? buildStructuredRepairContext(fullPreviewHtml, 48_000)
              : fullPreviewHtml;
          const repairUserMessage = `Repair these static build errors in the generated ${target} project and return complete valid JSON with fixed files and previewHtml:\n${repairHints}\n\nOriginal request: ${cleanPrompt}\nCurrent previewHtml:\n${repairContextHtml}`;
          try {
            let repairedRaw = '';
            if (providerUsed === 'Google Gemini' && resolvedGeminiKey) {
              const ai = deps.getAiClient(resolvedGeminiKey);
              const cfg: Record<string, unknown> = {
                systemInstruction: systemPrompt,
                safetySettings: deps.RELAXED_SAFETY_SETTINGS,
                maxOutputTokens: modelUsed === 'gemini-helium' ? 32768 : 16384,
              };
              const thinkCfg = deps.buildGeminiThinkingConfig(modelUsed, 'LOW', false, false);
              if (thinkCfg) cfg.thinkingConfig = thinkCfg;
              let timer: ReturnType<typeof setTimeout> | undefined;
              try {
                const resp = await Promise.race([
                  ai.models.generateContent({ model: modelUsed, contents: repairUserMessage, config: cfg }),
                  new Promise<never>((_, rej) => {
                    timer = setTimeout(() => rej(new Error('Repair timeout')), Math.min(45_000, remainingBudgetMs()));
                  }),
                ]);
                repairedRaw = resp?.text ? resp.text.trim() : '';
              } finally {
                if (timer) clearTimeout(timer);
              }
            } else if (providerUsed === 'Groq' && clientGroqKey) {
              const repairCtrl = new AbortController();
              const onAbort = () => repairCtrl.abort();
              devlabClientAbort.signal.addEventListener('abort', onAbort, { once: true });
              const timer = setTimeout(() => repairCtrl.abort(), Math.min(35_000, remainingBudgetMs()));
              try {
                const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                  method: 'POST',
                  headers: { Authorization: `Bearer ${clientGroqKey}`, 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    model: modelUsed,
                    messages: [
                      { role: 'system', content: systemPrompt },
                      { role: 'user', content: repairUserMessage },
                    ],
                    temperature: 0.2,
                    max_tokens: 16000,
                  }),
                  signal: repairCtrl.signal,
                });
                if (r.ok) {
                  const j = (await r.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
                  repairedRaw = String(j?.choices?.[0]?.message?.content || '').trim();
                }
              } finally {
                clearTimeout(timer);
                devlabClientAbort.signal.removeEventListener('abort', onAbort);
              }
            } else if (providerUsed === 'NVIDIA NIM' && resolvedNvidiaKey) {
              const repairCtrl = new AbortController();
              const onAbort = () => repairCtrl.abort();
              devlabClientAbort.signal.addEventListener('abort', onAbort, { once: true });
              const timer = setTimeout(() => repairCtrl.abort(), Math.min(45_000, remainingBudgetMs()));
              try {
                const r = await governedFetch('https://integrate.api.nvidia.com/v1/chat/completions', {
                  method: 'POST',
                  headers: { Authorization: `Bearer ${resolvedNvidiaKey}`, 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    model: modelUsed,
                    messages: [
                      { role: 'system', content: systemPrompt },
                      { role: 'user', content: repairUserMessage },
                    ],
                    temperature: 0.2,
                    max_tokens: 16384,
                  }),
                  signal: repairCtrl.signal,
                }, { provider: 'nvidia', model: modelUsed, callerSignal: devlabClientAbort.signal });
                if (r.ok) {
                  const j = (await r.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
                  repairedRaw = String(j?.choices?.[0]?.message?.content || '').trim();
                }
              } finally {
                clearTimeout(timer);
                devlabClientAbort.signal.removeEventListener('abort', onAbort);
              }
            }
            if (repairedRaw) {
              const repairedCandidate = parseDevLabOutputSafely(repairedRaw);
              if (repairedCandidate.isUsable) {
                const repairedReport = evaluateDevLabBuildQuality(repairedCandidate, {
                  target,
                  isGame: isGameRequest,
                });
                if (repairedReport.valid || repairedReport.errors.length < qualityReport.errors.length) {
                  builtProject = repairedCandidate;
                  qualityReport = repairedReport;
                  autoRepaired = true;
                }
              }
            }
          } catch {
            // Preserve original candidate and surface honest qualityReport
          }
        }

        return res.json({
          ok: true,
          requestId,
          project: {
            projectTitle: builtProject.projectTitle,
            summary: builtProject.summary || `${target} project built by ${modelUsed}.`,
            target,
            files: builtProject.files,
            previewHtml: builtProject.previewHtml,
            slides: builtProject.slides,
            modelUsed,
            providerUsed,
            latencyMs: Date.now() - startTime,
            qualityReport,
            autoRepaired,
          },
        });
      } catch (err: unknown) {
        stopIdemHeartbeat();
        const keyToFail = idemStorageKey;
        idemStorageKey = undefined;
        if (keyToFail && idemFingerprint) {
          await failIdempotencyKey(
            keyToFail,
            idemFingerprint,
            err instanceof Error ? err.message : 'Dev Lab build error',
            60,
            idemOwnerId
          );
        } else {
          await releaseIdempotencyKey(keyToFail, idemOwnerId);
        }
        return res.status(500).json({ ok: false, requestId, error: sanitizeErrorMessage(err, 'Dev Lab build error') });
      } finally {
        stopIdemHeartbeat();
      }
    }
  );

  // Quick code simulator endpoint (authenticated, scoped-key aware, honest failures)
  router.post(
    '/agent/simulate-code',
    deps.burstRateLimitMiddleware,
    deps.expensiveAiRateLimitMiddleware,
    deps.requireAuthMiddleware,
    async (req, res) => {
      try {
        const simReqMeta = req as express.Request & { requestId?: string; id?: string };
        const parsedReq = simulateCodeRequestSchema.safeParse(req.body && typeof req.body === 'object' ? req.body : {});
        if (!parsedReq.success) {
          return res.status(400).json({
            ok: false,
            status: 'error',
            requestId: String(simReqMeta.requestId || simReqMeta.id || ''),
            error: 'Valid non-empty code string is required.',
            details: parsedReq.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          });
        }

        const { code, language } = parsedReq.data;
        const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
        const effectiveGeminiKey = deps.resolveGeminiApiKey(scoped.customGeminiKey);
        const effectiveGroqKey = deps.resolveGroqApiKey(scoped.customGroqKey);
        const effectiveNvidiaKey = deps.resolveNvidiaApiKey(scoped.customNvidiaKey);

        if (!effectiveGeminiKey && !effectiveGroqKey && !effectiveNvidiaKey) {
          return res.status(503).json({
            ok: false,
            status: 'error',
            error: 'No AI code simulation provider key is configured for this request.',
          });
        }

        const prompt = `Analyze and trace the expected execution of this ${language} code without fabricating outputs.
Return ONLY valid JSON with this format:
{
  "output": "Simulated output logs or return value",
  "status": "success" | "error",
  "complexity": { "time": "O(...)", "space": "O(...)" },
  "securityScore": "Safe" | "Warning" | "Critical",
  "analysis": "Brief 1-2 sentence analysis"
}
Code:
\`\`\`${language}
${code.slice(0, 8000)}
\`\`\``;

        let parsed: Record<string, unknown> | null = null;
        if (effectiveGeminiKey) {
          const ai = deps.getAiClient(effectiveGeminiKey);
          for (const mName of [
            'gemini-helium',
            'gemini-4-hydrogen',
            'gemini-3.6-flash',
            'gemini-3.8-flash',
            'gemini-3.5-flash-lite',
            'gemini-3.1-flash-lite',
          ]) {
            try {
              const response = await ai.models.generateContent({
                model: mName,
                contents: prompt,
                config: {
                  responseMimeType: 'application/json',
                },
              });
              parsed = deps.extractJsonObjectSafe(response.text || '');
              if (parsed && typeof parsed.output === 'string') break;
            } catch {
              // try next model
            }
          }
        }

        if (!parsed && effectiveGroqKey) {
          try {
            const gRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
              method: 'POST',
              headers: { Authorization: `Bearer ${effectiveGroqKey}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                model: 'openai/gpt-oss-120b',
                messages: [{ role: 'user', content: prompt }],
                reasoning_effort: 'low',
                temperature: 0.2,
                max_tokens: 1000,
              }),
              signal: AbortSignal.timeout(15000),
            });
            if (gRes.ok) {
              const j = (await gRes.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
              parsed = deps.extractJsonObjectSafe(deps.stripThinkTags(String(j?.choices?.[0]?.message?.content || '')));
            }
          } catch {
            // cascade next
          }
        }

        if (!parsed && effectiveNvidiaKey) {
          try {
            const nvRes = await governedFetch('https://integrate.api.nvidia.com/v1/chat/completions', {
              method: 'POST',
              headers: { Authorization: `Bearer ${effectiveNvidiaKey}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
                messages: [{ role: 'user', content: prompt }],
                temperature: 0.2,
                max_tokens: 1000,
              }),
              signal: AbortSignal.timeout(15000),
            }, { provider: 'nvidia', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' });
            if (nvRes.ok) {
              const j = (await nvRes.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
              parsed = deps.extractJsonObjectSafe(deps.stripThinkTags(String(j?.choices?.[0]?.message?.content || '')));
            }
          } catch {
            // exhausted
          }
        }

        if (!parsed || typeof parsed.output !== 'string') {
          return res.status(503).json({
            ok: false,
            status: 'error',
            error: 'Code simulation providers are currently unavailable or returned invalid JSON.',
          });
        }

        const securityScoreRaw = typeof parsed.securityScore === 'string' ? parsed.securityScore : '';
        return res.json({
          ok: true,
          output: String(parsed.output),
          status: parsed.status === 'error' ? 'error' : 'success',
          complexity:
            parsed.complexity && typeof parsed.complexity === 'object'
              ? parsed.complexity
              : { time: 'Unknown', space: 'Unknown' },
          securityScore: ['Safe', 'Warning', 'Critical'].includes(securityScoreRaw)
            ? securityScoreRaw
            : 'Warning',
          analysis: typeof parsed.analysis === 'string' ? parsed.analysis : 'Trace analysis completed.',
        });
      } catch (err: unknown) {
        return res.status(500).json({
          ok: false,
          status: 'error',
          error: sanitizeErrorMessage(err, 'Code simulation failed'),
        });
      }
    }
  );

  return router;
}
