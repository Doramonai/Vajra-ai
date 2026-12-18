/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared API base URL helper for Web + Capacitor Android APK builds.
 * - Web / PWA builds keep relative `/api/...` paths when VITE_API_BASE_URL is empty.
 * - Capacitor / APK builds can set VITE_API_BASE_URL to the deployed HTTPS backend origin.
 */

export function getApiBaseUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL
      ? String((import.meta as any).env.VITE_API_BASE_URL).trim()
      : '';
  return envUrl.replace(/\/+$/, '');
}

export const API_BASE_URL = getApiBaseUrl();

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

/**
 * Detects whether the app is running inside a Capacitor shell or Android WebView
 * where OAuth popup/redirect flows are commonly blocked by Google or WebView policies.
 */
export function isCapacitorOrAndroidWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as any;
  if (win.Capacitor?.isNativePlatform?.() === true) return true;
  if (win.location?.protocol === 'capacitor:' || win.location?.protocol === 'ionic:') return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return /\bwv\b|Android.*Version\/[\d.]+.*Chrome\/[\d.]+/i.test(ua);
}
