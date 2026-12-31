/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Formal Universal Routing Engine for Auto Hybrid Cascade.
 * Classifies user intents across:
 *   IMAGE_EDITING | IMAGE_GENERATION | IMAGE_ANALYSIS |
 *   ANIMATION_3D | APP_BUILD | CALCULATION | LIVE_DATA_SEARCH | CODING | GENERAL_CHAT
 */

import {
  isImageGenerationIntent as detectTextToImageIntent,
  isAnimation3DIntent,
  is3DGraphOrSurfaceIntent,
  isGraphOrChartIntent,
  isInteractiveCalculatorToolIntent,
  isAppBuildIntent,
  isCalculationIntent,
  isLiveDataSearchIntent,
  shouldTriggerImageGenerationFromDecision,
  type SemanticImageRoute,
} from './intentDetection.ts';
import { apiUrl } from './apiBase.ts';

export {
  isAnimation3DIntent,
  is3DGraphOrSurfaceIntent,
  isGraphOrChartIntent,
  isInteractiveCalculatorToolIntent,
  isAppBuildIntent,
  isCalculationIntent,
  isLiveDataSearchIntent,
};

export type CascadeIntentType =
  | 'IMAGE_EDITING'
  | 'IMAGE_GENERATION'
  | 'IMAGE_ANALYSIS'
  | 'ANIMATION_3D'
  | 'GRAPH_CHART'
  | 'APP_BUILD'
  | 'CALCULATION'
  | 'LIVE_DATA_SEARCH'
  | 'CODING'
  | 'GENERAL_CHAT';

export interface CascadeRoutingDecision {
  intent: CascadeIntentType;
  targetEndpoint: string;
  recommendedModel: string;
  confidence: number;
  reason: string;
  translatedPrompt?: string;
  requestedOutput?: 'image' | 'text';
  semanticRoute?: SemanticImageRoute;
}

const ANALYSIS_EXCLUSION_REGEX =
  /^(?:what|who|where|when|why|how|tell|describe|explain|read|extract|ocr|analyze|analyse|identify|count|check|verify|translate|solve|is\s+this|are\s+these|can\s+you\s+(?:read|explain|tell|describe|solve|check))\b|^(?:इस|यह|ये|इसमें|फोटो\s*में|इमेज\s*में|तस्वीर\s*में)\s*(?:क्या|कौन|कहाँ|कब|कैसे|बताओ|बताइए|समझाओ|पढ़ो|लिखा|दिख)|(?:क्या\s+लिखा\s+है|क्या\s+दिख\s+रहा|पहचानो|समझाओ|हल\s*करो|पढ़कर\s+बताओ|kya\s+(?:hai|likha\s+hai|dikh\s+raha)|batao\s+kya|explain\s+karo|read\s+karo)/i;

const EXPLICIT_IMAGE_EDIT_VERBS_REGEX =
  /\b(?:edit|modify|restyle|repaint|recolor|recolour|colorize|retouch|inpaint|upscale|swap|replace|remove|erase|delete)\b/i;

const EXPLICIT_IMAGE_EDIT_PHRASES: RegExp[] = [
  /\benhance\s+(?:this|the)\s+(?:image|photo|pic)\b/i,
  /\bchange\s+(?:background|bg|sky|color|colour|shirt|dress|clothes|outfit|hair|lighting|weather|season|face|style)\b/i,
  /\bchange\s+(?:the|this|its)\s+(?:background|bg|sky|color|colour|shirt|dress|clothes|outfit|hair|lighting|weather|season|face|style)\b/i,
  /\badd\s+(?:a|an|some|more)?\s*\w+/i,
  /\bput\s+(?:a|an|some)\s+/i,
  /\bmake\s+(?:this|it|the\s+(?:sky|background|photo|image|apple|person|car|scene))\s+(?:look\s+like\s+|into\s+|green|red|blue|golden|dark|night|sunny|anime|cartoon|3d|vintage|cyberpunk|black\s+and\s+white|bw|blurry|clear)/i,
  /\bturn\s+(?:this|it|me|this\s+image|this\s+photo|this\s+pic|this\s+picture)\s+into\b/i,
  /\bconvert\s+(?:this|it|this\s+image|this\s+photo|this\s+pic|this\s+picture)\s+(?:to|into)\s+(?:anime|cartoon|sketch|pencil\s+sketch|oil\s+painting|3d|cyberpunk|watercolor|ghibli|black\s+and\s+white)\b/i,
  /(?:एडिट|बदलो|बदलकर|बदल\s*कर|बदल\s*दो|हटाओ|हटा\s*दो|जोड़ो|जोड़\s*दो|सुधारो|रंग\s*बदलो|रंग\s*करो|बैकग्राउंड\s*बदलो|बैकग्राउंड\s*हटाओ|बैकग्राउंड\s*चेंज|edit\s*karo|change\s*karo|hatao|badlo|laga\s*do|bana\s*do)/i,
];

/**
 * Matches explicit image-modification / image-to-image editing intent ONLY when an image is attached.
 */
export function isImageEditingIntent(prompt: string, hasImageAttachment: boolean): boolean {
  if (!hasImageAttachment) return false;
  const text = (prompt || '').trim();
  if (!text) return false;
  const hasStrongEditOverride =
    /\b(?:edit|remove|replace|change\s+background|change\s+the\s+background|turn\s+into|restyle)\b/i.test(text) ||
    /(?:एडिट|बैकग्राउंड\s*बदलो|बैकग्राउंड\s*हटाओ|रंग\s*बदलो)/i.test(text);
  if (ANALYSIS_EXCLUSION_REGEX.test(text) && !hasStrongEditOverride) {
    return false;
  }
  return EXPLICIT_IMAGE_EDIT_VERBS_REGEX.test(text) || EXPLICIT_IMAGE_EDIT_PHRASES.some((re) => re.test(text));
}

/**
 * Matches multimodal image inspection, Q&A, OCR, captioning, or problem solving on an attached image.
 */
export function isImageAnalysisIntent(prompt: string, hasImageAttachment: boolean): boolean {
  if (!hasImageAttachment) return false;
  return !isImageEditingIntent(prompt, hasImageAttachment);
}

/**
 * Matches text-to-image generation prompts when no image is attached.
 */
export function isImageGenerationIntent(prompt: string, hasImageAttachment: boolean = false): boolean {
  if (hasImageAttachment) return false;
  return detectTextToImageIntent(prompt);
}

/**
 * Universal Semantic AI Router (Zero-Keyword Reliance):
 * Calls /api/classify-intent for BOTH image-attached and text-only prompts across Hindi/Hinglish/English,
 * falling back to local regex classification strictly when LLM classifiers are unreachable.
 */
export async function routeAutoHybridCascadeAsync(
  prompt: string,
  hasImageAttachment: boolean,
  hasDocumentAttachment: boolean,
  selectedModel: string,
  customHeaders: Record<string, string> = {},
  hasRecentImageInChat: boolean = false
): Promise<CascadeRoutingDecision> {
  const text = (prompt || '').trim();
  if (text.length > 0) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const doFetch =
        typeof window !== 'undefined'
          ? (await import('./firebase.ts')).authenticatedFetch
          : fetch;
      const res = await doFetch(apiUrl('/api/classify-intent'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...customHeaders,
        },
        body: JSON.stringify({
          prompt: text,
          hasImage: hasImageAttachment,
          hasRecentImage: !hasImageAttachment && hasRecentImageInChat,
        }),
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      if (res.ok) {
        const data = (await res.json()) as {
          confidence?: number;
          reason?: string;
          route?: SemanticImageRoute;
          intent?: string;
          requestedOutput?: 'image' | 'text';
          translatedPrompt?: string;
          englishEditInstruction?: string;
        };
        const confidence = typeof data.confidence === 'number' ? data.confidence : 0.94;
        const reason = data.reason || 'Semantic AI Router decision (zero-keyword mode).';

        const semanticRoute: SemanticImageRoute | undefined =
          data?.route === 'IMAGE_GENERATION' || data?.route === 'IMAGE_EDIT' || data?.route === 'TEXT_CHAT'
            ? data.route
            : data?.intent === 'IMAGE_GENERATION'
            ? 'IMAGE_GENERATION'
            : data?.intent === 'IMAGE_EDITING'
            ? 'IMAGE_EDIT'
            : undefined;
        const requestedOutput: 'image' | 'text' =
          data?.requestedOutput === 'image' || data?.requestedOutput === 'text'
            ? data.requestedOutput
            : semanticRoute === 'IMAGE_GENERATION' || semanticRoute === 'IMAGE_EDIT'
            ? 'image'
            : 'text';
        const allowImageTrigger = shouldTriggerImageGenerationFromDecision({
          route: semanticRoute ?? 'TEXT_CHAT',
          requestedOutput,
          confidence,
        });

        if (data?.intent === 'IMAGE_EDITING' || semanticRoute === 'IMAGE_EDIT') {
          if (!allowImageTrigger) {
            return {
              intent: 'GENERAL_CHAT',
              targetEndpoint: '/api/chat',
              recommendedModel: selectedModel,
              confidence,
              requestedOutput: 'text',
              semanticRoute: 'TEXT_CHAT',
              reason: 'Fail-safe to TEXT_CHAT: semantic image edit decision lacked high confidence.',
            };
          }
          return {
            intent: 'IMAGE_EDITING',
            targetEndpoint: '/api/generate-image',
            recommendedModel: 'black-forest-labs/FLUX.1-Kontext-dev',
            confidence,
            requestedOutput: 'image',
            semanticRoute: 'IMAGE_EDIT',
            reason,
            translatedPrompt:
              typeof data.englishEditInstruction === 'string' && data.englishEditInstruction.trim()
                ? data.englishEditInstruction.trim()
                : text,
          };
        }
        if (data?.intent === 'IMAGE_ANALYSIS') {
          return {
            intent: 'IMAGE_ANALYSIS',
            targetEndpoint: '/api/chat',
            recommendedModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
            confidence,
            requestedOutput: 'text',
            semanticRoute: 'TEXT_CHAT',
            reason,
          };
        }
        if (!hasImageAttachment && !hasDocumentAttachment && (data?.intent === 'IMAGE_GENERATION' || semanticRoute === 'IMAGE_GENERATION')) {
          if (!allowImageTrigger) {
            return {
              intent: 'GENERAL_CHAT',
              targetEndpoint: '/api/chat',
              recommendedModel: selectedModel,
              confidence,
              requestedOutput: 'text',
              semanticRoute: 'TEXT_CHAT',
              reason: 'Fail-safe to TEXT_CHAT: semantic router did not return high-confidence image output.',
            };
          }
          return {
            intent: 'IMAGE_GENERATION',
            targetEndpoint: '/api/generate-image',
            recommendedModel: 'black-forest-labs/flux-3-image-klein',
            confidence,
            requestedOutput: 'image',
            semanticRoute: 'IMAGE_GENERATION',
            reason,
          };
        }
        if (data?.intent === 'ANIMATION_3D') {
          // Guard: never let 2D chart/function graph or pure math calculation misroute into 3D scene
          if (isGraphOrChartIntent(text) && !isAnimation3DIntent(text)) {
            return {
              intent: 'GRAPH_CHART',
              targetEndpoint: '/api/chat',
              recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
              confidence: Math.max(confidence, 0.94),
              reason: '2D chart / mathematical graph plot disambiguated from 3D scene.',
            };
          }
          if (isCalculationIntent(text) && !isAnimation3DIntent(text)) {
            return {
              intent: 'CALCULATION',
              targetEndpoint: '/api/chat',
              recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
              confidence: Math.max(confidence, 0.94),
              reason: 'Calculation query disambiguated from 3D scene.',
            };
          }
          return {
            intent: 'ANIMATION_3D',
            targetEndpoint: '/api/chat',
            recommendedModel: selectedModel === 'auto' ? 'poolside/laguna-xs-2.1' : selectedModel,
            confidence,
            reason,
          };
        }
        if (data?.intent === 'GRAPH_CHART') {
          if (is3DGraphOrSurfaceIntent(text)) {
            return {
              intent: 'ANIMATION_3D',
              targetEndpoint: '/api/chat',
              recommendedModel: selectedModel === 'auto' ? 'poolside/laguna-xs-2.1' : selectedModel,
              confidence: Math.max(confidence, 0.95),
              reason: 'Explicit 3D surface plot routed to Three.js r170 3D Graphing Engine.',
            };
          }
          return {
            intent: 'GRAPH_CHART',
            targetEndpoint: '/api/chat',
            recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
            confidence,
            reason,
          };
        }
        if (data?.intent === 'APP_BUILD') {
          return {
            intent: 'APP_BUILD',
            targetEndpoint: '/api/devlab/build',
            recommendedModel: selectedModel === 'auto' ? 'poolside/laguna-xs-2.1' : selectedModel,
            confidence,
            reason,
          };
        }
        if (data?.intent === 'CALCULATION') {
          if (isGraphOrChartIntent(text)) {
            return {
              intent: 'GRAPH_CHART',
              targetEndpoint: '/api/chat',
              recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
              confidence: Math.max(confidence, 0.94),
              reason: 'Graph/plot request routed to 2D Chart/Graphing Pipeline.',
            };
          }
          return {
            intent: 'CALCULATION',
            targetEndpoint: '/api/chat',
            recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
            confidence,
            reason,
          };
        }
        if (data?.intent === 'LIVE_DATA_SEARCH') {
          return {
            intent: 'LIVE_DATA_SEARCH',
            targetEndpoint: '/api/chat',
            recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
            confidence,
            reason,
          };
        }
        if (data?.intent === 'CODING') {
          return {
            intent: 'CODING',
            targetEndpoint: '/api/chat',
            recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
            confidence,
            reason,
          };
        }
        if (data?.intent === 'GENERAL_CHAT') {
          return {
            intent: 'GENERAL_CHAT',
            targetEndpoint: '/api/chat',
            recommendedModel: selectedModel,
            confidence,
            reason,
          };
        }
      }
    } catch {
      // Fail safe to TEXT_CHAT for image decisions whenever the semantic router fails or times out
    }
  }
  const fallback = routeAutoHybridCascade(prompt, hasImageAttachment, hasDocumentAttachment, selectedModel);
  if (fallback.intent === 'IMAGE_GENERATION' || fallback.intent === 'IMAGE_EDITING') {
    return {
      intent: 'GENERAL_CHAT',
      targetEndpoint: '/api/chat',
      recommendedModel: selectedModel,
      confidence: 0,
      requestedOutput: 'text',
      semanticRoute: 'TEXT_CHAT',
      reason: 'Semantic router unavailable — failing safe to TEXT_CHAT instead of triggering image generation.',
    };
  }
  return { ...fallback, requestedOutput: 'text', semanticRoute: 'TEXT_CHAT' };
}

/**
 * Classifies user prompt and attachments into a formal routing decision across all system capabilities.
 */
export function routeAutoHybridCascade(
  prompt: string,
  hasImageAttachment: boolean,
  hasDocumentAttachment: boolean,
  selectedModel: string
): CascadeRoutingDecision {
  const text = (prompt || '').trim();
  const lower = text.toLowerCase();

  // 1. IMAGE EDITING INTENT: Image attached AND modification requested
  if (isImageEditingIntent(text, hasImageAttachment)) {
    return {
      intent: 'IMAGE_EDITING',
      targetEndpoint: '/api/generate-image',
      recommendedModel: 'black-forest-labs/FLUX.1-Kontext-dev',
      confidence: 0.98,
      reason: 'Image attached with modification directive -> Route to Pixel-Preserving Image-to-Image Pipeline.',
    };
  }

  // 2. IMAGE ANALYSIS INTENT: Image attached for Q&A, OCR, object detection, solving, or description
  if (isImageAnalysisIntent(text, hasImageAttachment)) {
    return {
      intent: 'IMAGE_ANALYSIS',
      targetEndpoint: '/api/chat',
      recommendedModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      confidence: 0.97,
      reason: 'Image attached for visual analysis/OCR/Q&A -> Route to NVIDIA Multimodal Vision VLMs & Gemini Cascade.',
    };
  }

  // 3. 3D ANIMATION / GAME ENGINE / 3D SURFACE PLOT INTENT (checked BEFORE Image Generation so "3D animation" never turns into static PNG)
  if (isAnimation3DIntent(text)) {
    return {
      intent: 'ANIMATION_3D',
      targetEndpoint: '/api/chat',
      recommendedModel: selectedModel === 'auto' ? 'poolside/laguna-xs-2.1' : selectedModel,
      confidence: 0.96,
      reason: '3D Animation / PBR WebGL simulation / 3D surface plot intent -> Route to Three.js r170 4K PBR Engine.',
    };
  }

  // 3b. 2D GRAPH / DATA CHART / FUNCTION PLOTTER INTENT (cleanly separated from 3D scenes & pure arithmetic)
  if (isGraphOrChartIntent(text)) {
    return {
      intent: 'GRAPH_CHART',
      targetEndpoint: '/api/chat',
      recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
      confidence: 0.95,
      reason: '2D Chart / Mathematical Function Graph request -> Route to Chart.js & 2D Cartesian Plotter Pipeline.',
    };
  }

  // 4. FULL APP / DEV LAB BUILD INTENT
  if (isAppBuildIntent(text)) {
    return {
      intent: 'APP_BUILD',
      targetEndpoint: '/api/devlab/build',
      recommendedModel: selectedModel === 'auto' ? 'poolside/laguna-xs-2.1' : selectedModel,
      confidence: 0.94,
      reason: 'Full app/website/APK architecture request -> Route to Replit/AI-Studio Grade Coding Cascade.',
    };
  }

  // 5. IMAGE GENERATION INTENT: Text-only prompt asking to generate/draw/create/paint a static picture
  if (isImageGenerationIntent(text, hasImageAttachment)) {
    return {
      intent: 'IMAGE_GENERATION',
      targetEndpoint: '/api/generate-image',
      recommendedModel: 'black-forest-labs/flux-3-image-klein',
      confidence: 0.96,
      reason: 'Text-only prompt requesting visual generation -> Route to Enhanced Prompt + Flux / Gemini Image Studio.',
    };
  }

  // 6. DOCUMENT / PDF ANALYSIS
  if (hasDocumentAttachment) {
    return {
      intent: 'GENERAL_CHAT',
      targetEndpoint: '/api/chat',
      recommendedModel: selectedModel === 'auto' ? 'nvidia/nemotron-3.5-super-vl-120b-a12b' : selectedModel,
      confidence: 0.92,
      reason: 'Document attached -> Route to Long-Context Multimodal Document Pipeline.',
    };
  }

  // 7. LIVE DATA / MARKET / NEWS / FOREX CONVERSION INTENT (checked BEFORE static Calculation so "250 USD to INR" hits live rates)
  if (isLiveDataSearchIntent(text)) {
    return {
      intent: 'LIVE_DATA_SEARCH',
      targetEndpoint: '/api/chat',
      recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
      confidence: 0.94,
      reason: 'Live news/market/weather/forex query -> Route through Keyless Live Feeds (DDG + Yahoo Finance + CoinGecko + Frankfurter + RSS) & Optional Tavily.',
    };
  }

  // 8. CALCULATION / MATH / CONVERTER INTENT
  if (isCalculationIntent(text)) {
    return {
      intent: 'CALCULATION',
      targetEndpoint: '/api/chat',
      recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
      confidence: 0.93,
      reason: 'Calculation, financial/health calculator, or unit conversion request -> Route to Precision Math & Widget Pipeline.',
    };
  }

  // 9. CODING INTENT
  const isCodingKeyword =
    /\b(?:code|react|typescript|javascript|python|html|css|sql|api|bug|refactor|compile|function|component|debug|algorithm|bash|shell|script|regex|unit\s+tests?|lru\s+cache|in\s+go|golang|rust|dockerfile|kubernetes)\b/.test(
      lower
    ) || /(?:कोडिंग|कोड|प्रोग्राम|फंक्शन|बग|स्क्रिप्ट)/.test(text);

  if (isCodingKeyword) {
    return {
      intent: 'CODING',
      targetEndpoint: '/api/chat',
      recommendedModel: selectedModel === 'auto' ? 'openai/gpt-oss-120b' : selectedModel,
      confidence: 0.91,
      reason: 'Coding or software engineering request -> Route to Groq GPT-OSS 120B / Laguna Code Engine.',
    };
  }

  // 10. GENERAL CHAT / RAG / TOOL USE
  return {
    intent: 'GENERAL_CHAT',
    targetEndpoint: '/api/chat',
    recommendedModel: selectedModel,
    confidence: 0.85,
    reason: 'Standard conversational or grounded query -> Route through Auto Hybrid Cascade router with tool calling.',
  };
}

export function explainCascadeDecision(
  decision: CascadeRoutingDecision,
  options: { requiredContextTokens?: number; requireVision?: boolean } = {}
): CascadeRoutingDecision & { capabilityMatch: boolean; capabilityNote: string } {
  const needsLongContext = typeof options.requiredContextTokens === 'number' && options.requiredContextTokens > 131_072;
  let adjustedModel = decision.recommendedModel;
  let capabilityMatch = true;
  let capabilityNote = 'Model satisfies context and modality requirements.';

  if (needsLongContext && decision.recommendedModel !== 'gemini-helium' && decision.recommendedModel !== 'gemini-4-hydrogen') {
    adjustedModel = 'gemini-helium';
    capabilityMatch = true;
    capabilityNote = `Long-context input (~${options.requiredContextTokens} tokens > 128K) promoted to 1M-context gemini-helium.`;
  } else if (options.requireVision && decision.intent === 'GENERAL_CHAT') {
    adjustedModel = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
    capabilityNote = 'Vision attachment detected -> routed to VLM-capable model.';
  }

  return {
    ...decision,
    recommendedModel: adjustedModel,
    capabilityMatch,
    capabilityNote,
  };
}

