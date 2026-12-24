import React, { useId, useState, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudSun,
  Code2,
  Cpu,
  Database,
  Image as ImageIcon,
  Loader2,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ChatProcessStep } from '../types';

export interface ProcessStepsIndicatorProps {
  steps?: ChatProcessStep[];
  isStreaming?: boolean;
  hasFinalText: boolean;
  thinkingLevel?: string;
  thought?: string;
}

const getStepPhaseIcon = (phase: ChatProcessStep['phase']) => {
  switch (phase) {
    case 'security':
      return <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />;
    case 'search':
      return <Search className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />;
    case 'memory':
      return <Database className="w-3.5 h-3.5 text-violet-400 shrink-0" aria-hidden="true" />;
    case 'weather':
      return <CloudSun className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />;
    case 'media':
      return <ImageIcon className="w-3.5 h-3.5 text-pink-400 shrink-0" aria-hidden="true" />;
    case 'coding':
      return <Code2 className="w-3.5 h-3.5 text-blue-400 shrink-0" aria-hidden="true" />;
    case 'thinking':
      return <Brain className="w-3.5 h-3.5 text-violet-400 shrink-0" aria-hidden="true" />;
    default:
      return <Cpu className="w-3.5 h-3.5 text-indigo-400 shrink-0" aria-hidden="true" />;
  }
};

const formatStepDuration = (ms: number): string => {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  return `${Math.round(ms)}ms`;
};

export const ProcessStepsIndicator: React.FC<ProcessStepsIndicatorProps> = ({
  steps,
  isStreaming = false,
  hasFinalText,
  thought,
}) => {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<'activity' | 'thoughts'>('activity');
  const panelId = useId();

  const safeSteps = steps ?? [];
  const trimmedThought = typeof thought === 'string' ? thought.trim() : '';
  const hasThought = trimmedThought.length > 0;
  const shouldRender = Boolean(isStreaming || safeSteps.length > 0 || hasThought);

  const startTimeRef = useRef<number>(Date.now());
  const durationSecRef = useRef<number | null>(null);

  const totalLatencyMs = safeSteps.reduce(
    (sum, s) => (typeof s.latencyMs === 'number' && s.status !== 'running' ? sum + s.latencyMs : sum),
    0
  );

  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() => {
    if (totalLatencyMs > 0) return Math.max(1, Math.round(totalLatencyMs / 1000));
    return 1;
  });

  useEffect(() => {
    if (isStreaming && !hasFinalText) {
      const timer = setInterval(() => {
        const sec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
        setElapsedSeconds(sec);
      }, 500);
      return () => clearInterval(timer);
    } else if (durationSecRef.current === null) {
      const liveElapsed = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
      const fromSteps = totalLatencyMs > 0 ? Math.round(totalLatencyMs / 1000) : 0;
      durationSecRef.current = Math.max(liveElapsed, fromSteps, 1);
      setElapsedSeconds(durationSecRef.current);
    }
    return undefined;
  }, [isStreaming, hasFinalText, totalLatencyMs]);

  if (!shouldRender) return null;

  const isExpanded = userExpanded !== null ? userExpanded : Boolean(isStreaming && !hasFinalText);
  const runningStep = [...safeSteps].reverse().find((s) => s.status === 'running');
  const durationSec =
    durationSecRef.current ??
    (totalLatencyMs > 0 ? Math.max(1, Math.round(totalLatencyMs / 1000)) : elapsedSeconds);

  const toggleExpand = () => {
    setUserExpanded((prev) => !(prev ?? isExpanded));
  };

  return (
    <div className="mb-3 select-none">
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls={panelId}
        onClick={toggleExpand}
        className={`inline-flex items-center gap-1.5 min-h-[36px] py-1.5 px-3 rounded-full text-xs font-medium transition-all cursor-pointer group shadow-sm max-w-full ${
          isExpanded
            ? 'bg-[#181c28] text-slate-200 border border-[#2e3448]'
            : 'bg-[#10131b]/90 hover:bg-[#161a25] text-slate-400 hover:text-slate-200 border border-[#202534] hover:border-[#2e3448]'
        }`}
      >
        {isStreaming && !hasFinalText ? (
          <>
            <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" aria-hidden="true" />
            <span className="flex items-center gap-1.5 truncate max-w-[calc(100vw-7rem)] sm:max-w-[280px] font-medium text-slate-200">
              <span className="truncate">{runningStep?.label || 'Processing...'}</span>
              <span className="font-mono text-[11px] text-cyan-300/90 tabular-nums shrink-0">
                {elapsedSeconds}s
              </span>
            </span>
          </>
        ) : (
          <>
            {hasThought ? (
              <Brain className="w-3.5 h-3.5 text-violet-400/90 group-hover:text-violet-300 shrink-0" aria-hidden="true" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-cyan-400/90 group-hover:text-cyan-400 shrink-0" aria-hidden="true" />
            )}
            <span className="font-medium">
              {hasThought && safeSteps.length === 0
                ? `Thoughts • ${durationSec}s`
                : `Worked through ${safeSteps.length} ${safeSteps.length === 1 ? 'step' : 'steps'}${hasThought ? ' + Thoughts' : ''} • ${durationSec}s`}
            </span>
          </>
        )}

        <span className="text-slate-500 group-hover:text-slate-300 transition-colors ml-0.5">
          {isExpanded ? (
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </span>
      </button>

      {isExpanded && (
        <div
          id={panelId}
          className="mt-2 rounded-2xl border border-[#232734] bg-[#0c0e14] p-3 shadow-xl transition-all"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#1b1f2b] pb-2 mb-2.5">
            <div className="flex items-center gap-1" role="tablist" aria-label="Execution details">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'activity' || !hasThought}
                onClick={() => setActiveTab('activity')}
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeTab === 'activity' || !hasThought
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Activity</span>
                {safeSteps.length > 0 && (
                  <span className="text-[10px] font-mono text-slate-400">({safeSteps.length})</span>
                )}
              </button>

              {hasThought && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'thoughts'}
                  onClick={() => setActiveTab('thoughts')}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    activeTab === 'thoughts'
                      ? 'bg-violet-500/20 text-violet-200 border border-violet-500/40'
                      : 'text-slate-400 hover:text-violet-200 border border-transparent'
                  }`}
                >
                  <Brain className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Thoughts</span>
                </button>
              )}
            </div>
          </div>

          {hasThought && activeTab === 'thoughts' ? (
            <div
              role="tabpanel"
              aria-label="Thoughts"
              className="max-h-60 overflow-y-auto custom-scrollbar rounded-xl bg-[#080a0f] border border-violet-500/20 p-3 text-[11px] leading-relaxed text-slate-300 whitespace-pre-wrap font-mono break-words"
            >
              {trimmedThought}
            </div>
          ) : safeSteps.length > 0 ? (
            <ol className="space-y-0 relative">
              {safeSteps.map((step, index) => {
                const isLast = index === safeSteps.length - 1;
                const isRunning = step.status === 'running';
                const isFallback = step.status === 'fallback';

                return (
                  <li key={step.id || index} className="relative flex items-start justify-between gap-3 pb-2.5 last:pb-0">
                    {!isLast && (
                      <span
                        aria-hidden="true"
                        className="absolute left-[7px] top-4 bottom-0 w-px bg-[#232734]"
                      />
                    )}

                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className="mt-0.5 relative z-10 bg-[#0c0e14] rounded-full">
                        {isRunning ? (
                          <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" aria-label="In progress" />
                        ) : isFallback ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-label="Fallback triggered" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-label="Completed" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-xs">
                          {getStepPhaseIcon(step.phase)}
                          <span
                            className={
                              isRunning
                                ? 'text-cyan-200 font-medium'
                                : isFallback
                                ? 'text-amber-200 font-medium'
                                : 'text-slate-200'
                            }
                          >
                            {step.label}
                          </span>
                        </div>
                        {step.detail && (
                          <p className="text-[11px] text-slate-400 mt-0.5 pl-5 break-words leading-relaxed font-sans">
                            {step.detail}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 mt-0.5">
                      {isRunning ? (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-medium bg-cyan-950/60 text-cyan-300 border border-cyan-800/50">
                          active
                        </span>
                      ) : isFallback ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-medium bg-amber-950/60 text-amber-300 border border-amber-800/50">
                          fallback{typeof step.latencyMs === 'number' ? ` · ${formatStepDuration(step.latencyMs)}` : ''}
                        </span>
                      ) : typeof step.latencyMs === 'number' ? (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums bg-slate-800/70 text-slate-300 border border-slate-700/60">
                          {formatStepDuration(step.latencyMs)}
                        </span>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <div className="flex items-center gap-2 text-xs text-slate-400 py-2">
              <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" aria-hidden="true" />
              <span>Connecting to inference pipeline...</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
