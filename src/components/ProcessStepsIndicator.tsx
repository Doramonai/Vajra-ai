import React, { useState, useEffect, useMemo, useRef } from 'react';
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
import { useI18n } from '../i18n';
import { normalizeErrorSourceBadge, resolveSearchEngineBillingMeta } from '../utils/diagnosticsMeta';
import {
  advanceRunElapsedSeconds,
  createMonotonicElapsedTracker,
  createMonotonicTimerState,
  getMonotonicNowMs,
  lockMonotonicElapsedMs,
  resolveMonotonicStepLatencyMs,
  resolveRequestDurationMetrics,
  syncMonotonicTimerRun,
  type MonotonicElapsedTracker,
  type MonotonicTimerState,
} from '../utils/monotonicTimer';

export interface ProcessStepsIndicatorProps {
  steps?: ChatProcessStep[];
  isStreaming?: boolean;
  hasFinalText: boolean;
  thinkingLevel?: string;
  thought?: string;
  uiLanguage?: string;
  runId?: string;
  latencyMs?: number;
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
  runId,
  latencyMs,
}) => {
  const { t } = useI18n();
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const safeSteps = useMemo(() => {
    const rawSteps = steps ?? [];
    const hasConcreteModelStep = rawSteps.some(
      (s) => s.id.startsWith('model-') && s.id !== 'model-handoff' && s.status === 'done'
    );
    const filtered = hasConcreteModelStep
      ? rawSteps.filter((s) => s.id !== 'model-handoff')
      : rawSteps;
    const deduped: ChatProcessStep[] = [];
    const searchSlotIndex = new Map<string, number>();
    for (const step of filtered) {
      if (step.operation === 'search' || step.operation === 'scrape') {
        const meta = resolveSearchEngineBillingMeta(step.engine || step.provider || '');
        const key = `${step.operation}::${meta.engine.toLowerCase()}`;
        const prevIdx = searchSlotIndex.get(key);
        const normalizedStep: ChatProcessStep = {
          ...step,
          engine: meta.engine,
          billingTier: meta.billingTier,
        };
        if (typeof prevIdx === 'number') {
          const prev = deduped.at(prevIdx);
          if (prev?.status === 'running' || normalizedStep.status !== 'running') {
            deduped.splice(prevIdx, 1, { ...normalizedStep, id: prev?.id || normalizedStep.id });
            continue;
          }
        } else {
          searchSlotIndex.set(key, deduped.length);
        }
        deduped.push(normalizedStep);
      } else {
        deduped.push(step);
      }
    }
    return deduped;
  }, [steps]);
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

  // Cleanly separate request total latency from individual parallel/sequential step durations
  const durationMetrics = useMemo(
    () =>
      resolveRequestDurationMetrics({
        steps: safeSteps,
        isStreaming,
        hasFinalText,
        reportedRequestLatencyMs: latencyMs,
      }),
    [safeSteps, isStreaming, hasFinalText, latencyMs]
  );

  const reportedDurationSec = durationMetrics.durationSeconds;

  const [timerRunId, setTimerRunId] = useState<string | undefined>(runId);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(reportedDurationSec);
  const [lockedDurationSec, setLockedDurationSec] = useState<number | null>(null);
  const [stepLatencies, setStepLatencies] = useState<Map<string, number>>(() => new Map());

  const timerRef = useRef<MonotonicTimerState | null>(null);
  const elapsedTrackerRef = useRef<MonotonicElapsedTracker | null>(null);
  const sawStreamingRef = useRef<boolean>(Boolean(isStreaming && !hasFinalText));
  const durationSecRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      timerRef.current = null;
      elapsedTrackerRef.current = null;
      durationSecRef.current = null;
    };
  }, []);

  // Anchor run/step timestamps once per runId using monotonic clock and advance floors upward only.
  useEffect(() => {
    const now = getMonotonicNowMs();
    if (!timerRef.current) {
      timerRef.current = createMonotonicTimerState(runId, now);
      elapsedTrackerRef.current = createMonotonicElapsedTracker(runId, now);
    } else if (timerRef.current.runId !== runId) {
      timerRef.current = syncMonotonicTimerRun(timerRef.current, runId, now);
      elapsedTrackerRef.current = createMonotonicElapsedTracker(runId, now);
      sawStreamingRef.current = Boolean(isStreaming && !hasFinalText);
      durationSecRef.current = null;
      setTimerRunId(runId);
      setLockedDurationSec(null);
      setStepLatencies(new Map());
      setElapsedSeconds(advanceRunElapsedSeconds(timerRef.current, reportedDurationSec));
    }

    const timerState = timerRef.current;
    const tracker = elapsedTrackerRef.current;

    let stepChanged = false;
    const nextLatencies = new Map<string, number>();
    safeSteps.forEach((step, i) => {
      const stepKey = step.id || `step-${i}`;
      const prevKnown = timerState.maxStepLatencyMs.get(stepKey);
      const resolved = resolveMonotonicStepLatencyMs(
        timerState,
        stepKey,
        step.latencyMs,
        step.status,
        now
      );
      if (typeof resolved === 'number') {
        nextLatencies.set(stepKey, resolved);
        if (prevKnown !== resolved) {
          stepChanged = true;
        }
      }
    });
    if (stepChanged) {
      setStepLatencies(nextLatencies);
    }

    if (isStreaming && !hasFinalText) {
      sawStreamingRef.current = true;
      if (durationMetrics.requestElapsedMs > 0) {
        const nextSec = advanceRunElapsedSeconds(timerState, reportedDurationSec);
        setElapsedSeconds((prev) => (nextSec > prev ? nextSec : prev));
      }
      return undefined;
    }

    const liveOrReportedMs = tracker
      ? lockMonotonicElapsedMs(
          tracker,
          latencyMs ?? durationMetrics.sequentialStepTotalMs,
          now
        )
      : Math.max(latencyMs ?? 0, durationMetrics.sequentialStepTotalMs);
    const candidateSec = sawStreamingRef.current
      ? Math.max(reportedDurationSec, Math.round(liveOrReportedMs / 1000))
      : reportedDurationSec;
    const nextDuration = advanceRunElapsedSeconds(timerState, candidateSec);

    if (durationSecRef.current === null || nextDuration > durationSecRef.current) {
      durationSecRef.current = nextDuration;
      setLockedDurationSec(nextDuration);
    }
    setElapsedSeconds((prev) => (nextDuration > prev ? nextDuration : prev));
    return undefined;
  }, [
    runId,
    isStreaming,
    hasFinalText,
    latencyMs,
    durationMetrics.requestElapsedMs,
    durationMetrics.sequentialStepTotalMs,
    reportedDurationSec,
    safeSteps,
  ]);

  // Dedicated ticking interval backed by monotonic clock so step updates never reset or regress the timer.
  useEffect(() => {
    if (!isStreaming || hasFinalText) {
      return undefined;
    }
    const now = getMonotonicNowMs();
    if (!timerRef.current || timerRef.current.runId !== runId) {
      timerRef.current = createMonotonicTimerState(runId, now);
    }
    if (!elapsedTrackerRef.current || elapsedTrackerRef.current.runId !== runId) {
      elapsedTrackerRef.current = createMonotonicElapsedTracker(runId, now);
    }
    const timerState = timerRef.current;
    const tracker = elapsedTrackerRef.current;

    const timer = setInterval(() => {
      const liveMetrics = resolveRequestDurationMetrics({
        steps: safeSteps,
        tracker,
        isStreaming: true,
        hasFinalText: false,
        reportedRequestLatencyMs: latencyMs,
        nowMs: getMonotonicNowMs(),
      });
      const nextSec = advanceRunElapsedSeconds(timerState, liveMetrics.durationSeconds);
      setElapsedSeconds((prev) => (nextSec > prev ? nextSec : prev));
    }, 500);

    return () => clearInterval(timer);
  }, [runId, isStreaming, hasFinalText, safeSteps, latencyMs]);

  if (!shouldRender) return null;

  // Always collapsed by default to eliminate vertical chat clutter; opens cleanly on explicit user toggle.
  const isExpanded = userExpanded ?? false;
  const runningStep = [...safeSteps].reverse().find((s) => s.status === 'running');
  const isNewRun = timerRunId !== runId;
  const displayElapsedSec = isNewRun ? reportedDurationSec : elapsedSeconds;
  const durationSec = isNewRun
    ? reportedDurationSec
    : Math.max(lockedDurationSec ?? 0, displayElapsedSec, reportedDurationSec);

  const criticalStep = safeSteps.find((s) => {
    const badge = normalizeErrorSourceBadge(s.errorSource, uiLanguage);
    if (badge?.code === 'safety') return true;
    const isGovernor = s.errorSource === 'UPSTREAM_GOVERNOR' || s.id.startsWith('governor-block-');
    return !isGovernor && Boolean(s.status === 'fallback' || badge);
  });
  const criticalErrorBadge = criticalStep
    ? normalizeErrorSourceBadge(criticalStep.errorSource, uiLanguage)
    : null;
  const isSafetyAlert = criticalErrorBadge?.code === 'safety';

  return (
    <div className="w-full min-w-0 mb-3 select-none" data-testid="thinking-summary-container">
      <AppCollapsible
        className="w-full min-w-0"
        open={isExpanded}
        onOpenChange={(nextOpen) => setUserExpanded(nextOpen)}
        trigger={
          <div className="w-full min-w-0 flex flex-wrap items-center gap-2">
            <button
              type="button"
              role="status"
              aria-live="polite"
              data-testid="thinking-summary-trigger"
              aria-label={
                isExpanded ? t('processSteps.collapseSummary') : t('processSteps.expandSummary')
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
                      {runningStep?.label || t('processSteps.thinking')}
                    </span>
                    <span className="font-mono text-xs text-teal-700 dark:text-teal-300 tabular-nums shrink-0">
                      {displayElapsedSec}s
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
                        ? t('processSteps.thoughtDuration', { seconds: durationSec })
                        : safeSteps.length === 1
                        ? hasThought
                          ? t('processSteps.summarySingleStepWithThoughts', { count: safeSteps.length, seconds: durationSec })
                          : t('processSteps.summarySingleStep', { count: safeSteps.length, seconds: durationSec })
                        : hasThought
                        ? t('processSteps.summaryMultiStepsWithThoughts', { count: safeSteps.length, seconds: durationSec })
                        : t('processSteps.summaryMultiSteps', { count: safeSteps.length, seconds: durationSec })}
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

            {criticalStep && (
              <span
                data-testid="process-critical-badge"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] text-xs font-mono font-medium shrink-0 max-w-full break-words [overflow-wrap:anywhere] ${
                  isSafetyAlert
                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/50'
                    : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50'
                }`}
              >
                {isSafetyAlert ? (
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {criticalErrorBadge ? criticalErrorBadge.label : t('processSteps.badgeFallback')}
                </span>
              </span>
            )}
          </div>
        }
      >
        <div className="w-full min-w-0 overflow-hidden mt-2 rounded-[14px] border border-slate-200 dark:border-[#262935] bg-white dark:bg-[#111318] p-3 shadow-sm">
          <Tabs.Root
            className="w-full min-w-0"
            value={!hasThought && activeTab === 'thoughts' ? 'activity' : activeTab}
            onValueChange={(v) => setActiveTab(v === 'thoughts' ? 'thoughts' : 'activity')}
          >
            <Tabs.List
              aria-label={t('processSteps.executionDetails')}
              className="max-w-full inline-flex flex-wrap items-center gap-1 p-1 rounded-[12px] bg-slate-100 dark:bg-[#111318] border border-slate-200 dark:border-[#262935]"
            >
              <Tabs.Trigger
                value="activity"
                className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-[10px] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-600 data-[state=active]:to-teal-600 data-[state=active]:text-white transition-all cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('processSteps.activityTab')}</span>
                {safeSteps.length > 0 && (
                  <span className="text-xs font-mono opacity-80">({safeSteps.length})</span>
                )}
              </Tabs.Trigger>
              {hasThought && (
                <Tabs.Trigger
                  value="thoughts"
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-[10px] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-600 data-[state=active]:to-teal-600 data-[state=active]:text-white transition-all cursor-pointer"
                >
                  {/* >Thoughts< */}
                  <Brain className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('processSteps.thoughtsTab')}</span>
                </Tabs.Trigger>
              )}
            </Tabs.List>

            <Tabs.Content value="activity" role="tabpanel" className="w-full min-w-0 outline-none">
              {safeSteps.length > 0 ? (
                <ol className="w-full min-w-0 space-y-0 relative pt-3">
            {safeSteps.map((step, index) => {
              const isLast = index === safeSteps.length - 1;
              const isRunning = step.status === 'running';
              const isFallback = step.status === 'fallback';
              const isGovernorBlock =
                step.errorSource === 'UPSTREAM_GOVERNOR' ||
                (step.errorSource === undefined && step.id.startsWith('governor-block-'));
              const stepKey = step.id || `step-${index}`;
              const monotonicLatencyMs = isNewRun
                ? step.latencyMs
                : stepLatencies.get(stepKey) ?? step.latencyMs;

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
                  key={stepKey}
                  data-error-source={step.errorSource || undefined}
                  data-operation={step.operation || undefined}
                  data-billing-tier={searchMeta?.billingTier || undefined}
                  className="relative w-full min-w-0 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-3 pb-3 last:pb-0"
                >
                  {!isLast && (
                    <span
                      aria-hidden="true"
                      className="absolute left-[7px] top-4 bottom-0 w-px bg-slate-200 dark:bg-[#262935]"
                    />
                  )}

                  <div className="flex items-start gap-2.5 w-full min-w-0 flex-1">
                    <div className="mt-0.5 relative z-10 bg-white dark:bg-[#111318] rounded-full shrink-0">
                      {isRunning ? (
                        <Loader2
                          className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 animate-spin shrink-0"
                          aria-label={t('processSteps.inProgress')}
                        />
                      ) : isFallback ? (
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                          aria-label={isGovernorBlock ? t('processSteps.governorSkipped') : t('processSteps.fallbackTriggered')}
                        />
                      ) : (
                        <CheckCircle2
                          className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                          aria-label={t('processSteps.completed')}
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-1.5 text-xs min-w-0">
                        <span className="mt-0.5 shrink-0">{getStepPhaseIcon(step.phase)}</span>
                        <span
                          className={
                            isRunning
                              ? 'min-w-0 flex-1 break-words [overflow-wrap:anywhere] leading-snug text-teal-700 dark:text-teal-200 font-medium'
                              : isFallback
                              ? 'min-w-0 flex-1 break-words [overflow-wrap:anywhere] leading-snug text-amber-700 dark:text-amber-200 font-medium'
                              : 'min-w-0 flex-1 break-words [overflow-wrap:anywhere] leading-snug text-slate-800 dark:text-slate-200'
                          }
                        >
                          {step.label}
                        </span>
                      </div>
                      {step.detail && (
                        <p
                          className={
                            step.detail.includes('→')
                              ? 'text-xs font-medium text-amber-700 dark:text-amber-300 mt-0.5 pl-5 min-w-0 break-words [overflow-wrap:anywhere] leading-relaxed'
                              : 'text-xs text-slate-600 dark:text-slate-400 mt-0.5 pl-5 min-w-0 break-words [overflow-wrap:anywhere] leading-relaxed'
                          }
                        >
                          {step.detail}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="w-full sm:w-auto sm:max-w-[45%] shrink-0 pl-6 sm:pl-0 mt-0.5 flex flex-wrap items-center gap-1.5 sm:justify-end">
                    {searchMeta && (
                      <span className="shrink-0 max-w-full inline-flex items-center px-2 py-0.5 rounded-[8px] text-xs font-mono font-medium bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700/60 break-words [overflow-wrap:anywhere]">
                        {searchMeta.operation} · {searchMeta.billingTier}
                      </span>
                    )}
                    {isRunning ? (
                      <span className="shrink-0 whitespace-nowrap inline-flex items-center px-2 py-0.5 rounded-[8px] text-xs font-mono font-medium bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800/50">
                        {t('processSteps.badgeActive')}
                      </span>
                    ) : isGovernorBlock ? (
                      <span className="shrink-0 max-w-full inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] text-xs font-mono font-medium bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50 break-words [overflow-wrap:anywhere]">
                        {t('processSteps.badgeGovernor')}{step.governorReason ? ` · ${step.governorReason}` : ''}
                      </span>
                    ) : isFallback ? (
                      <span className="shrink-0 max-w-full inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] text-xs font-mono font-medium bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50 break-words [overflow-wrap:anywhere]">
                        {errorBadge ? errorBadge.label : t('processSteps.badgeFallback')}
                        {typeof monotonicLatencyMs === 'number' ? ` · ${formatStepDuration(monotonicLatencyMs)}` : ''}
                      </span>
                    ) : errorBadge && errorBadge.code === 'safety' ? (
                      <span className="shrink-0 max-w-full inline-flex items-center px-2 py-0.5 rounded-[8px] text-xs font-mono font-medium bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/50 break-words [overflow-wrap:anywhere]">
                        {errorBadge.label}
                      </span>
                    ) : typeof monotonicLatencyMs === 'number' ? (
                      <span className="shrink-0 whitespace-nowrap inline-flex items-center px-2 py-0.5 rounded-[8px] text-xs font-mono tabular-nums bg-slate-100 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700/60">
                        {formatStepDuration(monotonicLatencyMs)}
                      </span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
              ) : (
                <div className="w-full min-w-0 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 pt-3">
                  <Loader2 className="w-3.5 h-3.5 text-teal-500 animate-spin shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 break-words">{t('processSteps.connectingPipeline')}</span>
                </div>
              )}
            </Tabs.Content>

            {hasThought && (
              <Tabs.Content value="thoughts" role="tabpanel" className="w-full min-w-0 outline-none">
                <div
                  aria-label={t('processSteps.thoughtsTab')}
                  className="w-full min-w-0 mt-3 max-h-60 overflow-y-auto custom-scrollbar rounded-[12px] bg-slate-50 dark:bg-[#080a0f] border border-indigo-200 dark:border-indigo-500/30 p-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-mono break-words [overflow-wrap:anywhere]"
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
