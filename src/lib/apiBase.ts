/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared API base URL helper for Web + Capacitor Android APK builds.
 * - Web / PWA builds keep relative `/api/...` paths when VITE_API_BASE_URL is empty.
 * - Capacitor / APK builds MUST set VITE_API_BASE_URL (or runtime override) to the deployed HTTPS backend origin.
 */

const RUNTIME_API_BASE_STORAGE_KEY = 'omniagent_api_base_url';

function sanitizeConfiguredOrigin(raw: string): string {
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

export function getApiBaseUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL
      ? sanitizeConfiguredOrigin(String((import.meta as any).env.VITE_API_BASE_URL))
      : '';
  if (envUrl) return envUrl;

  if (typeof window !== 'undefined') {
    const winOverride = (window as any).__OMNIAGENT_API_BASE_URL__;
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
  }
  return '';
}

export const API_BASE_URL = getApiBaseUrl();

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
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
 * Detects whether the app is running inside a Capacitor shell or Android WebView
 * where relative `/api/...` paths hit the bundled static frontend (returning index.html)
 * and where OAuth popup/redirect flows are commonly blocked.
 */
export function isCapacitorOrAndroidWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as any;
  if (win.Capacitor?.isNativePlatform?.() === true) return true;
  if (win.location?.protocol === 'capacitor:' || win.location?.protocol === 'ionic:') return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return /\bwv\b|Android.*Version\/[\d.]+.*Chrome\/[\d.]+/i.test(ua);
}

export interface ApiBaseDiagnostics {
  apiBaseUrl: string;
  targetUrl: string;
  isNativeApk: boolean;
  isRelative: boolean;
  isLoopbackInNativeApk: boolean;
  issue?: string;
}

export function diagnoseApiBaseConfig(path: string = '/api/chat'): ApiBaseDiagnostics {
  const base = getApiBaseUrl();
  const targetUrl = apiUrl(path);
  const isNativeApk = isCapacitorOrAndroidWebView();
  const isRelative = !base;
  const isLoopbackInNativeApk = Boolean(isNativeApk && base && isLoopbackOrigin(base));

  let issue: string | undefined;
  if (isNativeApk && isRelative) {
    issue =
      'Android APK/WebView build is missing VITE_API_BASE_URL, so /api requests hit the local app bundle instead of the deployed backend.';
  } else if (isLoopbackInNativeApk) {
    issue =
      'Android APK/WebView build points VITE_API_BASE_URL to localhost/127.0.0.1, which resolves to the phone itself instead of the deployed backend.';
  }

  return {
    apiBaseUrl: base,
    targetUrl,
    isNativeApk,
    isRelative,
    isLoopbackInNativeApk,
    issue,
  };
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

