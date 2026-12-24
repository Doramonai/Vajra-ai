/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared API base URL helper for Web + Capacitor Android APK builds.
 * - Web / PWA builds keep relative `/api/...` paths when VITE_API_BASE_URL is empty.
 * - Capacitor / APK builds MUST set VITE_API_BASE_URL (or runtime override) to the deployed public HTTPS backend origin.
 * - Runtime overrides in localStorage (`omniagent_api_base_url`) take precedence over baked VITE_API_BASE_URL
 *   so an already-installed APK can recover immediately without a rebuild.
 */

export const RUNTIME_API_BASE_STORAGE_KEY = 'omniagent_api_base_url';

export function sanitizeConfiguredOrigin(raw: string): string {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    // Keep only origin + optional base path (strip query/hash/credentials)
    const cleanPath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return '';
  }
}

export function getBuiltInApiBaseUrl(): string {
  const metaEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
      : undefined;
  return metaEnv?.VITE_API_BASE_URL ? sanitizeConfiguredOrigin(String(metaEnv.VITE_API_BASE_URL)) : '';
}

export function getRuntimeOverrideApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  const winOverride = (window as Window & { __OMNIAGENT_API_BASE_URL__?: unknown }).__OMNIAGENT_API_BASE_URL__;
  if (typeof winOverride === 'string' && winOverride.trim()) {
    const clean = sanitizeConfiguredOrigin(winOverride);
    if (clean) return clean;
  }
  try {
    const stored = window.localStorage?.getItem(RUNTIME_API_BASE_STORAGE_KEY);
    if (stored) {
      const clean = sanitizeConfiguredOrigin(stored);
      if (clean) return clean;
    }
  } catch {
    // Ignore storage access errors in restricted WebViews
  }
  return '';
}

export function getApiBaseUrl(): string {
  // Explicit runtime override takes precedence so users inside an APK can recover from a bad build URL
  const runtimeOverride = getRuntimeOverrideApiBaseUrl();
  if (runtimeOverride) return runtimeOverride;

  return getBuiltInApiBaseUrl();
}

export function setRuntimeApiBaseUrl(rawUrl: string): string {
  const clean = sanitizeConfiguredOrigin(rawUrl);
  if (!clean) {
    throw new Error('कृपया मान्य https:// या http:// बैकएंड सर्वर URL दर्ज करें।');
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(RUNTIME_API_BASE_STORAGE_KEY, clean);
    } catch {
      // ignore storage errors
    }
  }
  return clean;
}

export function clearRuntimeApiBaseUrl(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.removeItem(RUNTIME_API_BASE_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

export const API_BASE_URL = getApiBaseUrl();

export function apiUrl(path: string): string {
  const cleanPath = String(path || '').trim().replace(/^\/+/, '');
  const normalized = `/${cleanPath}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalized}` : normalized;
}

export function isLoopbackOrigin(urlStr: string): boolean {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1';
  } catch {
    return false;
  }
}

/**
 * AI Studio's private `ais-dev-*` preview URL sits behind Google SSO/IAP cookies.
 * Requests from a standalone Android APK to `ais-dev-*` always receive an HTML Google Sign-In page.
 */
export function isAiStudioDevProxyOrigin(urlStr: string): boolean {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr);
    return /^ais-dev-[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Detects whether the app is running inside a Capacitor shell or Android WebView
 * where relative `/api/...` paths hit the bundled static frontend (returning index.html)
 * and where OAuth popup/redirect flows are commonly blocked.
 */
export function isCapacitorOrAndroidWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as Window & {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  if (win.Capacitor?.isNativePlatform?.() === true) return true;
  if (win.location?.protocol === 'capacitor:' || win.location?.protocol === 'ionic:') return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return /\bwv\b|Android.*Version\/[\d.]+.*Chrome\/[\d.]+/i.test(ua);
}

export function hasNativeCapacitorGooglePlugin(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as Window & {
    Capacitor?: {
      Plugins?: {
        FirebaseAuthentication?: {
          signInWithGoogle?: unknown;
        };
      };
    };
  };
  const fn = win.Capacitor?.Plugins?.FirebaseAuthentication?.signInWithGoogle;
  return typeof fn === 'function';
}

export interface ApiBaseDiagnostics {
  apiBaseUrl: string;
  targetUrl: string;
  isNativeApk: boolean;
  isRelative: boolean;
  isLoopbackInNativeApk: boolean;
  isAiStudioDevProxyInNativeApk: boolean;
  hasRuntimeOverride: boolean;
  issue?: string;
}

export function diagnoseApiBaseConfig(path: string = '/api/chat'): ApiBaseDiagnostics {
  const base = getApiBaseUrl();
  const targetUrl = apiUrl(path);
  const isNativeApk = isCapacitorOrAndroidWebView();
  const isRelative = !base;
  const isLoopbackInNativeApk = Boolean(isNativeApk && base && isLoopbackOrigin(base));
  const isAiStudioDevProxyInNativeApk = Boolean(isNativeApk && base && isAiStudioDevProxyOrigin(base));
  const hasRuntimeOverride = Boolean(getRuntimeOverrideApiBaseUrl());

  let issue: string | undefined;
  if (isNativeApk && isRelative) {
    issue =
      'Android APK/WebView build is missing VITE_API_BASE_URL, so /api requests hit the local app bundle instead of the deployed backend.';
  } else if (isLoopbackInNativeApk) {
    issue =
      'Android APK/WebView build points VITE_API_BASE_URL to localhost/127.0.0.1, which resolves to the phone itself instead of the deployed backend.';
  } else if (isAiStudioDevProxyInNativeApk) {
    issue =
      'Android APK/WebView points to an AI Studio private dev proxy (ais-dev-*), which returns Google Sign-In HTML instead of JSON API responses. Use a public Cloud Run / ais-pre-* URL.';
  }

  return {
    apiBaseUrl: base,
    targetUrl,
    isNativeApk,
    isRelative,
    isLoopbackInNativeApk,
    isAiStudioDevProxyInNativeApk,
    hasRuntimeOverride,
    issue,
  };
}

export interface BackendConnectionProbeResult {
  ok: boolean;
  url: string;
  status?: number;
  isHtmlResponse?: boolean;
  error?: string;
}

export async function testBackendApiConnection(
  candidateBaseUrl?: string
): Promise<BackendConnectionProbeResult> {
  const cleanBase = candidateBaseUrl !== undefined
    ? sanitizeConfiguredOrigin(candidateBaseUrl)
    : getApiBaseUrl();
  if (candidateBaseUrl !== undefined && !cleanBase) {
    return {
      ok: false,
      url: candidateBaseUrl,
      error: 'अमान्य URL — कृपया पूरा https://... बैकएंड URL दर्ज करें।',
    };
  }
  if (cleanBase && isAiStudioDevProxyOrigin(cleanBase)) {
    return {
      ok: false,
      url: `${cleanBase}/healthz`,
      isHtmlResponse: true,
      error:
        'ais-dev-* एक निजी Google Login Proxy URL है जो APK में अमान्य HTML पृष्ठ देता है। कृपया अपना public Cloud Run / ais-pre-* URL दर्ज करें।',
    };
  }

  const probeUrl = cleanBase ? `${cleanBase}/healthz` : '/healthz';
  try {
    const res = await fetch(probeUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const bodyText = await res.text();
    const trimmed = bodyText.trim();
    if (contentType.includes('text/html') || trimmed.startsWith('<') || trimmed.includes('<!DOCTYPE')) {
      return {
        ok: false,
        url: probeUrl,
        status: res.status,
        isHtmlResponse: true,
        error: `सर्वर ने JSON के बजाय HTML पृष्ठ लौटाया (HTTP ${res.status}) — गलत URL या Google/Proxy लॉगिन पृष्ठ।`,
      };
    }
    const parsed = JSON.parse(trimmed);
    if (res.ok && parsed?.ok === true) {
      return { ok: true, url: probeUrl, status: res.status };
    }
    return {
      ok: false,
      url: probeUrl,
      status: res.status,
      error: parsed?.error || `सर्वर ने त्रुटि दी (HTTP ${res.status})।`,
    };
  } catch (err: unknown) {
    const errName = err instanceof Error ? err.name : '';
    const errMsg = err instanceof Error ? err.message : '';
    return {
      ok: false,
      url: probeUrl,
      error:
        errName === 'TimeoutError'
          ? 'सर्वर कनेक्शन टाइमआउट हो गया।'
          : `कनेक्शन या CORS त्रुटि: ${errMsg || 'सर्वर तक पहुँच नहीं हो सकी।'}`,
    };
  }
}

export function formatSafeApiErrorDiagnostic(params: {
  status?: number;
  contentType?: string;
  endpoint?: string;
}): string {
  const parts: string[] = [];
  if (typeof params.status === 'number' && Number.isFinite(params.status)) {
    parts.push(`HTTP ${params.status}`);
  }
  const cleanType = String(params.contentType || '')
    .split(';')[0]
    .trim()
    .slice(0, 64);
  if (cleanType) parts.push(cleanType);

  if (params.endpoint) {
    try {
      const parsed = new URL(params.endpoint, 'https://placeholder.local');
      // Only include origin if it's an explicit absolute URL; never expose query strings/tokens
      const isAbsolute = /^https?:\/\//i.test(params.endpoint);
      parts.push(isAbsolute ? `${parsed.origin}${parsed.pathname}` : parsed.pathname);
    } catch {
      parts.push(String(params.endpoint).split('?')[0].slice(0, 80));
    }
  }
  return parts.length > 0 ? ` [${parts.join(' | ')}]` : '';
}

/**
 * Safe client fetch wrapper with default timeout and abort propagation.
 */
export async function safeFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs: number = 15000
): Promise<Response> {
  const signal = init?.signal ?? AbortSignal.timeout(timeoutMs);
  return fetch(input, { ...init, signal });
}
