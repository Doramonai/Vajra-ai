/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * OmniAgent Master Model Registry & 5-Provider Routing Definitions (Audited & Verified)
 */
export type ModelCategory =
  | 'chat'
  | 'reasoning'
  | 'coding'
  | 'image'
  | 'voice-live'
  | 'background-security'
  | 'speech-processing'
  | 'embedding';

export interface SelectableModelItem {
  id: string;
  name: string;
  tier: 'hybrid' | 'gemini' | 'groq' | 'nvidia' | 'cloudflare' | 'openrouter' | 'sarvam';
  category: 'chat' | 'reasoning' | 'coding';
  capabilities: string[];
  supportsVision?: boolean;
  supportsTools?: boolean;
  supportsStructuredOutput?: boolean;
  supportsPdf?: boolean;
  supportsAudio?: boolean;
  supportsVideo?: boolean;
  latencyTier?: 'ultra_fast' | 'fast' | 'standard' | 'deep';
  gated?: boolean;
  modelOrigin?: 'sarvam-native' | 'hosted-open-weight';
  backgroundOnly?: boolean;
  userSelectableInChat?: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
  thinkingLevels?: readonly string[];
  defaultThinkingLevel?: string;
  ignoreCustomSampling?: boolean;
  desc: string;
}

export const GEMINI_HELIUM_THINKING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const;
export type GeminiHeliumThinkingLevel = (typeof GEMINI_HELIUM_THINKING_LEVELS)[number];

export function supportsGeminiHeliumThinking(modelId?: string): boolean {
  return String(modelId || '').trim().toLowerCase() === 'gemini-helium';
}

export interface InternalSpecializedModelItem {
  id: string;
  name: string;
  category: 'image' | 'voice-live' | 'background-security' | 'speech-processing' | 'embedding';
  provider: string;
  desc: string;
  userSelectableInChat: false;
}

export const AVAILABLE_MODELS: SelectableModelItem[] = [
  {
    id: 'auto',
    name: '⚡ Auto Hybrid Cascade',
    tier: 'hybrid',
    category: 'chat',
    capabilities: ['chat', 'reasoning', 'coding', 'multimodal'],
    desc: 'Chat: Groq → NVIDIA → Gemini → CF → OR → Sarvam · Vision & Image auto-route',
  },
  // 1. Primary Chat, Coding & Vision Tier (Groq Cloud — Active Models Only)
  {
    id: 'openai/gpt-oss-120b',
    name: 'GPT-OSS 120B (Groq)',
    tier: 'groq',
    category: 'reasoning',
    capabilities: ['reasoning', 'architecture', 'chat'],
    desc: 'Groq 120B Primary Heavy Reasoning & System Architecture Engine',
  },
  {
    id: 'openai/gpt-oss-20b',
    name: 'GPT-OSS 20B (Groq)',
    tier: 'groq',
    category: 'coding',
    capabilities: ['coding', 'debugging', 'refactoring'],
    desc: 'Groq 20B High-Speed Code Generation & Fast Chat Engine',
  },
  {
    id: 'qwen/qwen3.8-27b',
    name: 'Qwen 3.8 27B Vision (Groq)',
    tier: 'groq',
    category: 'coding',
    capabilities: ['coding', 'multilingual', 'reasoning', 'vision', 'image', 'ocr'],
    supportsVision: true,
    desc: 'Groq Qwen 3.8 27B Specialized Coding, Vision, OCR & Hindi/Multilingual Engine',
  },
  // 2. Secondary Conversation & Primary Vision Tier (NVIDIA NIM)
  {
    id: 'nvidia/nemotron-3.5-decision-8b',
    name: 'Nemotron 3.5 Decision 8B (NVIDIA)',
    tier: 'nvidia',
    category: 'reasoning',
    capabilities: ['reasoning', 'decision', 'classification', 'routing'],
    backgroundOnly: true,
    userSelectableInChat: false,
    desc: 'NVIDIA Nemotron 3.5 Decision 8B — Specialized Structured Decisions & Intent Routing (Background-Only)',
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    name: 'Nemotron 3.5 Super VL 120B (NVIDIA Vision)',
    tier: 'nvidia',
    category: 'reasoning',
    capabilities: ['chat', 'reasoning', 'vision', 'image', 'pdf'],
    supportsVision: true,
    desc: 'NVIDIA 120B Multimodal VLM — Fast Vision, Document & Complex Reasoning',
  },
  {
    id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    name: 'Nemotron 3.5 Lightning 30B (NVIDIA)',
    tier: 'nvidia',
    category: 'chat',
    capabilities: ['chat', 'coding', 'fast'],
    desc: 'NVIDIA 30B Ultra-Fast Low-Latency Conversational & Coding Engine',
  },
  {
    id: 'poolside/laguna-xs-2.1',
    name: 'Laguna XS 2.1 (NVIDIA)',
    tier: 'nvidia',
    category: 'coding',
    capabilities: ['coding', 'debugging', 'refactoring'],
    desc: 'NVIDIA Poolside Laguna XS 2.1 — High-Precision Code & Widget Builder',
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b',
    name: 'Nemotron 3 Ultra 550B (NVIDIA)',
    tier: 'nvidia',
    category: 'reasoning',
    capabilities: ['reasoning', 'coding', 'architecture', 'chat'],
    desc: 'NVIDIA 550B MoE Flagship Deep Reasoning & Software Architecture Engine',
  },
  {
    id: 'minimaxai/minimax-m3.1-flash',
    name: 'MiniMax M3.1 Flash (NVIDIA Vision)',
    tier: 'nvidia',
    category: 'chat',
    capabilities: ['chat', 'vision', 'image', 'fast'],
    supportsVision: true,
    desc: 'NVIDIA MiniMax M3.1 Flash — Rapid Multimodal Chat & Vision Analysis',
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    name: 'Nemotron 3 Nano Omni 30B (NVIDIA Vision)',
    tier: 'nvidia',
    category: 'reasoning',
    capabilities: ['reasoning', 'vision', 'image', 'video'],
    supportsVision: true,
    desc: 'NVIDIA 30B Omni Multimodal Reasoning & Frame/Video Analysis Engine',
  },
  {
    id: 'nvidia/nemotron-3.5-bolt-e4b',
    name: 'Nemotron 3.5 Bolt E4B (NVIDIA Vision)',
    tier: 'nvidia',
    category: 'chat',
    capabilities: ['chat', 'vision', 'image', 'fast'],
    supportsVision: true,
    desc: 'NVIDIA Nemotron Bolt E4B — Ultra-Light Fast Vision & Chat Backup',
  },
  {
    id: 'stepfun-ai/step-5-preview',
    name: 'Step 5 Preview (NVIDIA Vision)',
    tier: 'nvidia',
    category: 'reasoning',
    capabilities: ['reasoning', 'vision', 'image', 'pdf'],
    supportsVision: true,
    desc: 'NVIDIA Step 5 Preview — Multimodal Visual Logic & Math Reasoning',
  },
  {
    id: 'qwen/qwen4-35b-a3b',
    name: 'Qwen 4 35B A3B (NVIDIA Vision)',
    tier: 'nvidia',
    category: 'chat',
    capabilities: ['chat', 'multilingual', 'vision', 'image', 'coding'],
    supportsVision: true,
    desc: 'NVIDIA Qwen 4 35B A3B — Fluent Hindi/English Conversation, Coding & Vision',
  },
  {
    id: 'moonshotai/kimi-k3.1-pro',
    name: 'Kimi K3.1 Pro (NVIDIA Vision)',
    tier: 'nvidia',
    category: 'coding',
    capabilities: ['coding', 'reasoning', 'vision', 'image', 'pdf'],
    supportsVision: true,
    desc: 'NVIDIA Kimi K3.1 Pro — Elite Full-Stack Coding, Reasoning & Vision',
  },
  // 3. Multimodal & Heavy Files Tier (Google Gemini Free-Tier Stack — Live Active Models)
  {
    id: 'gemini-helium',
    name: 'Gemini Helium (Fast & Smart)',
    tier: 'gemini',
    category: 'reasoning',
    capabilities: ['chat', 'reasoning', 'thinking', 'multimodal', 'coding', 'rag'],
    supportsVision: true,
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    thinkingLevels: GEMINI_HELIUM_THINKING_LEVELS,
    defaultThinkingLevel: 'high',
    ignoreCustomSampling: true,
    desc: 'Google Gemini Helium (Fast & Smart) — 1M Context, 65K output, 5 thinking levels (minimal–xhigh, default high)',
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    tier: 'gemini',
    category: 'reasoning',
    capabilities: ['reasoning', 'thinking', 'multimodal', 'coding', 'rag'],
    supportsVision: true,
    desc: 'Google Gemini 4 Hydrogen — Deep Thinking (LOW–XHIGH) & Heavy Multimodal',
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    tier: 'gemini',
    category: 'chat',
    capabilities: ['chat', 'multimodal', 'pdf', 'video'],
    supportsVision: true,
    desc: 'Google Gemini 3.8 Flash — High-Speed Flagship Multimodal & Files Engine',
  },
  {
    id: 'gemini-3.6-flash',
    name: 'Gemini 3.6 Flash',
    tier: 'gemini',
    category: 'chat',
    capabilities: ['chat', 'multimodal', 'coding', 'pdf', 'video'],
    supportsVision: true,
    desc: 'Google Gemini 3.6 Flash — Efficient Agentic Multimodal & Coding Engine',
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    tier: 'gemini',
    category: 'chat',
    capabilities: ['chat', 'multimodal', 'fast'],
    supportsVision: true,
    desc: 'Google Gemini 3.5 Flash-Lite — Fast Lightweight Multimodal Engine',
  },
  {
    id: 'gemini-3.1-flash-lite',
    name: 'Gemini 3.1 Flash-Lite',
    tier: 'gemini',
    category: 'coding',
    capabilities: ['coding', 'multimodal', 'low-latency'],
    supportsVision: true,
    desc: 'Google Gemini 3.1 Flash-Lite — Ultra-Low Latency Code & Multimodal Engine',
  },
  {
    id: 'gemini-3-flash-preview',
    name: 'Gemini 3 Flash Preview',
    tier: 'gemini',
    category: 'chat',
    capabilities: ['chat', 'multimodal', 'preview'],
    supportsVision: true,
    desc: 'Google Gemini 3 Flash Preview — Preview Multimodal & Reasoning Engine',
  },
  {
    id: 'gemini-flash-latest',
    name: 'Gemini Flash Latest',
    tier: 'gemini',
    category: 'chat',
    capabilities: ['chat', 'multimodal', 'production'],
    supportsVision: true,
    desc: 'Google Gemini Flash Latest — Rolling Production Multimodal Engine',
  },
  {
    id: 'gemini-flash-lite-latest',
    name: 'Gemini Flash-Lite Latest',
    tier: 'gemini',
    category: 'chat',
    capabilities: ['chat', 'multimodal', 'lite'],
    supportsVision: true,
    desc: 'Google Gemini Flash-Lite Latest — Rolling Lightweight Production Engine',
  },
  // 4. Cloudflare Workers AI Tier (Chat, Reasoning, Coding & Vision — 10k Neurons/Day Free Tier)
  {
    id: '@cf/google/gemma-4-26b-a4b-it',
    name: 'Gemma 4 26B A4B (Cloudflare)',
    tier: 'cloudflare',
    category: 'reasoning',
    capabilities: ['chat', 'reasoning', 'vision', 'image'],
    supportsVision: true,
    desc: 'Cloudflare Google Gemma 4 26B MoE — Deep Reasoning & Multimodal Vision',
  },
  {
    id: '@cf/qwen/qwen3.8-27b',
    name: 'Qwen 3.8 27B (Cloudflare)',
    tier: 'cloudflare',
    category: 'coding',
    capabilities: ['coding', 'reasoning', 'vision', 'image', 'multilingual'],
    supportsVision: true,
    desc: 'High-Power / Heavy Model — अधिक ताकतवर मॉडल, यह ज़्यादा क्रेडिट (Neurons) खर्च करेगा।',
  },
  {
    id: '@cf/openai/gpt-oss-120b',
    name: 'GPT-OSS 120B (Cloudflare)',
    tier: 'cloudflare',
    category: 'reasoning',
    capabilities: ['reasoning', 'coding', 'math'],
    desc: 'High-Power / Heavy Model — अधिक ताकतवर मॉडल, यह ज़्यादा क्रेडिट (Neurons) खर्च करेगा।',
  },
  {
    id: '@cf/openai/gpt-oss-20b',
    name: 'GPT-OSS 20B (Cloudflare)',
    tier: 'cloudflare',
    category: 'chat',
    capabilities: ['chat', 'coding', 'fast'],
    desc: 'Cloudflare OpenAI GPT-OSS 20B — Low-Latency Conversational Engine',
  },
  {
    id: '@cf/qwen/qwen2.5-coder-32b-instruct',
    name: 'Qwen 2.5 Coder 32B (Cloudflare)',
    tier: 'cloudflare',
    category: 'coding',
    capabilities: ['coding', 'debugging', 'architecture'],
    desc: 'Cloudflare Qwen 2.5 Coder 32B — Dedicated Code Generation Fallback',
  },
  {
    id: '@cf/zai-org/glm-4.7-flash',
    name: 'GLM 4.7 Flash (Cloudflare)',
    tier: 'cloudflare',
    category: 'chat',
    capabilities: ['chat', 'fast', 'coding'],
    desc: 'Cloudflare Z.ai GLM 4.7 Flash — Fast Efficient Conversational Fallback',
  },
  {
    id: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    name: 'Llama 3.1 8B FP8 Fast (Cloudflare)',
    tier: 'cloudflare',
    category: 'chat',
    capabilities: ['chat', 'fast', 'coding'],
    desc: 'Cloudflare Meta Llama 3.1 8B FP8 Fast — Ultra-Low-Neuron Efficient Chat Engine',
  },
  {
    id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    name: 'Llama 3.3 70B Fast (Cloudflare)',
    tier: 'cloudflare',
    category: 'chat',
    capabilities: ['chat', 'coding', 'fast'],
    desc: 'High-Power / Heavy Model — अधिक ताकतवर मॉडल, यह ज़्यादा क्रेडिट (Neurons) खर्च करेगा।',
  },
  {
    id: '@cf/ibm-granite/granite-4.0-h-micro',
    name: 'IBM Granite 4.0 H Micro (Cloudflare)',
    tier: 'cloudflare',
    category: 'chat',
    capabilities: ['chat', 'coding', 'function-calling'],
    desc: 'Cloudflare IBM Granite 4.0 H Micro — Compact 131K Tool-Calling Engine',
  },
  {
    id: '@cf/aisingapore/gemma-sea-lion-v4-27b-it',
    name: 'Sea-Lion v4 27B IT (Cloudflare)',
    tier: 'cloudflare',
    category: 'chat',
    capabilities: ['chat', 'multilingual'],
    desc: 'Cloudflare Gemma Sea-Lion v4 27B — Multilingual Conversational Engine',
  },
  {
    id: '@cf/meta/llama-4-scout-17b-16e-instruct',
    name: 'Llama 4 Scout 17B Vision (Cloudflare)',
    tier: 'cloudflare',
    category: 'chat',
    capabilities: ['chat', 'vision', 'image', 'multimodal'],
    supportsVision: true,
    desc: 'Cloudflare Meta Llama 4 Scout 17B — Multimodal Vision Analysis',
  },
  {
    id: '@cf/mistralai/mistral-small-3.1-24b-instruct',
    name: 'Mistral Small 3.1 24B (Cloudflare)',
    tier: 'cloudflare',
    category: 'chat',
    capabilities: ['chat', 'vision', 'image', 'multilingual'],
    supportsVision: true,
    desc: 'Cloudflare Mistral Small 3.1 24B — Fast Multilingual Chat & Vision Backup',
  },

  {
    id: '@cf/meta/llama-3.2-11b-vision-instruct',
    name: 'Llama 3.2 11B Vision (Cloudflare)',
    tier: 'cloudflare',
    category: 'chat',
    capabilities: ['chat', 'vision', 'image'],
    supportsVision: true,
    desc: 'Cloudflare Meta Llama 3.2 11B Vision — Dedicated Multimodal Backup',
  },
  {
    id: '@cf/moondream/moondream3.1-9B-A2B',
    name: 'Moondream 3.1 9B Vision (Cloudflare)',
    tier: 'cloudflare',
    category: 'chat',
    capabilities: ['chat', 'vision', 'image', 'ocr'],
    supportsVision: true,
    desc: 'Cloudflare Moondream 3.1 9B — Lightweight Image-to-Text & Vision Backup',
  },
  // 5. OpenRouter Free Tier Cascade (5th Priority Provider — 10 Verified Live :free Models)
  {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    name: 'Nemotron 3.5 Super VL 120B (OpenRouter Free)',
    tier: 'openrouter',
    category: 'reasoning',
    capabilities: ['chat', 'reasoning', 'vision', 'image', 'pdf'],
    supportsVision: true,
    desc: 'OpenRouter Free NVIDIA Nemotron 3.5 Super VL 120B Multimodal Vision Engine',
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'Nemotron 3 Ultra 550B (OpenRouter Free)',
    tier: 'openrouter',
    category: 'reasoning',
    capabilities: ['reasoning', 'coding', 'architecture', 'chat'],
    desc: 'OpenRouter Free NVIDIA 550B MoE Deep Reasoning & Coding Engine',
  },
  {
    id: 'z-ai/glm-5.3:free',
    name: 'Z.ai GLM 5.3 (OpenRouter Free)',
    tier: 'openrouter',
    category: 'chat',
    capabilities: ['chat', 'reasoning', 'coding', 'multilingual'],
    desc: 'OpenRouter Free Z.ai GLM 5.3 Reasoning, Coding & Multilingual Engine',
  },
  {
    id: 'recursive/flint-v1.1:free',
    name: 'Flint v1.1 (OpenRouter Free)',
    tier: 'openrouter',
    category: 'coding',
    capabilities: ['coding', 'reasoning', 'debug'],
    desc: 'OpenRouter Free Recursive Flint v1.1 Code & Reasoning Engine',
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    name: 'Nemotron 3.5 Lightning (OpenRouter Free)',
    tier: 'openrouter',
    category: 'chat',
    capabilities: ['chat', 'coding', 'fast'],
    desc: 'OpenRouter Free NVIDIA Nemotron 3.5 Lightning Low-Latency Engine',
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    name: 'Nemotron 3 Nano Omni 30B (OpenRouter Free Vision)',
    tier: 'openrouter',
    category: 'reasoning',
    capabilities: ['reasoning', 'vision', 'image', 'video'],
    supportsVision: true,
    desc: 'OpenRouter Free NVIDIA Omni 30B Vision Reasoning Engine',
  },

  {
    id: 'google/gemma-4-31b-it:free',
    name: 'Gemma 4 31B IT (OpenRouter Free)',
    tier: 'openrouter',
    category: 'reasoning',
    capabilities: ['chat', 'reasoning', 'vision', 'image'],
    supportsVision: true,
    desc: 'OpenRouter Free Google Gemma 4 31B Multimodal Vision Engine',
  },
  {
    id: 'google/gemma-4-26b-a4b-it:free',
    name: 'Gemma 4 26B A4B (OpenRouter Free)',
    tier: 'openrouter',
    category: 'reasoning',
    capabilities: ['chat', 'reasoning', 'vision', 'image'],
    supportsVision: true,
    desc: 'OpenRouter Free Google Gemma 4 26B MoE Vision Engine',
  },
  {
    id: 'liquid/lfm-3-1.7b:free',
    name: 'Liquid LFM 3 1.7B (OpenRouter Free)',
    tier: 'openrouter',
    category: 'chat',
    capabilities: ['chat', 'fast'],
    desc: 'OpenRouter Free Liquid LFM-3 1.7B Lightweight Reasoning Engine',
  },
  {
    id: 'openrouter/free',
    name: 'OpenRouter Free Auto (OpenRouter)',
    tier: 'openrouter',
    category: 'chat',
    capabilities: ['chat', 'reasoning', 'coding', 'fast'],
    desc: 'OpenRouter Free Universal Model Auto-Router',
  },
  // 6. Sarvam AI Tier (6th Full-Stack Pillar — Sarvam Native Indic LLMs & Hosted Open-Weight)
  {
    id: 'sarvam-105b',
    name: 'Sarvam 105B (Sarvam Native)',
    tier: 'sarvam',
    category: 'reasoning',
    capabilities: ['chat', 'reasoning', 'multilingual', 'indic', 'coding'],
    modelOrigin: 'sarvam-native',
    desc: 'Sarvam AI Native 105B Sovereign Indian & Multilingual Text Chat/Reasoning Engine',
  },
  {
    id: 'sarvam-105b-conversations',
    name: 'Sarvam 105B Conversations (Sarvam Native)',
    tier: 'sarvam',
    category: 'chat',
    capabilities: ['chat', 'multilingual', 'indic'],
    modelOrigin: 'sarvam-native',
    desc: 'Sarvam AI Native Conversational Variant — Natural Hindi, Hinglish & Regional Text Chat',
  },
  {
    id: 'gemma4',
    name: 'Gemma 4 31B (Hosted on Sarvam)',
    tier: 'sarvam',
    category: 'reasoning',
    capabilities: ['chat', 'reasoning', 'coding', 'vision', 'image', 'multilingual', 'indic'],
    supportsVision: true,
    modelOrigin: 'hosted-open-weight',
    contextWindow: 262_144,
    maxOutputTokens: 16_384,
    desc: 'Open-Weight Google Gemma 4 31B Hosted on Sarvam Infrastructure — 256K Context, Coding + Reasoning + Base64 Vision',
  },
];

// Hydrate structured token & modality capability metadata for all registered selectable models
// so capability-constrained routing has explicit budgets across all 6 providers.
for (const m of AVAILABLE_MODELS) {
  const caps = new Set(m.capabilities);
  if (m.contextWindow === undefined) {
    if (m.tier === 'gemini') m.contextWindow = 1_048_576;
    else if (m.tier === 'cloudflare') m.contextWindow = 131_072;
    else if (m.tier === 'groq') m.contextWindow = m.id === 'qwen/qwen3.8-27b' ? 131_072 : 128_000;
    else if (m.tier === 'nvidia') {
      m.contextWindow = m.id.includes('kimi-k3.1') || m.id.includes('ultra-550b') || m.id.includes('super-vl') ? 131_072 : 128_000;
    } else if (m.tier === 'sarvam') m.contextWindow = m.id === 'gemma4' ? 262_144 : 128_000;
    else if (m.tier === 'openrouter') m.contextWindow = 128_000;
    else m.contextWindow = 1_048_576;
  }
  if (m.maxOutputTokens === undefined) {
    if (m.tier === 'gemini') {
      m.maxOutputTokens = m.id === 'gemini-helium' || m.id === 'gemini-4-hydrogen' ? 65_536 : 16_384;
    } else if (m.tier === 'cloudflare') {
      m.maxOutputTokens = 16_384;
    } else if (m.tier === 'groq') {
      m.maxOutputTokens = m.id === 'openai/gpt-oss-120b' ? 32_768 : 16_384;
    } else if (m.tier === 'nvidia') {
      m.maxOutputTokens = m.id.includes('kimi') || m.id.includes('laguna') || m.id.includes('ultra') ? 32_768 : 16_384;
    } else {
      m.maxOutputTokens = 16_384;
    }
  }
  if (m.supportsVision === undefined) {
    m.supportsVision = caps.has('vision') || caps.has('multimodal') || caps.has('image');
  }
  if (m.supportsTools === undefined) {
    m.supportsTools = !m.backgroundOnly && !m.id.includes('moondream');
  }
  if (m.supportsStructuredOutput === undefined) {
    m.supportsStructuredOutput = !m.id.includes('moondream');
  }
  if (m.supportsPdf === undefined) {
    m.supportsPdf = m.tier === 'gemini' || m.tier === 'hybrid' || caps.has('pdf') || (m.contextWindow >= 128_000 && Boolean(m.supportsVision));
  }
  if (m.supportsAudio === undefined) {
    m.supportsAudio = m.tier === 'gemini' || m.tier === 'hybrid';
  }
  if (m.supportsVideo === undefined) {
    m.supportsVideo = m.tier === 'gemini' || m.tier === 'hybrid' || caps.has('video');
  }
  if (m.latencyTier === undefined) {
    if (m.id.includes('bolt') || m.id.includes('lightning') || m.id.includes('fp8-fast') || m.id.includes('gpt-oss-20b') || caps.has('fast') || caps.has('low-latency') || caps.has('lite')) {
      m.latencyTier = 'ultra_fast';
    } else if (m.category === 'chat' || m.id.includes('flash')) {
      m.latencyTier = 'fast';
    } else if (m.id.includes('ultra-550b') || m.id === 'gemini-helium' || m.id === 'gemini-4-hydrogen') {
      m.latencyTier = 'deep';
    } else {
      m.latencyTier = 'standard';
    }
  }
}

export function getModelCapabilities(modelId: string): {
  found: boolean;
  tier: SelectableModelItem['tier'];
  contextWindow: number;
  maxOutputTokens: number;
  supportsVision: boolean;
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  supportsPdf: boolean;
  supportsAudio: boolean;
  supportsVideo: boolean;
  latencyTier: NonNullable<SelectableModelItem['latencyTier']>;
} {
  const compat = resolveModelProviderCompatibility(modelId);
  const entry = AVAILABLE_MODELS.find((m) => m.id === compat.normalizedId);
  if (entry) {
    return {
      found: true,
      tier: entry.tier,
      contextWindow: entry.contextWindow ?? 128_000,
      maxOutputTokens: entry.maxOutputTokens ?? 16_384,
      supportsVision: Boolean(entry.supportsVision),
      supportsTools: entry.supportsTools ?? true,
      supportsStructuredOutput: entry.supportsStructuredOutput ?? true,
      supportsPdf: Boolean(entry.supportsPdf),
      supportsAudio: Boolean(entry.supportsAudio),
      supportsVideo: Boolean(entry.supportsVideo),
      latencyTier: entry.latencyTier ?? 'standard',
    };
  }
  return {
    found: false,
    tier: compat.provider ?? 'hybrid',
    contextWindow: compat.provider === 'gemini' ? 1_048_576 : 128_000,
    maxOutputTokens: compat.provider === 'cloudflare' ? 16_384 : 16_384,
    supportsVision: Boolean(compat.supportsVision),
    supportsTools: true,
    supportsStructuredOutput: true,
    supportsPdf: compat.provider === 'gemini',
    supportsAudio: compat.provider === 'gemini',
    supportsVideo: compat.provider === 'gemini',
    latencyTier: 'standard',
  };
}

export const SPECIALIZED_SYSTEM_MODELS: InternalSpecializedModelItem[] = [
  // Category 4: Background Image Generation & Img2Img Editing (Cloudflare Primary -> NVIDIA NIM -> Gemini)
  {
    id: '@cf/black-forest-labs/flux-2-klein-9b',
    name: 'Cloudflare FLUX.2 Klein 9B (Primary Img2Img & Gen)',
    category: 'image',
    provider: 'Cloudflare Workers AI',
    desc: 'High-Power / Heavy Model — अधिक ताकतवर मॉडल, यह ज़्यादा क्रेडिट (Neurons) खर्च करेगा।',
    userSelectableInChat: false,
  },
  {
    id: '@cf/black-forest-labs/flux-2-klein-4b',
    name: 'Cloudflare FLUX.2 Klein 4B (Fast Edit & Gen)',
    category: 'image',
    provider: 'Cloudflare Workers AI',
    desc: 'अल्ट्रा-फास्ट FLUX.2 इन-कॉन्टेक्स्ट इमेज एडिटिंग व जनरेशन इंजन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/black-forest-labs/flux-2-dev',
    name: 'Cloudflare FLUX.2 Dev (High-Detail Edit)',
    category: 'image',
    provider: 'Cloudflare Workers AI',
    desc: 'High-Power / Heavy Model — अधिक ताकतवर मॉडल, यह ज़्यादा क्रेडिट (Neurons) खर्च करेगा।',
    userSelectableInChat: false,
  },
  {
    id: '@cf/black-forest-labs/flux-1-schnell',
    name: 'Cloudflare FLUX.1 Schnell (4-Step Text-to-Image)',
    category: 'image',
    provider: 'Cloudflare Workers AI',
    desc: 'हाई-स्पीड 4-स्टेप फोटोरियलिस्टिक इमेज जनरेशन इंजन (कम Neuron खर्च)',
    userSelectableInChat: false,
  },
  {
    id: '@cf/leonardo/phoenix-1.0',
    name: 'Cloudflare Leonardo Phoenix 1.0',
    category: 'image',
    provider: 'Cloudflare Workers AI',
    desc: 'Leonardo Phoenix स्टूडियो आर्ट व फोटोरियलिस्टिक जनरेशन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/leonardo/lucid-origin',
    name: 'Cloudflare Leonardo Lucid Origin',
    category: 'image',
    provider: 'Cloudflare Workers AI',
    desc: 'Leonardo Lucid Origin शार्प लाइटिंग इमेज सिंथेसिस',
    userSelectableInChat: false,
  },
  {
    id: 'black-forest-labs/flux-3-image-klein',
    name: 'NVIDIA Flux 3 Image Klein',
    category: 'image',
    provider: 'NVIDIA NIM GenAI',
    desc: 'NVIDIA Flux 3 Klein अल्ट्रा-फास्ट HD इमेज जनरेशन व एडिटिंग फॉलबैक',
    userSelectableInChat: false,
  },
  {
    id: 'black-forest-labs/flux.2-klein-4b',
    name: 'NVIDIA Flux 2 Klein 4B',
    category: 'image',
    provider: 'NVIDIA NIM GenAI',
    desc: 'NVIDIA Flux 2 Klein 4B उच्च-गुणवत्ता इमेज सिंथेसिस व एडिटिंग',
    userSelectableInChat: false,
  },
  {
    id: 'black-forest-labs/flux.1-schnell',
    name: 'NVIDIA Flux.1 Schnell',
    category: 'image',
    provider: 'NVIDIA NIM GenAI',
    desc: 'NVIDIA Flux.1 Schnell 4-स्टेप त्वरित डिफ्यूज़न इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'black-forest-labs/flux.1-dev',
    name: 'NVIDIA Flux.1 Dev',
    category: 'image',
    provider: 'NVIDIA NIM GenAI',
    desc: 'NVIDIA Flux.1 Dev फोटोरियलिस्टिक स्टूडियो इमेज इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-nano-banana-2.1',
    name: 'Gemini Nano Banana 2.1',
    category: 'image',
    provider: 'Google Gemini',
    desc: 'नेटिव Gemini मल्टीमॉडल इमेज जनरेशन व एडिटिंग बैकअप',
    userSelectableInChat: false,
  },
  // Category 5: Voice & Live (Gemini Live + NVIDIA Riva TTS + Groq Orpheus + Cloudflare TTS)
  {
    id: 'gemini-live-1',
    name: 'Gemini Live 1',
    category: 'voice-live',
    provider: 'Google Gemini Live WS',
    desc: 'डिफ़ॉल्ट रीयल-टाइम ऑडियो/वीडियो संवाद (70+ भाषाएँ incl. Hindi, 2,000+ आवाज़ें, थिंकिंग लेवल)',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-live-duplex-1',
    name: 'Gemini Live Duplex 1 (v1beta)',
    category: 'voice-live',
    provider: 'Google Gemini Live WS',
    desc: 'फुल-डुप्लेक्स ओवरलैपिंग स्पीच व 1 FPS विज़न (English-optimized, v1beta)',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-4-live-translate',
    name: 'Gemini 4 Live Translate',
    category: 'voice-live',
    provider: 'Google Gemini Live WS',
    desc: 'रीयल-टाइम स्पीच-टू-स्पीच लाइव अनुवाद (70+ भाषाएँ, <2s ऑडियो + ट्रांसक्रिप्ट)',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-3.8-live',
    name: 'Gemini 3.8 Live (Fallback)',
    category: 'voice-live',
    provider: 'Google Gemini Live WS',
    desc: 'रीयल-टाइम द्वि-दिशात्मक वॉइस व विज़न स्ट्रीम फॉलबैक',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-3.8-live-extended-thinking',
    name: 'Gemini 3.8 Live Extended Thinking',
    category: 'voice-live',
    provider: 'Google Gemini Live WS',
    desc: 'एक्सटेंडेड थिंकिंग लाइव वेबसॉकेट फॉलबैक (NON_BLOCKING टूल्स)',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-2.5-flash-native-audio-preview-12-2025',
    name: 'Gemini 2.5 Flash Native Audio (Backup)',
    category: 'voice-live',
    provider: 'Google Gemini Live WS',
    desc: 'नेटिव ऑडियो लाइव वॉइस बैकअप इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-3.8-flash-tts',
    name: 'Gemini 3.8 Flash TTS',
    category: 'voice-live',
    provider: 'Google Gemini Audio',
    desc: 'प्राथमिक स्टूडियो-ग्रेड एक्सप्रेसिव TTS इंजन (130 भाषाएँ)',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    name: 'Gemini 3.8 Flash-Lite TTS',
    category: 'voice-live',
    provider: 'Google Gemini Audio',
    desc: 'तेज़ हाई-थ्रूपुट Gemini TTS बैकअप इंजन (101 भाषाएँ)',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/magpie-tts-multilingual',
    name: 'NVIDIA Magpie Multilingual TTS',
    category: 'voice-live',
    provider: 'NVIDIA Riva gRPC',
    desc: 'NVIDIA Magpie बहुभाषी न्यूरल वॉइस आउटपुट (gRPC)',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/chatterbox-multilingual-tts',
    name: 'NVIDIA Chatterbox Multilingual TTS',
    category: 'voice-live',
    provider: 'NVIDIA Riva gRPC',
    desc: 'NVIDIA Chatterbox अभिव्यक्तिपूर्ण बहुभाषी वॉइस सिंथेसिस',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/magpie-tts-zeroshot',
    name: 'NVIDIA Magpie Zero-Shot TTS',
    category: 'voice-live',
    provider: 'NVIDIA Riva gRPC',
    desc: 'NVIDIA Magpie ज़ीरो-शॉट वॉइस क्लोनिंग/सिंथेसिस इंजन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/deepgram/aura-2-en',
    name: 'Cloudflare Deepgram Aura-2 EN TTS',
    category: 'voice-live',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare Aura-2 English Expressive Neural TTS इंजन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/deepgram/aura-2-es',
    name: 'Cloudflare Deepgram Aura-2 ES TTS',
    category: 'voice-live',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare Aura-2 Spanish Expressive Neural TTS इंजन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/deepgram/aura-1',
    name: 'Cloudflare Deepgram Aura-1 TTS',
    category: 'voice-live',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare कन्वर्सेशनल न्यूरल टेक्स्ट-टू-स्पीच इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'bulbul:v3',
    name: 'Sarvam Bulbul v3 TTS (Anushka / Abhilash)',
    category: 'voice-live',
    provider: 'Sarvam AI Voice',
    desc: 'Sarvam AI प्रीमियम भारतीय हिंदी व अंग्रेज़ी (hi-IN / en-IN) न्यूरल TTS इंजन',
    userSelectableInChat: false,
  },
  // Category 6: Background Security, Safety Guard, OCR, Document Layout & Translate
  {
    id: 'meta-llama/llama-prompt-guard-2-86m',
    name: 'Llama Prompt Guard 2 86M',
    category: 'background-security',
    provider: 'Groq Security',
    desc: 'बैकग्राउंड मुख्य प्रॉम्प्ट इंजेक्शन व जेलब्रेक सुरक्षा शील्ड',
    userSelectableInChat: false,
  },
  {
    id: '@cf/meta/llama-guard-3-8b',
    name: 'Cloudflare Llama Guard 3 8B',
    category: 'background-security',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare बैकग्राउंड सेफ्टी व प्रॉम्प्ट मॉडरेशन क्लासिफायर',
    userSelectableInChat: false,
  },
  {
    id: '@cf/meta/m2m100-1.2b',
    name: 'Cloudflare M2M100 1.2B Translate',
    category: 'background-security',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare 100-भाषा बैकग्राउंड अनुवाद इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/llama-3.1-nemotron-safety-guard-8b-v3',
    name: 'Nemotron Safety Guard 8B v3',
    category: 'background-security',
    provider: 'NVIDIA Security',
    desc: 'NVIDIA बैकग्राउंड सुरक्षा व सामग्री मॉडरेशन इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/llama-3.1-nemotron-safety-guard-multilingual-8b-v1',
    name: 'Nemotron Multilingual Safety Guard 8B',
    category: 'background-security',
    provider: 'NVIDIA NVCF Security',
    desc: 'NVIDIA बहुभाषी बैकग्राउंड सुरक्षा शील्ड (Hindi/English/Global)',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/nemoguard-jailbreak-detect',
    name: 'NeMoGuard Jailbreak Detect',
    category: 'background-security',
    provider: 'NVIDIA NVCF Security',
    desc: 'NVIDIA बैकग्राउंड जेलब्रेक और इंजेक्शन डिटेक्टर',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/nemoretriever-ocr',
    name: 'NVIDIA NemoRetriever OCR',
    category: 'background-security',
    provider: 'NVIDIA CV Pipeline',
    desc: 'बैकग्राउंड हाई-स्पीड डॉक्यूमेंट व इमेज OCR टेक्स्ट एक्सट्रैक्टर',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/nemotron-ocr-v2',
    name: 'NVIDIA Nemotron OCR v2',
    category: 'background-security',
    provider: 'NVIDIA CV Pipeline',
    desc: 'बैकग्राउंड मल्टी-स्क्रिप्ट दृश्य OCR विश्लेषण इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'baidu/paddleocr',
    name: 'NVIDIA PaddleOCR CV',
    category: 'background-security',
    provider: 'NVIDIA CV Pipeline',
    desc: 'बैकग्राउंड कॉम्प्लेक्स लेआउट OCR टेक्स्ट पहचान इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/nemotron-page-elements-v3',
    name: 'NVIDIA Nemotron Page Elements v3',
    category: 'background-security',
    provider: 'NVIDIA CV Pipeline',
    desc: 'बैकग्राउंड डॉक्यूमेंट पृष्ठ लेआउट, शीर्षक व ब्लॉक पार्सर',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/nemotron-table-structure-v1',
    name: 'NVIDIA Nemotron Table Structure v1',
    category: 'background-security',
    provider: 'NVIDIA CV Pipeline',
    desc: 'बैकग्राउंड तालिका (Table) संरचना पार्सर इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/nemotron-graphic-elements-v1',
    name: 'NVIDIA Nemotron Graphic Elements v1',
    category: 'background-security',
    provider: 'NVIDIA CV Pipeline',
    desc: 'बैकग्राउंड चार्ट, ग्राफ़ व डायग्राम एक्सट्रैक्शन इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/riva-translate-4b-instruct-v2',
    name: 'NVIDIA Riva Translate 4B v2',
    category: 'background-security',
    provider: 'NVIDIA Translate Pipeline',
    desc: 'बैकग्राउंड बहुभाषी अनुवाद व भाषा समंजन इंजन',
    userSelectableInChat: false,
  },
  // Category 7: Speech Processing (Groq Whisper + NVIDIA Riva ASR + Cloudflare Whisper + Gemini STT)
  {
    id: 'whisper-large-v3',
    name: 'Whisper Large v3',
    category: 'speech-processing',
    provider: 'Groq STT',
    desc: 'प्राथमिक उच्च-सटीकता Groq Whisper v3 वॉइस-टू-टेक्स्ट (STT) चैनल',
    userSelectableInChat: false,
  },
  {
    id: '@cf/openai/whisper-large-v3-turbo',
    name: 'Cloudflare Whisper Large v3 Turbo',
    category: 'speech-processing',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare हाई-स्पीड बहुभाषी वॉइस-टू-टेक्स्ट (STT) इंजन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/openai/whisper',
    name: 'Cloudflare Whisper Base ASR',
    category: 'speech-processing',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare ऑडियो ट्रांसक्रिप्शन फॉलबैक इंजन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/deepgram/nova-3',
    name: 'Cloudflare Deepgram Nova-3 ASR',
    category: 'speech-processing',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare हाई-एक्यूरेसी Deepgram Nova-3 वॉइस-टू-टेक्स्ट (STT) इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/parakeet-tdt-0.6b',
    name: 'NVIDIA Parakeet TDT 0.6B Multilingual',
    category: 'speech-processing',
    provider: 'NVIDIA Riva gRPC',
    desc: 'NVIDIA बहुभाषी स्पीच-टू-टेक्स्ट (TDT 0.6B ASR)',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/parakeet-ctc-1_1b-asr',
    name: 'NVIDIA Parakeet CTC 1.1B ASR',
    category: 'speech-processing',
    provider: 'NVIDIA Riva gRPC',
    desc: 'NVIDIA उच्च-सटीकता English ASR व टाइमस्टैम्प इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/parakeet-1.1b-rnnt-multilingual-asr',
    name: 'NVIDIA Parakeet 1.1B Multilingual ASR',
    category: 'speech-processing',
    provider: 'NVIDIA Riva gRPC',
    desc: 'NVIDIA बहुभाषी स्पीच-टू-टेक्स्ट (Hindi/English/Global ASR)',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/canary-1b-asr',
    name: 'NVIDIA Canary 1B ASR',
    category: 'speech-processing',
    provider: 'NVIDIA Riva gRPC',
    desc: 'NVIDIA बहुभाषी ट्रांसक्रिप्शन व अनुवाद ASR इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/whisper-large-v3',
    name: 'NVIDIA Whisper Large v3 ASR',
    category: 'speech-processing',
    provider: 'NVIDIA Riva gRPC',
    desc: 'NVIDIA Whisper Large v3 बैकग्राउंड ऑडियो ट्रांसक्रिप्शन',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-transcribe-live-1',
    name: 'Gemini Transcribe Live 1',
    category: 'speech-processing',
    provider: 'Google Gemini Live STT',
    desc: 'डिफ़ॉल्ट Auto लो-लेटेंसी स्ट्रीमिंग वॉइस-टू-टेक्स्ट (88 भाषाएँ)',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-transcribe-1',
    name: 'Gemini Transcribe 1',
    category: 'speech-processing',
    provider: 'Google Gemini STT',
    desc: 'प्री-रिकॉर्डेड / अपलोडेड ऑडियो ट्रांसक्रिप्शन (लम्बा ऑडियो, टाइमस्टैम्प, डायराइज़ेशन, 93 भाषाएँ)',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-3.5-transcribe',
    name: 'Gemini 3.5 Transcribe (Fallback)',
    category: 'speech-processing',
    provider: 'Google Gemini STT',
    desc: 'मल्टीलिंगुअल ऑडियो ट्रांसक्रिप्शन फॉलबैक इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-3.5-transcribe-live',
    name: 'Gemini 3.5 Transcribe Live (Fallback)',
    category: 'speech-processing',
    provider: 'Google Gemini Live STT',
    desc: 'रीयल-टाइम स्ट्रीमिंग वॉइस ट्रांसक्रिप्शन फॉलबैक इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'saaras:v4',
    name: 'Sarvam Saaras v4 STT',
    category: 'speech-processing',
    provider: 'Sarvam AI Speech',
    desc: 'Sarvam AI उच्च-सटीकता भारतीय भाषा व हिंग्लिश स्पीच-टू-टेक्स्ट (STT) इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'saarika:v2.5',
    name: 'Sarvam Saarika v2.5 STT',
    category: 'speech-processing',
    provider: 'Sarvam AI Speech',
    desc: 'Sarvam AI बहुभाषी भारतीय ऑडियो ट्रांसक्रिप्शन फॉलबैक इंजन',
    userSelectableInChat: false,
  },
  // Category 8: Embeddings & Reranking
  {
    id: 'chroma-hybrid-128d-v2',
    name: 'Chroma Hybrid 128-Dim Embedder',
    category: 'embedding',
    provider: 'Chroma Vector DB',
    desc: 'L2-नॉर्मलाइज्ड सेमैंटिक वेक्टर एम्बेडिंग (Hindi, Hinglish, English RAG)',
    userSelectableInChat: false,
  },
  {
    id: '@cf/google/embeddinggemma-2',
    name: 'Cloudflare EmbeddingGemma 2',
    category: 'embedding',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare Google EmbeddingGemma 2 बहुभाषी RAG वेक्टर इंजन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/qwen/qwen3-embedding-0.6b',
    name: 'Cloudflare Qwen3 Embedding 0.6B',
    category: 'embedding',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare हल्का तेज़ Qwen3 बहुभाषी वेक्टर एम्बेडिंग इंजन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/baai/bge-m3',
    name: 'Cloudflare BGE-M3 Multilingual Embedding',
    category: 'embedding',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare 100+ भाषाओं वाला डेंस + स्पार्स RAG एम्बेडिंग इंजन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/baai/bge-large-en-v1.5',
    name: 'Cloudflare BGE Large EN v1.5',
    category: 'embedding',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare 1024-डायमेंशन सेमैंटिक टेक्स्ट एम्बेडिंग इंजन',
    userSelectableInChat: false,
  },
  {
    id: '@cf/baai/bge-reranker-base',
    name: 'Cloudflare BGE Reranker Base',
    category: 'embedding',
    provider: 'Cloudflare Workers AI',
    desc: 'Cloudflare RAG दस्तावेज़ संदर्भ री-रैंकिंग इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/nemotron-3.5-embed-1b',
    name: 'NVIDIA Nemotron 3.5 Embed 1B',
    category: 'embedding',
    provider: 'NVIDIA Embeddings',
    desc: 'NVIDIA हाई-स्पीड सेमैंटिक वेक्टर एम्बेडिंग इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/nemotron-3.5-embed-8b',
    name: 'NVIDIA Nemotron 3.5 Embed 8B',
    category: 'embedding',
    provider: 'NVIDIA Embeddings',
    desc: 'NVIDIA डीप RAG वेक्टर एम्बेडिंग इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/embed-qa-4',
    name: 'NVIDIA NeMo Embed QA 4',
    category: 'embedding',
    provider: 'NVIDIA Embeddings',
    desc: 'NVIDIA प्रश्नोत्तर (QA) वेक्टर रिट्रीवल एम्बेडिंग इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/nemotron-3.5-rerank-8b',
    name: 'NVIDIA Nemotron 3.5 Rerank 8B',
    category: 'embedding',
    provider: 'NVIDIA Rerank',
    desc: 'प्राथमिक NVIDIA RAG संदर्भ री-रैंकिंग इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'nvidia/llama-nemotron-rerank-1b-v2',
    name: 'NVIDIA Llama Nemotron Rerank 1B v2',
    category: 'embedding',
    provider: 'NVIDIA Rerank',
    desc: 'तेज़ NVIDIA RAG संदर्भ री-रैंकिंग फॉलबैक इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-embedding-2',
    name: 'Gemini Embedding 2',
    category: 'embedding',
    provider: 'Google Gemini Embedding',
    desc: 'प्राथमिक मल्टीमॉडल (Text/Image/Audio/PDF) वेक्टर एम्बेडिंग इंजन',
    userSelectableInChat: false,
  },
  {
    id: 'gemini-embedding-001',
    name: 'Gemini Embedding 001',
    category: 'embedding',
    provider: 'Google Gemini Embedding',
    desc: 'Google Gemini टेक्स्ट एम्बेडिंग फॉलबैक इंजन',
    userSelectableInChat: false,
  },
];

export const BACKGROUND_PIPELINE_MODELS = SPECIALIZED_SYSTEM_MODELS.filter(
  (m) => m.category === 'background-security' || m.category === 'speech-processing'
).map((m) => ({
  id: m.id,
  name: m.name,
  channel: m.category === 'speech-processing' ? ('voice-input' as const) : ('security-shield' as const),
  provider: m.provider,
  desc: m.desc,
}));

export const BACKGROUND_ONLY_MODEL_IDS = new Set<string>(
  SPECIALIZED_SYSTEM_MODELS.filter((m) => !AVAILABLE_MODELS.some((am) => am.id === m.id)).map((m) => m.id)
);

export const PROVIDER_CHAT_ENDPOINTS: Record<
  SelectableModelItem['tier'],
  string
> = {
  hybrid: 'cascade',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  nvidia: 'https://integrate.api.nvidia.com/v1/chat/completions',
  cloudflare: 'https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/run/{modelId}',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  sarvam: 'https://api.sarvam.ai/v2/chat/completions',
};

export interface ModelProviderCompatibility {
  supported: boolean;
  normalizedId: string;
  provider: SelectableModelItem['tier'] | null;
  endpoint: string | null;
  supportsVision: boolean;
  modelOrigin?: 'sarvam-native' | 'hosted-open-weight';
  reason?: string;
}

export function resolveModelProviderCompatibility(modelId?: string | null): ModelProviderCompatibility {
  const raw = typeof modelId === 'string' ? modelId.trim() : '';
  const effectiveRaw = raw === 'gemini-4-helium' ? 'gemini-helium' : raw;
  if (!effectiveRaw || effectiveRaw === 'auto') {
    return {
      supported: true,
      normalizedId: 'auto',
      provider: 'hybrid',
      endpoint: PROVIDER_CHAT_ENDPOINTS.hybrid,
      supportsVision: true,
    };
  }
  if (BACKGROUND_ONLY_MODEL_IDS.has(effectiveRaw)) {
    return {
      supported: false,
      normalizedId: effectiveRaw,
      provider: null,
      endpoint: null,
      supportsVision: false,
      reason: `Model "${effectiveRaw}" is a background/specialized pipeline model and cannot be selected directly for chat.`,
    };
  }
  let entry = AVAILABLE_MODELS.find((m) => m.id === effectiveRaw);
  if (!entry && effectiveRaw.endsWith(':free')) {
    const baseId = effectiveRaw.slice(0, -5);
    const baseEntry = AVAILABLE_MODELS.find((m) => m.id === baseId);
    if (baseEntry) {
      return {
        supported: true,
        normalizedId: effectiveRaw,
        provider: 'openrouter',
        endpoint: PROVIDER_CHAT_ENDPOINTS.openrouter,
        supportsVision: Boolean(baseEntry.supportsVision || baseEntry.capabilities.includes('vision')),
        modelOrigin: baseEntry.modelOrigin,
      };
    }
    if (effectiveRaw.includes('/')) {
      return {
        supported: true,
        normalizedId: effectiveRaw,
        provider: 'openrouter',
        endpoint: PROVIDER_CHAT_ENDPOINTS.openrouter,
        supportsVision: false,
      };
    }
  }
  if (!entry) {
    return {
      supported: false,
      normalizedId: effectiveRaw,
      provider: null,
      endpoint: null,
      supportsVision: false,
      reason: `Unsupported or unrecognized chat model "${effectiveRaw}".`,
    };
  }
  return {
    supported: true,
    normalizedId: entry.id,
    provider: entry.tier,
    endpoint: PROVIDER_CHAT_ENDPOINTS[entry.tier],
    supportsVision: Boolean(entry.supportsVision || entry.capabilities.includes('vision')),
    modelOrigin: entry.modelOrigin,
  };
}

export type ModelHealthState =
  | 'READY'
  | 'DEGRADED'
  | 'AUTH_ERROR'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'MODEL_NOT_FOUND'
  | 'NOT_CONFIGURED';

export interface ModelHealth {
  provider: string;
  modelId: string;
  uiDisplayName?: string;
  registered: boolean;
  credentialsConfigured: boolean;
  handlerAvailable: boolean;
  gated?: boolean;
  lastTestAt?: string;
  lastSuccessAt?: string;
  lastErrorCode?: string;
  lastLatencyMs?: number;
  healthState?: ModelHealthState;
  status:
    | 'NOT_TESTED'
    | 'READY'
    | 'PASS'
    | 'DEGRADED'
    | 'FAILED'
    | 'QUOTA_EXCEEDED';
}

export function deriveModelHealthState(params: {
  status?: ModelHealth['status'];
  credentialsConfigured: boolean;
  errorCode?: string;
}): ModelHealthState {
  if (!params.credentialsConfigured) return 'NOT_CONFIGURED';
  const code = String(params.errorCode || '').toUpperCase();
  if (code === 'AUTH_ERROR' || code === 'MISSING_CREDENTIALS') return 'AUTH_ERROR';
  if (code === 'RATE_LIMIT' || code === 'QUOTA_EXCEEDED' || params.status === 'QUOTA_EXCEEDED') {
    return 'RATE_LIMITED';
  }
  if (code === 'TIMEOUT') return 'TIMEOUT';
  if (code === 'MODEL_NOT_FOUND' || code === 'UNREGISTERED_MODEL') return 'MODEL_NOT_FOUND';
  if (params.status === 'FAILED' || params.status === 'DEGRADED' || Boolean(code)) return 'DEGRADED';
  return 'READY';
}

export function inferSpecializedProviderTier(providerLabel: string): SelectableModelItem['tier'] | 'local' {
  const p = String(providerLabel || '').toLowerCase();
  if (p.includes('groq')) return 'groq';
  if (p.includes('nvidia')) return 'nvidia';
  if (p.includes('cloudflare')) return 'cloudflare';
  if (p.includes('openrouter')) return 'openrouter';
  if (p.includes('sarvam')) return 'sarvam';
  if (p.includes('gemini') || p.includes('google')) return 'gemini';
  return 'local';
}

export function validateModelRegistry(options: {
  configuredProviders?: Partial<Record<SelectableModelItem['tier'] | 'hybrid' | 'local', boolean>>;
  healthLookup?: (provider: string, modelId: string) => Partial<ModelHealth> | undefined;
} = {}): {
  valid: boolean;
  totalRegistered: number;
  duplicateIds: string[];
  entries: ModelHealth[];
} {
  const seen = new Set<string>();
  const duplicateIds: string[] = [];
  const entries: ModelHealth[] = [];
  const configured = options.configuredProviders || {};

  for (const m of AVAILABLE_MODELS) {
    if (seen.has(m.id)) {
      duplicateIds.push(m.id);
      continue;
    }
    seen.add(m.id);
    const compat = resolveModelProviderCompatibility(m.id);
    const credOk =
      m.tier === 'hybrid'
        ? Boolean(configured.gemini || configured.groq || configured.nvidia || configured.cloudflare || configured.openrouter || configured.sarvam)
        : Boolean(configured[m.tier]);
    const live = options.healthLookup?.(m.tier, m.id);
    let status: ModelHealth['status'] = live?.status || (credOk ? 'READY' : 'NOT_TESTED');
    if (status === 'PASS' && !live?.lastSuccessAt) {
      status = credOk ? 'READY' : 'NOT_TESTED';
    }
    entries.push({
      provider: m.tier,
      modelId: m.id,
      uiDisplayName: m.name,
      registered: true,
      credentialsConfigured: credOk,
      handlerAvailable: compat.supported,
      gated: Boolean(m.gated),
      lastTestAt: live?.lastTestAt,
      lastSuccessAt: live?.lastSuccessAt,
      lastErrorCode: live?.lastErrorCode,
      lastLatencyMs: live?.lastLatencyMs,
      healthState: live?.healthState || deriveModelHealthState({ status, credentialsConfigured: credOk, errorCode: live?.lastErrorCode }),
      status,
    });
  }

  for (const sm of SPECIALIZED_SYSTEM_MODELS) {
    const providerTier = inferSpecializedProviderTier(sm.provider);
    if (seen.has(sm.id)) {
      continue;
    }
    seen.add(sm.id);
    const credOk = providerTier === 'local' ? true : Boolean(configured[providerTier]);
    const live = options.healthLookup?.(providerTier, sm.id);
    let status: ModelHealth['status'] = live?.status || (credOk ? 'READY' : 'NOT_TESTED');
    if (status === 'PASS' && !live?.lastSuccessAt) {
      status = credOk ? 'READY' : 'NOT_TESTED';
    }
    entries.push({
      provider: providerTier,
      modelId: sm.id,
      uiDisplayName: sm.name,
      registered: true,
      credentialsConfigured: credOk,
      handlerAvailable: true,
      gated: false,
      lastTestAt: live?.lastTestAt,
      lastSuccessAt: live?.lastSuccessAt,
      lastErrorCode: live?.lastErrorCode,
      lastLatencyMs: live?.lastLatencyMs,
      healthState: live?.healthState || deriveModelHealthState({ status, credentialsConfigured: credOk, errorCode: live?.lastErrorCode }),
      status,
    });
  }

  return {
    valid: duplicateIds.length === 0 && entries.every((e) => e.registered && e.handlerAvailable),
    totalRegistered: entries.length,
    duplicateIds,
    entries,
  };
}
