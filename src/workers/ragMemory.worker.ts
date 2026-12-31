import { apiUrl } from '../lib/apiBase';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Mitra AI - Background Web Worker for Chroma Vector DB RAG Memory Context Retrieval
 * Offloads long-term semantic memory queries and context summarization from the main UI thread.
 */

// Worker message listener
self.onmessage = async (event: MessageEvent) => {
  const { type, payload } = event.data || {};

  if (type === 'FETCH_RAG_MEMORY') {
    const { prompt, sessionId, authHeaders } = payload || {};

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(authHeaders && typeof authHeaders === 'object' ? authHeaders : {}),
      };

      // Perform asynchronous non-blocking fetch to backend Chroma Vector DB RAG endpoint
      const response = await fetch(apiUrl('/api/rag/memory'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ prompt, ...(sessionId ? { sessionId } : {}) }),
      });

      if (!response.ok) {
        throw new Error(`Chroma Vector DB RAG responded with status ${response.status}`);
      }

      const data = await response.json();

      // Send retrieved memory back to main thread
      self.postMessage({
        type: 'RAG_MEMORY_RESULT',
        success: true,
        memoryAnchorString: data.memoryAnchorString || '',
      });
    } catch (err: unknown) {
      self.postMessage({
        type: 'RAG_MEMORY_RESULT',
        success: false,
        memoryAnchorString: '',
        error: err instanceof Error ? err.message : 'RAG retrieval failed',
      });
    }
  }
};
