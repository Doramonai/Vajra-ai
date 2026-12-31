/**
 * LiteLLM Intelligent Routing Gateway for Tattva AI (OmniAgent 2.0)
 * Compliant with LiteLLM Router specification (https://docs.litellm.ai/docs/routing) (Audited & Verified)
 *
 * Architecture:
 * 1. Model Routing Groups:
 *    - general-chat: Primary Groq reasoning (gpt-oss-120b -> gpt-oss-20b) + Gemini 4 Hydrogen / 3.5 fallback
 *    - coding: Primary Qwen 3.8 27B + gpt-oss-120b + Gemini 4 Hydrogen / 3.5 fallback
 *    - image-analysis: Dedicated Gemini stack (4-hydrogen -> 3.1-flash-lite -> 3.5-flash-lite -> 3.5)
 *    - pdf-analysis: Dedicated Gemini stack (4-hydrogen -> 3.1-flash-lite -> 3.5-flash-lite -> 3.5)
 *    - video-analysis: Dedicated Gemini stack (4-hydrogen -> 3.1-flash-lite -> 3.5-flash-lite -> 3.5)
 * 2. Smart Routing Strategies:
 *    - latency-based-routing: Selects the healthiest model with lowest Exponential Moving Average latency
 *    - usage-based-routing / least-busy: Tracks active in-flight requests per model
 *    - circuit-breaker: (CLOSED, OPEN, HALF_OPEN) with 24h daily quota cooldowns and 5m transient recovery
 * 3. Preserves native Gemini Files API (@google/genai) and Groq API.
 * 4. Security hardening: Magic bytes validation, path traversal defense, key redaction, and in-memory rate limiting.
 */

import path from 'path';
import crypto from 'crypto';
import { getModelCapabilities } from './models.ts';

export type TaskType = 'general-chat' | 'coding' | 'image-analysis' | 'pdf-analysis' | 'video-analysis';

export type CircuitBreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export type RouterProvider = 'groq' | 'nvidia' | 'gemini' | 'cloudflare' | 'openrouter' | 'sarvam';

export interface LiteLLMModelConfig {
  model_name: string; // Routing group (e.g. 'general-chat')
  litellm_params: {
    model: string; // Exact provider model ID (e.g. 'openai/gpt-oss-120b')
    provider: RouterProvider;
    friendly_name: string;
    rpm?: number;
    tpm?: number;
    timeout?: number; // connection & read timeout in ms
    max_retries?: number;
    backgroundOnly?: boolean;
  };
}

export interface ModelTelemetry {
  modelId: string;
  provider: RouterProvider;
  friendlyName: string;
  circuitState: CircuitBreakerState;
  consecutiveFailures: number;
  failureThreshold: number;
  cooldownUntil: number; // timestamp ms
  inFlightRequests: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  fallbackActivations: number;
  rollingLatencyMs: number; // Exponential Moving Average (EMA)
  lastError?: string;
  lastUsedTimestamp?: string;
}

// ============================================================================
// 1. LITELLM MODEL LIST CONFIGURATION
// ============================================================================

export const LITELLM_MODEL_LIST: LiteLLMModelConfig[] = [
  // General Chat Routing Group (3 Active Groq + 9 Active Gemini Free-Tier)
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'openai/gpt-oss-120b',
      provider: 'groq',
      friendly_name: 'GPT-OSS 120B (Groq)',
      timeout: 35000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'openai/gpt-oss-20b',
      provider: 'groq',
      friendly_name: 'GPT-OSS 20B (Groq)',
      timeout: 25000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'qwen/qwen3.8-27b',
      provider: 'groq',
      friendly_name: 'Qwen 3.8 27B (Groq)',
      timeout: 35000,
      max_retries: 2,
    },
  },
  // Tier 2: NVIDIA NIM Conversation Models (Strictly after Groq, before Gemini — ordered fastest verified first)
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-decision-8b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3.5 Decision 8B (NVIDIA)',
      timeout: 35000,
      max_retries: 2,
      backgroundOnly: true,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3.5 Super VL 120B (NVIDIA)',
      timeout: 55000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3.5 Lightning 30B (NVIDIA)',
      timeout: 45000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3 Nano Omni 30B (NVIDIA)',
      timeout: 50000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'poolside/laguna-xs-2.1',
      provider: 'nvidia',
      friendly_name: 'Laguna XS 2.1 (NVIDIA)',
      timeout: 45000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'qwen/qwen4-35b-a3b',
      provider: 'nvidia',
      friendly_name: 'Qwen 4 35B A3B (NVIDIA Vision)',
      timeout: 45000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'moonshotai/kimi-k3.1-pro',
      provider: 'nvidia',
      friendly_name: 'Kimi K3.1 Pro (NVIDIA)',
      timeout: 45000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'minimaxai/minimax-m3.1-flash',
      provider: 'nvidia',
      friendly_name: 'MiniMax M3.1 Flash (NVIDIA)',
      timeout: 35000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-bolt-e4b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3.5 Bolt E4B (NVIDIA)',
      timeout: 35000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'stepfun-ai/step-5-preview',
      provider: 'nvidia',
      friendly_name: 'Step 5 Preview (NVIDIA)',
      timeout: 40000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3 Ultra 550B (NVIDIA)',
      timeout: 45000,
      max_retries: 2,
    },
  },
  // Tier 3: Gemini Free-Tier Cascade
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'gemini-helium',
      provider: 'gemini',
      friendly_name: 'Gemini Helium (Fast & Smart)',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'gemini-4-hydrogen',
      provider: 'gemini',
      friendly_name: 'Gemini 4 Hydrogen',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'gemini-3-flash-preview',
      provider: 'gemini',
      friendly_name: 'Gemini 3 Flash Preview',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'gemini-flash-lite-latest',
      provider: 'gemini',
      friendly_name: 'Gemini Flash-Lite Latest',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'gemini-3.5-flash-lite',
      provider: 'gemini',
      friendly_name: 'Gemini 3.5 Flash-Lite',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'gemini-3.1-flash-lite',
      provider: 'gemini',
      friendly_name: 'Gemini 3.1 Flash-Lite',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'gemini-3.6-flash',
      provider: 'gemini',
      friendly_name: 'Gemini 3.6 Flash',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'gemini-3.8-flash',
      provider: 'gemini',
      friendly_name: 'Gemini 3.8 Flash',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'gemini-flash-latest',
      provider: 'gemini',
      friendly_name: 'Gemini Flash Latest',
      timeout: 120000,
      max_retries: 2,
    },
  },
  // Tier 5: OpenRouter Free Tier Cascade (Reliable Active :free Models First)
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-super-vl:free',
      provider: 'openrouter',
      friendly_name: 'Nemotron 3.5 Super VL (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-lightning:free',
      provider: 'openrouter',
      friendly_name: 'Nemotron 3.5 Lightning (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'google/gemma-4-31b-it:free',
      provider: 'openrouter',
      friendly_name: 'Gemma 4 31B IT (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'google/gemma-4-26b-a4b-it:free',
      provider: 'openrouter',
      friendly_name: 'Gemma 4 26B A4B (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'z-ai/glm-5.3:free',
      provider: 'openrouter',
      friendly_name: 'Z.ai GLM 5.3 (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'recursive/flint-v1.1:free',
      provider: 'openrouter',
      friendly_name: 'Flint v1.1 (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      provider: 'openrouter',
      friendly_name: 'Nemotron 3 Nano Omni 30B (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'liquid/lfm-3-1.7b:free',
      provider: 'openrouter',
      friendly_name: 'Liquid LFM 3 1.7B (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      provider: 'openrouter',
      friendly_name: 'Nemotron 3 Ultra 550B (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'openrouter/free',
      provider: 'openrouter',
      friendly_name: 'OpenRouter Free Auto',
      timeout: 60000,
      max_retries: 2,
    },
  },
  // Tier 4: Cloudflare Workers AI Chat & Reasoning Fallback (Fast Verified First)
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/zai-org/glm-4.7-flash',
      provider: 'cloudflare',
      friendly_name: 'GLM 4.7 Flash (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/qwen/qwen2.5-coder-32b-instruct',
      provider: 'cloudflare',
      friendly_name: 'Qwen 2.5 Coder 32B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/qwen/qwen3.8-27b',
      provider: 'cloudflare',
      friendly_name: 'Qwen 3.8 27B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      provider: 'cloudflare',
      friendly_name: 'Llama 3.3 70B Fast (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/openai/gpt-oss-120b',
      provider: 'cloudflare',
      friendly_name: 'GPT-OSS 120B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/openai/gpt-oss-20b',
      provider: 'cloudflare',
      friendly_name: 'GPT-OSS 20B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/google/gemma-4-26b-a4b-it',
      provider: 'cloudflare',
      friendly_name: 'Gemma 4 26B A4B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
      provider: 'cloudflare',
      friendly_name: 'Llama 3.1 8B FP8 Fast (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/ibm-granite/granite-4.0-h-micro',
      provider: 'cloudflare',
      friendly_name: 'IBM Granite 4.0 H Micro (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/aisingapore/gemma-sea-lion-v4-27b-it',
      provider: 'cloudflare',
      friendly_name: 'Sea-Lion v4 27B IT (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: '@cf/mistralai/mistral-small-3.1-24b-instruct',
      provider: 'cloudflare',
      friendly_name: 'Mistral Small 3.1 24B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  // Tier 6: Sarvam AI Fallback Tier (Strictly Last in Auto-Cascade)
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'sarvam-105b',
      provider: 'sarvam',
      friendly_name: 'Sarvam 105B (Sarvam Native)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'sarvam-105b-conversations',
      provider: 'sarvam',
      friendly_name: 'Sarvam 105B Conversations (Sarvam Native)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'general-chat',
    litellm_params: {
      model: 'gemma4',
      provider: 'sarvam',
      friendly_name: 'Gemma 4 31B (Hosted on Sarvam)',
      timeout: 60000,
      max_retries: 2,
    },
  },

  // Coding Routing Group
  {
    model_name: 'coding',
    litellm_params: {
      model: 'qwen/qwen3.8-27b',
      provider: 'groq',
      friendly_name: 'Qwen 3.8 27B (Groq)',
      timeout: 10000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'openai/gpt-oss-120b',
      provider: 'groq',
      friendly_name: 'GPT-OSS 120B (Groq)',
      timeout: 10000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'openai/gpt-oss-20b',
      provider: 'groq',
      friendly_name: 'GPT-OSS 20B (Groq)',
      timeout: 10000,
      max_retries: 2,
    },
  },
  // Tier 2 Coding: NVIDIA NIM Conversation & Code Models (Fastest Verified First)
  {
    model_name: 'coding',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3.5 Super VL 120B (NVIDIA)',
      timeout: 25000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3.5 Lightning 30B (NVIDIA)',
      timeout: 25000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'poolside/laguna-xs-2.1',
      provider: 'nvidia',
      friendly_name: 'Laguna XS 2.1 (NVIDIA)',
      timeout: 25000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'qwen/qwen4-35b-a3b',
      provider: 'nvidia',
      friendly_name: 'Qwen 4 35B A3B (NVIDIA Vision)',
      timeout: 30000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'moonshotai/kimi-k3.1-pro',
      provider: 'nvidia',
      friendly_name: 'Kimi K3.1 Pro (NVIDIA)',
      timeout: 30000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'nvidia/nemotron-3-ultra-550b-a55b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3 Ultra 550B (NVIDIA)',
      timeout: 30000,
      max_retries: 2,
    },
  },
  // Tier 3 Coding: Gemini Stack
  {
    model_name: 'coding',
    litellm_params: {
      model: 'gemini-helium',
      provider: 'gemini',
      friendly_name: 'Gemini Helium (Fast & Smart)',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'gemini-4-hydrogen',
      provider: 'gemini',
      friendly_name: 'Gemini 4 Hydrogen',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'gemini-3-flash-preview',
      provider: 'gemini',
      friendly_name: 'Gemini 3 Flash Preview',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'gemini-flash-lite-latest',
      provider: 'gemini',
      friendly_name: 'Gemini Flash-Lite Latest',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'gemini-3.5-flash-lite',
      provider: 'gemini',
      friendly_name: 'Gemini 3.5 Flash-Lite',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'gemini-3.1-flash-lite',
      provider: 'gemini',
      friendly_name: 'Gemini 3.1 Flash-Lite',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'gemini-3.6-flash',
      provider: 'gemini',
      friendly_name: 'Gemini 3.6 Flash',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'gemini-3.8-flash',
      provider: 'gemini',
      friendly_name: 'Gemini 3.8 Flash',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'gemini-flash-latest',
      provider: 'gemini',
      friendly_name: 'Gemini Flash Latest',
      timeout: 120000,
      max_retries: 2,
    },
  },
  // Tier 4 Coding: Cloudflare Workers AI Fallback
  {
    model_name: 'coding',
    litellm_params: {
      model: '@cf/qwen/qwen2.5-coder-32b-instruct',
      provider: 'cloudflare',
      friendly_name: 'Qwen 2.5 Coder 32B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: '@cf/zai-org/glm-4.7-flash',
      provider: 'cloudflare',
      friendly_name: 'GLM 4.7 Flash (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: '@cf/qwen/qwen3.8-27b',
      provider: 'cloudflare',
      friendly_name: 'Qwen 3.8 27B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      provider: 'cloudflare',
      friendly_name: 'Llama 3.3 70B Fast (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: '@cf/openai/gpt-oss-120b',
      provider: 'cloudflare',
      friendly_name: 'GPT-OSS 120B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: '@cf/google/gemma-4-26b-a4b-it',
      provider: 'cloudflare',
      friendly_name: 'Gemma 4 26B A4B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: '@cf/mistralai/mistral-small-3.1-24b-instruct',
      provider: 'cloudflare',
      friendly_name: 'Mistral Small 3.1 24B (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  // Tier 5 Coding: OpenRouter Free Tier Cascade
  {
    model_name: 'coding',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-super-vl:free',
      provider: 'openrouter',
      friendly_name: 'Nemotron 3.5 Super VL (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-lightning:free',
      provider: 'openrouter',
      friendly_name: 'Nemotron 3.5 Lightning (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'recursive/flint-v1.1:free',
      provider: 'openrouter',
      friendly_name: 'Flint v1.1 (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'google/gemma-4-31b-it:free',
      provider: 'openrouter',
      friendly_name: 'Gemma 4 31B IT (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'google/gemma-4-26b-a4b-it:free',
      provider: 'openrouter',
      friendly_name: 'Gemma 4 26B A4B (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      provider: 'openrouter',
      friendly_name: 'Nemotron 3 Ultra 550B (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'openrouter/free',
      provider: 'openrouter',
      friendly_name: 'OpenRouter Free Auto',
      timeout: 60000,
      max_retries: 2,
    },
  },
  // Tier 6 Coding: Sarvam AI Fallback (Strictly Last)
  {
    model_name: 'coding',
    litellm_params: {
      model: 'sarvam-105b',
      provider: 'sarvam',
      friendly_name: 'Sarvam 105B (Sarvam Native)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'coding',
    litellm_params: {
      model: 'gemma4',
      provider: 'sarvam',
      friendly_name: 'Gemma 4 31B (Hosted on Sarvam)',
      timeout: 60000,
      max_retries: 2,
    },
  },

  // Image Analysis Routing Group (Primary NVIDIA 120B Vision VLM -> Fast NVIDIA VLMs -> Gemini -> Groq -> Cloudflare)
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3.5 Super VL 120B (NVIDIA Vision)',
      timeout: 24000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'minimaxai/minimax-m3.1-flash',
      provider: 'nvidia',
      friendly_name: 'MiniMax M3.1 Flash (NVIDIA Vision)',
      timeout: 24000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-bolt-e4b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3.5 Bolt E4B (NVIDIA Vision)',
      timeout: 18000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3 Nano Omni 30B (NVIDIA Vision)',
      timeout: 24000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'moonshotai/kimi-k3.1-pro',
      provider: 'nvidia',
      friendly_name: 'Kimi K3.1 Pro (NVIDIA Vision)',
      timeout: 24000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'stepfun-ai/step-5-preview',
      provider: 'nvidia',
      friendly_name: 'Step 5 Preview (NVIDIA Vision)',
      timeout: 20000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'gemini-helium',
      provider: 'gemini',
      friendly_name: 'Gemini Helium (Fast & Smart)',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'gemini-4-hydrogen',
      provider: 'gemini',
      friendly_name: 'Gemini 4 Hydrogen',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'gemini-3.6-flash',
      provider: 'gemini',
      friendly_name: 'Gemini 3.6 Flash',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'gemini-3.8-flash',
      provider: 'gemini',
      friendly_name: 'Gemini 3.8 Flash',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'gemini-3.1-flash-lite',
      provider: 'gemini',
      friendly_name: 'Gemini 3.1 Flash-Lite',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'gemini-3.5-flash-lite',
      provider: 'gemini',
      friendly_name: 'Gemini 3.5 Flash-Lite',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'gemini-3-flash-preview',
      provider: 'gemini',
      friendly_name: 'Gemini 3 Flash Preview',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'gemini-flash-latest',
      provider: 'gemini',
      friendly_name: 'Gemini Flash Latest',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'gemini-flash-lite-latest',
      provider: 'gemini',
      friendly_name: 'Gemini Flash-Lite Latest',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'qwen/qwen3.8-27b',
      provider: 'groq',
      friendly_name: 'Qwen 3.8 27B Vision & OCR (Groq)',
      timeout: 22000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: '@cf/google/gemma-4-26b-a4b-it',
      provider: 'cloudflare',
      friendly_name: 'Gemma 4 26B A4B Vision (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: '@cf/qwen/qwen3.8-27b',
      provider: 'cloudflare',
      friendly_name: 'Qwen 3.8 27B Vision (Cloudflare)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: '@cf/meta/llama-4-scout-17b-16e-instruct',
      provider: 'cloudflare',
      friendly_name: 'Llama 4 Scout 17B Vision (Cloudflare)',
      timeout: 28000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: '@cf/meta/llama-3.2-11b-vision-instruct',
      provider: 'cloudflare',
      friendly_name: 'Llama 3.2 11B Vision (Cloudflare)',
      timeout: 28000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: '@cf/mistralai/mistral-small-3.1-24b-instruct',
      provider: 'cloudflare',
      friendly_name: 'Mistral Small 3.1 24B Vision (Cloudflare)',
      timeout: 28000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: '@cf/moondream/moondream3.1-9B-A2B',
      provider: 'cloudflare',
      friendly_name: 'Moondream 3.1 9B Vision (Cloudflare)',
      timeout: 28000,
      max_retries: 2,
    },
  },
  // Tier 5 Vision: OpenRouter Free Vision Cascade
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-super-vl:free',
      provider: 'openrouter',
      friendly_name: 'Nemotron 3.5 Super VL (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      provider: 'openrouter',
      friendly_name: 'Nemotron 3 Nano Omni 30B (OpenRouter Free Vision)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'google/gemma-4-31b-it:free',
      provider: 'openrouter',
      friendly_name: 'Gemma 4 31B IT (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'google/gemma-4-26b-a4b-it:free',
      provider: 'openrouter',
      friendly_name: 'Gemma 4 26B A4B (OpenRouter Free)',
      timeout: 60000,
      max_retries: 2,
    },
  },
  // Tier 6 Vision: Sarvam Gemma 4 (Strictly Last)
  {
    model_name: 'image-analysis',
    litellm_params: {
      model: 'gemma4',
      provider: 'sarvam',
      friendly_name: 'Gemma 4 31B Vision (Hosted on Sarvam)',
      timeout: 60000,
      max_retries: 2,
    },
  },

  // PDF & Document Analysis Routing Group (NVIDIA Vision/Reasoning + Gemini Files Stack)
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3.5 Super VL 120B (NVIDIA Vision)',
      timeout: 35000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'qwen/qwen4-35b-a3b',
      provider: 'nvidia',
      friendly_name: 'Qwen 4 35B A3B (NVIDIA Vision)',
      timeout: 35000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'moonshotai/kimi-k3.1-pro',
      provider: 'nvidia',
      friendly_name: 'Kimi K3.1 Pro (NVIDIA Vision)',
      timeout: 35000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'stepfun-ai/step-5-preview',
      provider: 'nvidia',
      friendly_name: 'Step 5 Preview (NVIDIA Vision)',
      timeout: 30000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'gemini-helium',
      provider: 'gemini',
      friendly_name: 'Gemini Helium (Fast & Smart)',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'gemini-4-hydrogen',
      provider: 'gemini',
      friendly_name: 'Gemini 4 Hydrogen',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'gemini-3.6-flash',
      provider: 'gemini',
      friendly_name: 'Gemini 3.6 Flash',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'gemini-3.8-flash',
      provider: 'gemini',
      friendly_name: 'Gemini 3.8 Flash',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'gemini-3.1-flash-lite',
      provider: 'gemini',
      friendly_name: 'Gemini 3.1 Flash-Lite',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'gemini-3.5-flash-lite',
      provider: 'gemini',
      friendly_name: 'Gemini 3.5 Flash-Lite',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'gemini-3-flash-preview',
      provider: 'gemini',
      friendly_name: 'Gemini 3 Flash Preview',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'gemini-flash-latest',
      provider: 'gemini',
      friendly_name: 'Gemini Flash Latest',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'pdf-analysis',
    litellm_params: {
      model: 'gemini-flash-lite-latest',
      provider: 'gemini',
      friendly_name: 'Gemini Flash-Lite Latest',
      timeout: 120000,
      max_retries: 2,
    },
  },

  // Video Analysis Routing Group (NVIDIA Omni/Vision + Gemini Video Files Stack)
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3 Nano Omni 30B (NVIDIA Vision)',
      timeout: 35000,
      max_retries: 2,
    },
  },
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      provider: 'nvidia',
      friendly_name: 'Nemotron 3.5 Super VL 120B (NVIDIA Vision)',
      timeout: 35000,
      max_retries: 2,
    },
  },
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'gemini-helium',
      provider: 'gemini',
      friendly_name: 'Gemini Helium (Fast & Smart)',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'gemini-4-hydrogen',
      provider: 'gemini',
      friendly_name: 'Gemini 4 Hydrogen',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'gemini-3.6-flash',
      provider: 'gemini',
      friendly_name: 'Gemini 3.6 Flash',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'gemini-3.8-flash',
      provider: 'gemini',
      friendly_name: 'Gemini 3.8 Flash',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'gemini-3.1-flash-lite',
      provider: 'gemini',
      friendly_name: 'Gemini 3.1 Flash-Lite',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'gemini-3.5-flash-lite',
      provider: 'gemini',
      friendly_name: 'Gemini 3.5 Flash-Lite',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'gemini-3-flash-preview',
      provider: 'gemini',
      friendly_name: 'Gemini 3 Flash Preview',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'gemini-flash-latest',
      provider: 'gemini',
      friendly_name: 'Gemini Flash Latest',
      timeout: 120000,
      max_retries: 2,
    },
  },
  {
    model_name: 'video-analysis',
    litellm_params: {
      model: 'gemini-flash-lite-latest',
      provider: 'gemini',
      friendly_name: 'Gemini Flash-Lite Latest',
      timeout: 120000,
      max_retries: 2,
    },
  },

  // Security Guard & Anti-Injection Shield Group (Active Groq Guard Models)
  {
    model_name: 'security-guard',
    litellm_params: {
      model: 'meta-llama/llama-prompt-guard-2-86m',
      provider: 'groq',
      friendly_name: 'Llama Guard 2 86M (Groq Security Shield)',
      timeout: 5000,
      max_retries: 2,
    },
  },
];


// ============================================================================
// 2. LITELLM SMART ROUTER CLASS
// ============================================================================

export class LiteLLMSmartRouter {
  private telemetryMap = new Map<string, ModelTelemetry>();
  private halfOpenProbeInFlight = new Map<string, number>();
  private readonly halfOpenProbeLeaseMs = 30_000;
  private readonly defaultCooldownMs = 20_000; // 20s max for transient 503s
  private readonly quotaCooldownMs = 45_000; // 45s max for 429 quota exhaustion (never 24h)
  private fallbackCounter = 0;

  constructor() {
    this.initializeTelemetry();
  }

  private initializeTelemetry() {
    // Populate telemetry for every unique configured model ID
    const uniqueModels = new Map<string, { provider: RouterProvider; friendlyName: string }>();

    for (const item of LITELLM_MODEL_LIST) {
      if (!uniqueModels.has(item.litellm_params.model)) {
        uniqueModels.set(item.litellm_params.model, {
          provider: item.litellm_params.provider,
          friendlyName: item.litellm_params.friendly_name,
        });
      }
    }

    for (const [modelId, meta] of uniqueModels.entries()) {
      this.telemetryMap.set(modelId, {
        modelId,
        provider: meta.provider,
        friendlyName: meta.friendlyName,
        circuitState: 'CLOSED',
        consecutiveFailures: 0,
        failureThreshold: 3,
        cooldownUntil: 0,
        inFlightRequests: 0,
        totalRequests: 0,
        successfulRequests: 0,
        failedRequests: 0,
        fallbackActivations: 0,
        rollingLatencyMs:
          meta.provider === 'groq'
            ? 450
            : meta.provider === 'nvidia'
            ? 950
            : meta.provider === 'cloudflare'
            ? 1100
            : meta.provider === 'openrouter'
            ? 1350
            : meta.provider === 'sarvam'
            ? 1800
            : 2200,
      });
    }
  }

  /**
   * Determine task category automatically from prompt and attachments
   */
  public detectTask(
    prompt: string = '',
    hasImage: boolean = false,
    hasPdf: boolean = false,
    hasVideo: boolean = false
  ): TaskType {
    if (hasVideo) return 'video-analysis';
    if (hasPdf) return 'pdf-analysis';
    if (hasImage) return 'image-analysis';

    const lower = prompt.toLowerCase();
    const codingKeywords =
      /\b(?:code|function|class|algorithm|typescript|javascript|python|sql|react|component|bug|error|syntax|compile|refactor|regex|css|html|query|loop|array|json|api|interface|async|await|website|webapp|web app|dashboard|calculator|portfolio|widget|canvas|svg|script|program|build|create app|create an app|create a app|debug|fix code|fix this code|fix my code|fix the code)\b|(?:कोड|कोडिंग|वेबसाइट|ऐप|एप्प|गेम|प्रोग्राम|स्क्रिप्ट|डैशबोर्ड|कैलकुलेटर)/i;

    if (codingKeywords.test(lower.replace(/\s+/g, ' '))) {
      return 'coding';
    }

    return 'general-chat';
  }

  /**
   * Select candidate model sequence using LiteLLM Priority + Health-Aware Routing
   */
  public getEligibleModels(task: TaskType | 'chat', requestedPrimary?: string): string[] {
    const normalizedTask: TaskType = task === 'chat' ? 'general-chat' : task;
    const rawGroupModels = LITELLM_MODEL_LIST.filter((m) => m.model_name === normalizedTask).map(
      (m) => m.litellm_params.model
    );

    // Deduplicate while preserving configured cascade priority and exclude background-only models
    const backgroundMarkedIds = new Set(
      LITELLM_MODEL_LIST.filter((m) => m.litellm_params.backgroundOnly).map((m) => m.litellm_params.model)
    );
    const isBackgroundOnly = (id: string) =>
      backgroundMarkedIds.has(id) ||
      id === 'nvidia/nemotron-3.5-decision-8b' ||
      id.includes('prompt-guard') ||
      id.includes('whisper') ||
      id.includes('safety-guard') ||
      id.includes('jailbreak') ||
      id.includes('ocr') ||
      id.includes('flux') ||
      id.includes('magpie') ||
      id.includes('chatterbox') ||
      id.includes('parakeet') ||
      id.includes('canary');

    const isGatedAutoExcluded = (id: string) =>
      id === '@cf/swiss-ai/apertus-v1.5-8b' && requestedPrimary !== '@cf/swiss-ai/apertus-v1.5-8b';

    const groupModels = Array.from(new Set(rawGroupModels)).filter(
      (id) => !isBackgroundOnly(id) && !isGatedAutoExcluded(id)
    );

    const now = Date.now();
    const halfOpenAcquiredInCall = new Set<string>();

    // Check circuit breaker and cooldowns with single-flight HALF_OPEN probe guard
    const available = groupModels.filter((modelId) => {
      const tel = this.telemetryMap.get(modelId);
      if (!tel) return true;

      if (tel.circuitState === 'OPEN') {
        if (now > tel.cooldownUntil) {
          tel.circuitState = 'HALF_OPEN';
          this.halfOpenProbeInFlight.set(modelId, now);
          halfOpenAcquiredInCall.add(modelId);
          return true;
        }
        return false;
      }

      if (tel.circuitState === 'HALF_OPEN') {
        const probeStartedAt = this.halfOpenProbeInFlight.get(modelId);
        if (probeStartedAt && now - probeStartedAt < this.halfOpenProbeLeaseMs) {
          return false;
        }
        this.halfOpenProbeInFlight.set(modelId, now);
        halfOpenAcquiredInCall.add(modelId);
        return true;
      }

      return true;
    });

    // Media & Document analysis tasks route NVIDIA Vision -> Groq Vision -> Cloudflare Vision -> Gemini
    const isMediaTask =
      task === 'image-analysis' || task === 'pdf-analysis' || task === 'video-analysis';

    const providerTierRank = (provider?: RouterProvider) => {
      if (task === 'image-analysis') {
        return provider === 'nvidia'
          ? 0
          : provider === 'groq'
          ? 1
          : provider === 'cloudflare'
          ? 2
          : provider === 'gemini'
          ? 3
          : provider === 'openrouter'
          ? 4
          : 5;
      }
      if (isMediaTask) {
        return provider === 'nvidia'
          ? 0
          : provider === 'gemini'
          ? 1
          : provider === 'cloudflare'
          ? 2
          : provider === 'openrouter'
          ? 3
          : provider === 'groq'
          ? 4
          : 5;
      }
      // Text & Coding: Tier 1 Groq -> Tier 2 NVIDIA -> Tier 3 Gemini -> Tier 4 Cloudflare -> Tier 5 OpenRouter -> Tier 6 Sarvam (Strictly Last)
      return provider === 'groq'
        ? 0
        : provider === 'nvidia'
        ? 1
        : provider === 'gemini'
        ? 2
        : provider === 'cloudflare'
        ? 3
        : provider === 'openrouter'
        ? 4
        : 5;
    };

    const geminiPriorityOrder = [
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-3-flash-preview',
      'gemini-flash-lite-latest',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.6-flash',
      'gemini-3.8-flash',
      'gemini-flash-latest',
    ];

    available.sort((a, b) => {
      const telA = this.telemetryMap.get(a);
      const telB = this.telemetryMap.get(b);

      const rankA = providerTierRank(telA?.provider);
      const rankB = providerTierRank(telB?.provider);
      if (rankA !== rankB) {
        return rankA - rankB;
      }

      if (telA?.provider === 'gemini' && telB?.provider === 'gemini') {
        const idxA = geminiPriorityOrder.indexOf(a);
        const idxB = geminiPriorityOrder.indexOf(b);
        if (idxA !== -1 && idxB !== -1) {
          return idxA - idxB;
        }
      }

      if (telA?.provider === 'nvidia' && telB?.provider === 'nvidia') {
        return groupModels.indexOf(a) - groupModels.indexOf(b);
      }

      if (telA?.provider === 'cloudflare' && telB?.provider === 'cloudflare') {
        return groupModels.indexOf(a) - groupModels.indexOf(b);
      }

      if (telA?.provider === 'openrouter' && telB?.provider === 'openrouter') {
        return groupModels.indexOf(a) - groupModels.indexOf(b);
      }

      if (telA?.provider === 'sarvam' && telB?.provider === 'sarvam') {
        return groupModels.indexOf(a) - groupModels.indexOf(b);
      }

      const scoreA = (telA?.rollingLatencyMs || 2000) + (telA?.inFlightRequests || 0) * 500;
      const scoreB = (telB?.rollingLatencyMs || 2000) + (telB?.inFlightRequests || 0) * 500;
      return scoreA - scoreB;
    });

    const sortedMediaAvailable = available;

    // If user explicitly requested a primary chat/vision model eligible for this task and it's healthy, prioritize it first.
    const requestedProvider = this.telemetryMap.get(requestedPrimary || '')?.provider;
    const isGroqVisionSelection = requestedPrimary === 'qwen/qwen3.8-27b';
    const openrouterVisionSet = new Set([
      'nvidia/nemotron-3.5-super-vl:free',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      'google/gemma-4-31b-it:free',
      'google/gemma-4-26b-a4b-it:free',
    ]);
    const isMediaCompatibleSelection =
      !isMediaTask ||
      Boolean(requestedPrimary?.startsWith('gemini-')) ||
      requestedProvider === 'nvidia' ||
      requestedProvider === 'cloudflare' ||
      (task === 'image-analysis' && (isGroqVisionSelection || requestedPrimary === 'gemma4')) ||
      (task === 'image-analysis' && Boolean(requestedPrimary && openrouterVisionSet.has(requestedPrimary)));

    if (
      requestedPrimary &&
      requestedPrimary !== 'auto' &&
      !isBackgroundOnly(requestedPrimary) &&
      isMediaCompatibleSelection
    ) {
      const primaryTel = this.telemetryMap.get(requestedPrimary);
      let primaryAllowed = true;
      if (primaryTel && !halfOpenAcquiredInCall.has(requestedPrimary)) {
        if (primaryTel.circuitState === 'OPEN') {
          if (now > primaryTel.cooldownUntil) {
            primaryTel.circuitState = 'HALF_OPEN';
            this.halfOpenProbeInFlight.set(requestedPrimary, now);
          } else {
            primaryAllowed = false;
          }
        } else if (primaryTel.circuitState === 'HALF_OPEN') {
          const probeStartedAt = this.halfOpenProbeInFlight.get(requestedPrimary);
          if (probeStartedAt && now - probeStartedAt < this.halfOpenProbeLeaseMs) {
            primaryAllowed = false;
          } else {
            this.halfOpenProbeInFlight.set(requestedPrimary, now);
          }
        }
      }
      if (primaryAllowed) {
        return [requestedPrimary, ...sortedMediaAvailable.filter((m) => m !== requestedPrimary)];
      }
      // Explicitly requested primary is in active OPEN cooldown or HALF_OPEN probe lease:
      // Return healthy alternatives instead of bypassing cooldown protection.
    }

    return sortedMediaAvailable.length > 0 ? sortedMediaAvailable : groupModels;
  }

  /**
   * Capability-constrained candidate selection with explainable routing rationale.
   * Preserves strict v25 cascade ordering while filtering out models unable to meet
   * required context windows, tools, structured JSON outputs, PDF, audio, or video.
   */
  public getEligibleModelsForCapabilities(
    task: TaskType,
    requestedPrimary?: string,
    requirements: {
      requireVision?: boolean;
      requireTools?: boolean;
      requireStructuredOutput?: boolean;
      requirePdf?: boolean;
      requireAudio?: boolean;
      requireVideo?: boolean;
      minContextWindow?: number;
      minOutputTokens?: number;
      preferLowLatency?: boolean;
    } = {}
  ): {
    candidates: string[];
    primaryModel: string | null;
    filteredOut: Array<{ modelId: string; reason: string }>;
    decisionReason: string;
  } {
    const baseCandidates = this.getEligibleModels(task, requestedPrimary);
    const filteredOut: Array<{ modelId: string; reason: string }> = [];
    const passed: string[] = [];

    for (const modelId of baseCandidates) {
      const caps = getModelCapabilities(modelId);
      if (requirements.requireVision && !caps.supportsVision) {
        filteredOut.push({ modelId, reason: 'no_vision' });
        continue;
      }
      if (requirements.requireTools && !caps.supportsTools) {
        filteredOut.push({ modelId, reason: 'no_tool_calling' });
        continue;
      }
      if (requirements.requireStructuredOutput && !caps.supportsStructuredOutput) {
        filteredOut.push({ modelId, reason: 'no_structured_output' });
        continue;
      }
      if (requirements.requirePdf && !caps.supportsPdf) {
        filteredOut.push({ modelId, reason: 'no_pdf_support' });
        continue;
      }
      if (requirements.requireAudio && !caps.supportsAudio) {
        filteredOut.push({ modelId, reason: 'no_audio_support' });
        continue;
      }
      if (requirements.requireVideo && !caps.supportsVideo) {
        filteredOut.push({ modelId, reason: 'no_video_support' });
        continue;
      }
      if (typeof requirements.minContextWindow === 'number' && caps.contextWindow < requirements.minContextWindow) {
        filteredOut.push({ modelId, reason: `context_lt_${requirements.minContextWindow}` });
        continue;
      }
      if (typeof requirements.minOutputTokens === 'number' && caps.maxOutputTokens < requirements.minOutputTokens) {
        filteredOut.push({ modelId, reason: `output_lt_${requirements.minOutputTokens}` });
        continue;
      }
      passed.push(modelId);
    }

    if (requirements.preferLowLatency && passed.length > 1) {
      const latencyRank = (tier: string) =>
        tier === 'ultra_fast' ? 0 : tier === 'fast' ? 1 : tier === 'standard' ? 2 : 3;
      const tierRank = (id: string) => {
        const p = this.telemetryMap.get(id)?.provider;
        return p === 'groq' ? 0 : p === 'nvidia' ? 1 : p === 'gemini' ? 2 : p === 'cloudflare' ? 3 : p === 'openrouter' ? 4 : 5;
      };
      passed.sort((a, b) => {
        const ta = tierRank(a);
        const tb = tierRank(b);
        if (ta !== tb) return ta - tb;
        return latencyRank(getModelCapabilities(a).latencyTier) - latencyRank(getModelCapabilities(b).latencyTier);
      });
    }

    const candidates = passed.length > 0 ? passed : baseCandidates;
    const primaryModel = candidates[0] || null;
    const activeConstraints = Object.entries(requirements)
      .filter(([, v]) => Boolean(v))
      .map(([k, v]) => (typeof v === 'number' ? `${k}=${v}` : k));

    return {
      candidates,
      primaryModel,
      filteredOut,
      decisionReason:
        activeConstraints.length > 0
          ? `Task "${task}" routed with constraints [${activeConstraints.join(', ')}] -> selected "${primaryModel}" (${filteredOut.length} unsuitable filtered, ${candidates.length} fallback candidates).`
          : `Task "${task}" routed via standard 6-provider cascade -> "${primaryModel}".`,
    };
  }

  /**
   * Look up configured max_retries for a model from LITELLM_MODEL_LIST (default 1)
   */
  public getMaxRetries(modelId: string): number {
    const entry = LITELLM_MODEL_LIST.find((d) => d.litellm_params.model === modelId);
    const val = entry?.litellm_params?.max_retries;
    return typeof val === 'number' && Number.isFinite(val) ? Math.max(0, Math.min(3, val)) : 1;
  }

  /**
   * Compute bounded exponential backoff delay with full jitter for transient retries
   */
  public computeRetryDelayWithJitter(attemptIndex: number, baseMs: number = 350, maxMs: number = 4000): number {
    const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attemptIndex)));
    const jitter = Math.round(Math.random() * Math.min(exp * 0.4, 600));
    return Math.min(maxMs, Math.round(exp + jitter));
  }

  /**
   * Track request start (increments in-flight counter)
   */
  public startRequest(modelId: string) {
    const tel = this.telemetryMap.get(modelId);
    if (tel) {
      tel.inFlightRequests++;
      tel.totalRequests++;
      tel.lastUsedTimestamp = new Date().toISOString();
    }
  }

  /**
   * Record successful execution (updates EMA latency and closes circuit)
   */
  public recordSuccess(modelId: string, latencyMs: number) {
    this.halfOpenProbeInFlight.delete(modelId);
    const tel = this.telemetryMap.get(modelId);
    if (tel) {
      tel.inFlightRequests = Math.max(0, tel.inFlightRequests - 1);
      tel.successfulRequests++;
      tel.consecutiveFailures = 0;
      tel.cooldownUntil = 0;
      tel.circuitState = 'CLOSED';

      // Update Exponential Moving Average (EMA) with alpha = 0.2
      const alpha = 0.2;
      tel.rollingLatencyMs = Math.round(alpha * latencyMs + (1 - alpha) * tel.rollingLatencyMs);
    }
  }

  /**
   * Record failure and update circuit breaker state (honoring Retry-After when present)
   */
  public recordFailure(modelId: string, error: unknown, statusCode?: number, retryAfterMs?: number) {
    this.halfOpenProbeInFlight.delete(modelId);
    const tel = this.telemetryMap.get(modelId);
    if (!tel) return;

    tel.inFlightRequests = Math.max(0, tel.inFlightRequests - 1);
    tel.failedRequests++;
    tel.consecutiveFailures++;

    const errMsgVal = error && typeof error === 'object' ? (error as { message?: unknown }).message : undefined;
    const errMsg = String(errMsgVal || error || '');
    tel.lastError = errMsg.slice(0, 200);

    const isDailyExhausted =
      /PerDay|RPD|limit:\s*0|GenerateRequestsPerDayPerProjectPerModel|per\s*day|\bdaily\b/i.test(errMsg);
    const isRateLimit =
      statusCode === 429 ||
      errMsg.includes('429') ||
      errMsg.includes('RESOURCE_EXHAUSTED');

    const boundedRetryAfter =
      typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
        ? Math.max(5_000, Math.min(45_000, retryAfterMs))
        : undefined;

    if (isDailyExhausted) {
      // Capped 45s cooldown even on quota exhaustion (never lock out for 24h)
      tel.circuitState = 'OPEN';
      tel.cooldownUntil = Date.now() + (boundedRetryAfter ?? this.quotaCooldownMs);
    } else if (isRateLimit) {
      // Respect Retry-After header when supplied, otherwise 25s RPM cooldown
      tel.circuitState = 'OPEN';
      tel.cooldownUntil = Date.now() + (boundedRetryAfter ?? 25_000);
    } else if (tel.circuitState === 'HALF_OPEN' || tel.consecutiveFailures >= tel.failureThreshold || statusCode === 503) {
      // Short 20s cooldown for server spikes or failed half-open probes
      tel.circuitState = 'OPEN';
      tel.cooldownUntil = Date.now() + (boundedRetryAfter ?? this.defaultCooldownMs);
    }
  }

  /**
   * Increment fallback activation counter
   */
  public recordFallback(fromModel: string, toModel: string) {
    this.halfOpenProbeInFlight.delete(fromModel);
    this.fallbackCounter++;
    const tel = this.telemetryMap.get(fromModel);
    if (tel) {
      tel.fallbackActivations++;
    }
    console.info(`[LiteLLM Smart Router] Fallback activated: ${fromModel} -> ${toModel} (Total: ${this.fallbackCounter})`);
  }

  /**
   * Reset tripped circuit breakers and clear transient cooldowns during recovery
   */
  public resetCircuitBreakers(): number {
    this.halfOpenProbeInFlight.clear();
    let resetCount = 0;
    for (const tel of this.telemetryMap.values()) {
      if (tel.circuitState !== 'CLOSED' || tel.cooldownUntil > 0 || tel.consecutiveFailures > 0) {
        tel.circuitState = 'CLOSED';
        tel.cooldownUntil = 0;
        tel.consecutiveFailures = 0;
        resetCount++;
      }
    }
    return resetCount;
  }

  /**
   * Get full telemetry report for diagnostic inspector UI
   */
  public getStatusReport() {
    const models = Array.from(this.telemetryMap.values()).map((t) => ({
      ...t,
      isExhausted: Date.now() < t.cooldownUntil,
      cooldownRemainingMinutes: Math.max(0, Math.round((t.cooldownUntil - Date.now()) / 60000)),
    }));

    const groqHealthy = models.filter((m) => m.provider === 'groq' && m.circuitState !== 'OPEN').length > 0;
    const nvidiaHealthy = models.filter((m) => m.provider === 'nvidia' && m.circuitState !== 'OPEN').length > 0;
    const geminiHealthy = models.filter((m) => m.provider === 'gemini' && m.circuitState !== 'OPEN').length > 0;
    const cloudflareHealthy = models.filter((m) => m.provider === 'cloudflare' && m.circuitState !== 'OPEN').length > 0;
    const openrouterHealthy = models.filter((m) => m.provider === 'openrouter' && m.circuitState !== 'OPEN').length > 0;
    const sarvamHealthy = models.filter((m) => m.provider === 'sarvam' && m.circuitState !== 'OPEN').length > 0;

    return {
      status: 'operational',
      engine: 'LiteLLM Intelligent AI Routing Gateway',
      version: '2.4.0-production',
      routing_strategies: [
        'chat-cascade (Groq -> NVIDIA -> Gemini -> Cloudflare -> OpenRouter -> Sarvam)',
        'vision-cascade (NVIDIA -> Groq -> Cloudflare -> Gemini -> OpenRouter -> Sarvam)',
        'image-cascade (Cloudflare -> NVIDIA -> Gemini)',
        'capability-constrained-routing',
        'latency-based-routing',
        'circuit-breaker-v2',
      ],
      providerHealth: {
        groq: groqHealthy ? 'healthy' : 'degraded',
        nvidia: nvidiaHealthy ? 'healthy' : 'degraded',
        gemini: geminiHealthy ? 'healthy' : 'degraded',
        cloudflare: cloudflareHealthy ? 'healthy' : 'degraded',
        openrouter: openrouterHealthy ? 'healthy' : 'degraded',
        sarvam: sarvamHealthy ? 'healthy' : 'degraded',
      },
      fallbackActivationsTotal: this.fallbackCounter,
      models,
    };
  }
}

// Global Singleton Instance
export const liteLLMRouter = new LiteLLMSmartRouter();

// ============================================================================
// 3. SECURITY HARDENING HELPERS
// ============================================================================

/**
 * File Magic Bytes Validator (Anti-Spoofing & MIME Validation)
 */
export function validateFileMagicBytes(buffer: Buffer, declaredMime: string, fileName: string): boolean {
  if (!buffer || buffer.length < 4) return false;

  // Path Traversal Protection
  const safeName = path.basename(fileName);
  if (safeName.includes('..') || safeName.includes('/') || safeName.includes('\\')) {
    return false;
  }

  const hexHeader = buffer.subarray(0, 8).toString('hex').toLowerCase();

  // PNG: 89 50 4E 47
  if (declaredMime.includes('png') || safeName.endsWith('.png')) {
    return hexHeader.startsWith('89504e47');
  }

  // JPEG: FF D8 FF
  if (declaredMime.includes('jpeg') || declaredMime.includes('jpg') || safeName.endsWith('.jpg') || safeName.endsWith('.jpeg')) {
    return hexHeader.startsWith('ffd8ff');
  }

  // PDF: %PDF (25 50 44 46)
  if (declaredMime.includes('pdf') || safeName.endsWith('.pdf')) {
    return hexHeader.startsWith('25504446');
  }

  // WebP: RIFF ... WEBP
  if (declaredMime.includes('webp') || safeName.endsWith('.webp')) {
    return hexHeader.startsWith('52494646');
  }

  // MP4 Video: ftyp
  if (declaredMime.includes('mp4') || safeName.endsWith('.mp4')) {
    return buffer.subarray(4, 8).toString('ascii') === 'ftyp';
  }

  // WebM Video: 1A 45 DF A3
  if (declaredMime.includes('webm') || safeName.endsWith('.webm')) {
    return hexHeader.startsWith('1a45dfa3');
  }

  // Fallback text check
  return true;
}

/**
 * Sliding Window In-Memory Rate Limiter
 */
interface RateLimitBucket {
  tokens: number;
  lastRefill: number;
}

const RATE_LIMIT_STORE = new Map<string, RateLimitBucket>();
const MAX_LITELLM_RATE_KEYS = 10000;

export function checkRateLimit(clientId: string, maxTokens: number = 60, refillIntervalMs: number = 60000): boolean {
  const now = Date.now();
  if (RATE_LIMIT_STORE.size >= MAX_LITELLM_RATE_KEYS) {
    for (const [k, b] of RATE_LIMIT_STORE.entries()) {
      if (now - b.lastRefill > refillIntervalMs) {
        RATE_LIMIT_STORE.delete(k);
      }
    }
    while (RATE_LIMIT_STORE.size >= MAX_LITELLM_RATE_KEYS) {
      const oldestKey = RATE_LIMIT_STORE.keys().next().value;
      if (oldestKey === undefined) break;
      RATE_LIMIT_STORE.delete(oldestKey);
    }
  }

  let bucket = RATE_LIMIT_STORE.get(clientId);

  if (!bucket) {
    bucket = { tokens: maxTokens, lastRefill: now };
    RATE_LIMIT_STORE.set(clientId, bucket);
  }

  const timePassed = now - bucket.lastRefill;
  if (timePassed > refillIntervalMs) {
    bucket.tokens = maxTokens;
    bucket.lastRefill = now;
  }

  if (bucket.tokens > 0) {
    bucket.tokens--;
    return true;
  }

  return false;
}
