import React, { useState, useEffect, useRef } from 'react';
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
import * as Tabs from '@radix-ui/react-tabs';
import { ChatProcessStep } from '../types';
import { AppCollapsible } from './ui/RadixPrimitives';
import { normalizeErrorSourceBadge, resolveSearchEngineBillingMeta } from '../utils/diagnosticsMeta';

export interface ProcessStepsIndicatorProps {
  steps?: ChatProcessStep[];
  isStreaming?: boolean;
  hasFinalText: boolean;
  thinkingLevel?: string;
  thought?: string;
  uiLanguage?: string;
}

const getStepPhaseIcon = (phase: ChatProcessStep['phase']) => {
  switch (phase) {
    case 'security':
      return <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />;
    case 'search':
      return <Search className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />;
    case 'memory':
      return <Database className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />;
    case 'weather':
      return <CloudSun className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />;
    case 'media':
      return <ImageIcon className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />;
    case 'coding':
      return <Code2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />;
    case 'thinking':
      return <Brain className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />;
    default:
      return <Cpu className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />;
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
  uiLanguage,
}) => {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const rawSteps = steps ?? [];
  const hasConcreteModelStep = rawSteps.some(
    (s) => s.id.startsWith('model-') && s.id !== 'model-handoff' && s.status === 'done'
  );
  const safeSteps = hasConcreteModelStep
    ? rawSteps.filter((s) => s.id !== 'model-handoff')
    : rawSteps;
  const trimmedThought = typeof thought === 'string' ? thought.trim() : '';
  const hasThought = trimmedThought.length > 0;
  const shouldRender = Boolean(isStreaming || safeSteps.length > 0 || hasThought);
  const [activeTab, setActiveTab] = useState<'activity' | 'thoughts'>(() =>
    hasThought && safeSteps.length === 0 ? 'thoughts' : 'activity'
  );

  useEffect(() => {
    if (hasThought && safeSteps.length === 0) {
      setActiveTab('thoughts');
    }
  }, [hasThought, safeSteps.length]);

  const startTimeRef = useRef<number>(Date.now());
  const sawStreamingRef = useRef<boolean>(Boolean(isStreaming && !hasFinalText));
  const durationSecRef = useRef<number | null>(null);

  // Use max completed step latency (excluding any duplicate model-handoff entry) as fallback
  // for static/reloaded messages so parallel or overlapping steps are never double-counted.
  const maxStepLatencyMs = safeSteps.reduce(
    (maxMs, s) =>
      s.id !== 'model-handoff' &&
      s.errorSource !== 'UPSTREAM_GOVERNOR' &&
      !s.id.startsWith('governor-block-') &&
      typeof s.latencyMs === 'number' &&
      s.status !== 'running'
        ? Math.max(maxMs, s.latencyMs)
        : maxMs,
    0
  );

  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() => {
    if (maxStepLatencyMs > 0) return Math.max(1, Math.round(maxStepLatencyMs / 1000));
    return 1;
  });

  useEffect(() => {
    if (isStreaming && !hasFinalText) {
      sawStreamingRef.current = true;
      const timer = setInterval(() => {
        const sec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
        setElapsedSeconds(sec);
      }, 500);
      return () => clearInterval(timer);
    } else if (durationSecRef.current === null) {
      if (sawStreamingRef.current) {
        durationSecRef.current = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
      } else {
        durationSecRef.current = maxStepLatencyMs > 0 ? Math.max(1, Math.round(maxStepLatencyMs / 1000)) : 1;
      }
      setElapsedSeconds(durationSecRef.current);
    }
    return undefined;
  }, [isStreaming, hasFinalText, maxStepLatencyMs]);

  if (!shouldRender) return null;

  const isExpanded = userExpanded !== null ? userExpanded : Boolean(isStreaming && !hasFinalText);
  const runningStep = [...safeSteps].reverse().find((s) => s.status === 'running');
  const durationSec =
    durationSecRef.current ??
    (maxStepLatencyMs > 0 ? Math.max(1, Math.round(maxStepLatencyMs / 1000)) : elapsedSeconds);

  return (
    <div className="mb-3 select-none" data-testid="thinking-summary-container">
      <AppCollapsible
        open={isExpanded}
        onOpenChange={(nextOpen) => setUserExpanded(nextOpen)}
        trigger={
          <button
            type="button"
            data-testid="thinking-summary-trigger"
            aria-label={
              isExpanded ? 'Collapse thinking summary' : 'Expand thinking summary'
            }
            className={`w-full sm:w-auto inline-flex items-center justify-between gap-2 min-h-[38px] py-1.5 px-3 rounded-[12px] text-xs font-medium transition-colors cursor-pointer group max-w-full ${
              isExpanded
                ? 'bg-slate-100 dark:bg-[#161a24] text-slate-900 dark:text-slate-100 border border-indigo-300 dark:border-indigo-500/40'
                : 'bg-white dark:bg-[#111318] hover:bg-slate-50 dark:hover:bg-[#161a24] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#262935]'
            }`}
          >
            <span className="inline-flex items-center gap-2 min-w-0 truncate">
              {isStreaming && !hasFinalText ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 animate-spin shrink-0" aria-hidden="true" />
                  <span className="truncate font-medium">
                    {runningStep?.label || 'Thinking...'}
                  </span>
                  <span className="font-mono text-xs text-teal-700 dark:text-teal-300 tabular-nums shrink-0">
                    {elapsedSeconds}s
                  </span>
                </>
              ) : (
                <>
                  {hasThought ? (
                    <Brain className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate font-medium">
                    {hasThought && safeSteps.length === 0
                      ? `Thought • ${durationSec}s`
                      : `Worked through ${safeSteps.length} ${safeSteps.length === 1 ? 'step' : 'steps'}${hasThought ? ' + Thoughts' : ''} • ${durationSec}s`}
                  </span>
                </>
              )}
            </span>

            <span className="text-slate-500 dark:text-slate-400 shrink-0">
              {isExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </span>
          </button>
        }
      >
        <div className="mt-2 rounded-[14px] border border-slate-200 dark:border-[#262935] bg-white dark:bg-[#111318] p-3 shadow-sm">
          <Tabs.Root
            value={!hasThought && activeTab === 'thoughts' ? 'activity' : activeTab}
            onValueChange={(v) => setActiveTab(v === 'thoughts' ? 'thoughts' : 'activity')}
          >
            <Tabs.List
              aria-label="Execution details"
              className="inline-flex items-center gap-1 p-1 rounded-[12px] bg-slate-100 dark:bg-[#111318] border border-slate-200 dark:border-[#262935]"
            >
              <Tabs.Trigger
                value="activity"
                className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-[10px] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-600 data-[state=active]:to-teal-600 data-[state=active]:text-white transition-all cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Activity</span>
                {safeSteps.length > 0 && (
                  <span className="text-xs font-mono opacity-80">({safeSteps.length})</span>
                )}
              </Tabs.Trigger>
              {hasThought && (
                <Tabs.Trigger
                  value="thoughts"
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-[10px] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-600 data-[state=active]:to-teal-600 data-[state=active]:text-white transition-all cursor-pointer"
                >
                  <Brain className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Thoughts</span>
                </Tabs.Trigger>
              )}
            </Tabs.List>

            <Tabs.Content value="activity" role="tabpanel" className="outline-none">
              {safeSteps.length > 0 ? (
                <ol className="space-y-0 relative pt-3">
            {safeSteps.map((step, index) => {
              const isLast = index === safeSteps.length - 1;
              const isRunning = step.status === 'running';
              const isFallback = step.status === 'fallback';
              const isGovernorBlock =
                step.errorSource === 'UPSTREAM_GOVERNOR' ||
                (step.errorSource === undefined && step.id.startsWith('governor-block-'));

              const errorBadge = normalizeErrorSourceBadge(step.errorSource, uiLanguage);
              const searchMeta =
                step.operation || step.billingTier
                  ? {
                      operation: step.operation || 'search',
                      billingTier:
                        step.billingTier ||
                        resolveSearchEngineBillingMeta(step.engine || step.provider || '').billingTier,
                    }
                  : null;

              return (
                <li
                  key={step.id || index}
                  data-error-source={step.errorSource || undefined}
                  data-operation={step.operation || undefined}
                  data-billing-tier={searchMeta?.billingTier || undefined}
                  className="relative flex items-start justify-between gap-3 pb-2.5 last:pb-0"
                >
                  {!isLast && (
                    <span
                      aria-hidden="true"
                      className="absolute left-[7px] top-4 bottom-0 w-px bg-slate-200 dark:bg-[#262935]"
                    />
                  )}

                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <div className="mt-0.5 relative z-10 bg-white dark:bg-[#111318] rounded-full">
                      {isRunning ? (
                        <Loader2
                          className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 animate-spin shrink-0"
                          aria-label="In progress"
                        />
                      ) : isFallback ? (
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                          aria-label={isGovernorBlock ? 'Governor skipped model' : 'Fallback triggered'}
                        />
                      ) : (
                        <CheckCircle2
                          className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                          aria-label="Completed"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs">
                        {getStepPhaseIcon(step.phase)}
                        <span
                          className={
                            isRunning
                              ? 'text-teal-700 dark:text-teal-200 font-medium'
                              : isFallback
                              ? 'text-amber-700 dark:text-amber-200 font-medium'
                              : 'text-slate-800 dark:text-slate-200'
                          }
                        >
                          {step.label}
                        </span>
                      </div>
                      {step.detail && (
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 pl-5 break-words leading-relaxed">
                          {step.detail}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 mt-0.5 flex items-center gap-1.5">
                    {searchMeta && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-[8px] text-xs font-mono font-medium bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700/60">
                        {searchMeta.operation} · {searchMeta.billingTier}
                      </span>
                    )}
                    {isRunning ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-[8px] text-xs font-mono font-medium bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800/50">
                        active
                      </span>
                    ) : isGovernorBlock ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] text-xs font-mono font-medium bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50">
                        governor{step.governorReason ? ` · ${step.governorReason}` : ''}
                      </span>
                    ) : isFallback ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] text-xs font-mono font-medium bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50">
                        {errorBadge ? errorBadge.label : 'fallback'}
                        {typeof step.latencyMs === 'number' ? ` · ${formatStepDuration(step.latencyMs)}` : ''}
                      </span>
                    ) : errorBadge && errorBadge.code === 'safety' ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-[8px] text-xs font-mono font-medium bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/50">
                        {errorBadge.label}
                      </span>
                    ) : typeof step.latencyMs === 'number' ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-[8px] text-xs font-mono tabular-nums bg-slate-100 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700/60">
                        {formatStepDuration(step.latencyMs)}
                      </span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
              ) : (
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 pt-3">
                  <Loader2 className="w-3.5 h-3.5 text-teal-500 animate-spin shrink-0" aria-hidden="true" />
                  <span>Connecting to inference pipeline...</span>
                </div>
              )}
            </Tabs.Content>

            {hasThought && (
              <Tabs.Content value="thoughts" role="tabpanel" className="outline-none">
                <div
                  aria-label="Thoughts"
                  className="mt-3 max-h-60 overflow-y-auto custom-scrollbar rounded-[12px] bg-slate-50 dark:bg-[#080a0f] border border-indigo-200 dark:border-indigo-500/30 p-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-mono break-words"
                >
                  {trimmedThought}
                </div>
              </Tabs.Content>
            )}
          </Tabs.Root>
        </div>
      </AppCollapsible>
    </div>
  );
};
