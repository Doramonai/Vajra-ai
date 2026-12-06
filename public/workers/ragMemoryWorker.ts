/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Mitra AI - Background Web Worker for Cloud SQL RAG Memory Context Retrieval
 * Offloads long-term memory queries and context summarization from the main UI thread
 * to prevent frame drops and re-renders during streaming responses.
 */

// Worker message listener
self.onmessage = async (event) => {
  const { type, payload } = event.data || {};

  if (type === 'FETCH_RAG_MEMORY') {
    const { userId, prompt } = payload || {};
    const t0 = performance.now();

    try {
      // Perform asynchronous non-blocking fetch to backend Cloud SQL RAG endpoint
      const response = await fetch('/api/rag/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, prompt }),
      });

      if (!response.ok) {
        throw new Error(`Cloud SQL RAG responded with status ${response.status}`);
      }

      const data = await response.json();
      const duration = performance.now() - t0;

      // Send retrieved memory back to main thread
      self.postMessage({
        type: 'RAG_MEMORY_RESULT',
        success: true,
        memoryAnchorString: data.memoryAnchorString || '',
        itemCount: data.itemCount || 0,
        durationMs: duration,
      });
    } catch (err: any) {
      // Graceful fallback: return empty memory without blocking UI
      self.postMessage({
        type: 'RAG_MEMORY_RESULT',
        success: false,
        memoryAnchorString: '',
        itemCount: 0,
        error: err?.message || 'RAG retrieval failed',
      });
    }
  }
};
