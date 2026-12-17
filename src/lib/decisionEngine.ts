/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Background Decision Engine powered by nvidia/nemotron-3.5-decision-8b
 * Non-generative structured decision model for:
 * 1. Zero-keyword semantic data-source routing (OFFLINE_LLM | WIKIPEDIA | WEB_SEARCH)
 * 2. Intent classification scoring with confidence thresholds
 * 3. Background safety, prompt-injection & sensitive-data triage
 * 4. Model-tier & tool-gating routing
 */

export const NVIDIA_BACKGROUND_DECISION_MODEL = 'nvidia/nemotron-3.5-decision-8b';

export interface BackgroundDecisionKeys {
  nvidiaKey?: string;
  groqKey?: string;
  openrouterKey?: string;
  geminiKey?: string;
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
function extractJsonObjectFromText<T = any>(rawText: string): T | null {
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

/**
 * Unified background decision runner with strict 1500ms timeout budget.
 * Tries nvidia/nemotron-3.5-decision-8b on NVIDIA NIM first, falling back to
 * OpenRouter, Groq openai/gpt-oss-20b, and Gemini Flash-Lite.
 * Never throws, never crashes, and never blocks user chat.
 */
export async function runBackgroundDecision<T = any>(
  state: any,
  questions: string | Record<string, any>,
  keys?: BackgroundDecisionKeys,
  timeoutMs: number = 1500
): Promise<T | null> {
  const activeTimeout = Math.min(Math.max(300, timeoutMs), 3000);
  const deadline = Date.now() + activeTimeout;

  const resolvedNvidia = (keys?.nvidiaKey || process.env.NVIDIA_API_KEY || '').trim();
  const resolvedGroq = (keys?.groqKey || process.env.GROQ_API_KEY || '').trim();
  const resolvedOpenRouter = (keys?.openrouterKey || process.env.OPENROUTER_API_KEY || '').trim();
  const resolvedGemini = (keys?.geminiKey || process.env.GEMINI_API_KEY || '').trim();

  const systemInstruction =
    'You are a high-speed non-generative structured decision engine. Analyze the provided state against the decision questions/rubric and output STRICT JSON only without explanation, markdown code blocks, or preamble.';

  const statePayload =
    typeof state === 'string'
      ? state.slice(0, 4000)
      : JSON.stringify(state || {}).slice(0, 4000);

  const questionPayload =
    typeof questions === 'string'
      ? questions
      : JSON.stringify(questions || {});

  const promptContent = `[INPUT_STATE]\n${statePayload}\n\n[DECISION_QUESTION_AND_SCHEMA]\n${questionPayload}`;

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

  // 1. Primary: NVIDIA NIM nvidia/nemotron-3.5-decision-8b
  if (resolvedNvidia) {
    const result = await executeWithRemainingBudget(async (signal) => {
      const resp = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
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
      });
      if (!resp.ok) {
        // Retry without response_format if rejected
        if (resp.status === 400) {
          const retryResp = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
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
          });
          if (!retryResp.ok) return null;
          const retryData: any = await retryResp.json().catch(() => null);
          const raw = retryData?.choices?.[0]?.message?.content || '';
          return extractJsonObjectFromText<T>(raw);
        }
        return null;
      }
      const data: any = await resp.json().catch(() => null);
      const raw = data?.choices?.[0]?.message?.content || '';
      return extractJsonObjectFromText<T>(raw);
    });
    if (result) return result;
  }

  // 2. Fallback 1: OpenRouter with nemotron-3.5-decision-8b or verified free decision fallback
  if (resolvedOpenRouter) {
    const result = await executeWithRemainingBudget(async (signal) => {
      const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resolvedOpenRouter}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://omniagent.local',
          'X-Title': 'OmniAgent Background Decision',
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
      });
      if (!resp.ok) return null;
      const data: any = await resp.json().catch(() => null);
      const raw = data?.choices?.[0]?.message?.content || '';
      return extractJsonObjectFromText<T>(raw);
    });
    if (result) return result;
  }

  // 3. Fallback 2: Groq with openai/gpt-oss-20b or llama-3.1-8b-instant JSON mode
  if (resolvedGroq) {
    const result = await executeWithRemainingBudget(async (signal) => {
      const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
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
      });
      if (!resp.ok) {
        // Fallback to llama-3.1-8b-instant if gpt-oss-20b rejects
        const fallbackResp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resolvedGroq}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'llama-3.1-8b-instant',
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: promptContent },
            ],
            temperature: 0.05,
            max_tokens: 280,
            response_format: { type: 'json_object' },
          }),
          signal,
        });
        if (!fallbackResp.ok) return null;
        const fbData: any = await fallbackResp.json().catch(() => null);
        const raw = fbData?.choices?.[0]?.message?.content || '';
        return extractJsonObjectFromText<T>(raw);
      }
      const data: any = await resp.json().catch(() => null);
      const raw = data?.choices?.[0]?.message?.content || '';
      return extractJsonObjectFromText<T>(raw);
    });
    if (result) return result;
  }

  // 4. Fallback 3: Gemini Flash-Lite with JSON output
  if (resolvedGemini) {
    const result = await executeWithRemainingBudget(async (signal) => {
      const resp = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': resolvedGemini,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: 'user', parts: [{ text: promptContent }] }],
            generationConfig: {
              temperature: 0.05,
              maxOutputTokens: 280,
              responseMimeType: 'application/json',
            },
          }),
          signal,
        }
      );
      if (!resp.ok) return null;
      const data: any = await resp.json().catch(() => null);
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
          .join('') || '';
      return extractJsonObjectFromText<T>(text);
    });
    if (result) return result;
  }

  return null;
}
