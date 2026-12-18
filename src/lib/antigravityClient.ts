/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Antigravity Managed Sandbox Agent Client (v1beta / antigravity-preview-09-2026)
 * Uses official @google/genai Interactions API (ai.interactions.create / get)
 * with Free-Tier default model: gemini-4-hydrogen (never paid-only argon/carbon).
 */

import { GoogleGenAI } from '@google/genai';

export const ANTIGRAVITY_AGENT_ID = 'antigravity-preview-09-2026';
export const ANTIGRAVITY_DEFAULT_MODEL = 'gemini-4-hydrogen';
export const ANTIGRAVITY_DEFAULT_MAX_TOKENS = '250000';
const ANTIGRAVITY_CREATE_TIMEOUT_MS = 90_000;
const ANTIGRAVITY_STATUS_TIMEOUT_MS = 30_000;

export type AntigravityNormalizedStatus =
  | 'queued'
  | 'in_progress'
  | 'running'
  | 'requires_action'
  | 'completed'
  | 'incomplete'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
  | 'unknown';

export interface AntigravityImageInput {
  mimeType: string;
  data: string;
}

export interface AntigravityRunOptions {
  apiKey: string;
  instruction: string;
  images?: AntigravityImageInput[];
  background?: boolean;
  maxTotalTokens?: string;
}

export interface AntigravityStepSummary {
  type: string;
  label: string;
}

export interface AntigravityParsedFile {
  path: string;
  language: string;
  content: string;
}

export interface AntigravityParsedProject {
  projectTitle: string;
  summary: string;
  target: string;
  files: AntigravityParsedFile[];
  previewHtml: string;
  slides?: Array<{ title: string; bullets: string[] }>;
}

export interface AntigravityInteractionResult {
  ok: boolean;
  interactionId?: string;
  environmentId?: string;
  status?: AntigravityNormalizedStatus;
  output?: string;
  thoughts?: string;
  steps?: AntigravityStepSummary[];
  files?: AntigravityParsedFile[];
  summary?: string;
  error?: string;
  httpStatus?: number;
  fallbackSuggested?: 'local_agent';
}

function stripDataUrlPrefix(raw: string): { data: string; detectedMime?: string } {
  const trimmed = String(raw || '').trim();
  const match = trimmed.match(/^data:([^;]+);base64,(.+)$/i);
  if (match) {
    return { detectedMime: match[1].trim(), data: match[2].trim() };
  }
  return { data: trimmed };
}

/**
 * Builds a spec-compliant Interactions API payload for antigravity-preview-09-2026.
 * IMPORTANT:
 * - `environment: "remote"` is required to provision a managed Linux sandbox.
 * - `background: true` and `store: true` are top-level (NOT inside `agent_config`).
 * - `agent_config` requires `type: "antigravity"` and `model: "gemini-4-hydrogen"`.
 * - Never pass top-level `model` or `generation_config` alongside `agent`.
 */
export function buildAntigravityCreatePayload(options: {
  instruction: string;
  images?: AntigravityImageInput[];
  background?: boolean;
  maxTotalTokens?: string;
}): Record<string, any> {
  const boundedInstruction = String(options.instruction || '').trim().slice(0, 32000);
  const background = options.background !== false;
  const maxTotalTokens = String(options.maxTotalTokens || ANTIGRAVITY_DEFAULT_MAX_TOKENS);

  const normalizedImages = Array.isArray(options.images)
    ? options.images
        .slice(0, 4)
        .map((img) => {
          if (!img || typeof img.data !== 'string' || !img.data.trim()) return null;
          const stripped = stripDataUrlPrefix(img.data);
          if (!stripped.data) return null;
          return {
            type: 'image',
            data: stripped.data,
            mime_type: (img.mimeType || stripped.detectedMime || 'image/jpeg').trim(),
          };
        })
        .filter((x): x is { type: string; data: string; mime_type: string } => Boolean(x))
    : [];

  const input =
    normalizedImages.length > 0
      ? [{ type: 'text', text: boundedInstruction }, ...normalizedImages]
      : boundedInstruction;

  return {
    agent: ANTIGRAVITY_AGENT_ID,
    agent_config: {
      type: 'antigravity',
      model: ANTIGRAVITY_DEFAULT_MODEL,
      max_total_tokens: maxTotalTokens,
    },
    environment: 'remote',
    background,
    store: true,
    input,
  };
}

/**
 * Extracts combined text from ALL `model_output` steps (never trusting `output_text` alone,
 * which truncates earlier sections on multi-step managed agent turns), plus real thought
 * summaries and tool execution trace steps.
 */
export function extractAntigravityResponse(interaction: any): {
  id?: string;
  environmentId?: string;
  status: AntigravityNormalizedStatus;
  output: string;
  thoughts: string;
  steps: AntigravityStepSummary[];
  error?: string;
} {
  const rawSteps: any[] = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const outputChunks: string[] = [];
  const thoughtChunks: string[] = [];
  const stepSummaries: AntigravityStepSummary[] = [];

  for (const step of rawSteps) {
    if (!step || typeof step !== 'object') continue;
    const stepType = String(step.type || '');

    if (stepType === 'model_output') {
      const contentArr: any[] = Array.isArray(step.content) ? step.content : [];
      for (const part of contentArr) {
        if (part?.type === 'text' && typeof part.text === 'string' && part.text) {
          outputChunks.push(part.text);
        }
      }
    } else if (stepType === 'thought') {
      if (Array.isArray(step.summary)) {
        const txt = step.summary
          .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
          .map((c: any) => c.text)
          .join('')
          .trim();
        if (txt) thoughtChunks.push(txt);
      }
      stepSummaries.push({ type: 'thought', label: 'Reasoning in sandbox' });
    } else if (stepType === 'code_execution_call') {
      const lang = step.arguments?.language || step.language || 'shell';
      stepSummaries.push({ type: 'code_execution_call', label: `Executing ${lang} code` });
    } else if (stepType === 'code_execution_result') {
      stepSummaries.push({ type: 'code_execution_result', label: 'Code execution finished' });
    } else if (stepType === 'google_search_call') {
      const q = Array.isArray(step.arguments?.queries) ? step.arguments.queries[0] : step.arguments?.query;
      stepSummaries.push({
        type: 'google_search_call',
        label: q ? `Searching web: ${String(q).slice(0, 60)}` : 'Searching web',
      });
    } else if (stepType === 'url_context_call') {
      stepSummaries.push({ type: 'url_context_call', label: 'Reading web reference' });
    } else if (stepType === 'function_call' || stepType === 'mcp_server_tool_call') {
      stepSummaries.push({ type: stepType, label: `Calling ${step.name || 'tool'}` });
    }
  }

  let output = outputChunks.join('\n').trim();
  if (!output && typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    output = interaction.output_text.trim();
  }
  if (!output && typeof interaction?.output === 'string' && interaction.output.trim()) {
    output = interaction.output.trim();
  }
  if (!output && typeof interaction?.text === 'string' && interaction.text.trim()) {
    output = interaction.text.trim();
  }

  const rawStatus = String(interaction?.status || '').toLowerCase().trim();
  const validStatuses = new Set<AntigravityNormalizedStatus>([
    'queued',
    'in_progress',
    'running',
    'requires_action',
    'completed',
    'incomplete',
    'failed',
    'cancelled',
    'timed_out',
  ]);
  // Never silently default a missing or invalid status to 'completed'.
  const status: AntigravityNormalizedStatus = validStatuses.has(rawStatus as AntigravityNormalizedStatus)
    ? (rawStatus as AntigravityNormalizedStatus)
    : 'unknown';

  const errorMessage =
    typeof interaction?.error === 'string'
      ? interaction.error
      : typeof interaction?.error?.message === 'string'
      ? interaction.error.message
      : undefined;

  return {
    id: typeof interaction?.id === 'string' ? interaction.id : undefined,
    environmentId: typeof interaction?.environment_id === 'string' ? interaction.environment_id : undefined,
    status,
    output,
    thoughts: thoughtChunks.join('\n\n').trim(),
    steps: stepSummaries.slice(-20),
    error: errorMessage,
  };
}

function inferLanguageFromPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.md')) return 'markdown';
  return 'text';
}

function unescapeJsonStr(escaped: string): string {
  return escaped
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

function escapeHtmlLite(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Safely extracts a runnable Development Lab project from raw LLM/Agent output.
 * Handles:
 * 1) Strict JSON `{ projectTitle, summary, target, files, previewHtml, slides }`
 * 2) Lenient/truncated JSON recovery
 * 3) Fenced multi-file code blocks (e.g. ```html ... ``` or <!-- index.html --> / // src/App.tsx)
 * 4) Raw standalone HTML document
 */
export function extractDevLabProjectFromOutput(
  rawText: string,
  fallbackTarget: string = 'web_app',
  fallbackTitle: string = 'Antigravity Project'
): (AntigravityParsedProject & { isUsable: boolean }) {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  const fenceStripped = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const tryParseJson = (candidate: string): any | null => {
    try {
      return JSON.parse(candidate);
    } catch {
      try {
        const repaired = candidate
          .replace(/,\s*([}\]])/g, '$1')
          .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
        return JSON.parse(repaired);
      } catch {
        return null;
      }
    }
  };

  let parsed: any = tryParseJson(fenceStripped);
  if (!parsed) {
    const jsonBlockMatch = cleaned.match(/```json\s*([\s\S]*?)```/i);
    if (jsonBlockMatch?.[1]) {
      parsed = tryParseJson(jsonBlockMatch[1].trim());
    }
  }
  if (!parsed) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      parsed = tryParseJson(cleaned.slice(firstBrace, lastBrace + 1));
    }
  }

  let projectTitle = String(parsed?.projectTitle || fallbackTitle).trim() || fallbackTitle;
  let summary = String(parsed?.summary || '').trim();
  const target = String(parsed?.target || fallbackTarget).trim() || fallbackTarget;
  let files: AntigravityParsedFile[] = Array.isArray(parsed?.files)
    ? parsed.files
        .filter((f: any) => f && f.path && typeof f.content === 'string')
        .map((f: any) => ({
          path: String(f.path).trim().replace(/^\/+/, ''),
          language: String(f.language || inferLanguageFromPath(String(f.path))),
          content: String(f.content),
        }))
    : [];
  let previewHtml = typeof parsed?.previewHtml === 'string' ? parsed.previewHtml : '';
  const slides = Array.isArray(parsed?.slides) ? parsed.slides : undefined;

  // Partial JSON recovery when model truncates
  if (!parsed) {
    const titleM = cleaned.match(/"projectTitle"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (titleM?.[1]) projectTitle = unescapeJsonStr(titleM[1]).trim() || projectTitle;

    const sumM = cleaned.match(/"summary"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (sumM?.[1]) summary = unescapeJsonStr(sumM[1]).trim();

    const previewM = cleaned.match(/"previewHtml"\s*:\s*"((?:\\.|[^"\\])*)(?:"|$)/);
    if (previewM?.[1] && previewM[1].length > 60) {
      previewHtml = unescapeJsonStr(previewM[1]);
    }

    const fileObjRegex =
      /\{\s*"path"\s*:\s*"([^"]+)"\s*,\s*(?:"language"\s*:\s*"([^"]*)"\s*,\s*)?"content"\s*:\s*"((?:\\.|[^"\\])*)"\s*\}/g;
    let fm: RegExpExecArray | null;
    while ((fm = fileObjRegex.exec(cleaned)) !== null && files.length < 12) {
      const pathVal = fm[1].trim().replace(/^\/+/, '');
      const langVal = fm[2] || inferLanguageFromPath(pathVal);
      const contentVal = unescapeJsonStr(fm[3]);
      if (pathVal && contentVal) {
        files.push({ path: pathVal, language: langVal, content: contentVal });
      }
    }
  }

  // Fenced code block recovery (e.g. when agent emits markdown files instead of JSON)
  if (files.length === 0 && !previewHtml) {
    const fenceRegex = /```([a-zA-Z0-9_+-]*)(?:\s+([^\n`]+))?\n([\s\S]*?)```/g;
    let match: RegExpExecArray | null;
    let autoIdx = 1;
    while ((match = fenceRegex.exec(cleaned)) !== null && files.length < 12) {
      const langTag = (match[1] || '').toLowerCase();
      if (langTag === 'json') continue;
      const hintLine = (match[2] || '').trim();
      const body = (match[3] || '').trim();
      if (!body || body.length < 20) continue;

      let filePath = '';
      if (hintLine && /^[a-zA-Z0-9_./-]+\.[a-zA-Z0-9]+$/.test(hintLine)) {
        filePath = hintLine.replace(/^\/+/, '');
      } else {
        const firstLineComment = body.match(/^(?:<!--\s*([^\s>]+)\s*-->|\/\/\s*([^\s]+)|\/\*\s*([^\s*]+)\s*\*\/)/);
        const candidatePath = (firstLineComment?.[1] || firstLineComment?.[2] || firstLineComment?.[3] || '').trim();
        if (candidatePath && /\.[a-zA-Z0-9]{1,8}$/.test(candidatePath)) {
          filePath = candidatePath.replace(/^\/+/, '');
        }
      }

      if (!filePath) {
        if (langTag === 'html' || /<!doctype\s+html|<html[\s>]/i.test(body)) {
          filePath = files.some((f) => f.path === 'index.html') ? `page-${autoIdx++}.html` : 'index.html';
        } else if (langTag === 'css') {
          filePath = files.some((f) => f.path === 'styles.css') ? `styles-${autoIdx++}.css` : 'styles.css';
        } else if (langTag === 'tsx' || langTag === 'jsx') {
          filePath = files.some((f) => f.path.endsWith(`.${langTag}`)) ? `src/Component${autoIdx++}.${langTag}` : `src/App.${langTag}`;
        } else if (langTag === 'ts' || langTag === 'typescript') {
          filePath = `src/module-${autoIdx++}.ts`;
        } else if (langTag === 'js' || langTag === 'javascript') {
          filePath = files.some((f) => f.path === 'app.js') ? `script-${autoIdx++}.js` : 'app.js';
        }
      }

      if (filePath) {
        files.push({
          path: filePath,
          language: langTag || inferLanguageFromPath(filePath),
          content: body,
        });
      }
    }
  }

  if (!previewHtml) {
    const htmlFile = files.find((f) => f.path.toLowerCase().endsWith('.html'));
    if (htmlFile) {
      previewHtml = htmlFile.content;
    } else {
      const htmlFence = cleaned.match(/```html?\s*([\s\S]*?)```/i);
      if (htmlFence?.[1]) {
        previewHtml = htmlFence[1].trim();
      } else if (!fenceStripped.startsWith('{') && /<!doctype\s+html|<html[\s>]/i.test(cleaned)) {
        previewHtml = cleaned;
      }
    }
  }

  if (!previewHtml && Array.isArray(slides) && slides.length > 0) {
    previewHtml = `<!DOCTYPE html><html><body style="background:#08090C;color:#f8fafc;font-family:system-ui;padding:24px;"><h2>${escapeHtmlLite(projectTitle)}</h2>${slides
      .map(
        (s: any, idx: number) =>
          `<div style="margin:14px 0;padding:16px;background:#111318;border:1px solid #262935;border-radius:12px;"><h3>${idx + 1}. ${escapeHtmlLite(s.title || '')}</h3><ul>${(s.bullets || [])
            .map((b: string) => `<li>${escapeHtmlLite(b)}</li>`)
            .join('')}</ul></div>`
      )
      .join('')}</body></html>`;
  }

  if (previewHtml && !/<\/html>/i.test(previewHtml) && /<html|<body|<!doctype/i.test(previewHtml)) {
    previewHtml += '\n</body></html>';
  }

  if (files.length === 0 && previewHtml) {
    files = [{ path: 'index.html', language: 'html', content: previewHtml }];
  }

  const openScripts = (previewHtml.match(/<script\b/gi) || []).length;
  const closeScripts = (previewHtml.match(/<\/script>/gi) || []).length;
  const hasUnclosedTruncatedScript = openScripts > closeScripts;

  const isUsable = Boolean(
    !hasUnclosedTruncatedScript &&
      ((previewHtml && previewHtml.trim().length > 60 && !previewHtml.trim().startsWith('{')) ||
        (Array.isArray(slides) && slides.length > 0) ||
        files.length > 0)
  );

  return {
    isUsable,
    projectTitle,
    summary: summary || `${target} project generated cleanly.`,
    target,
    files,
    previewHtml,
    slides,
  };
}

function classifyAntigravityError(err: any, fallbackStatus?: number): {
  httpStatus: number;
  message: string;
} {
  const statusFromErr = Number(err?.status || err?.statusCode || err?.code || fallbackStatus || 0);
  const rawMessage = String(err?.message || err || 'Antigravity request failed').trim();

  if (statusFromErr === 429 || /RESOURCE_EXHAUSTED|quota|rate[_\s-]?limit|\b429\b/i.test(rawMessage)) {
    return {
      httpStatus: 429,
      message: 'Antigravity sandbox quota or rate limit reached (429). Free tier can fall back to the local builder.',
    };
  }
  if (statusFromErr === 401 || statusFromErr === 403 || /PERMISSION_DENIED|API_KEY_INVALID|unauthenticated/i.test(rawMessage)) {
    return {
      httpStatus: statusFromErr === 401 ? 401 : 403,
      message: 'Antigravity authentication denied. Verify GEMINI_API_KEY permissions (or billing if required for managed agents).',
    };
  }
  if (statusFromErr === 404 || /NOT_FOUND/i.test(rawMessage)) {
    return {
      httpStatus: 404,
      message: 'Antigravity agent endpoint or model was not found on v1beta.',
    };
  }
  if (statusFromErr === 503 || statusFromErr === 504 || /abort|timeout|deadline|overloaded|unavailable/i.test(rawMessage)) {
    return {
      httpStatus: statusFromErr === 504 ? 504 : 503,
      message: `Antigravity sandbox temporarily unavailable or timed out: ${rawMessage.slice(0, 140)}`,
    };
  }
  return {
    httpStatus: statusFromErr >= 400 && statusFromErr < 600 ? statusFromErr : 502,
    message: rawMessage.slice(0, 220),
  };
}

function createAntigravityAiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
    },
  });
}

/**
 * Starts a managed Antigravity sandbox interaction using the official @google/genai SDK
 * (with clean REST fallback if the runtime SDK lacks `ai.interactions.create`).
 */
export async function runAntigravityAgent(
  options: AntigravityRunOptions
): Promise<AntigravityInteractionResult> {
  const apiKey = String(options.apiKey || '').trim();
  const instruction = String(options.instruction || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      httpStatus: 401,
      error: 'Gemini API key required for Antigravity agent',
      fallbackSuggested: 'local_agent',
    };
  }
  if (!instruction) {
    return {
      ok: false,
      httpStatus: 400,
      error: 'Instruction cannot be empty',
      fallbackSuggested: 'local_agent',
    };
  }

  const payload = buildAntigravityCreatePayload({
    instruction,
    images: options.images,
    background: options.background ?? true,
    maxTotalTokens: options.maxTotalTokens,
  });

  try {
    const ai = createAntigravityAiClient(apiKey);
    let interaction: any = null;

    if (ai?.interactions && typeof ai.interactions.create === 'function') {
      interaction = await ai.interactions.create(payload as any, {
        timeout: ANTIGRAVITY_CREATE_TIMEOUT_MS,
      });
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ANTIGRAVITY_CREATE_TIMEOUT_MS);
      try {
        const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
            'User-Agent': 'aistudio-build-antigravity',
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!resp.ok) {
          const errText = await resp.text().catch(() => '');
          const classified = classifyAntigravityError(new Error(errText || `HTTP ${resp.status}`), resp.status);
          return {
            ok: false,
            httpStatus: classified.httpStatus,
            error: classified.message,
            fallbackSuggested: 'local_agent',
          };
        }
        interaction = await resp.json().catch(() => null);
      } finally {
        clearTimeout(timer);
      }
    }

    const extracted = extractAntigravityResponse(interaction);
    const interactionId = extracted.id || '';
    const isBackground = options.background !== false;

    if (isBackground && !interactionId) {
      return {
        ok: false,
        httpStatus: 502,
        status: 'failed',
        error: 'Missing interaction ID from Antigravity API',
        fallbackSuggested: 'local_agent',
      };
    }
    if (!interactionId && !extracted.output) {
      return {
        ok: false,
        httpStatus: 502,
        status: 'failed',
        error: 'Missing interaction ID from Antigravity API',
        fallbackSuggested: 'local_agent',
      };
    }
    if (extracted.status === 'unknown') {
      return {
        ok: false,
        interactionId: interactionId || undefined,
        httpStatus: 502,
        status: 'unknown',
        error: 'Antigravity API returned a missing or invalid status.',
        fallbackSuggested: 'local_agent',
      };
    }

    return {
      ok: true,
      interactionId: interactionId || undefined,
      environmentId: extracted.environmentId,
      status: extracted.status,
      output: extracted.output,
      thoughts: extracted.thoughts,
      steps: extracted.steps,
      error: extracted.error,
    };
  } catch (err: any) {
    const classified = classifyAntigravityError(err);
    return {
      ok: false,
      httpStatus: classified.httpStatus,
      error: classified.message,
      fallbackSuggested: 'local_agent',
    };
  }
}

/**
 * Polls the status of an active Antigravity sandbox interaction using the official SDK
 * (with REST fallback), aggregating all `model_output` steps and live reasoning/tool steps.
 */
export async function getAntigravityStatus(
  apiKey: string,
  interactionId: string
): Promise<AntigravityInteractionResult> {
  const cleanKey = String(apiKey || '').trim();
  const cleanId = String(interactionId || '').trim();
  if (!cleanKey || !cleanId) {
    return { ok: false, httpStatus: 400, error: 'API key and interaction ID required' };
  }

  try {
    const ai = createAntigravityAiClient(cleanKey);
    let interaction: any = null;

    if (ai?.interactions && typeof ai.interactions.get === 'function') {
      interaction = await ai.interactions.get(cleanId, undefined, {
        timeout: ANTIGRAVITY_STATUS_TIMEOUT_MS,
      });
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ANTIGRAVITY_STATUS_TIMEOUT_MS);
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(cleanId)}`,
          {
            method: 'GET',
            headers: {
              'x-goog-api-key': cleanKey,
              'User-Agent': 'aistudio-build-antigravity',
            },
            signal: controller.signal,
          }
        );
        if (resp.status === 404) {
          return {
            ok: false,
            interactionId: cleanId,
            status: 'failed',
            httpStatus: 404,
            error: 'Antigravity interaction not found or expired (HTTP 404)',
          };
        }
        if (!resp.ok) {
          const errText = await resp.text().catch(() => '');
          const classified = classifyAntigravityError(new Error(errText || `HTTP ${resp.status}`), resp.status);
          return {
            ok: false,
            interactionId: cleanId,
            status: 'failed',
            httpStatus: classified.httpStatus,
            error: classified.message,
          };
        }
        interaction = await resp.json().catch(() => null);
      } finally {
        clearTimeout(timer);
      }
    }

    const extracted = extractAntigravityResponse(interaction);
    if (extracted.status === 'unknown') {
      return {
        ok: false,
        interactionId: extracted.id || cleanId,
        environmentId: extracted.environmentId,
        status: 'unknown',
        httpStatus: 502,
        error: 'Antigravity API returned a missing or invalid status.',
      };
    }
    return {
      ok: true,
      interactionId: extracted.id || cleanId,
      environmentId: extracted.environmentId,
      status: extracted.status,
      output: extracted.output,
      thoughts: extracted.thoughts,
      steps: extracted.steps,
      error: extracted.error,
    };
  } catch (err: any) {
    const classified = classifyAntigravityError(err);
    const isNotFound = classified.httpStatus === 404;
    return {
      ok: false,
      interactionId: cleanId,
      status: 'failed',
      httpStatus: classified.httpStatus,
      error: isNotFound
        ? 'Antigravity interaction not found or expired (HTTP 404)'
        : classified.message,
    };
  }
}

/**
 * Attempts real remote cancellation of an active Antigravity interaction.
 * Never pretends remote cancellation succeeded if the API does not confirm with HTTP 2xx.
 */
export async function cancelAntigravityInteraction(
  apiKey: string,
  interactionId: string
): Promise<AntigravityInteractionResult> {
  const cleanKey = String(apiKey || '').trim();
  const cleanId = String(interactionId || '').trim();
  if (!cleanKey || !cleanId) {
    return {
      ok: false,
      httpStatus: 400,
      status: 'unknown',
      error: 'API key and interaction ID required for cancellation.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(cleanId)}:cancel`,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': cleanKey,
          'User-Agent': 'aistudio-build-antigravity',
        },
        signal: controller.signal,
      }
    );
    if (!resp.ok) {
      return {
        ok: false,
        interactionId: cleanId,
        status: resp.status === 404 ? 'failed' : 'unknown',
        httpStatus: resp.status,
        error: `Remote cancellation was not confirmed by Antigravity API (HTTP ${resp.status}).`,
      };
    }
    return {
      ok: true,
      interactionId: cleanId,
      status: 'cancelled',
      httpStatus: resp.status,
    };
  } catch (err: any) {
    return {
      ok: false,
      interactionId: cleanId,
      status: 'unknown',
      httpStatus: 502,
      error: `Remote cancellation failed: ${err?.message || 'network error'}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

