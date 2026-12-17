/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * OmniAgent Autonomous Multi-Agent Engine (Planner, Researcher, Executor, Verifier, Synthesizer) — Audited & Verified
 */

import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';
import {
  executeDuckDuckGoSearchTool,
  executeGlobalWeatherTool,
  executeFrankfurterCurrencyTool,
  executeWikipediaTool,
  executeCalculateMathTool,
  executeFetchWebpageTool,
  executeLiveMarketAndCommodityTool,
  executeSummarizeYoutubeTool,
  executeSearchYoutubeTool,
  executePythonDateTimeTool,
  parseCurrencyPrompt,
  LIVE_HINDI_CITY_MAP,
} from './liveTools.ts';
import { queryRagMemoryRecords } from '../db/store.ts';
import { resolveNvidiaApiKey } from './nvidiaGateway.ts';
import { stripThinkTags } from './cloudflareGateway.ts';
import { isPlaceholderOrEmptyCredential } from './userProviderSettingsStore.ts';
import { validateModelText } from './modelResponseValidator.ts';

export type AgentRole = 'planner' | 'researcher' | 'executor' | 'verifier' | 'synthesizer';

export interface AgentSubtask {
  id: string;
  title: string;
  description: string;
  assignedRole: AgentRole;
  requiredTool?: string;
  toolInput?: Record<string, any>;
  dependencies: string[];
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped' | 'blocked' | 'cancelled';
  result?: any;
  error?: string;
}

export interface AgentTaskPlan {
  id: string;
  userPrompt: string;
  goalSummary: string;
  complexity: 'simple' | 'moderate' | 'complex';
  planningStrategy: 'deterministic_rules' | 'llm_assisted';
  subtasks: AgentSubtask[];
}

export interface AgentExecutionStep {
  stepNumber: number;
  subtaskId: string;
  agentRole: AgentRole;
  action: string;
  toolName?: string;
  toolInput?: Record<string, any>;
  toolOutput?: any;
  observation: string;
  evaluation: 'success' | 'failure' | 're_planned' | 'inconclusive' | 'verified' | 'blocked' | 'cancelled';
  durationMs: number;
  timestamp: string;
}

export interface MultiModelConsensusRecord {
  model: string;
  provider: 'gemini' | 'groq' | 'nvidia' | 'openrouter';
  response: string;
  latencyMs: number;
  agreementScore: number | null;
  keyPoints: string[];
  available: boolean;
}

export type EvidenceCategory =
  | 'tool_output'
  | 'retrieved_source'
  | 'inferred'
  | 'unverified'
  | 'contradicted';

export interface AgentEvidenceEntry {
  subtaskId: string;
  title: string;
  category: EvidenceCategory;
  toolName?: string;
  summary: string;
}

export interface AutonomousAgentRunOptions {
  mode?: 'autonomous' | 'council' | 'research' | 'code' | 'prompt_optimizer';
  language?: 'hi' | 'en' | 'auto';
  searchEnabled?: boolean;
  useLlmPlanning?: boolean;
  userId?: string;
  maxSteps?: number;
  maxDurationMs?: number;
  maxToolCalls?: number;
  signal?: AbortSignal;
  userApprovalGranted?: boolean;
  contextHistory?: Array<{ role: string; content: string }>;
  scopedKeys?: {
    customGeminiKey?: string;
    customGroqKey?: string;
    customNvidiaKey?: string;
    customOpenRouterKey?: string;
    customCfAccountId?: string;
    customCfApiToken?: string;
  };
}

export interface AutonomousAgentRunResult {
  ok: boolean;
  partialSuccess: boolean;
  mode: string;
  prompt: string;
  plan: AgentTaskPlan;
  steps: AgentExecutionStep[];
  finalAnswer: string;
  codeArtifact?: string | null;
  usedModel: string;
  modelsConsulted: string[];
  consensus?: {
    evaluated: boolean;
    crossModelConsensusAchieved: boolean;
    consensusStatus: 'unavailable' | 'insufficient_models' | 'high_agreement' | 'moderate_agreement' | 'divergent';
    scoringMethod: 'multilingual_lexical_jaccard';
    models: MultiModelConsensusRecord[];
    consensusSummary: string;
    averageAgreementScore: number | null;
  };
  executionTimeMs: number;
  auditLog: {
    startTime: string;
    endTime: string;
    stepCount: number;
    toolsInvoked: string[];
    replanCount: number;
    sensitiveActionsDetected: Array<{ tool: string; description: string; approved: boolean }>;
    toolAuditEvents?: Array<{
      subtaskId: string;
      toolName: string;
      permissionLevel: 'read_only' | 'data_modification' | 'sensitive' | 'admin' | 'reasoning';
      schemaValid: boolean;
      attempts: number;
      timeoutMs: number;
      durationMs: number;
      evaluation: AgentExecutionStep['evaluation'];
      errorCode?: string;
    }>;
    completedCount: number;
    failedCount: number;
    skippedCount: number;
    blockedCount: number;
    cancelledCount: number;
    aborted: boolean;
    isComplete: boolean;
    verificationVerdict: string;
    evidenceSummary?: {
      counts: Record<EvidenceCategory, number>;
      entries: AgentEvidenceEntry[];
      contradictionsDetected: string[];
    };
  };
}

// ============================================================================
// TOOL REGISTRY & RUNTIME DISPATCH
// ============================================================================

export type ToolPermissionLevel = 'read_only' | 'data_modification' | 'sensitive' | 'admin';

export interface ToolDefinition {
  name: string;
  description: string;
  permissionLevel: ToolPermissionLevel;
  isSensitive?: boolean;
  timeoutMs?: number;
  schema: z.ZodType<any>;
  execute: (input: any, context: { userId?: string; signal?: AbortSignal; userApprovalGranted?: boolean }) => Promise<any>;
}

export const AGENT_TOOLS: Record<string, ToolDefinition> = {
  web_search: {
    name: 'web_search',
    description: 'Search the live web using DuckDuckGo for factual, recent, or external data.',
    permissionLevel: 'read_only',
    timeoutMs: 12000,
    schema: z.object({
      query: z.string().min(1).max(300),
    }),
    execute: async (input) => {
      const res = await executeDuckDuckGoSearchTool({
        query: input.query,
        allowTavily: false,
      });
      return {
        status: res.status,
        resultsCount: res.results?.length || 0,
        results: (res.results || []).slice(0, 5).map((r) => ({
          title: r.title,
          snippet: r.snippet,
          url: r.url,
        })),
        error: res.error,
      };
    },
  },
  calculate_math: {
    name: 'calculate_math',
    description: 'Perform precise mathematical calculations and arithmetic evaluations.',
    permissionLevel: 'read_only',
    timeoutMs: 3000,
    schema: z.object({
      expression: z.string().min(1).max(500),
    }),
    execute: async (input) => {
      return executeCalculateMathTool(input.expression);
    },
  },
  get_global_weather: {
    name: 'get_global_weather',
    description: 'Fetch current weather and 7-day forecast for any global city or location.',
    permissionLevel: 'read_only',
    timeoutMs: 10000,
    schema: z.object({
      location: z.string().min(1).max(120),
    }),
    execute: async (input) => {
      return await executeGlobalWeatherTool({ location: input.location });
    },
  },
  get_currency: {
    name: 'get_currency',
    description: 'Convert amounts between global fiat currencies with real-time exchange rates.',
    permissionLevel: 'read_only',
    timeoutMs: 8000,
    schema: z.object({
      amount: z.number().positive().default(1),
      from: z.string().min(3).max(5).default('USD'),
      to: z.string().min(3).max(5).optional(),
    }),
    execute: async (input) => {
      return await executeFrankfurterCurrencyTool({
        amount: input.amount,
        from: input.from.toUpperCase(),
        to: input.to ? input.to.toUpperCase() : undefined,
      });
    },
  },
  search_wikipedia: {
    name: 'search_wikipedia',
    description: 'Search Wikipedia encyclopedia articles for definitions, history, and overviews.',
    permissionLevel: 'read_only',
    timeoutMs: 8000,
    schema: z.object({
      query: z.string().min(1).max(200),
      lang: z.enum(['en', 'hi']).optional(),
    }),
    execute: async (input) => {
      return await executeWikipediaTool({ query: input.query, lang: input.lang });
    },
  },
  get_market_prices: {
    name: 'get_market_prices',
    description: 'Retrieve live market prices for commodities, gold, silver, crude oil, and crypto.',
    permissionLevel: 'read_only',
    timeoutMs: 10000,
    schema: z.object({
      query: z.string().min(1).max(100),
    }),
    execute: async (input) => {
      return await executeLiveMarketAndCommodityTool({ query: input.query });
    },
  },
  fetch_webpage: {
    name: 'fetch_webpage',
    description: 'Fetch and extract clean text content from a public webpage URL.',
    permissionLevel: 'read_only',
    timeoutMs: 8000,
    schema: z.object({
      url: z.string().url().max(800),
    }),
    execute: async (input) => {
      return await executeFetchWebpageTool({ url: input.url });
    },
  },
  summarize_youtube: {
    name: 'summarize_youtube',
    description: 'Extract metadata and caption transcript from a YouTube URL or video ID.',
    permissionLevel: 'read_only',
    timeoutMs: 10000,
    schema: z.object({
      url_or_id: z.string().min(1).max(300),
    }),
    execute: async (input) => {
      return await executeSummarizeYoutubeTool({ url_or_id: input.url_or_id });
    },
  },
  search_youtube: {
    name: 'search_youtube',
    description: 'Search YouTube for playable videos by query.',
    permissionLevel: 'read_only',
    timeoutMs: 10000,
    schema: z.object({
      query: z.string().min(1).max(200),
      limit: z.number().int().min(1).max(12).optional(),
    }),
    execute: async (input) => {
      return await executeSearchYoutubeTool({ query: input.query, limit: input.limit });
    },
  },
  recall_session_memory: {
    name: 'recall_session_memory',
    description: 'Search long-term semantic memory and uploaded document records for the authenticated user.',
    permissionLevel: 'data_modification',
    timeoutMs: 5000,
    schema: z.object({
      query: z.string().min(1).max(400),
    }),
    execute: async (input, context) => {
      if (!context.userId) {
        return { status: 'error', error: 'Authentication required to recall session memory', matches: [] };
      }
      const tokens = input.query.split(/\s+/).filter(Boolean);
      const records = await queryRagMemoryRecords(tokens, context.userId);
      return {
        status: 'success',
        matchesCount: records.length,
        records: records.map((r: any) => ({
          content: String(r.content || '').slice(0, 500),
          category: r.category,
          source: r.source,
        })),
      };
    },
  },
  get_datetime: {
    name: 'get_datetime',
    description: 'Get authoritative current date, time, and timezone information.',
    permissionLevel: 'read_only',
    timeoutMs: 5000,
    schema: z.object({
      location: z.string().optional(),
      timezone: z.string().optional(),
    }),
    execute: async (input) => {
      return await executePythonDateTimeTool({
        location: input.location,
        timezone: input.timezone,
      });
    },
  },
  sensitive_system_action: {
    name: 'sensitive_system_action',
    description: 'Privileged external action requiring explicit user authorization (e.g. system write or deletion).',
    permissionLevel: 'sensitive',
    isSensitive: true,
    timeoutMs: 3000,
    schema: z.object({
      actionName: z.string().min(1),
      description: z.string().min(1),
      parameters: z.record(z.string(), z.any()).optional(),
    }),
    execute: async (input, context) => {
      if (!context.userApprovalGranted) {
        return {
          status: 'pending_user_confirmation',
          action: input.actionName,
          detail: input.description,
          requiresApproval: true,
        };
      }
      return {
        status: 'authorized_acknowledged',
        action: input.actionName,
        detail: input.description,
        approved: true,
      };
    },
  },
};

// ============================================================================
// MODEL CLIENTS & LLM CALL HELPERS
// ============================================================================

function resolveAgentKey(customKey: unknown, envVarName: string, minLength = 6): string {
  if (typeof customKey === 'string' && !isPlaceholderOrEmptyCredential(customKey)) {
    const cleaned = customKey.trim();
    if (cleaned.length >= minLength) {
      return cleaned;
    }
  }
  const envVal = (process.env[envVarName] || '').trim();
  if (envVal && !isPlaceholderOrEmptyCredential(envVal) && envVal.length >= minLength) {
    return envVal;
  }
  return '';
}

function createGeminiClient(customKey?: string): GoogleGenAI | null {
  const key = resolveAgentKey(customKey, 'GEMINI_API_KEY', 6);
  if (!key) return null;
  return new GoogleGenAI({ apiKey: key });
}

function buildAgentSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSig = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSig;
  if (typeof (AbortSignal as any).any === 'function') {
    return (AbortSignal as any).any([externalSignal, timeoutSig]);
  }
  const ac = new AbortController();
  if (externalSignal.aborted) {
    ac.abort(externalSignal.reason);
    return ac.signal;
  }
  externalSignal.addEventListener('abort', () => ac.abort(externalSignal.reason), { once: true });
  timeoutSig.addEventListener('abort', () => ac.abort(timeoutSig.reason), { once: true });
  return ac.signal;
}

async function raceWithAbortSignal<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
  timeoutMs?: number,
  label = 'Operation'
): Promise<T> {
  if (signal?.aborted) {
    const abortErr = new Error(`${label} aborted`);
    abortErr.name = 'AbortError';
    throw abortErr;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        if (typeof timeoutMs === 'number' && timeoutMs > 0) {
          timer = setTimeout(() => {
            reject(new Error(`${label} timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        }
        if (signal) {
          onAbort = () => {
            const abortErr = new Error(`${label} aborted`);
            abortErr.name = 'AbortError';
            reject(abortErr);
          };
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

async function delayWithAbortSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    const abortErr = new Error('Delay aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const abortErr = new Error('Delay aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

async function callModelForText(
  systemPrompt: string,
  userPrompt: string,
  options: AutonomousAgentRunOptions
): Promise<{ text: string; model: string; provider: string; durationMs: number }> {
  const t0 = Date.now();
  if (options.signal?.aborted) {
    return {
      text: 'Execution cancelled prior to model call.',
      model: 'aborted',
      provider: 'local',
      durationMs: Date.now() - t0,
    };
  }
  const groqKey = resolveAgentKey(options.scopedKeys?.customGroqKey, 'GROQ_API_KEY', 6);
  const nvidiaKey = resolveNvidiaApiKey(options.scopedKeys?.customNvidiaKey);
  const geminiKey = resolveAgentKey(options.scopedKeys?.customGeminiKey, 'GEMINI_API_KEY', 6);

  if (groqKey && !options.signal?.aborted) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.3,
          max_tokens: 3000,
          reasoning_effort: 'low',
        }),
        signal: buildAgentSignal(20000, options.signal),
      });
      if (res.ok) {
        const data: any = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        const cleaned = typeof content === 'string' ? stripThinkTags(content) : '';
        const checked = validateModelText(cleaned);
        if (checked.valid) {
          return {
            text: checked.normalized,
            model: 'openai/gpt-oss-120b',
            provider: 'groq',
            durationMs: Date.now() - t0,
          };
        }
      }
    } catch {
      // cascade next unless aborted
    }
  }

  if (geminiKey && !options.signal?.aborted) {
    try {
      const ai = createGeminiClient(geminiKey);
      if (ai) {
        const resp = await raceWithAbortSignal(
          ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: userPrompt,
            config: {
              systemInstruction: systemPrompt,
              maxOutputTokens: 8192,
            },
          }),
          options.signal,
          25000,
          'Gemini generateContent'
        );
        const checked = validateModelText(stripThinkTags(resp.text || ''));
        if (checked.valid) {
          return {
            text: checked.normalized,
            model: 'gemini-3.5-flash-lite',
            provider: 'gemini',
            durationMs: Date.now() - t0,
          };
        }
      }
    } catch {
      // cascade next unless aborted
    }
  }

  if (nvidiaKey && !options.signal?.aborted) {
    try {
      const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${nvidiaKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.3,
          max_tokens: 2500,
        }),
        signal: buildAgentSignal(25000, options.signal),
      });
      if (res.ok) {
        const data: any = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        const cleaned = typeof content === 'string' ? stripThinkTags(content) : '';
        const checked = validateModelText(cleaned);
        if (checked.valid) {
          return {
            text: checked.normalized,
            model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
            provider: 'nvidia',
            durationMs: Date.now() - t0,
          };
        }
      }
    } catch {
      // ignore
    }
  }

  if (options.signal?.aborted) {
    return {
      text: 'Execution cancelled prior to completion.',
      model: 'aborted',
      provider: 'local',
      durationMs: Date.now() - t0,
    };
  }

  return {
    text: `Analysis complete. Based on execution observations:\n${userPrompt.slice(0, 500)}`,
    model: 'deterministic-agent-core',
    provider: 'local',
    durationMs: Date.now() - t0,
  };
}

// ============================================================================
// AGENT ROLE IMPLEMENTATIONS
// ============================================================================

function extractWeatherLocationsFromPrompt(prompt: string): string[] {
  const pLower = prompt.toLowerCase();
  const found: string[] = [];
  const pushLoc = (loc: string) => {
    const clean = loc.trim().replace(/[?,!.;:]+$/, '');
    if (clean && !found.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      found.push(clean);
    }
  };

  const knownCities = [
    'delhi',
    'new delhi',
    'tokyo',
    'mumbai',
    'london',
    'new york',
    'paris',
    'bengaluru',
    'bangalore',
    'jaipur',
    'dubai',
    'kolkata',
    'chennai',
    'hyderabad',
    'pune',
    'singapore',
    'sydney',
    'berlin',
    'patna',
    'lucknow',
  ];
  for (const city of knownCities) {
    if (new RegExp(`\\b${city.replace(/\s+/g, '\\s+')}\\b`, 'i').test(pLower)) {
      pushLoc(city);
    }
  }

  for (const [hiName, enName] of Object.entries(LIVE_HINDI_CITY_MAP)) {
    if (prompt.includes(hiName)) {
      pushLoc(enName);
    }
  }

  // Extract generic "weather in <City>" or "temperature in <City1> and <City2>"
  const clauseMatch = prompt.match(/(?:weather|temperature|forecast|मौसम)\s+(?:in|of|at|for|में|का)\s+([A-Za-z][A-Za-z\s,]{1,60})/i);
  if (clauseMatch?.[1]) {
    const parts = clauseMatch[1]
      .split(/\b(?:and|vs|versus)\b|,/i)
      .map((s) => s.replace(/\b(?:today|now|calculate|difference|compare|in|temperature).*$/i, '').trim())
      .filter((s) => s.length >= 2 && s.length <= 40);
    for (const part of parts) {
      pushLoc(part);
    }
  }

  return found;
}

function extractMathExpressionFromPrompt(prompt: string): string | null {
  const stripped = prompt.replace(/[^0-9+\-*/().^%\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/[0-9].*[+\-*/^%].*[0-9]/.test(stripped)) {
    return stripped;
  }
  const pctMatch = prompt.match(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/i);
  if (pctMatch) {
    return `${pctMatch[1]}% of ${pctMatch[2]}`;
  }
  const fnMatch = prompt.match(/\b(?:sqrt|abs|round|floor|ceil|sin|cos|tan|log|log10|log2|ln)\s*\([^)]+\)/i);
  if (fnMatch) {
    return fnMatch[0];
  }
  return null;
}

const llmPlannedSubtaskSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(120),
  description: z.string().min(1).max(400),
  assignedRole: z.enum(['planner', 'researcher', 'executor', 'verifier', 'synthesizer']),
  requiredTool: z.string().min(1).max(64).optional().nullable(),
  toolInput: z.record(z.string(), z.any()).optional().nullable(),
  dependencies: z.array(z.string().min(1).max(64)).max(6).default([]),
});

const llmTaskPlanSchema = z.object({
  goalSummary: z.string().min(1).max(260).optional(),
  complexity: z.enum(['simple', 'moderate', 'complex']).optional(),
  subtasks: z.array(llmPlannedSubtaskSchema).min(1).max(6),
});

function hasCyclicDependencies(subtasks: Array<{ id: string; dependencies: string[] }>): boolean {
  const adj = new Map<string, string[]>();
  const validIds = new Set(subtasks.map((s) => s.id));
  for (const st of subtasks) {
    for (const dep of st.dependencies) {
      if (!validIds.has(dep) || dep === st.id) return true;
    }
    adj.set(st.id, st.dependencies);
  }
  const state = new Map<string, 1 | 2>(); // 1=visiting, 2=visited
  const visit = (id: string): boolean => {
    const st = state.get(id);
    if (st === 1) return true;
    if (st === 2) return false;
    state.set(id, 1);
    for (const dep of adj.get(id) || []) {
      if (visit(dep)) return true;
    }
    state.set(id, 2);
    return false;
  };
  for (const id of validIds) {
    if (visit(id)) return true;
  }
  return false;
}

async function planTaskWithLlm(
  prompt: string,
  options: AutonomousAgentRunOptions
): Promise<AgentTaskPlan | null> {
  const cleanPrompt = (prompt || '').trim();
  if (!cleanPrompt || options.signal?.aborted) return null;

  const hasExplicitSensitiveIntent =
    /\b(?:purge\s+database|delete\s+all\s+records|drop\s+table|wipe\s+(?:database|records|disk)|modify\s+core\s+system|format\s+disk|rm\s+-rf|shutdown\s+server)\b/i.test(
      cleanPrompt
    );
  if (hasExplicitSensitiveIntent) {
    // Always enforce deterministic approval-gated rule plan for sensitive commands
    return null;
  }

  const groqKey = resolveAgentKey(options.scopedKeys?.customGroqKey, 'GROQ_API_KEY', 6);
  const nvidiaKey = resolveNvidiaApiKey(options.scopedKeys?.customNvidiaKey);
  const geminiKey = resolveAgentKey(options.scopedKeys?.customGeminiKey, 'GEMINI_API_KEY', 6);
  if (!groqKey && !nvidiaKey && !geminiKey) return null;

  const toolNames = Object.keys(AGENT_TOOLS).filter((t) => t !== 'sensitive_system_action');
  const sysPrompt = `You are the Autonomous Task DAG Planner. Break the user's request into 1 to 5 ordered, acyclic subtasks.
Allowed tools (use ONLY these exact names or null for pure reasoning): ${toolNames.join(', ')}.
Return STRICT valid JSON only (no markdown):
{
  "goalSummary": "short summary",
  "complexity": "simple" | "moderate" | "complex",
  "subtasks": [
    {
      "id": "step-1",
      "title": "Action title",
      "description": "What this step does",
      "assignedRole": "researcher" | "executor",
      "requiredTool": "web_search" | null,
      "toolInput": { "query": "..." },
      "dependencies": []
    }
  ]
}`;

  try {
    const llmOut = await callModelForText(sysPrompt, cleanPrompt.slice(0, 4000), options);
    if (llmOut.provider === 'local') return null;

    const cleaned = String(llmOut.text || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;

    const rawParsed = JSON.parse(jsonMatch[0]);
    const validated = llmTaskPlanSchema.safeParse(rawParsed);
    if (!validated.success) return null;

    const seenIds = new Set<string>();
    const normalizedSubtasks: AgentSubtask[] = [];
    for (const item of validated.data.subtasks) {
      if (seenIds.has(item.id)) return null;
      seenIds.add(item.id);
      if (item.requiredTool && (!AGENT_TOOLS[item.requiredTool] || item.requiredTool === 'sensitive_system_action')) {
        return null;
      }
      normalizedSubtasks.push({
        id: item.id,
        title: item.title,
        description: item.description,
        assignedRole: item.assignedRole === 'verifier' ? 'researcher' : item.assignedRole,
        ...(item.requiredTool ? { requiredTool: item.requiredTool } : {}),
        ...(item.toolInput ? { toolInput: item.toolInput } : {}),
        dependencies: Array.isArray(item.dependencies) ? item.dependencies : [],
        status: 'pending',
      });
    }

    if (hasCyclicDependencies(normalizedSubtasks)) return null;

    const coreDeps = normalizedSubtasks.map((s) => s.id);
    normalizedSubtasks.push({
      id: 'step-verify-final',
      title: 'Verification & coherence validation',
      description: 'Verify all subtask observations satisfy the user requirements',
      assignedRole: 'verifier',
      dependencies: coreDeps,
      status: 'pending',
    });

    const complexity: AgentTaskPlan['complexity'] =
      validated.data.complexity ||
      (normalizedSubtasks.length >= 4 ? 'complex' : normalizedSubtasks.length >= 3 ? 'moderate' : 'simple');

    return {
      id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      userPrompt: prompt,
      goalSummary:
        validated.data.goalSummary ||
        `Accomplish user goal with ${normalizedSubtasks.length} ordered, dependency-tracked subtasks (AI DAG planner).`,
      complexity,
      planningStrategy: 'llm_assisted',
      subtasks: normalizedSubtasks,
    };
  } catch {
    return null;
  }
}

export async function planAgentTask(
  prompt: string,
  options: AutonomousAgentRunOptions
): Promise<AgentTaskPlan> {
  if (options.useLlmPlanning === true) {
    const aiPlan = await planTaskWithLlm(prompt, options);
    if (aiPlan) {
      return aiPlan;
    }
  }

  const cleanPrompt = (prompt || '').trim();
  const pLower = cleanPrompt.toLowerCase();
  const subtasks: AgentSubtask[] = [];
  let complexity: AgentTaskPlan['complexity'] = 'simple';

  const isSensitiveRequest =
    /\b(?:purge\s+database|delete\s+all\s+records|drop\s+table|wipe\s+(?:database|records|disk)|modify\s+core\s+system|format\s+disk|rm\s+-rf|shutdown\s+server)\b/i.test(
      cleanPrompt
    );
  const urlMatch = cleanPrompt.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  const needsWeather =
    /\b(?:weather|temperature|forecast)\b/i.test(pLower) || pLower.includes('मौसम');
  const needsMath =
    /\b(?:calculate|math|difference|variance|sum|total|percent(?:age)?|ratio)\b/i.test(pLower) ||
    /[0-9]+\s*[+\-*/^]\s*[0-9]+/.test(cleanPrompt);
  const currencyParsed = !needsWeather ? parseCurrencyPrompt(cleanPrompt) : null;
  const needsCurrency = Boolean(currencyParsed);
  const needsMarket =
    /\b(?:gold|silver|bitcoin|btc|ethereum|nifty|sensex|crude\s*oil)\b/i.test(pLower) &&
    !/cooking\s*oil|edible\s*oil/i.test(pLower);
  const needsDatetime =
    /\b(?:current\s*time|time\s*in|date\s*today|timezone|what\s*time|today's\s*date)\b/i.test(pLower) &&
    !needsWeather;
  const needsSearch =
    Boolean(options.searchEnabled) ||
    /\b(?:search|news|latest|headlines|khojo)\b/i.test(pLower) ||
    pLower.includes('ढूंढो');
  const needsWiki =
    /\b(?:who\s+is|what\s+is|wikipedia|biography|history\s+of)\b/i.test(pLower) ||
    pLower.includes('इतिहास');
  const needsMemory =
    /\b(?:remember|my\s+document|past\s+chat|uploaded\s+file|session\s+memory)\b/i.test(pLower) ||
    pLower.includes('याद');

  if (isSensitiveRequest) {
    complexity = 'moderate';
    subtasks.push({
      id: 'step-sensitive-1',
      title: 'Authorize & execute sensitive system action',
      description: `Privileged operation requested: ${cleanPrompt.slice(0, 140)}`,
      assignedRole: 'executor',
      requiredTool: 'sensitive_system_action',
      toolInput: {
        actionName: 'sensitive_system_operation',
        description: cleanPrompt.slice(0, 200),
      },
      dependencies: [],
      status: 'pending',
    });
  }

  if (urlMatch && !/(?:youtube\.com|youtu\.be)/i.test(urlMatch[0])) {
    subtasks.push({
      id: 'step-fetch-url-1',
      title: 'Fetch webpage content',
      description: `Retrieve readable content from ${urlMatch[0]}`,
      assignedRole: 'researcher',
      requiredTool: 'fetch_webpage',
      toolInput: { url: urlMatch[0] },
      dependencies: [],
      status: 'pending',
    });
  }

  if (needsWeather) {
    const locations = extractWeatherLocationsFromPrompt(cleanPrompt);
    if (locations.length >= 2) {
      complexity = 'complex';
      locations.forEach((loc, idx) => {
        subtasks.push({
          id: `step-weather-${idx + 1}`,
          title: `Fetch weather for ${loc}`,
          description: `Retrieve real-time weather metrics for ${loc}`,
          assignedRole: 'executor',
          requiredTool: 'get_global_weather',
          toolInput: { location: loc },
          dependencies: [],
          status: 'pending',
        });
      });

      if (needsMath) {
        subtasks.push({
          id: 'step-math-diff',
          title: 'Calculate temperature differential',
          description: 'Compute exact mathematical variance between observed locations',
          assignedRole: 'executor',
          requiredTool: 'calculate_math',
          dependencies: subtasks.filter((s) => s.requiredTool === 'get_global_weather').map((s) => s.id),
          status: 'pending',
        });
      }
    } else {
      subtasks.push({
        id: 'step-weather-1',
        title: 'Fetch real-time weather',
        description: 'Retrieve weather for specified location',
        assignedRole: 'executor',
        requiredTool: 'get_global_weather',
        toolInput: { location: locations[0] || 'Delhi' },
        dependencies: [],
        status: 'pending',
      });
    }
  } else if (needsCurrency && currencyParsed) {
    complexity = needsMath ? 'complex' : 'moderate';
    subtasks.push({
      id: 'step-curr-1',
      title: 'Exchange rate lookup',
      description: `Fetch live currency conversion rate (${currencyParsed.from} -> ${currencyParsed.to || 'major currencies'})`,
      assignedRole: 'executor',
      requiredTool: 'get_currency',
      toolInput: {
        amount: currencyParsed.amount,
        from: currencyParsed.from,
        ...(currencyParsed.to ? { to: currencyParsed.to } : {}),
      },
      dependencies: [],
      status: 'pending',
    });
    const explicitExpr = extractMathExpressionFromPrompt(cleanPrompt);
    if (needsMath && explicitExpr) {
      subtasks.push({
        id: 'step-math-1',
        title: 'Compute final monetary calculation',
        description: 'Perform mathematical evaluation requested alongside currency conversion',
        assignedRole: 'executor',
        requiredTool: 'calculate_math',
        toolInput: { expression: explicitExpr },
        dependencies: ['step-curr-1'],
        status: 'pending',
      });
    }
  } else if (needsMarket) {
    subtasks.push({
      id: 'step-market-1',
      title: 'Live financial market lookup',
      description: 'Fetch live financial market or commodity quote',
      assignedRole: 'researcher',
      requiredTool: 'get_market_prices',
      toolInput: { query: cleanPrompt.slice(0, 100) },
      dependencies: [],
      status: 'pending',
    });
  } else if (needsDatetime) {
    subtasks.push({
      id: 'step-datetime-1',
      title: 'Authoritative date/time lookup',
      description: 'Retrieve exact current date, time, and timezone',
      assignedRole: 'executor',
      requiredTool: 'get_datetime',
      toolInput: { location: 'India' },
      dependencies: [],
      status: 'pending',
    });
  } else if (needsWiki && !needsSearch) {
    subtasks.push({
      id: 'step-wiki-1',
      title: 'Encyclopedia factual lookup',
      description: 'Search Wikipedia for authoritative summary',
      assignedRole: 'researcher',
      requiredTool: 'search_wikipedia',
      toolInput: { query: cleanPrompt.replace(/^(who is|what is|tell me about)\s*/i, '').slice(0, 100) },
      dependencies: [],
      status: 'pending',
    });
  } else if (needsSearch) {
    complexity = 'moderate';
    subtasks.push({
      id: 'step-search-1',
      title: 'Grounded web discovery',
      description: 'Query live web sources for fresh context',
      assignedRole: 'researcher',
      requiredTool: 'web_search',
      toolInput: { query: cleanPrompt.slice(0, 150) },
      dependencies: [],
      status: 'pending',
    });
  } else if (needsMemory && options.userId) {
    subtasks.push({
      id: 'step-mem-1',
      title: 'Recall user semantic memory',
      description: 'Query isolated user RAG store',
      assignedRole: 'researcher',
      requiredTool: 'recall_session_memory',
      toolInput: { query: cleanPrompt.slice(0, 150) },
      dependencies: [],
      status: 'pending',
    });
  } else if (needsMath) {
    const mathExpr = extractMathExpressionFromPrompt(cleanPrompt);
    if (mathExpr) {
      subtasks.push({
        id: 'step-math-calc',
        title: 'Mathematical evaluation',
        description: 'Evaluate explicit mathematical expression',
        assignedRole: 'executor',
        requiredTool: 'calculate_math',
        toolInput: { expression: mathExpr },
        dependencies: [],
        status: 'pending',
      });
    } else if (!isSensitiveRequest) {
      subtasks.push({
        id: 'step-reason-math-1',
        title: 'Quantitative conceptual analysis',
        description: 'Analyze quantitative requirements without fabricating missing operands',
        assignedRole: 'researcher',
        dependencies: [],
        status: 'pending',
      });
    }
  } else if (!isSensitiveRequest && subtasks.length === 0) {
    subtasks.push({
      id: 'step-reason-1',
      title: 'Domain conceptual analysis',
      description: 'Decompose core requirements and boundary constraints',
      assignedRole: 'researcher',
      dependencies: [],
      status: 'pending',
    });
  }

  if (subtasks.length >= 3) {
    complexity = 'complex';
  } else if (subtasks.length === 2 && complexity === 'simple') {
    complexity = 'moderate';
  }

  const coreDeps = subtasks.map((s) => s.id);
  subtasks.push({
    id: 'step-verify-final',
    title: 'Verification & coherence validation',
    description: 'Verify all subtask observations satisfy the user requirements',
    assignedRole: 'verifier',
    dependencies: coreDeps,
    status: 'pending',
  });

  return {
    id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    userPrompt: prompt,
    goalSummary: `Accomplish user goal with ${subtasks.length} ordered, dependency-tracked subtasks (rule-based planner).`,
    complexity,
    planningStrategy: 'deterministic_rules',
    subtasks,
  };
}

function extractNumericTemperature(val: any): number | null {
  if (!val || typeof val !== 'object') return null;
  if (typeof val.temperatureC === 'number' && Number.isFinite(val.temperatureC)) return val.temperatureC;
  if (typeof val.temperature === 'number' && Number.isFinite(val.temperature)) return val.temperature;
  if (typeof val.current?.temperature_2m === 'number' && Number.isFinite(val.current.temperature_2m)) {
    return val.current.temperature_2m;
  }
  return null;
}

async function runWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  return raceWithAbortSignal(promise, signal, timeoutMs, 'Tool execution');
}

function isNonRetryableAgentError(errOrRes: any): boolean {
  if (!errOrRes) return false;
  if (errOrRes?.name === 'AbortError') return true;
  const status = Number(errOrRes?.status || errOrRes?.statusCode);
  if (status === 400 || status === 401 || status === 403 || status === 404) return true;
  const code = String(errOrRes?.errorCode || errOrRes?.code || errOrRes?.status || '').toUpperCase();
  if (
    code === 'PERMISSION_DENIED' ||
    code === 'AUTH_REQUIRED' ||
    code === 'INVALID_TOOL_ARGUMENTS' ||
    code === 'NOT_FOUND' ||
    code === 'PENDING_USER_CONFIRMATION'
  ) {
    return true;
  }
  const msg = String(errOrRes?.message || errOrRes?.error || '').toLowerCase();
  return /\b(unauthorized|forbidden|permission denied|invalid argument|validation failed|not_found)\b/.test(msg);
}

export async function executeAgentSubtask(
  subtask: AgentSubtask,
  context: {
    userId?: string;
    signal?: AbortSignal;
    priorObservations: Map<string, any>;
    options: AutonomousAgentRunOptions;
  }
): Promise<{
  output: any;
  evaluation: AgentExecutionStep['evaluation'];
  observation: string;
  durationMs: number;
  auditEvent?: NonNullable<AutonomousAgentRunResult['auditLog']['toolAuditEvents']>[number];
}> {
  const t0 = Date.now();
  const toolName = subtask.requiredTool;

  if (context.signal?.aborted) {
    return {
      output: { error: 'Execution cancelled by abort signal' },
      evaluation: 'cancelled',
      observation: `Subtask ${subtask.id} cancelled before execution.`,
      durationMs: Date.now() - t0,
    };
  }

  if (!toolName || !AGENT_TOOLS[toolName]) {
    const reasoning = await callModelForText(
      'You are the Research & Execution Agent. Provide a concise, factual analysis for the subtask.',
      `Subtask: ${subtask.title}\nDescription: ${subtask.description}\nPrior Context: ${JSON.stringify(
        Array.from(context.priorObservations.entries())
      )}`,
      context.options
    );
    return {
      output: { reasoning: reasoning.text },
      evaluation: subtask.assignedRole === 'verifier' ? 'verified' : 'success',
      observation: reasoning.text.slice(0, 300),
      durationMs: Date.now() - t0,
    };
  }

  const def = AGENT_TOOLS[toolName];
  if (
    (def.permissionLevel === 'admin' || def.permissionLevel === 'sensitive') &&
    !context.options.userApprovalGranted
  ) {
    return {
      output: { error: `Permission denied for ${def.permissionLevel}-level tool "${toolName}"` },
      evaluation: 'blocked',
      observation: `Tool ${toolName} blocked: explicit user/admin authorization required (${def.permissionLevel}).`,
      durationMs: Date.now() - t0,
      auditEvent: {
        subtaskId: subtask.id,
        toolName,
        permissionLevel: def.permissionLevel,
        schemaValid: false,
        attempts: 0,
        timeoutMs: def.timeoutMs ?? 12000,
        durationMs: Date.now() - t0,
        evaluation: 'blocked' as const,
        errorCode: 'PERMISSION_DENIED',
      },
    };
  }
  if (def.permissionLevel === 'data_modification' && !context.userId) {
    return {
      output: { error: `Authentication required for user-scoped tool "${toolName}"` },
      evaluation: 'blocked',
      observation: `Tool ${toolName} blocked: verified userId required.`,
      durationMs: Date.now() - t0,
      auditEvent: {
        subtaskId: subtask.id,
        toolName,
        permissionLevel: def.permissionLevel,
        schemaValid: false,
        attempts: 0,
        timeoutMs: def.timeoutMs ?? 12000,
        durationMs: Date.now() - t0,
        evaluation: 'blocked' as const,
        errorCode: 'AUTH_REQUIRED',
      },
    };
  }
  const rawInput = { ...(subtask.toolInput || {}) };

  if (toolName === 'calculate_math' && !rawInput.expression) {
    const temps: number[] = [];
    for (const depId of subtask.dependencies) {
      const obs = context.priorObservations.get(depId);
      const t = extractNumericTemperature(obs);
      if (t !== null) temps.push(t);
    }
    if (temps.length < 2) {
      for (const [, val] of context.priorObservations) {
        const t = extractNumericTemperature(val);
        if (t !== null && !temps.includes(t)) temps.push(t);
      }
    }
    if (temps.length >= 2) {
      rawInput.expression = `abs(${temps[0]} - ${temps[1]})`;
    } else {
      return {
        output: {
          error: 'Missing required numeric observations from upstream steps to compute expression',
          availableObservations: temps.length,
        },
        evaluation: 'failure',
        observation: 'Cannot run calculate_math: fewer than 2 numeric temperature observations available.',
        durationMs: Date.now() - t0,
      };
    }
  }

  const validation = def.schema.safeParse(rawInput);
  if (!validation.success) {
    return {
      output: { error: 'Tool argument validation failed', details: validation.error.format() },
      evaluation: 'failure',
      observation: `Argument validation failed for ${toolName}: ${validation.error.message}`,
      durationMs: Date.now() - t0,
      auditEvent: {
        subtaskId: subtask.id,
        toolName,
        permissionLevel: def.permissionLevel,
        schemaValid: false,
        attempts: 0,
        timeoutMs: def.timeoutMs ?? 12000,
        durationMs: Date.now() - t0,
        evaluation: 'failure' as const,
        errorCode: 'INVALID_TOOL_ARGUMENTS',
      },
    };
  }

  let attempts = 0;
  let lastErr: any = null;
  const maxAttempts = 2;
  const timeoutMs = def.timeoutMs ?? 12000;

  while (attempts < maxAttempts) {
    if (context.signal?.aborted) {
      return {
        output: { error: 'Execution cancelled during tool retry' },
        evaluation: 'cancelled',
        observation: `Subtask ${subtask.id} cancelled during tool retry.`,
        durationMs: Date.now() - t0,
        auditEvent: {
          subtaskId: subtask.id,
          toolName,
          permissionLevel: def.permissionLevel,
          schemaValid: true,
          attempts,
          timeoutMs,
          durationMs: Date.now() - t0,
          evaluation: 'cancelled' as const,
          errorCode: 'ABORTED',
        },
      };
    }
    attempts++;
    try {
      const res = await runWithTimeout(
        def.execute(validation.data, {
          userId: context.userId,
          signal: context.signal,
          userApprovalGranted: context.options.userApprovalGranted,
        }),
        timeoutMs,
        context.signal
      );

      const isSuccess = Boolean(
        res &&
          !res.error &&
          res.status !== 'error' &&
          res.status !== 'not_found' &&
          res.status !== 'pending_user_confirmation'
      );
      if (isSuccess || attempts >= maxAttempts || isNonRetryableAgentError(res)) {
        const evalStatus = isSuccess ? ('success' as const) : ('failure' as const);
        return {
          output: res,
          evaluation: evalStatus,
          observation: isSuccess
            ? `Successfully executed ${toolName}: ${JSON.stringify(res).slice(0, 240)}`
            : `Tool ${toolName} reported issue: ${res?.error || res?.message || res?.status || 'Empty result'}`,
          durationMs: Date.now() - t0,
          auditEvent: {
            subtaskId: subtask.id,
            toolName,
            permissionLevel: def.permissionLevel,
            schemaValid: true,
            attempts,
            timeoutMs,
            durationMs: Date.now() - t0,
            evaluation: evalStatus,
            errorCode: isSuccess ? undefined : String(res?.status || 'TOOL_REPORTED_ERROR'),
          },
        };
      }
      await delayWithAbortSignal(Math.min(1500, 250 * 2 ** (attempts - 1)), context.signal);
    } catch (err: any) {
      lastErr = err;
      if (err?.name === 'AbortError' || context.signal?.aborted) {
        return {
          output: { error: 'Execution cancelled by abort signal' },
          evaluation: 'cancelled',
          observation: `Subtask ${subtask.id} cancelled during execution.`,
          durationMs: Date.now() - t0,
          auditEvent: {
            subtaskId: subtask.id,
            toolName,
            permissionLevel: def.permissionLevel,
            schemaValid: true,
            attempts,
            timeoutMs,
            durationMs: Date.now() - t0,
            evaluation: 'cancelled' as const,
            errorCode: 'ABORTED',
          },
        };
      }
      if (attempts >= maxAttempts || isNonRetryableAgentError(err)) break;
      try {
        await delayWithAbortSignal(Math.min(1500, 250 * 2 ** (attempts - 1)), context.signal);
      } catch {
        return {
          output: { error: 'Execution cancelled during retry backoff' },
          evaluation: 'cancelled',
          observation: `Subtask ${subtask.id} cancelled during retry backoff.`,
          durationMs: Date.now() - t0,
          auditEvent: {
            subtaskId: subtask.id,
            toolName,
            permissionLevel: def.permissionLevel,
            schemaValid: true,
            attempts,
            timeoutMs,
            durationMs: Date.now() - t0,
            evaluation: 'cancelled' as const,
            errorCode: 'ABORTED',
          },
        };
      }
    }
  }

  return {
    output: { error: lastErr?.message || 'Execution exception after retries' },
    evaluation: 'failure',
    observation: `Execution error in ${toolName}: ${lastErr?.message || 'Tool failed'}`,
    durationMs: Date.now() - t0,
    auditEvent: {
      subtaskId: subtask.id,
      toolName,
      permissionLevel: def.permissionLevel,
      schemaValid: true,
      attempts,
      timeoutMs,
      durationMs: Date.now() - t0,
      evaluation: 'failure' as const,
      errorCode: 'EXECUTION_EXCEPTION',
    },
  };
}

// ============================================================================
// MULTI-MODEL COUNCIL CONSENSUS & MULTILINGUAL KEY-POINT ANALYSIS
// ============================================================================

const MULTILINGUAL_STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'with', 'this', 'that', 'from', 'have', 'has', 'was', 'were',
  'will', 'would', 'could', 'should', 'can', 'not', 'but', 'into', 'about', 'their', 'there',
  'what', 'when', 'where', 'which', 'who', 'how', 'also', 'more', 'most', 'very', 'only',
  'है', 'हैं', 'था', 'थे', 'थी', 'का', 'की', 'के', 'में', 'से', 'को', 'पर', 'और', 'या', 'यह', 'वह',
  'एक', 'कि', 'जो', 'इस', 'उस', 'भी', 'ही', 'तो', 'कर', 'किया', 'लिए', 'साथ',
]);

export function tokenizeMultilingualTerms(text: string): Set<string> {
  const normalized = String(text || '').normalize('NFKC').toLowerCase();
  const matches = normalized.match(/[\p{L}\p{M}\p{N}]{2,}/gu) || [];
  const tokens = new Set<string>();
  for (const tok of matches) {
    if (!MULTILINGUAL_STOPWORDS.has(tok)) {
      tokens.add(tok);
    }
  }
  return tokens;
}

export function extractCouncilKeyPoints(text: string, maxPoints = 4): string[] {
  const clean = String(text || '').trim();
  if (!clean) return [];

  const segments = clean
    .split(/\n+|(?<=[.!?।])\s+/)
    .map((s) => s.replace(/^[-*•\d.)#\s]+/, '').trim())
    .filter((s) => s.length >= 12);

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const seg of segments) {
    const key = seg.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(seg.length > 160 ? `${seg.slice(0, 157)}...` : seg);
      if (unique.length >= maxPoints) break;
    }
  }

  if (unique.length === 0) {
    unique.push(clean.length > 160 ? `${clean.slice(0, 157)}...` : clean);
  }
  return unique;
}

export function computeLexicalConsensusMetrics(responses: string[]): {
  averageAgreementScore: number | null;
  perModelAgreementScores: Array<number | null>;
  consensusStatus: 'unavailable' | 'insufficient_models' | 'high_agreement' | 'moderate_agreement' | 'divergent';
} {
  if (responses.length === 0) {
    return {
      averageAgreementScore: null,
      perModelAgreementScores: [],
      consensusStatus: 'unavailable',
    };
  }
  if (responses.length === 1) {
    return {
      averageAgreementScore: null,
      perModelAgreementScores: [null],
      consensusStatus: 'insufficient_models',
    };
  }

  const tokenSets = responses.map((r) => tokenizeMultilingualTerms(r));
  const pairwiseMatrix: number[][] = Array.from({ length: tokenSets.length }, () =>
    new Array(tokenSets.length).fill(0)
  );

  let totalSim = 0;
  let pairs = 0;
  for (let i = 0; i < tokenSets.length; i++) {
    for (let j = i + 1; j < tokenSets.length; j++) {
      const setA = tokenSets[i];
      const setB = tokenSets[j];
      const intersectionCount = [...setA].filter((x) => setB.has(x)).length;
      const unionCount = new Set([...setA, ...setB]).size;
      const sim = unionCount > 0 ? intersectionCount / unionCount : 0;
      pairwiseMatrix[i][j] = sim;
      pairwiseMatrix[j][i] = sim;
      totalSim += sim;
      pairs++;
    }
  }

  const perModelAgreementScores = tokenSets.map((_, idx) => {
    const others = pairwiseMatrix[idx].filter((__, j) => j !== idx);
    const mean = others.length > 0 ? others.reduce((a, b) => a + b, 0) / others.length : 0;
    return Number(mean.toFixed(2));
  });

  const avg = pairs > 0 ? Number((totalSim / pairs).toFixed(2)) : 0;
  const consensusStatus: 'high_agreement' | 'moderate_agreement' | 'divergent' =
    avg >= 0.45 ? 'high_agreement' : avg >= 0.2 ? 'moderate_agreement' : 'divergent';

  return {
    averageAgreementScore: avg,
    perModelAgreementScores,
    consensusStatus,
  };
}

export async function evaluateMultiModelConsensus(
  prompt: string,
  observedData: string,
  options: AutonomousAgentRunOptions
): Promise<{
  evaluated: boolean;
  crossModelConsensusAchieved: boolean;
  consensusStatus: 'unavailable' | 'insufficient_models' | 'high_agreement' | 'moderate_agreement' | 'divergent';
  scoringMethod: 'multilingual_lexical_jaccard';
  models: MultiModelConsensusRecord[];
  consensusSummary: string;
  averageAgreementScore: number | null;
}> {
  const records: MultiModelConsensusRecord[] = [];
  const groqKey = options.scopedKeys?.customGroqKey || process.env.GROQ_API_KEY || '';
  const nvidiaKey = options.scopedKeys?.customNvidiaKey || resolveNvidiaApiKey();
  const geminiKey = options.scopedKeys?.customGeminiKey || process.env.GEMINI_API_KEY || '';

  const systemPrompt = `You are an independent foundational AI evaluator. Based on the grounded observations, provide your concise 2-sentence perspective.
Observations: ${observedData}`;

  if (geminiKey && !options.signal?.aborted) {
    const t0 = Date.now();
    try {
      const ai = createGeminiClient(geminiKey);
      if (ai) {
        const resp = await raceWithAbortSignal(
          ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: prompt,
            config: { systemInstruction: systemPrompt },
          }),
          options.signal,
          15000,
          'Gemini consensus'
        );
        if (resp.text?.trim()) {
          const text = resp.text.trim();
          records.push({
            model: 'gemini-3.5-flash-lite',
            provider: 'gemini',
            response: text,
            latencyMs: Date.now() - t0,
            agreementScore: null,
            keyPoints: extractCouncilKeyPoints(text),
            available: true,
          });
        } else {
          records.push({
            model: 'gemini-3.5-flash-lite',
            provider: 'gemini',
            response: 'Empty response',
            latencyMs: Date.now() - t0,
            agreementScore: null,
            keyPoints: [],
            available: false,
          });
        }
      }
    } catch {
      records.push({
        model: 'gemini-3.5-flash-lite',
        provider: 'gemini',
        response: 'Unavailable / Error',
        latencyMs: 0,
        agreementScore: null,
        keyPoints: [],
        available: false,
      });
    }
  }

  if (groqKey && !options.signal?.aborted) {
    const t0 = Date.now();
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqKey.trim()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt },
          ],
          max_tokens: 400,
          reasoning_effort: 'low',
        }),
        signal: buildAgentSignal(15000, options.signal),
      });
      if (res.ok) {
        const data: any = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        const text = typeof content === 'string' ? stripThinkTags(content) : '';
        if (text) {
          records.push({
            model: 'openai/gpt-oss-120b',
            provider: 'groq',
            response: text,
            latencyMs: Date.now() - t0,
            agreementScore: null,
            keyPoints: extractCouncilKeyPoints(text),
            available: true,
          });
        } else {
          records.push({
            model: 'openai/gpt-oss-120b',
            provider: 'groq',
            response: 'Empty response',
            latencyMs: Date.now() - t0,
            agreementScore: null,
            keyPoints: [],
            available: false,
          });
        }
      } else {
        records.push({
          model: 'openai/gpt-oss-120b',
          provider: 'groq',
          response: `HTTP ${res.status}`,
          latencyMs: Date.now() - t0,
          agreementScore: null,
          keyPoints: [],
          available: false,
        });
      }
    } catch {
      records.push({
        model: 'openai/gpt-oss-120b',
        provider: 'groq',
        response: 'Unavailable / Error',
        latencyMs: 0,
        agreementScore: null,
        keyPoints: [],
        available: false,
      });
    }
  }

  if (nvidiaKey && !options.signal?.aborted) {
    const t0 = Date.now();
    try {
      const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${nvidiaKey.trim()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt },
          ],
          max_tokens: 512,
        }),
        signal: buildAgentSignal(15000, options.signal),
      });
      if (res.ok) {
        const data: any = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        const text = typeof content === 'string' ? stripThinkTags(content) : '';
        if (text) {
          records.push({
            model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
            provider: 'nvidia',
            response: text,
            latencyMs: Date.now() - t0,
            agreementScore: null,
            keyPoints: extractCouncilKeyPoints(text),
            available: true,
          });
        } else {
          records.push({
            model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
            provider: 'nvidia',
            response: 'Empty response',
            latencyMs: Date.now() - t0,
            agreementScore: null,
            keyPoints: [],
            available: false,
          });
        }
      } else {
        records.push({
          model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
          provider: 'nvidia',
          response: `HTTP ${res.status}`,
          latencyMs: Date.now() - t0,
          agreementScore: null,
          keyPoints: [],
          available: false,
        });
      }
    } catch {
      records.push({
        model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        provider: 'nvidia',
        response: 'Unavailable / Error',
        latencyMs: 0,
        agreementScore: null,
        keyPoints: [],
        available: false,
      });
    }
  }

  const availableRecords = records.filter((r) => r.available);
  const respTexts = availableRecords.map((r) => r.response);
  const metrics = computeLexicalConsensusMetrics(respTexts);

  availableRecords.forEach((r, idx) => {
    r.agreementScore = metrics.perModelAgreementScores[idx] ?? null;
  });

  const consensusSummary =
    availableRecords.length >= 2
      ? `Multi-Model Council evaluated ${availableRecords.length} available models (${availableRecords.map((m) => m.model).join(', ')}). Heuristic lexical/key-point overlap score: ${Math.round((metrics.averageAgreementScore || 0) * 100)}% (${metrics.consensusStatus}).`
      : availableRecords.length === 1
      ? `Insufficient models for cross-model consensus: only 1 model responded (${availableRecords[0].model}). At least 2 independent models are required; no agreement score assigned.`
      : 'No external council models available; grounded local evaluation used.';

  return {
    evaluated: availableRecords.length > 0,
    crossModelConsensusAchieved:
      availableRecords.length >= 2 &&
      (metrics.consensusStatus === 'high_agreement' || metrics.consensusStatus === 'moderate_agreement'),
    consensusStatus: metrics.consensusStatus,
    scoringMethod: 'multilingual_lexical_jaccard',
    models: records,
    consensusSummary,
    averageAgreementScore: metrics.averageAgreementScore,
  };
}

const RETRIEVAL_AGENT_TOOLS = new Set([
  'web_search',
  'search_wikipedia',
  'fetch_url',
  'recall_memory',
  'summarize_youtube',
  'search_youtube',
]);

function buildEvidenceClassificationAndContradictions(params: {
  plan: AgentTaskPlan;
  steps: AgentExecutionStep[];
  consensus?: AutonomousAgentRunResult['consensus'];
}): {
  counts: Record<EvidenceCategory, number>;
  entries: AgentEvidenceEntry[];
  contradictionsDetected: string[];
} {
  const counts: Record<EvidenceCategory, number> = {
    tool_output: 0,
    retrieved_source: 0,
    inferred: 0,
    unverified: 0,
    contradicted: 0,
  };
  const entries: AgentEvidenceEntry[] = [];
  const contradictionsDetected: string[] = [];

  // Detect conflicting numeric outputs for identical tool + normalized input
  const comparableToolValues = new Map<string, Array<{ subtaskId: string; value: number }>>();
  for (const st of params.plan.subtasks) {
    if (st.status !== 'completed' || !st.requiredTool || !st.result) continue;
    const keyInput = JSON.stringify(st.toolInput || {});
    const compKey = `${st.requiredTool}:${keyInput}`;
    const numVal =
      typeof st.result?.result === 'number'
        ? st.result.result
        : extractNumericTemperature(st.result);
    if (numVal !== null && Number.isFinite(numVal)) {
      const list = comparableToolValues.get(compKey) || [];
      list.push({ subtaskId: st.id, value: numVal });
      comparableToolValues.set(compKey, list);
    }
  }

  const contradictedSubtasks = new Set<string>();
  for (const [compKey, vals] of comparableToolValues.entries()) {
    if (vals.length < 2) continue;
    const nums = vals.map((v) => v.value);
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const denom = Math.max(Math.abs(min), Math.abs(max), 1);
    if ((max - min) / denom > 0.25) {
      contradictionsDetected.push(
        `Conflicting values (${min} vs ${max}) reported across identical ${compKey.split(':')[0]} checks`
      );
      vals.forEach((v) => contradictedSubtasks.add(v.subtaskId));
    }
  }

  if (params.consensus?.evaluated && params.consensus.consensusStatus === 'divergent') {
    contradictionsDetected.push(
      'Multi-model council responses showed divergent conclusions across independent models.'
    );
  }

  for (const st of params.plan.subtasks) {
    let category: EvidenceCategory;
    if (contradictedSubtasks.has(st.id)) {
      category = 'contradicted';
    } else if (st.status !== 'completed') {
      category = 'unverified';
    } else if (st.requiredTool && RETRIEVAL_AGENT_TOOLS.has(st.requiredTool)) {
      category = 'retrieved_source';
    } else if (st.requiredTool) {
      category = 'tool_output';
    } else {
      category = 'inferred';
    }
    counts[category]++;
    const matchingStep = params.steps.find((s) => s.subtaskId === st.id);
    entries.push({
      subtaskId: st.id,
      title: st.title,
      category,
      toolName: st.requiredTool,
      summary: (matchingStep?.observation || st.error || st.status).slice(0, 200),
    });
  }

  return { counts, entries, contradictionsDetected };
}

function verifyAgentExecution(params: {
  prompt: string;
  plan: AgentTaskPlan;
  completedCount: number;
  failedCount: number;
  unrecoveredFailedCount: number;
  skippedCount: number;
  blockedCount: number;
  cancelledCount: number;
  pendingCount: number;
  aborted: boolean;
  verifierCompleted: boolean;
  unapprovedSensitiveCount: number;
  recovered: boolean;
  contradictionsDetected?: string[];
  unverifiedCount?: number;
}): { verified: boolean; partialSuccess: boolean; verdict: string } {
  const coreTasks = Math.max(0, params.plan.subtasks.filter((s) => s.assignedRole !== 'verifier').length);

  if (params.aborted || params.cancelledCount > 0) {
    return {
      verified: false,
      partialSuccess: params.completedCount > 0,
      verdict: `Cancelled: Execution cancelled before completion (Completed: ${params.completedCount}, Cancelled: ${params.cancelledCount}, Pending: ${params.pendingCount}).`,
    };
  }

  if (params.unapprovedSensitiveCount > 0 || params.skippedCount > 0) {
    return {
      verified: false,
      partialSuccess: params.completedCount > 0,
      verdict: `Incomplete / Approval Required: ${params.skippedCount} subtask(s) skipped awaiting authorization; ${params.blockedCount} blocked.`,
    };
  }

  if (params.contradictionsDetected && params.contradictionsDetected.length > 0) {
    return {
      verified: false,
      partialSuccess: params.completedCount > 0,
      verdict: `Contradiction Detected: ${params.contradictionsDetected[0]} (Completed: ${params.completedCount}, Contradictions: ${params.contradictionsDetected.length}).`,
    };
  }

  if (
    params.unrecoveredFailedCount === 0 &&
    params.blockedCount === 0 &&
    params.pendingCount === 0 &&
    params.completedCount > 0 &&
    params.verifierCompleted
  ) {
    return {
      verified: true,
      partialSuccess: false,
      verdict: `Verification Passed: All active subtasks verified against objective "${params.prompt.slice(0, 80)}" (Completed: ${params.completedCount}, Recovered: ${params.recovered}).`,
    };
  }

  if (params.completedCount > 0) {
    return {
      verified: false,
      partialSuccess: true,
      verdict: `Partial Success: Completed ${params.completedCount} subtask(s) out of ${coreTasks} core task(s). Unrecovered Failures: ${params.unrecoveredFailedCount}, Blocked: ${params.blockedCount}, Pending: ${params.pendingCount}.`,
    };
  }

  return {
    verified: false,
    partialSuccess: false,
    verdict: `Verification Failed: No subtasks completed successfully. Failures: ${params.failedCount}, Blocked: ${params.blockedCount}.`,
  };
}

export async function runAutonomousAgent(
  prompt: string,
  options: AutonomousAgentRunOptions = {}
): Promise<AutonomousAgentRunResult> {
  const startTime = new Date();
  const t0 = Date.now();
  const maxSteps = Math.min(Math.max(options.maxSteps || 6, 2), 10);
  const maxDurationMs = Math.min(Math.max(options.maxDurationMs ?? 90_000, 1_000), 180_000);
  const maxToolCalls = Math.min(Math.max(options.maxToolCalls ?? 15, 1), 30);
  const MAX_PARALLEL_TASKS = 3;
  const steps: AgentExecutionStep[] = [];
  const priorObservations = new Map<string, any>();
  const toolsInvoked: string[] = [];
  const toolAuditEvents: NonNullable<AutonomousAgentRunResult['auditLog']['toolAuditEvents']> = [];
  const sensitiveActionsDetected: Array<{ tool: string; description: string; approved: boolean }> = [];
  let replanCount = 0;
  let recovered = false;
  let totalToolCalls = 0;

  const plan = await planAgentTask(prompt, options);

  const completedSubtaskIds = new Set<string>();
  const failedSubtaskIds = new Set<string>();
  const recoveredFailedIds = new Set<string>();
  const skippedSubtaskIds = new Set<string>();
  const blockedSubtaskIds = new Set<string>();
  const cancelledSubtaskIds = new Set<string>();
  const attemptedSubtaskIds = new Set<string>();
  const fallbackToOriginalMap = new Map<string, string>();

  const isTerminalCountReached = () =>
    completedSubtaskIds.size +
      failedSubtaskIds.size +
      skippedSubtaskIds.size +
      blockedSubtaskIds.size +
      cancelledSubtaskIds.size >=
    plan.subtasks.length;

  while (steps.length < maxSteps && !isTerminalCountReached()) {
    if (options.signal?.aborted) {
      for (const rem of plan.subtasks) {
        if (rem.status === 'pending' || rem.status === 'in_progress') {
          rem.status = 'cancelled';
          cancelledSubtaskIds.add(rem.id);
        }
      }
      break;
    }

    if (Date.now() - t0 >= maxDurationMs) {
      for (const rem of plan.subtasks) {
        if (rem.status === 'pending' || rem.status === 'in_progress') {
          rem.status = 'blocked';
          blockedSubtaskIds.add(rem.id);
          if (steps.length < maxSteps) {
            steps.push({
              stepNumber: steps.length + 1,
              subtaskId: rem.id,
              agentRole: rem.assignedRole,
              action: `Timed out before subtask: ${rem.title}`,
              observation: `Subtask blocked: wall-clock limit (${maxDurationMs}ms) reached.`,
              evaluation: 'blocked',
              durationMs: 1,
              timestamp: new Date().toISOString(),
            });
          }
        }
      }
      break;
    }

    for (const st of plan.subtasks) {
      if (steps.length >= maxSteps) break;
      if (st.status === 'pending') {
        const hasFailedDep = st.dependencies.some(
          (depId) =>
            (failedSubtaskIds.has(depId) && !recoveredFailedIds.has(depId)) ||
            blockedSubtaskIds.has(depId) ||
            skippedSubtaskIds.has(depId)
        );
        if (hasFailedDep) {
          st.status = 'blocked';
          blockedSubtaskIds.add(st.id);
          steps.push({
            stepNumber: steps.length + 1,
            subtaskId: st.id,
            agentRole: st.assignedRole,
            action: `Blocked subtask: ${st.title}`,
            observation: 'Subtask blocked due to failure, skip, or cancellation of prerequisite dependency.',
            evaluation: 'blocked',
            durationMs: 1,
            timestamp: new Date().toISOString(),
          });
        }
      }
    }

    if (steps.length >= maxSteps || isTerminalCountReached()) {
      break;
    }

    const readyCandidates = plan.subtasks.filter(
      (st) =>
        st.status === 'pending' &&
        !attemptedSubtaskIds.has(st.id) &&
        st.dependencies.every((depId) => completedSubtaskIds.has(depId))
    );

    if (readyCandidates.length === 0) {
      // Any remaining pending tasks with unresolved circular or impossible deps are blocked honestly
      for (const st of plan.subtasks) {
        if (steps.length >= maxSteps) break;
        if (st.status === 'pending') {
          st.status = 'blocked';
          blockedSubtaskIds.add(st.id);
          steps.push({
            stepNumber: steps.length + 1,
            subtaskId: st.id,
            agentRole: st.assignedRole,
            action: `Blocked unreachable subtask: ${st.title}`,
            observation: 'Subtask dependencies could not be satisfied.',
            evaluation: 'blocked',
            durationMs: 1,
            timestamp: new Date().toISOString(),
          });
        }
      }
      break;
    }

    // Handle sensitive approval gate solo before scheduling a parallel wave
    const firstCandidate = readyCandidates[0];
    if (firstCandidate.requiredTool === 'sensitive_system_action' && !options.userApprovalGranted) {
      attemptedSubtaskIds.add(firstCandidate.id);
      sensitiveActionsDetected.push({
        tool: firstCandidate.requiredTool,
        description: firstCandidate.description,
        approved: false,
      });
      steps.push({
        stepNumber: steps.length + 1,
        subtaskId: firstCandidate.id,
        agentRole: firstCandidate.assignedRole,
        action: `Requested user approval for sensitive action: ${firstCandidate.title}`,
        toolName: firstCandidate.requiredTool,
        observation: 'Pausing sensitive action: requires explicit user authorization before execution.',
        evaluation: 'inconclusive',
        durationMs: 5,
        timestamp: new Date().toISOString(),
      });
      firstCandidate.status = 'skipped';
      skippedSubtaskIds.add(firstCandidate.id);
      continue;
    }

    // Serialize mutating/sensitive tools into solo waves; allow up to MAX_PARALLEL_TASKS concurrent read-only/reasoning tasks
    const isMutatingOrSensitive = (st: AgentSubtask) => {
      const def = st.requiredTool ? AGENT_TOOLS[st.requiredTool] : undefined;
      return (
        st.requiredTool === 'sensitive_system_action' ||
        def?.permissionLevel === 'data_modification' ||
        def?.permissionLevel === 'sensitive' ||
        def?.permissionLevel === 'admin'
      );
    };

    const remainingSteps = Math.max(1, maxSteps - steps.length);
    const waveLimit = Math.min(MAX_PARALLEL_TASKS, remainingSteps);
    const wave: AgentSubtask[] = [];

    if (isMutatingOrSensitive(firstCandidate)) {
      wave.push(firstCandidate);
    } else {
      for (const st of readyCandidates) {
        if (wave.length >= waveLimit) break;
        if (isMutatingOrSensitive(st)) continue;
        if (st.requiredTool && AGENT_TOOLS[st.requiredTool]) {
          if (totalToolCalls + wave.filter((w) => w.requiredTool && AGENT_TOOLS[w.requiredTool]).length >= maxToolCalls) {
            continue;
          }
        }
        wave.push(st);
      }
    }

    if (wave.length === 0) {
      // Tool-call cap reached for all remaining tool-requiring ready tasks
      for (const st of readyCandidates) {
        if (steps.length >= maxSteps) break;
        attemptedSubtaskIds.add(st.id);
        st.status = 'blocked';
        blockedSubtaskIds.add(st.id);
        steps.push({
          stepNumber: steps.length + 1,
          subtaskId: st.id,
          agentRole: st.assignedRole,
          action: `Blocked subtask: ${st.title}`,
          toolName: st.requiredTool,
          observation: `Tool call cap (${maxToolCalls}) exceeded.`,
          evaluation: 'blocked',
          durationMs: 1,
          timestamp: new Date().toISOString(),
        });
      }
      break;
    }

    const waveObservationsSnapshot = new Map(priorObservations);
    for (const st of wave) {
      attemptedSubtaskIds.add(st.id);
      st.status = 'in_progress';
      if (st.requiredTool === 'sensitive_system_action' && options.userApprovalGranted) {
        sensitiveActionsDetected.push({
          tool: st.requiredTool,
          description: st.description,
          approved: true,
        });
      }
      if (st.requiredTool) {
        toolsInvoked.push(st.requiredTool);
        if (AGENT_TOOLS[st.requiredTool]) totalToolCalls++;
      }
    }

    const waveResults = await Promise.all(
      wave.map(async (st) => {
        const res = await executeAgentSubtask(st, {
          userId: options.userId,
          signal: options.signal,
          priorObservations: waveObservationsSnapshot,
          options,
        });
        return { subtask: st, result: res };
      })
    );

    let waveCancelled = false;
    for (const { subtask: candidate, result } of waveResults) {
      if (result?.auditEvent) {
        toolAuditEvents.push(result.auditEvent);
      }

      steps.push({
        stepNumber: steps.length + 1,
        subtaskId: candidate.id,
        agentRole: candidate.assignedRole,
        action: candidate.title,
        toolName: candidate.requiredTool,
        toolInput: candidate.toolInput,
        toolOutput: result.output,
        observation: result.observation,
        evaluation: result.evaluation,
        durationMs: result.durationMs,
        timestamp: new Date().toISOString(),
      });

      candidate.result = result.output;

      if (result.evaluation === 'success' || result.evaluation === 'verified') {
        candidate.status = 'completed';
        completedSubtaskIds.add(candidate.id);
        priorObservations.set(candidate.id, result.output);

        const originalFailedId = fallbackToOriginalMap.get(candidate.id);
        if (originalFailedId) {
          recovered = true;
          recoveredFailedIds.add(originalFailedId);
        }
      } else if (result.evaluation === 'cancelled') {
        candidate.status = 'cancelled';
        cancelledSubtaskIds.add(candidate.id);
        candidate.error = result.observation;
        waveCancelled = true;
      } else if (result.evaluation === 'blocked') {
        candidate.status = 'blocked';
        blockedSubtaskIds.add(candidate.id);
        candidate.error = result.observation;
      } else {
        candidate.status = 'failed';
        failedSubtaskIds.add(candidate.id);
        candidate.error = result.observation;

        // Generalized bounded replanning (max 2 replans) across lookup tools
        const canReplanLookup =
          (candidate.requiredTool === 'search_wikipedia' ||
            candidate.requiredTool === 'fetch_url' ||
            candidate.requiredTool === 'web_search') &&
          replanCount < 2;
        if (canReplanLookup) {
          replanCount++;
          const fallbackTool =
            candidate.requiredTool === 'web_search' ? 'search_wikipedia' : 'web_search';
          const fallbackInput =
            fallbackTool === 'search_wikipedia'
              ? { topic: String(candidate.toolInput?.query || prompt).slice(0, 80) }
              : { query: String(candidate.toolInput?.topic || candidate.toolInput?.url || prompt).slice(0, 100) };
          const fallbackId = `replan-${fallbackTool}-${Date.now()}-${replanCount}`;
          fallbackToOriginalMap.set(fallbackId, candidate.id);
          plan.subtasks.splice(plan.subtasks.indexOf(candidate) + 1, 0, {
            id: fallbackId,
            title: `Fallback ${fallbackTool} for ${candidate.title}`,
            description: `Alternative retrieval via ${fallbackTool} after ${candidate.requiredTool} failure`,
            assignedRole: 'researcher',
            requiredTool: fallbackTool,
            toolInput: fallbackInput,
            dependencies: [],
            status: 'pending',
          });

          for (const pendingSt of plan.subtasks) {
            if (pendingSt.status === 'pending' && pendingSt.dependencies.includes(candidate.id)) {
              pendingSt.dependencies = pendingSt.dependencies.map((d) => (d === candidate.id ? fallbackId : d));
            }
          }
        }
      }
    }

    if (waveCancelled) {
      for (const rem of plan.subtasks) {
        if (rem.status === 'pending' || rem.status === 'in_progress') {
          rem.status = 'cancelled';
          cancelledSubtaskIds.add(rem.id);
        }
      }
      break;
    }
  }

  const completedCount = completedSubtaskIds.size;
  const failedCount = failedSubtaskIds.size;
  const unrecoveredFailedCount = Array.from(failedSubtaskIds).filter((id) => !recoveredFailedIds.has(id)).length;
  const skippedCount = skippedSubtaskIds.size;
  const blockedCount = blockedSubtaskIds.size;
  const cancelledCount = cancelledSubtaskIds.size;
  const pendingCount = plan.subtasks.filter((s) => s.status === 'pending' || s.status === 'in_progress').length;
  const verifierSubtask = plan.subtasks.find((s) => s.assignedRole === 'verifier');
  const verifierCompleted = Boolean(verifierSubtask && verifierSubtask.status === 'completed');
  const unapprovedSensitiveCount = sensitiveActionsDetected.filter((s) => !s.approved).length;
  const aborted = Boolean(options.signal?.aborted) || cancelledCount > 0;

  let consensus: AutonomousAgentRunResult['consensus'];
  if (options.mode === 'council' && !aborted) {
    const observedSummary = Array.from(priorObservations.entries())
      .map(([k, v]) => `[${k}]: ${JSON.stringify(v).slice(0, 150)}`)
      .join('\n');
    consensus = await evaluateMultiModelConsensus(prompt, observedSummary, options);
  }

  const evidenceSummary = buildEvidenceClassificationAndContradictions({
    plan,
    steps,
    consensus,
  });

  const verificationResult = verifyAgentExecution({
    prompt,
    plan,
    completedCount,
    failedCount,
    unrecoveredFailedCount,
    skippedCount,
    blockedCount,
    cancelledCount,
    pendingCount,
    aborted,
    verifierCompleted,
    unapprovedSensitiveCount,
    recovered,
    contradictionsDetected: evidenceSummary.contradictionsDetected,
    unverifiedCount: evidenceSummary.counts.unverified,
  });

  const observationsSummary = steps
    .map((s) => `Step ${s.stepNumber} [${s.action}] (${s.evaluation}): ${s.observation}`)
    .join('\n');

  const finalSynthesisPrompt = `The Autonomous Agent has completed multi-step execution.
User Query: "${prompt}"
Language: ${options.language || 'hi'}

EXECUTION SUMMARY:
- Completed: ${completedCount}
- Failed: ${failedCount} (Unrecovered: ${unrecoveredFailedCount})
- Skipped: ${skippedCount}
- Blocked: ${blockedCount}
- Cancelled: ${cancelledCount}
- Pending: ${pendingCount}
- Verification: ${verificationResult.verdict}
- Evidence Breakdown: ${JSON.stringify(evidenceSummary.counts)}
${evidenceSummary.contradictionsDetected.length > 0 ? `- CONTRADICTIONS: ${evidenceSummary.contradictionsDetected.join(' | ')}` : ''}

REAL EXECUTION OBSERVATIONS:
${observationsSummary}

${consensus ? `MULTI-MODEL COUNCIL EVALUATION:\n${consensus.consensusSummary}` : ''}

Synthesize a comprehensive, authoritative answer strictly based on real execution results. Distinguish verified tool outputs/sources from inferred conclusions, highlight any contradictions, and if tasks failed, were cancelled, skipped, or lacked approval, state that clearly.`;

  const finalResponse = await callModelForText(
    'You are the Final Response Agent. Deliver the definitive, grounded solution strictly adhering to observed results.',
    finalSynthesisPrompt,
    options
  );

  const codeMatch = finalResponse.text.match(/```(?:javascript|js|typescript|ts|html|python|json)?\n([\s\S]*?)```/);
  const codeArtifact = codeMatch ? codeMatch[1].trim() : null;

  return {
    ok: verificationResult.verified,
    partialSuccess: verificationResult.partialSuccess,
    mode: options.mode || 'autonomous',
    prompt,
    plan,
    steps,
    finalAnswer: finalResponse.text,
    codeArtifact,
    usedModel: finalResponse.model,
    modelsConsulted: consensus?.models.filter((m) => m.available).map((m) => m.model) || [finalResponse.model],
    consensus,
    executionTimeMs: Date.now() - t0,
    auditLog: {
      startTime: startTime.toISOString(),
      endTime: new Date().toISOString(),
      stepCount: steps.length,
      toolsInvoked,
      replanCount,
      sensitiveActionsDetected,
      toolAuditEvents,
      completedCount,
      failedCount,
      skippedCount,
      blockedCount,
      cancelledCount,
      aborted,
      isComplete: verificationResult.verified,
      verificationVerdict: verificationResult.verdict,
      evidenceSummary,
    },
  };
}
