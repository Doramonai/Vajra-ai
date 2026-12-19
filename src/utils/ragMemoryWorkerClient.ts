/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Mitra AI - Asynchronous RAG Memory Client Wrapper
 * Manages the background Web Worker thread for Chroma Vector DB RAG memory injection.
 */

import { getFirebaseAuthHeaders } from '../lib/firebase';

import { apiUrl } from '../lib/apiBase';

class RagMemoryWorkerManager {
  private worker: Worker | null = null;
  private isSupported = typeof window !== 'undefined' && 'Worker' in window;

  constructor() {
    this.initWorker();
  }

  private initWorker() {
    if (!this.isSupported) return;
    try {
      // Initialize Web Worker using Vite module URL resolution
      this.worker = new Worker(new URL('../workers/ragMemory.worker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      console.warn('[RagWorkerManager] Web Worker creation note (falling back to direct async fetch):', err);
    }
  }

  async fetchMemoryContext(_userId: string, prompt: string, sessionId?: string): Promise<string> {
    const authHeaders = await getFirebaseAuthHeaders().catch(() => ({} as Record<string, string>));
    if (!authHeaders.Authorization) {
      return '';
    }

    if (!this.worker || !this.isSupported) {
      // Fallback direct async fetch if Worker unavailable
      try {
        const res = await fetch(apiUrl('/api/rag/memory'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
          },
          body: JSON.stringify({ prompt, ...(sessionId ? { sessionId } : {}) }),
        });
        if (res.ok) {
          const data = await res.json();
          return data.memoryAnchorString || '';
        }
      } catch {}
      return '';
    }

    return new Promise((resolve) => {
      const timeoutId = setTimeout(() => {
        resolve('');
      }, 4000); // 4s timeout safeguard

      const handleMessage = (e: MessageEvent) => {
        const { type, success, memoryAnchorString } = e.data || {};
        if (type === 'RAG_MEMORY_RESULT') {
          clearTimeout(timeoutId);
          if (this.worker) {
            this.worker.removeEventListener('message', handleMessage);
          }
          resolve(success ? memoryAnchorString : '');
        }
      };

      this.worker!.addEventListener('message', handleMessage);
      this.worker!.postMessage({
        type: 'FETCH_RAG_MEMORY',
        payload: { prompt, sessionId, authHeaders },
      });
    });
  }
}

export const ragMemoryWorker = new RagMemoryWorkerManager();
if (typeof window !== 'undefined') {
  (window as any).ragMemoryWorker = ragMemoryWorker;
}
