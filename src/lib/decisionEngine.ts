/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Background Decision Engine
 * Primary: Google Gemini Decisions API (gemini-decision-2 via v1beta)
 * Fallback 1: NVIDIA NIM (nvidia/nemotron-3.5-decision-8b)
 * Fallback 2: Fast JSON classification via Groq (openai/gpt-oss-20b) or Gemini (gemini-3.5-flash-lite)
 */

import { NVIDIA_BACKGROUND_DECISION_MODEL } from './nvidiaGateway.ts';
import { governedFetch } from './upstreamGovernor.ts';

export const GEMINI_DECISION_MODEL = 'gemini-decision-2';
export { NVIDIA_BACKGROUND_DECISION_MODEL };

export interface BackgroundDecisionKeys {
  geminiKey?: string;
  nvidiaKey?: string;
  groqKey?: string;
  openrouterKey?: string;
}

export interface BackgroundSafetyResult {
  isSafe: boolean;
  riskScore: number;
  threatType?: string;
  reason: string;
}

export interface BackgroundDataSourceDecision {
  route: 'OFFLINE_LLM' | 'WIKIPEDIA' | 'WEB_SEARCH';
  searchQuery: string;
  wikiSubject: string;
  needsFresh24h: boolean;
}

export interface BackgroundIntentResult {
  intent: string;
  englishEditInstruction?: string;
  confidence: number;
  reason: string;
}

export interface BackgroundComplexityDecision {
  complexity: 'fast_chat' | 'large_coding' | 'deep_reasoning' | 'vision';
  shouldAttachTools: boolean;
  recommendedTemperature: number;
  recommendedMaxTokens: number;
  reason: string;
}

/**
 * Extracts a JSON object from raw LLM text, stripping think tags, markdown code blocks, and leading/trailing whitespace.
 */
function extractJsonObjectFromText<T = Record<string, unknown>>(rawText: string): T | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const clean = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();

  const firstBrace = clean.indexOf('{');
  const lastBrace = clean.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }

  const jsonSubstring = clean.slice(firstBrace, lastBrace + 1);
  try {
    return JSON.parse(jsonSubstring) as T;
  } catch {
    return null;
  }
}

interface DecisionQuestionSpec {
  type: 'noul' | 'choice' | 'score';
  instructions: string;
  [key: string]: unknown;
}

function isStructuredDecisionQuestionMap(obj: unknown): obj is Record<string, DecisionQuestionSpec> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const entries = Object.entries(obj as Record<string, unknown>);
  if (entries.length === 0) return false;
  return entries.every(([, val]) => {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
    const spec = val as { type?: unknown; instructions?: unknown };
    return (
      (spec.type === 'noul' || spec.type === 'choice' || spec.type === 'score') &&
      typeof spec.instructions === 'string' &&
      spec.instructions.trim().length > 0
    );
  });
}

function buildGeminiDecisionQuestions(
  questions: string | Record<string, unknown>
): Record<string, DecisionQuestionSpec> | null {
  if (isStructuredDecisionQuestionMap(questions)) {
    return questions;
  }
  if (typeof questions === 'string') {
    const trimmed = questions.trim();
    if (!trimmed) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isStructuredDecisionQuestionMap(parsed)) {
        return parsed;
      }
    } catch {
      // plain-text question string
    }
    return {
      decision: {
        type: 'noul',
        instructions: trimmed.slice(0, 2000),
      },
    };
  }
  if (questions && typeof questions === 'object') {
    const serialized = JSON.stringify(questions).slice(0, 2000);
    if (!serialized || serialized === '{}') return null;
    return {
      decision: {
        type: 'noul',
        instructions: serialized,
      },
    };
  }
  return null;
}

export interface BackgroundDecisionStateObject {
  text?: string;
  prompt?: string;
  images?: Array<string | { data?: string; mimeType?: string }>;
  [key: string]: unknown;
}

/**
 * Unified background decision runner with strict 1500ms timeout budget.
 * Priority order:
 * 1) Primary: Google Gemini Decisions API (gemini-decision-2 via v1beta) with multimodal support
 * 2) Fallback 1: NVIDIA NIM (nvidia/nemotron-3.5-decision-8b)
 * 3) Fallback 2: Fast JSON classification via Groq (openai/gpt-oss-20b) or Gemini (gemini-3.5-flash-lite)
 * 4) Final Fallback: Clean null return if all fail or time out
 */
export async function runBackgroundDecision<T = Record<string, unknown>>(
  state: string | BackgroundDecisionStateObject,
  questions: string | Record<string, unknown>,
  keys?: BackgroundDecisionKeys,
  timeoutMs: number = 1500
): Promise<T | null> {
  const activeTimeout = Math.min(Math.max(50, timeoutMs), 3000);
  const deadline = Date.now() + activeTimeout;

  const envGemini = typeof process !== 'undefined' ? process.env?.GEMINI_API_KEY || '' : '';
  const envNvidia = typeof process !== 'undefined' ? process.env?.NVIDIA_API_KEY || '' : '';
  const envGroq = typeof process !== 'undefined' ? process.env?.GROQ_API_KEY || '' : '';
  const resolvedGemini = (keys?.geminiKey || envGemini).trim();
  const resolvedNvidia = (keys?.nvidiaKey || envNvidia).trim();
  const resolvedGroq = (keys?.groqKey || envGroq).trim();

  const systemInstruction =
    'You are a high-speed non-generative structured decision engine. Analyze the provided state against the decision questions/rubric and output STRICT JSON only without explanation, markdown code blocks, or preamble.';

  let stateText = '';
  let imageParts: Array<{ mimeType: string; data: string }> = [];

  if (typeof state === 'string') {
    stateText = state.slice(0, 4000);
  } else if (state && typeof state === 'object') {
    if (typeof state.text === 'string') {
      stateText = state.text.slice(0, 4000);
    } else if (typeof state.prompt === 'string') {
      stateText = state.prompt.slice(0, 4000);
    } else {
      stateText = JSON.stringify(state).slice(0, 4000);
    }
    if (Array.isArray(state.images)) {
      imageParts = state.images
        .map((img) => {
          if (typeof img === 'string') {
            const m = img.match(/^data:(image\/[a-zA-Z+-]+);base64,(.+)$/);
            if (m) return { mimeType: m[1], data: m[2] };
            return { mimeType: 'image/jpeg', data: img };
          }
          if (img && typeof img.data === 'string') {
            return { mimeType: img.mimeType || 'image/jpeg', data: img.data };
          }
          return null;
        })
        .filter((part): part is { mimeType: string; data: string } => Boolean(part));
    }
  }

  const questionPayload =
    typeof questions === 'string'
      ? questions
      : JSON.stringify(questions || {});

  const promptContent = `[INPUT_STATE]\n${stateText}\n\n[DECISION_QUESTION_AND_SCHEMA]\n${questionPayload}`;

  const executeWithRemainingBudget = async <R>(
    fn: (signal: AbortSignal) => Promise<R>
  ): Promise<R | null> => {
    const remaining = deadline - Date.now();
    if (remaining <= 25) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort(new Error('Background decision deadline reached'));
      } catch {
        // ignore abort error
      }
    }, remaining);
    try {
      return await fn(controller.signal);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // 1. Primary: Google Gemini Decisions API (gemini-decision-2 via v1beta)
  if (resolvedGemini && stateText.trim().length > 0) {
    const geminiQuestions = buildGeminiDecisionQuestions(questions);
    if (geminiQuestions) {
      const result = await executeWithRemainingBudget(async (signal) => {
        const bodyPayload: Record<string, unknown> = {
          model: GEMINI_DECISION_MODEL,
          input: imageParts.length > 0 ? { text: stateText, images: imageParts } : stateText,
          questions: geminiQuestions,
        };
        const resp = await governedFetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': resolvedGemini,
            'User-Agent': 'aistudio-build',
          },
          body: JSON.stringify(bodyPayload),
          signal,
        }, { provider: 'gemini', model: GEMINI_DECISION_MODEL });
        if (!resp.ok) return null;
        const data = (await resp.json().catch(() => null)) as { answers?: unknown } | null;
        if (data?.answers && typeof data.answers === 'object' && Object.keys(data.answers).length > 0) {
          return data.answers as T;
        }
        return null;
      });
      if (result) return result;
    }
  }

  // 2. Fallback 1: NVIDIA NIM (nvidia/nemotron-3.5-decision-8b)
  if (resolvedNvidia) {
    const result = await executeWithRemainingBudget(async (signal) => {
      const resp = await governedFetch(
        'https://integrate.api.nvidia.com/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resolvedNvidia}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: NVIDIA_BACKGROUND_DECISION_MODEL,
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: promptContent },
            ],
            temperature: 0.05,
            max_tokens: 280,
            response_format: { type: 'json_object' },
          }),
          signal,
        },
        { provider: 'nvidia', model: NVIDIA_BACKGROUND_DECISION_MODEL }
      );
      if (!resp.ok) {
        if (resp.status === 400) {
          const retryResp = await governedFetch(
            'https://integrate.api.nvidia.com/v1/chat/completions',
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${resolvedNvidia}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model: NVIDIA_BACKGROUND_DECISION_MODEL,
                messages: [
                  { role: 'system', content: systemInstruction },
                  { role: 'user', content: promptContent },
                ],
                temperature: 0.05,
                max_tokens: 280,
              }),
              signal,
            },
            { provider: 'nvidia', model: NVIDIA_BACKGROUND_DECISION_MODEL }
          );
          if (!retryResp.ok) return null;
          const retryData = (await retryResp.json().catch(() => null)) as {
            choices?: Array<{ message?: { content?: string } }>;
          } | null;
          const raw = retryData?.choices?.[0]?.message?.content || '';
          return extractJsonObjectFromText<T>(raw);
        }
        return null;
      }
      const data = (await resp.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const raw = data?.choices?.[0]?.message?.content || '';
      return extractJsonObjectFromText<T>(raw);
    });
    if (result) return result;
  }

  // 3. Fallback 2: Fast JSON classification via Groq (openai/gpt-oss-20b) or Gemini (gemini-3.5-flash-lite)
  if (resolvedGroq) {
    const result = await executeWithRemainingBudget(async (signal) => {
      const resp = await governedFetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resolvedGroq}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-20b',
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: promptContent },
          ],
          temperature: 0.05,
          max_tokens: 280,
          response_format: { type: 'json_object' },
        }),
        signal,
      }, { provider: 'groq', model: 'openai/gpt-oss-20b' });
      if (!resp.ok) return null;
      const data = (await resp.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const raw = data?.choices?.[0]?.message?.content || '';
      return extractJsonObjectFromText<T>(raw);
    });
    if (result) return result;
  }

  if (resolvedGemini) {
    const result = await executeWithRemainingBudget(async (signal) => {
      const resp = await governedFetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': resolvedGemini,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `${systemInstruction}\n\n${promptContent}` }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.05,
            maxOutputTokens: 280,
          },
        }),
        signal,
      }, { provider: 'gemini', model: 'gemini-3.5-flash-lite' });
      if (!resp.ok) return null;
      const data = (await resp.json().catch(() => null)) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      } | null;
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      return extractJsonObjectFromText<T>(raw);
    });
    if (result) return result;
  }

  // 4. Final Fallback: Return null cleanly if all fail or time out
  return null;
}
