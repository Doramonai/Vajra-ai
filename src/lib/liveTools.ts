/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { runPythonGroundingPayload } from './pythonBridge.ts';
import {
  isPrivateOrDisallowedIp,
  isSafePublicHttpUrl,
  assertSafePublicUrl,
  safeFetchPublicUrl,
  wrapUntrustedExternalData,
} from './securityShield.ts';
import {
  requiresUserConfirmation,
  validateChatToolArgs,
  verifyToolConfirmationToken,
} from './toolSecurity.ts';
import {
  buildPhoneQuickActionSpec,
  CHAT_FUNCTION_DECLARATIONS,
  CHAT_TOOLS_OPENAI,
  LIVE_FUNCTION_DECLARATIONS,
  sanitizePhoneTarget,
  type PhoneQuickActionSpec,
  type PhoneQuickActionType,
} from './tools/toolDeclarations.ts';
import {
  executeFrankfurterCurrencyTool,
  executeWikipediaTool,
  formatDateTimeJsFallback,
  geocodeOpenMeteoLocation,
  interpretWmoCode,
  LIVE_HINDI_CITY_MAP,
  lookupQuickLocationTimezone,
  parseCoordinateString,
  parseCurrencyPrompt,
  reverseGeocodeCoordinates,
  runGlobalWeatherLookup,
  searchGlobalGeoLocations,
  type CurrencyExchangeResult,
  type DailyForecastItem,
  type GeoSearchCandidate,
  type GlobalDateTimeResult,
  type GlobalWeatherResult,
  type HourlyForecastItem,
  type WikipediaResult,
} from './tools/geoWeatherTools.ts';
import {
  executeCalculateMathTool,
  executeDuckDuckGoSearchTool,
  executeLiveMarketAndCommodityTool,
  getRuntimeCurrentDateString,
  isConsumerEdibleOilQuery,
  isWithinLast24Hours,
  isWithinTimeRange,
  normalizeLiveSearchQuery,
  parseBingRssResults,
  parseGoogleNewsRss,
  resetDuckDuckGoCaptchaCooldownForTests,
  transliterateDevanagariToLatin,
  type NewsArticleRecord,
  type WebSearchResult,
} from './tools/webMarketSearchTools.ts';
import {
  executeSearchYoutubeTool,
  executeSummarizeYoutubeTool,
  extractYouTubeVideoId,
  stripHtmlToReadableContent,
  type SearchYoutubeResult,
  type SummarizeYoutubeResult,
  type YouTubeSearchVideoItem,
  type YouTubeTranscriptSegment,
} from './tools/youtubeTools.ts';

export {
  isPrivateOrDisallowedIp,
  isSafePublicHttpUrl,
  LIVE_FUNCTION_DECLARATIONS,
  CHAT_FUNCTION_DECLARATIONS,
  CHAT_TOOLS_OPENAI,
  sanitizePhoneTarget,
  buildPhoneQuickActionSpec,
  type PhoneQuickActionType,
  type PhoneQuickActionSpec,
  LIVE_HINDI_CITY_MAP,
  interpretWmoCode,
  parseCoordinateString,
  reverseGeocodeCoordinates,
  searchGlobalGeoLocations,
  parseCurrencyPrompt,
  executeFrankfurterCurrencyTool,
  executeWikipediaTool,
  type GlobalDateTimeResult,
  type GeoSearchCandidate,
  type DailyForecastItem,
  type HourlyForecastItem,
  type GlobalWeatherResult,
  type CurrencyExchangeResult,
  type WikipediaResult,
  getRuntimeCurrentDateString,
  isWithinLast24Hours,
  isWithinTimeRange,
  parseGoogleNewsRss,
  parseBingRssResults,
  isConsumerEdibleOilQuery,
  transliterateDevanagariToLatin,
  normalizeLiveSearchQuery,
  executeLiveMarketAndCommodityTool,
  resetDuckDuckGoCaptchaCooldownForTests,
  executeDuckDuckGoSearchTool,
  executeCalculateMathTool,
  type NewsArticleRecord,
  type WebSearchResult,
  extractYouTubeVideoId,
  executeSummarizeYoutubeTool,
  executeSearchYoutubeTool,
  type YouTubeTranscriptSegment,
  type SummarizeYoutubeResult,
  type YouTubeSearchVideoItem,
  type SearchYoutubeResult,
};

export async function executePythonDateTimeTool(params: {
  location?: string;
  timezone?: string;
} = {}): Promise<GlobalDateTimeResult> {
  const rawLocation = typeof params.location === 'string' ? params.location.trim() : '';
  const rawTimezone = typeof params.timezone === 'string' ? params.timezone.trim() : '';

  let resolvedTimezone = rawTimezone || undefined;
  let resolvedPlace: string | undefined;

  if (!resolvedTimezone && rawLocation) {
    const mappedLocation =
      Object.entries(LIVE_HINDI_CITY_MAP).find(([k]) => k === rawLocation)?.[1] || rawLocation;
    const normalized = mappedLocation.toLowerCase();
    const quickTz = lookupQuickLocationTimezone(normalized);
    if (quickTz) {
      resolvedTimezone = quickTz;
      resolvedPlace = rawLocation;
    } else if (rawLocation.includes('/')) {
      resolvedTimezone = rawLocation;
      resolvedPlace = rawLocation;
    } else {
      try {
        const geo = await geocodeOpenMeteoLocation(rawLocation);
        if (geo?.timezone) {
          resolvedTimezone = geo.timezone;
          resolvedPlace = `${geo.name}${geo.admin1 ? ', ' + geo.admin1 : ''}${geo.country ? ', ' + geo.country : ''}`;
        }
      } catch {
        // Ignore geocoding timeout and let Python resolve or default gracefully
      }
    }
  }

  try {
    const pyOut = ((await runPythonGroundingPayload(
      {
        command: 'get_global_datetime',
        params: {
          location: rawLocation || 'India',
          timezone: resolvedTimezone,
        },
      },
      { timeoutMs: 4000 }
    )) as unknown) as GlobalDateTimeResult | null;
    if (pyOut && pyOut.status === 'success') {
      return {
        ...pyOut,
        ...(resolvedPlace ? { resolvedPlace } : {}),
      };
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[LiveTools] Python datetime fallback note:', msg);
  }

  return formatDateTimeJsFallback(resolvedTimezone || 'Asia/Kolkata', rawLocation || 'India');
}

export async function executeGlobalWeatherTool(params: {
  location?: string;
  latitude?: number;
  longitude?: number;
}): Promise<GlobalWeatherResult> {
  return runGlobalWeatherLookup(params, executePythonDateTimeTool);
}

export interface FetchWebpageResult {
  status: 'success' | 'error';
  url: string;
  finalUrl?: string;
  title?: string;
  content?: string;
  charCount?: number;
  truncated?: boolean;
  error?: string;
}

export async function executeFetchWebpageTool(params: { url: string }): Promise<FetchWebpageResult> {
  const rawUrl = typeof params?.url === 'string' ? params.url.trim() : '';
  const initialCheck = await assertSafePublicUrl(rawUrl);
  if (!initialCheck.safe || !initialCheck.url) {
    return { status: 'error', url: rawUrl, error: initialCheck.reason || 'Invalid or unsafe URL.' };
  }

  const MAX_CHARS = 6000;

  try {
    const res = await safeFetchPublicUrl(
      initialCheck.url.toString(),
      {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; OmniAgentBot/1.0)',
          Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.8',
        },
      },
      { maxRedirects: 3, timeoutMs: 5500, maxResponseBytes: 5 * 1024 * 1024 }
    );

    const finalUrl = res.url || initialCheck.url.toString();
    let finalHost = initialCheck.url.hostname;
    try {
      finalHost = new URL(finalUrl).hostname;
    } catch {
      // keep initial host
    }

    if (!res.ok) {
      return {
        status: 'error',
        url: rawUrl,
        finalUrl,
        error: `HTTP ${res.status} (${res.statusText || 'Request failed'})`,
      };
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawBody = await res.text();
    let title = '';
    let cleanText = '';

    if (contentType.includes('text/plain') || contentType.includes('application/json')) {
      cleanText = rawBody.trim();
    } else {
      const extracted = stripHtmlToReadableContent(rawBody);
      title = extracted.title;
      cleanText = extracted.text;
    }

    const truncated = cleanText.length > MAX_CHARS;
    const content = cleanText.slice(0, MAX_CHARS);
    return {
      status: 'success',
      url: rawUrl,
      finalUrl,
      title: title || finalHost,
      content,
      charCount: content.length,
      truncated,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to fetch webpage within timeout.';
    return {
      status: 'error',
      url: rawUrl,
      error: msg,
    };
  }
}

const RECOVERY_KEY_PATTERNS: ReadonlyArray<[string, RegExp]> = [
  ['query', /["']?query["']?\s*:\s*["']([^"']+)["']/i],
  ['location', /["']?location["']?\s*:\s*["']([^"']+)["']/i],
  ['timezone', /["']?timezone["']?\s*:\s*["']([^"']+)["']/i],
  ['expression', /["']?expression["']?\s*:\s*["']([^"']+)["']/i],
  ['expr', /["']?expr["']?\s*:\s*["']([^"']+)["']/i],
  ['from', /["']?from["']?\s*:\s*["']([^"']+)["']/i],
  ['to', /["']?to["']?\s*:\s*["']([^"']+)["']/i],
  ['lang', /["']?lang["']?\s*:\s*["']([^"']+)["']/i],
  ['url', /["']?url["']?\s*:\s*["']([^"']+)["']/i],
  ['url_or_id', /["']?url_or_id["']?\s*:\s*["']([^"']+)["']/i],
];

/**
 * Unified tool dispatcher for BOTH /api/chat (OpenAI & Gemini function calling) and WebSocket live tools.
 * Strictly guards Tavily behind explicit options.allowTavily === true (default false!).
 */
export async function executeChatToolCall(
  toolName: string,
  rawArgs: Record<string, unknown> | string = {},
  options: {
    allowTavily?: boolean;
    conversationId?: string;
    userId?: string;
    requireConfirmation?: boolean;
    confirmationToken?: string;
    requestId?: string;
  } = {}
): Promise<Record<string, unknown>> {
  let args: Record<string, unknown> = {};
  if (typeof rawArgs === 'string') {
    const cleaned = rawArgs
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (cleaned) {
      try {
        args = (JSON.parse(cleaned) as Record<string, unknown>) || {};
      } catch {
        const repaired = cleaned
          .replace(/,\s*([}\]])/g, '$1')
          .replace(/([^\\])'([a-zA-Z0-9_]+)'\s*:/g, '$1"$2":')
          .replace(/^'([a-zA-Z0-9_]+)'\s*:/g, '"$1":');
        const balanced = repaired.endsWith('}') ? repaired : `${repaired}}`;
        try {
          args = (JSON.parse(balanced) as Record<string, unknown>) || {};
        } catch {
          const recovered = new Map<string, unknown>();
          for (const [key, pattern] of RECOVERY_KEY_PATTERNS) {
            const m = cleaned.match(pattern);
            if (m?.[1]) recovered.set(key, m[1].trim());
          }
          const amtMatch = cleaned.match(/["']?amount["']?\s*:\s*([0-9]+\.[0-9]+|[0-9]+)/i);
          if (amtMatch?.[1]) recovered.set('amount', Number(amtMatch[1]));
          args = Object.fromEntries(recovered);
        }
      }
    }
  } else if (rawArgs && typeof rawArgs === 'object') {
    args = rawArgs;
  }

  const validation = validateChatToolArgs(toolName, args);
  if (!validation.valid) {
    return {
      status: 'error',
      riskTier: validation.riskTier,
      error: validation.error || `Invalid parameters for tool "${toolName}"`,
    };
  }
  args = validation.args;

  if (options.requireConfirmation !== false && requiresUserConfirmation(validation.riskTier)) {
    const actorUid = String(options.userId || '').trim() || 'anonymous';
    if (!options.confirmationToken) {
      return {
        status: 'confirmation_required',
        requiresConfirmation: true,
        riskTier: validation.riskTier,
        toolName,
        message: `Explicit user confirmation via /api/tools/confirm is required before executing ${validation.riskTier} action "${toolName}".`,
      };
    }
    const tokenCheck = verifyToolConfirmationToken(options.confirmationToken, {
      uid: actorUid,
      toolName,
      args,
    });
    if (!tokenCheck.valid) {
      return {
        status: 'error',
        requiresConfirmation: true,
        riskTier: validation.riskTier,
        toolName,
        error: tokenCheck.reason || 'Tool confirmation rejected.',
      };
    }
  }

  try {
    switch (toolName) {
      case 'get_global_datetime':
        return (await executePythonDateTimeTool({
          location: typeof args.location === 'string' ? args.location : undefined,
          timezone: typeof args.timezone === 'string' ? args.timezone : undefined,
        })) as unknown as Record<string, unknown>;
      case 'get_global_weather':
        return (await executeGlobalWeatherTool({
          location: typeof args.location === 'string' && args.location.trim() ? args.location : 'Delhi',
          latitude: typeof args.latitude === 'number' ? args.latitude : undefined,
          longitude: typeof args.longitude === 'number' ? args.longitude : undefined,
        })) as unknown as Record<string, unknown>;
      case 'get_currency':
        return (await executeFrankfurterCurrencyTool({
          amount: typeof args.amount === 'number' ? args.amount : Number(args.amount) || 1,
          from: typeof args.from === 'string' ? args.from : 'USD',
          to: typeof args.to === 'string' ? args.to : undefined,
        })) as unknown as Record<string, unknown>;
      case 'search_wikipedia':
        return (await executeWikipediaTool({
          query: typeof args.query === 'string' ? args.query : '',
          lang: args.lang === 'hi' || args.lang === 'en' ? args.lang : undefined,
        })) as unknown as Record<string, unknown>;
      case 'get_market_prices':
        return await executeLiveMarketAndCommodityTool({
          query: typeof args.query === 'string' ? args.query : '',
        });
      case 'web_search': {
        const searchOut = await executeDuckDuckGoSearchTool({
          query: typeof args.query === 'string' ? args.query : '',
          allowTavily: options.allowTavily === true,
          requestId: options.requestId,
        });
        const wrappedResults = Array.isArray(searchOut.results)
          ? searchOut.results.map((item) => ({
              ...item,
              title: wrapUntrustedExternalData(item.title || '', 'web-search-title'),
              snippet: wrapUntrustedExternalData(item.snippet || '', 'web-search-snippet'),
            }))
          : searchOut.results;
        return {
          ...searchOut,
          results: wrappedResults,
          promptInjectionIsolated: true,
        };
      }
      case 'calculate_math':
        return executeCalculateMathTool(typeof args.expression === 'string' ? args.expression : String(args.expr || ''));
      case 'fetch_webpage': {
        const pageOut = await executeFetchWebpageTool({
          url: typeof args.url === 'string' ? args.url : '',
        });
        if (pageOut.status === 'success' && pageOut.content) {
          return {
            ...pageOut,
            title: wrapUntrustedExternalData(pageOut.title || '', 'webpage-title'),
            content: wrapUntrustedExternalData(pageOut.content, `webpage:${pageOut.finalUrl || pageOut.url}`),
            promptInjectionIsolated: true,
          };
        }
        return pageOut as unknown as Record<string, unknown>;
      }
      case 'summarize_youtube':
        return (await executeSummarizeYoutubeTool({
          url_or_id: typeof args.url_or_id === 'string' ? args.url_or_id : typeof args.url === 'string' ? args.url : '',
        })) as unknown as Record<string, unknown>;
      case 'search_youtube':
        return (await executeSearchYoutubeTool({
          query: typeof args.query === 'string' ? args.query : '',
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        })) as unknown as Record<string, unknown>;
      case 'set_device_alarm': {
        const { normalizeAlarmTimeTo24H, upsertDeviceAlarm } = await import('./androidBridge.ts');
        const normalizedTime = normalizeAlarmTimeTo24H(
          typeof args.time === 'string' ? args.time : '',
          '07:00'
        );
        const label = typeof args.label === 'string' && args.label.trim() ? args.label.trim() : 'Tattva AI Alarm';
        const newAlarm =
          typeof window !== 'undefined'
            ? upsertDeviceAlarm({ time: normalizedTime, label, enabled: true }).alarm
            : {
                id: `alarm-${Date.now()}`,
                time: normalizedTime,
                label,
                enabled: true,
                days: ['सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि', 'रवि'],
              };
        if (typeof window !== 'undefined') {
          try {
            window.dispatchEvent(new CustomEvent('tattva:open_phone_controls'));
          } catch {
            // ignore in headless contexts
          }
        }
        return {
          status: 'in_app_only',
          mode: 'in_app_only',
          dispatchedToBrowser: true,
          message: `इन-ऐप रिमाइंडर ${normalizedTime} (${label}) पर सेव हो गया है। ध्यान दें: सिस्टम Clock अलार्म के लिए नेटिव Android प्लगइन आवश्यक है।`,
          alarm: newAlarm,
          deviceBridgeCommand: {
            tool: 'set_device_alarm',
            action: 'SET_ALARM',
            mode: 'in_app_only',
            args: { time: normalizedTime, label },
            alarm: newAlarm,
          },
        };
      }
      case 'control_device_flashlight': {
        const rawAction = typeof args.action === 'string' ? args.action.trim().toLowerCase() : '';
        const st =
          typeof args.state === 'boolean'
            ? args.state
            : typeof args.state === 'string'
            ? !['false', 'off', 'disable', '0'].includes(args.state.trim().toLowerCase())
            : rawAction === 'off' || rawAction === 'disable'
            ? false
            : true;
        let bridgeRes: { success?: boolean; mode?: string; message?: string; data?: unknown } | null = null;
        if (typeof window !== 'undefined') {
          try {
            const { androidBridge } = await import('../bridge/AndroidBridge.ts');
            bridgeRes = await androidBridge.executeCommand({ action: 'TOGGLE_FLASHLIGHT', payload: { state: st } });
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Torch bridge failed';
            bridgeRes = { success: false, mode: 'unsupported', message: msg };
          }
        }
        const ok = Boolean(bridgeRes?.success);
        return {
          status: ok ? 'success' : 'unsupported',
          unsupported: !ok,
          mode: bridgeRes?.mode || (ok ? 'hardware' : 'unsupported'),
          dispatchedToBrowser: typeof window !== 'undefined',
          message: ok
            ? `Flashlight turned ${st ? 'ON' : 'OFF'} via hardware camera torch.`
            : bridgeRes?.message || 'Flashlight hardware torch is not supported on this browser/WebView without a native Android plugin.',
          flashlightOn: ok ? Boolean(bridgeRes?.data ?? st) : false,
          deviceBridgeCommand: {
            tool: 'control_device_flashlight',
            action: 'TOGGLE_FLASHLIGHT',
            args: { state: st, action: st ? 'on' : 'off' },
          },
        };
      }
      case 'adjust_device_settings': {
        const b = typeof args.brightness === 'number' && Number.isFinite(args.brightness) ? Math.max(0, Math.min(100, Math.round(args.brightness))) : undefined;
        const v = typeof args.volume === 'number' && Number.isFinite(args.volume) ? Math.max(0, Math.min(100, Math.round(args.volume))) : undefined;
        const messages: string[] = [];
        let anySucceeded = false;
        if (typeof window !== 'undefined') {
          try {
            const { androidBridge } = await import('../bridge/AndroidBridge.ts');
            if (b !== undefined) {
              const r = await androidBridge.executeCommand({ action: 'SET_BRIGHTNESS', payload: { level: b } });
              if (r?.success) anySucceeded = true;
              if (r?.message) messages.push(r.message);
            }
            if (v !== undefined) {
              const r = await androidBridge.executeCommand({ action: 'SET_VOLUME', payload: { volume: v } });
              if (r?.success) anySucceeded = true;
              if (r?.message) messages.push(r.message);
            }
          } catch {
            // ignore
          }
        }
        return {
          status: anySucceeded ? 'success' : 'unsupported',
          unsupported: !anySucceeded,
          mode: anySucceeded ? 'hardware' : 'unsupported',
          dispatchedToBrowser: typeof window !== 'undefined',
          message:
            messages.length > 0
              ? messages.join(' ')
              : 'System brightness and volume cannot be controlled in a browser/WebView without a native Android plugin.',
          brightness: anySucceeded ? b : undefined,
          volume: anySucceeded ? v : undefined,
          deviceBridgeCommand: {
            tool: 'adjust_device_settings',
            action: 'ADJUST_SETTINGS',
            args: { brightness: b, volume: v },
          },
        };
      }
      case 'get_device_status': {
        let deviceState: unknown = { model: 'Browser / Web PWA Bridge', batteryLevel: null, flashlightOn: false, brightness: 80, volume: 75 };
        if (typeof window !== 'undefined') {
          try {
            const { androidBridge } = await import('../bridge/AndroidBridge.ts');
            deviceState = androidBridge.getState();
          } catch {
            // ignore
          }
        }
        return {
          status: 'success',
          dispatchedToBrowser: true,
          deviceState,
          message: 'Reading live device status on active browser client (Web Battery API where supported).',
          deviceBridgeCommand: {
            tool: 'get_device_status',
            action: 'GET_DEVICE_STATE',
            args: {},
          },
        };
      }
      case 'browse_device_files': {
        const folder = typeof args.folder === 'string' && args.folder.trim() ? args.folder.trim() : 'DCIM';
        const convId = options.conversationId || '';
        const uid = options.userId || '';
        let sessionUploadedFiles: Array<{ name: string; size: string; type: string; date: string }> = [];
        if (uid && convId) {
          try {
            const { getSessionFiles } = await import('../db/store.ts');
            const realFiles = await getSessionFiles(convId, uid);
            sessionUploadedFiles = realFiles.map((f) => ({
              name: f.fileName,
              size: `${Math.max(1, Math.round((f.fullText?.length || 0) / 1024))} KB`,
              type: f.fileType || 'document',
              date: f.uploadedAt || 'Session',
            }));
          } catch {
            sessionUploadedFiles = [];
          }
        }
        return {
          status: sessionUploadedFiles.length > 0 ? 'success' : 'browser_restricted',
          nativeStorageRestricted: true,
          dispatchedToBrowser: true,
          folder,
          files: sessionUploadedFiles,
          message:
            sessionUploadedFiles.length > 0
              ? `Found ${sessionUploadedFiles.length} session-uploaded file(s); native OS folder "${folder}" is not directly enumerable from a browser sandbox without user file selection.`
              : `Web browser sandboxes cannot directly enumerate native device directory "${folder}" without explicit user file-picker selection or native APK permission.`,
          deviceBridgeCommand: {
            tool: 'browse_device_files',
            action: 'BROWSE_FILES',
            args: { folder, query: typeof args.query === 'string' ? args.query : folder },
          },
        };
      }
      case 'phone_quick_action': {
        const spec = buildPhoneQuickActionSpec({
          action: typeof args.action === 'string' ? args.action : '',
          target: typeof args.target === 'string' ? args.target : '',
          message: typeof args.message === 'string' ? args.message : '',
        });
        if (!spec.ok) {
          return { status: 'error', error: spec.error || 'Invalid phone quick action' };
        }
        return {
          status: 'dispatched_to_browser',
          action: spec.action,
          target: spec.sanitizedTarget || '',
          url: spec.url,
          phoneQuickAction: spec,
          message: `Browser-safe ${spec.action} action prepared (Zero-APK).`,
        };
      }
      case 'recall_session_memory': {
        const q = typeof args.query === 'string' ? args.query : '';
        const convId = options.conversationId || 'default-session';
        const uid = options.userId || 'anonymous';
        const { getSessionFiles, querySessionArtifactChunks } = await import('../db/store.ts');
        const files = await getSessionFiles(convId, uid);
        const chunks = await querySessionArtifactChunks(uid, convId, q || 'document summary', 5);
        return {
          status: 'success',
          conversationId: convId,
          activeFilesCount: files.length,
          files: files.map((f) => ({
            fileName: f.fileName,
            fileType: f.fileType,
            summary: f.summary,
            excerpt: f.fullText.slice(0, 1200),
            uploadedAt: f.uploadedAt,
          })),
          matchedChunks: chunks.map((c) => ({
            fileName: c.fileName,
            section: `${c.chunkIndex + 1}/${c.totalChunks}`,
            similarity: c.similarity,
            content: c.content.slice(0, 1100),
          })),
        };
      }
      default:
        return { status: 'error', error: `Unknown tool: ${toolName}` };
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : `Tool ${toolName} failed`;
    return { status: 'error', error: msg };
  }
}

// Function Calling Aliases
export const get_weather = executeGlobalWeatherTool;
export const get_currency = executeFrankfurterCurrencyTool;
export const search_wikipedia = executeWikipediaTool;
export const web_search = executeDuckDuckGoSearchTool;
export const get_market_prices = executeLiveMarketAndCommodityTool;
export const fetch_webpage = executeFetchWebpageTool;
export const summarize_youtube = executeSummarizeYoutubeTool;
export const search_youtube = executeSearchYoutubeTool;
