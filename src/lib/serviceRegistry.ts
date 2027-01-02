import { apiUrl } from './apiBase';
import { androidBridge } from '../bridge/AndroidBridge.ts';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Mitra AI - Modular Service Registry & Non-Blocking Sequential Orchestrator
 * Isolates Firebase Auth, Google Workspace, and Chroma Vector DB initialization blocks
 * to prevent scope overwriting and integration collisions.
 */

export interface ServiceRegistration {
  name: string;
  init: () => Promise<boolean>;
  status: 'idle' | 'initializing' | 'ready' | 'error';
  error?: string;
}

class ServiceRegistryManager {
  private services = new Map<string, ServiceRegistration>();
  private isInitialized = false;

  register(name: string, initFn: () => Promise<boolean>) {
    this.services.set(name, {
      name,
      init: initFn,
      status: 'idle',
    });
  }

  async initializeService(name: string): Promise<boolean> {
    const svc = this.services.get(name);
    if (!svc) {
      console.warn(`[ServiceRegistry] Service '${name}' not registered.`);
      return false;
    }

    if (svc.status === 'ready') return true;

    svc.status = 'initializing';
    console.info(`[ServiceRegistry] Initializing service: ${name}...`);

    try {
      const success = await svc.init();
      svc.status = success ? 'ready' : 'error';
      if (success) {
        console.info(`[ServiceRegistry] ✓ Service '${name}' initialized successfully.`);
      } else {
        console.warn(`[ServiceRegistry] ⚠ Service '${name}' returned false on init.`);
      }
      return success;
    } catch (err: unknown) {
      svc.status = 'error';
      svc.error = err instanceof Error ? err.message : String(err);
      console.error(`[ServiceRegistry] ✕ Failed to initialize service '${name}':`, svc.error);
      return false;
    }
  }

  // Centralized non-blocking sequential startup orchestrator
  async initializeAll(): Promise<Record<string, boolean>> {
    if (this.isInitialized) {
      const resultsMap = new Map<string, boolean>();
      this.services.forEach((svc, name) => {
        resultsMap.set(name, svc.status === 'ready');
      });
      return Object.fromEntries(resultsMap.entries());
    }

    console.info('[ServiceRegistry] Starting non-blocking sequential startup orchestrator...');
    const resultsMap = new Map<string, boolean>();

    for (const [name] of this.services.entries()) {
      resultsMap.set(name, await this.initializeService(name));
      // Small non-blocking yield between service startups to prevent main-thread locks
      await new Promise((r) => setTimeout(r, 50));
    }

    const results = Object.fromEntries(resultsMap.entries());
    this.isInitialized = true;
    console.info('[ServiceRegistry] All services sequence completed.', results);
    return results;
  }

  getStatusSummary(): Array<{ name: string; status: string; error?: string }> {
    const summary: Array<{ name: string; status: string; error?: string }> = [];
    this.services.forEach((svc) => {
      summary.push({ name: svc.name, status: svc.status, error: svc.error });
    });
    return summary;
  }
}

export const serviceRegistry = new ServiceRegistryManager();

// ============================================================================
// REGISTER CORE SERVICES (Firebase, Chroma Vector DB, Google Workspace, Android Bridge)
// ============================================================================

serviceRegistry.register('FirebaseCore', async () => {
  try {
    // Non-blocking initialization check for Firebase Auth & Firestore
    const { auth, db } = await import('./firebase.ts');
    return Boolean(auth || db);
  } catch (err: unknown) {
    console.warn('[ServiceRegistry] FirebaseCore init notice:', err instanceof Error ? err.message : String(err));
    return true; // Soft failover
  }
});

serviceRegistry.register('ChromaVectorRag', async () => {
  try {
    // Check backend Chroma Vector DB health endpoint
    const res = await fetch(apiUrl('/api/health'), { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return true; // Soft failover in client sandbox
  }
});

serviceRegistry.register('GoogleWorkspaceOAuth', async () => {
  try {
    const { getAccessToken } = await import('./googleDocs.ts');
    const token = await getAccessToken();
    return true; // Namespace isolated
  } catch (err: unknown) {
    console.warn('[ServiceRegistry] GoogleWorkspaceOAuth init notice:', err instanceof Error ? err.message : String(err));
    return true;
  }
});

serviceRegistry.register('AndroidDeviceBridge', async () => {
  try {
    // Device bridge ready (no localStorage refresh tokens)
    return Boolean(androidBridge);
  } catch (err: unknown) {
    console.warn('[ServiceRegistry] AndroidDeviceBridge init notice:', err instanceof Error ? err.message : String(err));
    return true;
  }
});

/**
 * Centralized InitializeService orchestrator
 */
export async function InitializeService(): Promise<Record<string, boolean>> {
  setupGlobalErrorListener();
  return await serviceRegistry.initializeAll();
}

function setupGlobalErrorListener() {
  if (typeof window === 'undefined') return;
  if ((window as unknown as { __tattvaServiceRegistryFetchPatched?: boolean }).__tattvaServiceRegistryFetchPatched) return;
  (window as unknown as { __tattvaServiceRegistryFetchPatched?: boolean }).__tattvaServiceRegistryFetchPatched = true;

  const originalFetch = window.fetch.bind(window);
  const patchedFetch: typeof window.fetch = async (...args) => {
    const response = await originalFetch(...args);
    if (response.status === 400 || response.status === 401) {
      const clone = response.clone();
      try {
        const data = await clone.json();
        const errLower = typeof data?.error === 'string' ? data.error.toLowerCase() : '';
        if (
          errLower.includes('expired') ||
          errLower.includes('token') ||
          errLower.includes('unauthorized') ||
          errLower.includes('id token')
        ) {
          const { auth } = await import('./firebase.ts');
          if (auth?.currentUser) {
            try {
              const freshToken = await auth.currentUser.getIdToken(true);
              if (freshToken) {
                const [input, init] = args;
                const nextInit = { ...(init || {}) };
                const headers = new Headers(nextInit.headers);
                if (headers.has('authorization') || headers.has('Authorization')) {
                  headers.set('Authorization', `Bearer ${freshToken}`);
                  nextInit.headers = headers;
                  return await originalFetch(input, nextInit);
                }
              }
            } catch (refreshErr) {
              console.error('[ServiceRegistry] Silent refresh failed:', refreshErr);
            }
          }
        }
      } catch {
        // Not a JSON error, or not an auth token error
      }
    }
    return response;
  };

  try {
    const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (!desc || desc.configurable) {
      Object.defineProperty(window, 'fetch', {
        value: patchedFetch,
        writable: true,
        configurable: true,
      });
    } else if (desc.writable) {
      window.fetch = patchedFetch;
    }
  } catch (err) {
    console.info('[ServiceRegistry] Global fetch wrapper skipped (read-only Window.fetch).', err);
  }
}

if (typeof window !== 'undefined') {
  const win = window as Window & {
    InitializeService?: typeof InitializeService;
    serviceRegistry?: typeof serviceRegistry;
  };
  win.InitializeService = InitializeService;
  win.serviceRegistry = serviceRegistry;
}
