/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { PerformanceStats } from '../hooks/usePerformanceMonitor';
import {
  Activity,
  Zap,
  TrendingDown,
  Layers,
  Code2,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  X,
  ChevronDown,
  ChevronUp,
  Cpu,
  Flame,
  ShieldCheck,
  Play,
} from 'lucide-react';
import { ThemeAccent } from '../types';

interface PerformanceMonitorProps {
  stats: PerformanceStats;
  onReset: () => void;
  isOpen: boolean;
  onClose: () => void;
  themeAccent: ThemeAccent;
  onRunStressTest?: () => void;
  variant?: 'floating' | 'inline';
  defaultMinimized?: boolean;
}

export const PerformanceMonitor: React.FC<PerformanceMonitorProps> = ({
  stats,
  onReset,
  isOpen,
  onClose,
  themeAccent,
  onRunStressTest,
  variant = 'floating',
  defaultMinimized = false,
}) => {
  const { t } = useI18n();
  const [isMinimized, setIsMinimized] = useState(defaultMinimized);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isInline = variant === 'inline';

  // Render High-DPI Frame History Sparkline
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !isOpen || isMinimized) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;

    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    // Background grid
    ctx.fillStyle = '#0d0f14';
    ctx.fillRect(0, 0, width, height);

    // Guide lines: 16.67ms (60 FPS) and 33.3ms (30 FPS)
    const maxMs = 55; // Scale ceiling in ms
    const y60 = height - (16.67 / maxMs) * height;
    const y30 = height - (33.33 / maxMs) * height;

    // 60 FPS Target Line
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)'; // emerald
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.moveTo(0, y60);
    ctx.lineTo(width, y60);
    ctx.stroke();

    // 30 FPS Warning Line
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)'; // amber
    ctx.setLineDash([2, 4]);
    ctx.moveTo(0, y30);
    ctx.lineTo(width, y30);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw frame bars
    const history = stats.frameHistory;
    const barWidth = width / history.length;

    history.forEach((frameDuration, index) => {
      const x = index * barWidth;
      const clampedDuration = Math.min(frameDuration, maxMs);
      const barHeight = Math.max(2, (clampedDuration / maxMs) * height);
      const y = height - barHeight;

      // Color based on frame budget
      if (frameDuration <= 18) {
        ctx.fillStyle = '#10B981'; // Smooth green (<18ms)
      } else if (frameDuration <= 33.3) {
        ctx.fillStyle = '#F59E0B'; // Slight drop yellow/amber (18-33ms)
      } else {
        ctx.fillStyle = '#F43F5E'; // Significant jank rose (>33ms)
      }

      ctx.fillRect(x + 0.5, y, barWidth - 1, barHeight);
    });

    // Draw Legend text
    ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.font = '9px monospace';
    ctx.fillText('16.6ms (60fps)', 4, Math.max(10, y60 - 3));
    ctx.fillText('33.3ms (30fps)', 4, Math.max(22, y30 - 3));

    ctx.restore();
  }, [stats.frameHistory, isOpen, isMinimized]);

  if (!isOpen) return null;

  const fpsColor =
    stats.fps >= 55
      ? 'text-emerald-400'
      : stats.fps >= 35
      ? 'text-amber-400'
      : 'text-rose-400';

  const dropRateColor =
    stats.dropRatePercent <= 1.0
      ? 'text-emerald-400'
      : stats.dropRatePercent <= 5.0
      ? 'text-amber-400'
      : 'text-rose-400';

  const totalHits = stats.markdownMetrics.highlightCacheHits;
  const totalMisses = stats.markdownMetrics.highlightCacheMisses;
  const totalHighlightOps = totalHits + totalMisses;
  const cacheHitRatio =
    totalHighlightOps > 0 ? ((totalHits / totalHighlightOps) * 100).toFixed(1) : '100.0';

  return (
    <div
      className={`${
        isInline
          ? 'w-full rounded-2xl bg-[#090b10]/95 backdrop-blur-xl border border-[#262935] shadow-xl text-slate-100 transition-all duration-200 overflow-hidden'
          : `fixed bottom-4 right-4 z-50 w-full max-w-[360px] sm:max-w-[420px] rounded-2xl bg-[#090b10]/95 backdrop-blur-xl border border-[#262935] shadow-2xl text-slate-100 transition-all duration-200 overflow-hidden ${
              isMinimized ? 'h-auto' : 'max-h-[85vh] flex flex-col'
            }`
      }`}
      style={{
        boxShadow:
          themeAccent === 'violet'
            ? '0 10px 40px -10px rgba(139, 92, 246, 0.25)'
            : '0 10px 40px -10px rgba(6, 182, 212, 0.25)',
      }}
    >
      {/* Top Header */}
      <div className="px-3.5 py-2.5 bg-[#12151d] border-b border-[#262935] flex items-center justify-between select-none">
        <div className="flex items-center gap-2">
          <div className="p-1 rounded-lg bg-emerald-950/80 border border-emerald-500/40 text-emerald-400">
            <Activity className="w-3.5 h-3.5 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-display font-bold text-xs text-white tracking-tight">
                {t('perfMonitor.heading')}
              </span>
              <span className="text-[9px] px-1.5 py-0.2 rounded font-mono font-bold bg-cyan-950 text-cyan-300 border border-cyan-500/30">
                RAF 60Hz
              </span>
              {stats.isStreaming && (
                <span className="text-[9px] px-1.5 py-0.2 rounded font-mono font-bold bg-rose-950 text-rose-300 border border-rose-500/30 animate-pulse">
                  STREAMING
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onReset}
            aria-label={t('perfMonitor.resetAria')}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            title={t('perfMonitor.resetTitle')}
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setIsMinimized((prev) => !prev)}
            aria-label={isMinimized ? t('perfMonitor.expandAria') : t('perfMonitor.collapseAria')}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            title={isMinimized ? t('perfMonitor.expand') : t('perfMonitor.collapse')}
          >
            {isMinimized ? <ChevronUp className="w-4 h-4" aria-hidden="true" /> : <ChevronDown className="w-4 h-4" aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('perfMonitor.closeAria')}
            className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors cursor-pointer"
            title={t('perfMonitor.close')}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Minimized Quick Summary Bar */}
      {isMinimized ? (
        <div className="p-3 flex items-center justify-between text-xs font-mono">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">FPS:</span>
            <span className={`font-bold ${fpsColor}`}>{stats.fps}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Drop:</span>
            <span className={`font-bold ${dropRateColor}`}>{stats.dropRatePercent}%</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Render:</span>
            <span className="font-bold text-cyan-400">
              {stats.markdownMetrics.lastRenderDurationMs.toFixed(1)}ms
            </span>
          </div>
        </div>
      ) : (
        <div className="p-3.5 space-y-3.5 overflow-y-auto custom-scrollbar flex-1">
          {/* Main FPS & Drop Rate Grid */}
          <div className="grid grid-cols-4 gap-2 text-center font-mono">
            <div className="p-2 rounded-xl bg-[#11131a] border border-[#262935]">
              <span className="text-[10px] text-slate-400 block font-sans">FPS</span>
              <span className={`font-bold text-base block mt-0.5 ${fpsColor}`}>
                {stats.fps}
              </span>
              <span className="text-[8px] text-slate-500">
                1%: {stats.onePercentLowFps}
              </span>
            </div>

            <div className="p-2 rounded-xl bg-[#11131a] border border-[#262935]">
              <span className="text-[10px] text-slate-400 block font-sans">Frame Time</span>
              <span className="font-bold text-sm block mt-0.5 text-slate-200">
                {stats.frameTimeMs}ms
              </span>
              <span className="text-[8px] text-slate-500">
                avg {stats.avgFrameTimeMs}ms
              </span>
            </div>

            <div className="p-2 rounded-xl bg-[#11131a] border border-[#262935]">
              <span className="text-[10px] text-slate-400 block font-sans">Drop Rate</span>
              <span className={`font-bold text-sm block mt-0.5 ${dropRateColor}`}>
                {stats.dropRatePercent}%
              </span>
              <span className="text-[8px] text-slate-500">
                {stats.droppedFramesCount} drops
              </span>
            </div>

            <div className="p-2 rounded-xl bg-[#11131a] border border-[#262935]">
              <span className="text-[10px] text-slate-400 block font-sans">Long Tasks</span>
              <span className={`font-bold text-sm block mt-0.5 ${stats.longTasksCount > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                {stats.longTasksCount}
              </span>
              <span className="text-[8px] text-slate-500">
                &gt;50ms
              </span>
            </div>
          </div>

          {/* Real-Time Frame Duration Sparkline Graph */}
          <div className="rounded-xl border border-[#262935] overflow-hidden bg-[#0d0f14] p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span className="flex items-center gap-1">
                <Activity className="w-3 h-3 text-cyan-400" />
                <span>60-Frame Time Waveform (ms)</span>
              </span>
              <span className="font-mono text-emerald-400 text-[9px]">
                Budget: 16.6ms / frame
              </span>
            </div>
            <canvas
              ref={canvasRef}
              className="w-full h-20 rounded bg-[#090b0f] block"
            />
            <div className="flex items-center justify-between text-[8px] font-mono text-slate-500 px-0.5">
              <span>-60 frames</span>
              <span>Live (Right)</span>
            </div>
          </div>

          {/* Markdown Renderer Profiler Panel */}
          <div className="p-3 rounded-xl bg-[#11131a] border border-[#262935] space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <Code2 className="w-3.5 h-3.5 text-violet-400" />
                <span>Markdown Renderer Profiling</span>
              </div>
              <span className="text-[9px] font-mono text-slate-400">
                {stats.markdownMetrics.totalRenders} render cycles
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center font-mono">
              <div className="p-2 rounded-lg bg-[#090b10] border border-[#262935]/80">
                <span className="text-[9px] text-slate-400 block font-sans">Avg Render</span>
                <span className="font-bold text-xs text-cyan-300 block mt-0.5">
                  {stats.markdownMetrics.avgRenderDurationMs.toFixed(1)}ms
                </span>
              </div>

              <div className="p-2 rounded-lg bg-[#090b10] border border-[#262935]/80">
                <span className="text-[9px] text-slate-400 block font-sans">Max Render</span>
                <span className={`font-bold text-xs block mt-0.5 ${stats.markdownMetrics.maxRenderDurationMs > 16.6 ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {stats.markdownMetrics.maxRenderDurationMs.toFixed(1)}ms
                </span>
              </div>

              <div className="p-2 rounded-lg bg-[#090b10] border border-[#262935]/80">
                <span className="text-[9px] text-slate-400 block font-sans">Cache Hit</span>
                <span className="font-bold text-xs text-emerald-400 block mt-0.5">
                  {cacheHitRatio}%
                </span>
              </div>
            </div>

            <div className="text-[10px] space-y-1 pt-1 border-t border-[#262935]/60 text-slate-300">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Syntax Highlight Overhead:</span>
                <span className="font-mono text-slate-200">
                  {stats.markdownMetrics.highlightDurationMs.toFixed(1)}ms total ({totalHits} cached hits)
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Cumulative Blocking Time:</span>
                <span className="font-mono text-slate-200">
                  {stats.markdownMetrics.totalBlockingTimeMs.toFixed(1)}ms
                </span>
              </div>
            </div>
          </div>

          {/* Bottleneck Diagnostic Status */}
          <div className="p-2.5 rounded-xl bg-[#11131a] border border-[#262935] space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Bottleneck Diagnostics</span>
            </div>

            <div className="space-y-1 text-[11px] leading-tight">
              {stats.markdownMetrics.avgRenderDurationMs <= 8 ? (
                <div className="flex items-start gap-1.5 text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>
                    Ultra-fast Markdown pipeline: Average parse &amp; render is {stats.markdownMetrics.avgRenderDurationMs.toFixed(1)}ms (under 8ms limit).
                  </span>
                </div>
              ) : stats.markdownMetrics.avgRenderDurationMs <= 16.6 ? (
                <div className="flex items-start gap-1.5 text-cyan-400">
                  <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>
                    Healthy frame budget: {stats.markdownMetrics.avgRenderDurationMs.toFixed(1)}ms within 16.6ms 60Hz threshold.
                  </span>
                </div>
              ) : (
                <div className="flex items-start gap-1.5 text-amber-400">
                  <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>
                    Frame drop risk: Heavy message render duration ({stats.markdownMetrics.avgRenderDurationMs.toFixed(1)}ms) exceeds 16.6ms budget.
                  </span>
                </div>
              )}

              {stats.droppedFramesCount === 0 ? (
                <div className="flex items-start gap-1.5 text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>
                    0 dropped frames: RAF batching successfully decoupled SSE streaming from main thread DOM updates.
                  </span>
                </div>
              ) : (
                <div className="flex items-start gap-1.5 text-amber-400">
                  <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  <span>
                    {stats.droppedFramesCount} frames dropped during rapid updates. RAF queue prevents main thread starvation.
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Interactive Benchmark Tool */}
          {onRunStressTest && (
            <button
              onClick={onRunStressTest}
              disabled={stats.benchmarkRunning || stats.isStreaming}
              className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-violet-600/30 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              {stats.benchmarkRunning ? (
                <>
                  <Activity className="w-3.5 h-3.5 animate-spin" />
                  <span>{t('perfMonitor.stressRunning')}</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{t('perfMonitor.stressStart')}</span>
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
