/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface MarkdownProfileMetric {
  totalRenders: number;
  streamingRenders: number;
  lastRenderDurationMs: number;
  avgRenderDurationMs: number;
  maxRenderDurationMs: number;
  totalBlockingTimeMs: number;
  highlightDurationMs: number;
  highlightCacheHits: number;
  highlightCacheMisses: number;
  renderedChunksCount: number;
  lastContentLength: number;
  bottlenecksDetected: string[];
  history: Array<{
    timestamp: number;
    durationMs: number;
    contentLength: number;
    chunksCount: number;
    isStreaming: boolean;
  }>;
}

type ProfileListener = (metrics: MarkdownProfileMetric) => void;

class MarkdownProfilerEngine {
  private metrics: MarkdownProfileMetric = {
    totalRenders: 0,
    streamingRenders: 0,
    lastRenderDurationMs: 0,
    avgRenderDurationMs: 0,
    maxRenderDurationMs: 0,
    totalBlockingTimeMs: 0,
    highlightDurationMs: 0,
    highlightCacheHits: 0,
    highlightCacheMisses: 0,
    renderedChunksCount: 0,
    lastContentLength: 0,
    bottlenecksDetected: [],
    history: [],
  };

  private listeners = new Set<ProfileListener>();

  public getMetrics(): MarkdownProfileMetric {
    return { ...this.metrics };
  }

  public subscribe(listener: ProfileListener): () => void {
    this.listeners.add(listener);
    listener(this.getMetrics());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    const snapshot = this.getMetrics();
    this.listeners.forEach((fn) => fn(snapshot));
  }

  public recordHighlightHit() {
    this.metrics.highlightCacheHits++;
    this.notify();
  }

  public recordHighlightMiss(durationMs: number) {
    this.metrics.highlightCacheMisses++;
    this.metrics.highlightDurationMs += durationMs;
    this.notify();
  }

  public recordRender(params: {
    durationMs: number;
    contentLength: number;
    chunksCount: number;
    isStreaming: boolean;
  }) {
    const { durationMs, contentLength, chunksCount, isStreaming } = params;

    this.metrics.totalRenders++;
    if (isStreaming) {
      this.metrics.streamingRenders++;
    }

    this.metrics.lastRenderDurationMs = durationMs;
    this.metrics.totalBlockingTimeMs += durationMs;
    this.metrics.lastContentLength = contentLength;
    this.metrics.renderedChunksCount = chunksCount;

    if (durationMs > this.metrics.maxRenderDurationMs) {
      this.metrics.maxRenderDurationMs = durationMs;
    }

    // Rolling exponential moving average
    this.metrics.avgRenderDurationMs =
      this.metrics.avgRenderDurationMs === 0
        ? durationMs
        : this.metrics.avgRenderDurationMs * 0.9 + durationMs * 0.1;

    // Maintain recent history for diagnostics (keep last 50)
    this.metrics.history.push({
      timestamp: Date.now(),
      durationMs,
      contentLength,
      chunksCount,
      isStreaming,
    });
    if (this.metrics.history.length > 50) {
      this.metrics.history.shift();
    }

    // Analyze bottlenecks
    const bottlenecks: string[] = [];
    if (durationMs > 16.67) {
      bottlenecks.push(`Single render took ${durationMs.toFixed(1)}ms (exceeded 16.6ms 60fps frame budget)`);
    }
    if (chunksCount > 15) {
      bottlenecks.push(`Heavy segmentation: message has ${chunksCount} distinct chunks`);
    }
    if (contentLength > 10000 && durationMs > 10) {
      bottlenecks.push(`Large document payload (${(contentLength / 1024).toFixed(1)} KB) parse overhead`);
    }

    this.metrics.bottlenecksDetected = bottlenecks;
    this.notify();
  }

  public reset() {
    this.metrics = {
      totalRenders: 0,
      streamingRenders: 0,
      lastRenderDurationMs: 0,
      avgRenderDurationMs: 0,
      maxRenderDurationMs: 0,
      totalBlockingTimeMs: 0,
      highlightDurationMs: 0,
      highlightCacheHits: 0,
      highlightCacheMisses: 0,
      renderedChunksCount: 0,
      lastContentLength: 0,
      bottlenecksDetected: [],
      history: [],
    };
    this.notify();
  }
}

export const markdownProfiler = new MarkdownProfilerEngine();
