/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Resilient React.lazy wrapper that automatically retries transient Vite dev /
 * network / Cloud Run dynamic module fetch failures and performs a bounded,
 * loop-safe reload if the browser has negatively cached a failed ES module URL
 * or stale chunk hash.
 */

import React from 'react';

const RELOAD_STORAGE_KEY = 'tatva_dynamic_import_reload_v1';
const RELOAD_COOLDOWN_MS = 20_000;

export function isDynamicImportError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
        ? error
        : String(error || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('loading chunk') ||
    lower.includes('loading css chunk') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('outdated optimize dep') ||
    lower.includes('dynamically imported module')
  );
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function canTriggerReloadGuard(chunkKey: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(RELOAD_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { at?: number; key?: string };
      if (
        typeof parsed?.at === 'number' &&
        Date.now() - parsed.at < RELOAD_COOLDOWN_MS &&
        parsed.key === chunkKey
      ) {
        return false;
      }
    }
    window.sessionStorage.setItem(
      RELOAD_STORAGE_KEY,
      JSON.stringify({ at: Date.now(), key: chunkKey })
    );
    return true;
  } catch {
    return false;
  }
}

export function clearDynamicImportReloadGuard(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(RELOAD_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function lazyWithRetry<T>(
  factory: () => Promise<{ default: T }>,
  chunkKey: string = 'module'
): T {
  const loadWithRetry = async (): Promise<{ default: T }> => {
    const backoffDelays = [350, 900];
    let lastError: unknown;

    for (let attempt = 0; attempt <= backoffDelays.length; attempt++) {
      try {
        const mod = await factory();
        clearDynamicImportReloadGuard();
        return mod;
      } catch (err: unknown) {
        lastError = err;
        if (!isDynamicImportError(err)) {
          throw err;
        }
        const delay = backoffDelays.at(attempt);
        if (delay !== undefined) {
          await waitMs(delay);
        }
      }
    }

    // If all retries failed due to a stale/negatively-cached ES module URL
    // and we are online, perform one guarded page reload to clear browser module cache.
    if (
      typeof window !== 'undefined' &&
      (typeof navigator === 'undefined' || navigator.onLine !== false) &&
      canTriggerReloadGuard(chunkKey)
    ) {
      window.location.reload();
      // Keep Promise pending briefly while browser navigates so ErrorBoundary does not flash
      await waitMs(5000);
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError || 'Module load failed'));
  };

  return React.lazy(
    loadWithRetry as unknown as Parameters<typeof React.lazy>[0]
  ) as unknown as T;
}
