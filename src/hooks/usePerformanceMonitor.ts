/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { markdownProfiler, MarkdownProfileMetric } from '../utils/markdownProfiler';

export interface PerformanceStats {
  fps: number;
  frameTimeMs: number;
  avgFrameTimeMs: number;
  dropRatePercent: number;
  totalFrames: number;
  droppedFramesCount: number;
  longTasksCount: number;
  onePercentLowFps: number;
  frameHistory: number[]; // Last 60 frame durations in ms
  markdownMetrics: MarkdownProfileMetric;
  isActive: boolean;
  isStreaming: boolean;
  benchmarkRunning: boolean;
}

export function usePerformanceMonitor(isStreaming: boolean = false) {
  const [stats, setStats] = useState<PerformanceStats>({
    fps: 60,
    frameTimeMs: 16.6,
    avgFrameTimeMs: 16.6,
    dropRatePercent: 0,
    totalFrames: 0,
    droppedFramesCount: 0,
    longTasksCount: 0,
    onePercentLowFps: 58,
    frameHistory: new Array(60).fill(16.6),
    markdownMetrics: markdownProfiler.getMetrics(),
    isActive: true,
    isStreaming,
    benchmarkRunning: false,
  });

  const [benchmarkRunning, setBenchmarkRunning] = useState(false);

  const rafIdRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(performance.now());
  const frameHistoryRef = useRef<number[]>(new Array(60).fill(16.6));
  const totalFramesRef = useRef<number>(0);
  const droppedFramesRef = useRef<number>(0);
  const longTasksRef = useRef<number>(0);
  const frameTimesAccRef = useRef<number>(0);
  const lastUiUpdateRef = useRef<number>(performance.now());
  const markdownMetricsRef = useRef<MarkdownProfileMetric>(markdownProfiler.getMetrics());

  // Subscribe to markdown profiler
  useEffect(() => {
    const unsubscribe = markdownProfiler.subscribe((latest) => {
      markdownMetricsRef.current = latest;
    });
    return unsubscribe;
  }, []);

  const resetStats = useCallback(() => {
    totalFramesRef.current = 0;
    droppedFramesRef.current = 0;
    longTasksRef.current = 0;
    frameTimesAccRef.current = 0;
    frameHistoryRef.current = new Array(60).fill(16.6);
    lastTimeRef.current = performance.now();
    markdownProfiler.reset();
  }, []);

  useEffect(() => {
    lastTimeRef.current = performance.now();

    const loop = (currentTime: number) => {
      const delta = currentTime - lastTimeRef.current;
      lastTimeRef.current = currentTime;

      // Filter out background tab pauses (> 1000ms) to prevent skewed statistics
      if (delta > 0 && delta < 1000) {
        totalFramesRef.current++;
        frameTimesAccRef.current += delta;

        // Detect frame drop (normal target is 16.67ms for 60Hz displays)
        // A delta > 24ms represents a dropped v-sync interval
        if (delta > 24) {
          const dropped = Math.max(1, Math.round(delta / 16.67) - 1);
          droppedFramesRef.current += dropped;
        }

        // Long task threshold (> 50ms is standard W3C long task definition)
        if (delta > 50) {
          longTasksRef.current++;
        }

        // Update rolling 60-frame history
        frameHistoryRef.current.push(delta);
        if (frameHistoryRef.current.length > 60) {
          frameHistoryRef.current.shift();
        }

        // Throttle React state dispatch to ~10-15fps (every 80ms) to ensure the monitor itself consumes < 0.2% CPU
        if (currentTime - lastUiUpdateRef.current >= 80) {
          lastUiUpdateRef.current = currentTime;

          const recentFrames = frameHistoryRef.current;
          const avgDelta =
            recentFrames.reduce((sum, d) => sum + d, 0) / (recentFrames.length || 1);
          const currentFps = Math.min(120, Math.round(1000 / Math.max(avgDelta, 1)));

          // Calculate 1% Low FPS
          const sorted = [...recentFrames].sort((a, b) => b - a); // slowest first
          const onePercentCount = Math.max(1, Math.floor(sorted.length * 0.05));
          const slowestFrames = sorted.slice(0, onePercentCount);
          const worstAvgDelta =
            slowestFrames.reduce((sum, d) => sum + d, 0) / slowestFrames.length;
          const onePercentLow = Math.min(120, Math.round(1000 / Math.max(worstAvgDelta, 1)));

          const totalExpected = totalFramesRef.current + droppedFramesRef.current;
          const dropRate =
            totalExpected > 0
              ? Number(((droppedFramesRef.current / totalExpected) * 100).toFixed(2))
              : 0;

          setStats({
            fps: currentFps,
            frameTimeMs: Number(delta.toFixed(1)),
            avgFrameTimeMs: Number(avgDelta.toFixed(1)),
            dropRatePercent: dropRate,
            totalFrames: totalFramesRef.current,
            droppedFramesCount: droppedFramesRef.current,
            longTasksCount: longTasksRef.current,
            onePercentLowFps: onePercentLow,
            frameHistory: [...frameHistoryRef.current],
            markdownMetrics: markdownMetricsRef.current,
            isActive: true,
            isStreaming,
            benchmarkRunning,
          });
        }
      }

      rafIdRef.current = requestAnimationFrame(loop);
    };

    rafIdRef.current = requestAnimationFrame(loop);

    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [isStreaming, benchmarkRunning]);

  return {
    stats,
    resetStats,
    benchmarkRunning,
    setBenchmarkRunning,
  };
}
