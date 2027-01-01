/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Model Arena — Advanced Side-by-Side Compare, Blind Battle & Autonomous AI Judge
 * Reuses ModelBenchmarkDashboard's existing localStorage history for battle win rates.
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  X,
  Swords,
  Play,
  Square,
  CheckCircle2,
  Clock,
  AlertCircle,
  Loader2,
  Copy,
  Check,
  Download,
  Shuffle,
  Eye,
  EyeOff,
  Scale,
  ThumbsUp,
  ThumbsDown,
  Minus,
  BarChart3,
  Zap,
} from 'lucide-react';
import { AVAILABLE_MODELS } from '../lib/models';
import { authenticatedFetch } from '../lib/firebase';
import { apiUrl } from '../lib/apiBase';
import { useI18n } from '../i18n';
import {
  ActiveProviderId,
  ArenaJudgeVerdict,
  ArenaMode,
  ArenaSideMetrics,
  ArenaVoteChoice,
  ARENA_PROMPT_PRESETS,
  BlindBattleAssignment,
  PROVIDER_DISPLAY_NAMES,
  appendArenaBattleToStorage,
  buildJudgePrompt,
  computeSideMetrics,
  createBlindBattleAssignment,
  formatBattleMarkdown,
  formatLatencyLabel,
  formatTpsLabel,
  formatTtftLabel,
  getEligibleArenaModels,
  isActiveProviderId,
  parseJudgeVerdictJson,
  sanitizeBlindErrorMessage,
  selectDistinctJudgeModel,
} from '../lib/modelArena';

interface ArenaSideResult {
  status: 'idle' | 'loading' | 'done' | 'error';
  text: string;
  metrics: ArenaSideMetrics;
  modelUsed?: string;
  providerUsed?: string;
  error?: string;
}

interface ModelArenaModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialPrompt?: string;
  sessionId?: string;
  onUseAnswer: (payload: {
    prompt: string;
    answer: string;
    modelId: string;
    modelName: string;
    provider: string;
    latencyMs: number;
  }) => void;
}

type MobileTab = 'A' | 'B' | 'compare';

const EMPTY_METRICS: ArenaSideMetrics = {
  totalLatencyMs: 0,
  ttftMs: null,
  completionTokens: 0,
  tokensPerSec: null,
  charsPerSec: 0,
  wordCount: 0,
  charCount: 0,
  codeBlockCount: 0,
  streamed: false,
};

const EMPTY_RESULT: ArenaSideResult = {
  status: 'idle',
  text: '',
  metrics: EMPTY_METRICS,
};

function getProviderDisplayName(tier: string): string {
  switch (tier) {
    case 'groq':
      return PROVIDER_DISPLAY_NAMES.groq;
    case 'nvidia':
      return PROVIDER_DISPLAY_NAMES.nvidia;
    case 'gemini':
      return PROVIDER_DISPLAY_NAMES.gemini;
    case 'cloudflare':
      return PROVIDER_DISPLAY_NAMES.cloudflare;
    case 'openrouter':
      return PROVIDER_DISPLAY_NAMES.openrouter;
    case 'sarvam':
      return PROVIDER_DISPLAY_NAMES.sarvam;
    default:
      return tier;
  }
}

export const ModelArenaModal: React.FC<ModelArenaModalProps> = ({
  isOpen,
  onClose,
  initialPrompt = '',
  sessionId,
  onUseAnswer,
}) => {
  const { t } = useI18n();
  const selectableModels = useMemo(() => getEligibleArenaModels(AVAILABLE_MODELS), []);

  const [mode, setMode] = useState<ArenaMode>('manual');
  const [aiJudgeEnabled, setAiJudgeEnabled] = useState<boolean>(false);
  const [prompt, setPrompt] = useState(initialPrompt);
  const [modelA, setModelA] = useState('gemini-helium');
  const [modelB, setModelB] = useState('openai/gpt-oss-120b');
  const [blindPair, setBlindPair] = useState<BlindBattleAssignment | null>(null);
  const [isRevealed, setIsRevealed] = useState<boolean>(false);
  const [vote, setVote] = useState<ArenaVoteChoice | null>(null);
  const [voteSaved, setVoteSaved] = useState<boolean>(false);

  const [resultA, setResultA] = useState<ArenaSideResult>(EMPTY_RESULT);
  const [resultB, setResultB] = useState<ArenaSideResult>(EMPTY_RESULT);

  const [judgeStatus, setJudgeStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [judgeVerdict, setJudgeVerdict] = useState<ArenaJudgeVerdict | null>(null);
  const [judgeMessage, setJudgeMessage] = useState<string | null>(null);

  const [mobileTab, setMobileTab] = useState<MobileTab>('A');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const abortControllersRef = useRef<AbortController[]>([]);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const judgeAbortRef = useRef<AbortController | null>(null);

  const cancelAllComparisons = useCallback(() => {
    for (const ac of abortControllersRef.current) {
      try {
        ac.abort();
      } catch {
        // ignore abort error
      }
    }
    abortControllersRef.current = [];
    if (judgeAbortRef.current) {
      try {
        judgeAbortRef.current.abort();
      } catch {
        // ignore abort error
      }
      judgeAbortRef.current = null;
    }
  }, []);

  const rollNewBlindPair = useCallback(() => {
    const nextPair = createBlindBattleAssignment(selectableModels);
    setBlindPair(nextPair);
    setIsRevealed(false);
    setVote(null);
    setVoteSaved(false);
    setJudgeStatus('idle');
    setJudgeVerdict(null);
    setJudgeMessage(null);
    setResultA(EMPTY_RESULT);
    setResultB(EMPTY_RESULT);
    return nextPair;
  }, [selectableModels]);

  useEffect(() => {
    if (isOpen) {
      if (initialPrompt.trim()) setPrompt(initialPrompt);
      if (!selectableModels.some((m) => m.id === modelA) && selectableModels[0]) {
        setModelA(selectableModels[0].id);
      }
      if (!selectableModels.some((m) => m.id === modelB) && selectableModels[1]) {
        setModelB(selectableModels[1].id);
      }
    } else {
      cancelAllComparisons();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (isOpen && e.key === 'Escape') {
        cancelAllComparisons();
        onClose();
      }
    };
    if (isOpen) window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      cancelAllComparisons();
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, [isOpen, initialPrompt, selectableModels, modelA, modelB, onClose, cancelAllComparisons]);

  if (!isOpen) return null;

  const isRunning =
    resultA.status === 'loading' || resultB.status === 'loading' || judgeStatus === 'loading';
  const bothFinished =
    (resultA.status === 'done' || resultA.status === 'error') &&
    (resultB.status === 'done' || resultB.status === 'error');
  const bothSucceeded = resultA.status === 'done' && resultB.status === 'done';

  const activeMetaA =
    mode === 'blind' && blindPair
      ? {
          modelId: blindPair.slotA.modelId,
          modelName: blindPair.slotA.modelName,
          providerId: blindPair.slotA.providerId,
          providerName: blindPair.slotA.providerName,
        }
      : (() => {
          const found = selectableModels.find((m) => m.id === modelA);
          const pid: ActiveProviderId = found && isActiveProviderId(found.tier) ? found.tier : 'gemini';
          return {
            modelId: found?.id || modelA,
            modelName: found?.name || modelA,
            providerId: pid,
            providerName: getProviderDisplayName(pid),
          };
        })();

  const activeMetaB =
    mode === 'blind' && blindPair
      ? {
          modelId: blindPair.slotB.modelId,
          modelName: blindPair.slotB.modelName,
          providerId: blindPair.slotB.providerId,
          providerName: blindPair.slotB.providerName,
        }
      : (() => {
          const found = selectableModels.find((m) => m.id === modelB);
          const pid: ActiveProviderId = found && isActiveProviderId(found.tier) ? found.tier : 'groq';
          return {
            modelId: found?.id || modelB,
            modelName: found?.name || modelB,
            providerId: pid,
            providerName: getProviderDisplayName(pid),
          };
        })();

  const hideIdentity = mode === 'blind' && !isRevealed;
  const displayLabelA = hideIdentity ? t('modelArena.tabModelA') : activeMetaA.modelName;
  const displayLabelB = hideIdentity ? t('modelArena.tabModelB') : activeMetaB.modelName;

  const setTemporaryCopied = (key: string) => {
    setCopiedKey(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleCopyText = async (text: string, key: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setTemporaryCopied(key);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSwitchMode = (nextMode: ArenaMode) => {
    if (isRunning || nextMode === mode) return;
    setMode(nextMode);
    setVote(null);
    setVoteSaved(false);
    setJudgeStatus('idle');
    setJudgeVerdict(null);
    setJudgeMessage(null);
    setResultA(EMPTY_RESULT);
    setResultB(EMPTY_RESULT);
    if (nextMode === 'blind') {
      rollNewBlindPair();
    } else {
      setIsRevealed(true);
    }
  };

  const runSingleSide = async (
    slotLabel: 'Model A' | 'Model B',
    targetModelId: string,
    query: string,
    setter: React.Dispatch<React.SetStateAction<ArenaSideResult>>,
    blindMask: boolean,
    sensitiveInfo: Array<{ modelId?: string; modelName?: string; providerId?: string; providerName?: string }>
  ): Promise<ArenaSideResult> => {
    const start = performance.now();
    const controller = new AbortController();
    let timedOut = false;
    abortControllersRef.current.push(controller);
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch {
        // ignore abort error
      }
    }, 60_000);

    setter({ status: 'loading', text: '', metrics: EMPTY_METRICS });

    let firstTokenTime = 0;
    let streamed = false;

    try {
      const res = await authenticatedFetch(apiUrl('/api/chat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: query,
          model: targetModelId,
          stream: true,
          sessionId: sessionId ? `${sessionId}-arena-${slotLabel === 'Model A' ? 'a' : 'b'}` : undefined,
        }),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        const rawErr = data.error || data.message || `HTTP ${res.status}`;
        const elapsed = Math.round(performance.now() - start);
        const failRes: ArenaSideResult = {
          status: 'error',
          text: '',
          metrics: { ...EMPTY_METRICS, totalLatencyMs: elapsed },
          error: blindMask ? sanitizeBlindErrorMessage(rawErr, slotLabel, sensitiveInfo) : rawErr,
        };
        setter(failRes);
        return failRes;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      let accumulatedText = '';
      let modelUsed = targetModelId;
      let providerUsed = '';
      let reportedOutputTokens: number | null = null;

      if (contentType.includes('text/event-stream') && res.body) {
        streamed = true;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(':') || !trimmed.startsWith('data:')) continue;
            const rawData = trimmed.slice(5).trim();
            if (rawData === '[DONE]') continue;
            try {
              const parsed = JSON.parse(rawData) as {
                text?: string;
                modelUsed?: string;
                modelId?: string;
                providerUsed?: string;
                provider?: string;
                usage?: { completionTokens?: number; outputTokens?: number };
              };
              if (parsed.text) {
                if (firstTokenTime === 0) {
                  firstTokenTime = performance.now();
                }
                accumulatedText += parsed.text;
                const partialElapsed = Math.round(performance.now() - start);
                setter({
                  status: 'loading',
                  text: accumulatedText,
                  metrics: computeSideMetrics({
                    text: accumulatedText,
                    totalLatencyMs: partialElapsed,
                    ttftMs: Math.round(firstTokenTime - start),
                    streamed: true,
                  }),
                });
              }
              if (parsed.modelUsed || parsed.modelId) modelUsed = parsed.modelUsed || parsed.modelId || modelUsed;
              if (parsed.providerUsed || parsed.provider) providerUsed = parsed.providerUsed || parsed.provider || providerUsed;
              if (parsed.usage?.completionTokens) reportedOutputTokens = parsed.usage.completionTokens;
              else if (parsed.usage?.outputTokens) reportedOutputTokens = parsed.usage.outputTokens;
            } catch {
              // ignore partial JSON event
            }
          }
        }
      } else {
        const data = (await res.json().catch(() => ({}))) as {
          text?: string;
          reply?: string;
          response?: string;
          modelUsed?: string;
          modelId?: string;
          providerUsed?: string;
          provider?: string;
          usage?: { completionTokens?: number; outputTokens?: number };
        };
        accumulatedText = String(data.text || data.reply || data.response || '').trim();
        modelUsed = data.modelUsed || data.modelId || targetModelId;
        providerUsed = data.providerUsed || data.provider || '';
        reportedOutputTokens = data.usage?.completionTokens ?? data.usage?.outputTokens ?? null;
      }

      const elapsed = Math.round(performance.now() - start);
      const reply = accumulatedText.trim();
      if (!reply) {
        const emptyRes: ArenaSideResult = {
          status: 'error',
          text: '',
          metrics: { ...EMPTY_METRICS, totalLatencyMs: elapsed },
          error: t('modelArena.emptyLabel'),
        };
        setter(emptyRes);
        return emptyRes;
      }

      const ttftMs = streamed && firstTokenTime > 0 ? Math.round(firstTokenTime - start) : null;
      const doneRes: ArenaSideResult = {
        status: 'done',
        text: reply,
        metrics: computeSideMetrics({
          text: reply,
          totalLatencyMs: elapsed,
          ttftMs,
          streamed,
          reportedOutputTokens,
        }),
        modelUsed,
        providerUsed,
      };
      setter(doneRes);
      return doneRes;
    } catch (err: unknown) {
      const errObj = err instanceof Error ? err : null;
      const isAbort = errObj?.name === 'AbortError' || controller.signal.aborted;
      const elapsed = Math.round(performance.now() - start);
      const rawErr = isAbort
        ? timedOut
          ? t('modelArena.timeoutLabel')
          : t('modelArena.cancelledLabel')
        : errObj?.message || t('modelArena.errorTitle');
      const errRes: ArenaSideResult = {
        status: 'error',
        text: '',
        metrics: { ...EMPTY_METRICS, totalLatencyMs: elapsed },
        error: blindMask && !isAbort ? sanitizeBlindErrorMessage(rawErr, slotLabel, sensitiveInfo) : rawErr,
      };
      setter(errRes);
      return errRes;
    } finally {
      window.clearTimeout(timeoutId);
      abortControllersRef.current = abortControllersRef.current.filter((ac) => ac !== controller);
    }
  };

  const runAutonomousJudge = async (
    query: string,
    textA: string,
    textB: string,
    excludeIds: string[]
  ) => {
    const judgeModel = selectDistinctJudgeModel(selectableModels, excludeIds);
    if (!judgeModel) {
      setJudgeStatus('error');
      setJudgeMessage(t('modelArena.judgeNoThirdModel'));
      return;
    }

    const ctrl = new AbortController();
    judgeAbortRef.current = ctrl;
    const timeoutId = window.setTimeout(() => {
      try {
        ctrl.abort();
      } catch {
        // ignore abort error
      }
    }, 30_000);

    setJudgeStatus('loading');
    setJudgeVerdict(null);
    setJudgeMessage(null);

    try {
      const res = await authenticatedFetch(apiUrl('/api/chat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          prompt: buildJudgePrompt(query, textA, textB),
          model: judgeModel.id,
          stream: false,
          temperature: 0.1,
          maxTokens: 512,
        }),
      });
      if (!res.ok) {
        setJudgeStatus('error');
        setJudgeMessage(t('modelArena.judgeFallback'));
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        text?: string;
        reply?: string;
        response?: string;
      };
      const rawReply = String(data.text || data.reply || data.response || '').trim();
      const verdict = parseJudgeVerdictJson(rawReply, judgeModel.id);
      if (!verdict) {
        setJudgeStatus('error');
        setJudgeMessage(t('modelArena.judgeFallback'));
        return;
      }
      setJudgeVerdict(verdict);
      setJudgeStatus('done');
    } catch {
      setJudgeStatus('error');
      setJudgeMessage(t('modelArena.judgeFallback'));
    } finally {
      window.clearTimeout(timeoutId);
      judgeAbortRef.current = null;
    }
  };

  const handleRunBattle = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = prompt.trim();
    if (!cleaned || isRunning) return;
    cancelAllComparisons();

    let pairToUse = blindPair;
    if (mode === 'blind') {
      pairToUse = createBlindBattleAssignment(selectableModels);
      setBlindPair(pairToUse);
      setIsRevealed(false);
    } else {
      setIsRevealed(true);
    }

    setVote(null);
    setVoteSaved(false);
    setJudgeStatus('idle');
    setJudgeVerdict(null);
    setJudgeMessage(null);

    const targetA = mode === 'blind' && pairToUse ? pairToUse.slotA.modelId : modelA;
    const targetB = mode === 'blind' && pairToUse ? pairToUse.slotB.modelId : modelB;
    const sensitive =
      mode === 'blind' && pairToUse
        ? [pairToUse.slotA, pairToUse.slotB]
        : [];

    const [resA, resB] = await Promise.all([
      runSingleSide('Model A', targetA, cleaned, setResultA, mode === 'blind', sensitive),
      runSingleSide('Model B', targetB, cleaned, setResultB, mode === 'blind', sensitive),
    ]);

    if (mode === 'blind' && aiJudgeEnabled && resA.status === 'done' && resB.status === 'done') {
      await runAutonomousJudge(cleaned, resA.text, resB.text, [targetA, targetB]);
    }
  };

  const handleCastVote = (choice: ArenaVoteChoice) => {
    setVote(choice);
    if (mode === 'blind') {
      setIsRevealed(true);
    }

    const winnerPid: ActiveProviderId | undefined =
      choice === 'A'
        ? activeMetaA.providerId
        : choice === 'B'
        ? activeMetaB.providerId
        : undefined;
    const loserPid: ActiveProviderId | undefined =
      choice === 'A'
        ? activeMetaB.providerId
        : choice === 'B'
        ? activeMetaA.providerId
        : undefined;

    appendArenaBattleToStorage({
      id: `battle-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      mode,
      promptPreview: prompt.trim().slice(0, 120),
      winner: choice,
      winnerProviderId: winnerPid,
      loserProviderId: loserPid,
      judgeUsed: judgeStatus === 'done' && Boolean(judgeVerdict),
      judgeWinner: judgeVerdict?.winner,
      overriddenByUser:
        Boolean(judgeVerdict) && choice !== 'both_bad' && judgeVerdict?.winner !== choice,
      sideA: {
        modelId: activeMetaA.modelId,
        modelName: activeMetaA.modelName,
        providerId: activeMetaA.providerId,
        latencyMs: resultA.metrics.totalLatencyMs,
        ttftMs: resultA.metrics.ttftMs,
        tokensPerSec: resultA.metrics.tokensPerSec,
        completionTokens: resultA.metrics.completionTokens,
      },
      sideB: {
        modelId: activeMetaB.modelId,
        modelName: activeMetaB.modelName,
        providerId: activeMetaB.providerId,
        latencyMs: resultB.metrics.totalLatencyMs,
        ttftMs: resultB.metrics.ttftMs,
        tokensPerSec: resultB.metrics.tokensPerSec,
        completionTokens: resultB.metrics.completionTokens,
      },
    });
    setVoteSaved(true);
  };

  const handleCopyWinner = async () => {
    if (vote === 'A' && resultA.text) {
      await handleCopyText(resultA.text, 'winner');
    } else if (vote === 'B' && resultB.text) {
      await handleCopyText(resultB.text, 'winner');
    } else if (judgeVerdict?.winner === 'A' && resultA.text) {
      await handleCopyText(resultA.text, 'winner');
    } else if (judgeVerdict?.winner === 'B' && resultB.text) {
      await handleCopyText(resultB.text, 'winner');
    }
  };

  const handleExportMarkdown = () => {
    const md = formatBattleMarkdown({
      prompt,
      mode,
      revealed: !hideIdentity,
      labelA: displayLabelA,
      labelB: displayLabelB,
      textA: resultA.text,
      textB: resultB.text,
      metricsA: resultA.metrics,
      metricsB: resultB.metrics,
      winner: vote,
      judgeVerdict,
    });
    try {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `model-arena-battle-${Date.now()}.md`;
      a.click();
      URL.revokeObjectURL(url);
      setTemporaryCopied('export');
    } catch {
      void handleCopyText(md, 'export');
    }
  };

  const maxLatency = Math.max(resultA.metrics.totalLatencyMs, resultB.metrics.totalLatencyMs, 1);
  const maxTps = Math.max(resultA.metrics.tokensPerSec || 0, resultB.metrics.tokensPerSec || 0, 1);

  const presetLabel = (id: (typeof ARENA_PROMPT_PRESETS)[number]['id']): string => {
    switch (id) {
      case 'reasoning':
        return t('modelArena.presetReasoning');
      case 'coding':
        return t('modelArena.presetCoding');
      case 'indic':
        return t('modelArena.presetIndic');
      case 'summary':
        return t('modelArena.presetSummary');
    }
  };

  const renderMetricHeader = (res: ArenaSideResult) => (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] font-mono text-slate-400 tabular-nums">
      <span className="inline-flex items-center gap-1 text-cyan-300">
        <Clock className="w-3 h-3 shrink-0" />
        <span>{formatLatencyLabel(res.metrics.totalLatencyMs)}</span>
      </span>
      <span aria-hidden="true" className="text-slate-600">·</span>
      <span>
        {t('modelArena.metricTtft')} <span className="text-amber-300">{formatTtftLabel(res.metrics.ttftMs)}</span>
      </span>
      <span aria-hidden="true" className="text-slate-600">·</span>
      <span>
        {t('modelArena.metricTps')} <span className="text-emerald-300">{formatTpsLabel(res.metrics.tokensPerSec)}</span>
      </span>
      <span aria-hidden="true" className="text-slate-600">·</span>
      <span>
        {res.metrics.completionTokens || '—'} tok
      </span>
    </div>
  );

  const renderSideCard = (
    side: 'A' | 'B',
    selectedId: string,
    onSelect: (id: string) => void,
    result: ArenaSideResult
  ) => {
    const slotTitle = side === 'A' ? t('modelArena.tabModelA') : t('modelArena.tabModelB');
    const activeMeta = side === 'A' ? activeMetaA : activeMetaB;
    const isWinner = vote === side || (!vote && judgeVerdict?.winner === side);
    const copyId = side === 'A' ? 'copyA' : 'copyB';

    return (
      <section
        className={`flex flex-col rounded-xl border bg-[#0C0F16] overflow-hidden min-h-[280px] ${
          isWinner ? 'border-emerald-500/60' : 'border-slate-800'
        }`}
      >
        <div className="p-3 border-b border-slate-800/90 bg-[#11151E] flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300 shrink-0">
                {slotTitle}
              </span>
              {mode === 'blind' && (
                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                  · {isRevealed ? t('modelArena.revealedBadge') : t('modelArena.blindBadge')}
                </span>
              )}
              {isWinner && (
                <span className="text-[10px] font-semibold text-emerald-300 shrink-0">
                  · {t('modelArena.winnerPrefix')}
                </span>
              )}
            </div>
            {(result.status === 'done' || result.status === 'loading') && renderMetricHeader(result)}
          </div>

          {mode === 'manual' ? (
            <select
              value={selectedId}
              disabled={isRunning}
              aria-label={side === 'A' ? t('modelArena.selectModelA') : t('modelArena.selectModelB')}
              onChange={(e) => onSelect(e.target.value)}
              className="w-full rounded-lg bg-[#090B10] border border-slate-700/80 px-2.5 py-1.5 min-h-[38px] text-[15px] sm:text-xs text-slate-100 focus:border-cyan-500 outline-none"
            >
              {selectableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({getProviderDisplayName(m.tier)})
                </option>
              ))}
            </select>
          ) : isRevealed ? (
            <div className="text-xs font-medium text-slate-100 truncate">
              {activeMeta.modelName}
              <span className="ml-2 text-[10px] font-mono text-slate-400">
                {activeMeta.providerName} · {activeMeta.modelId}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <EyeOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="truncate">{t('modelArena.blindReadyLabel')}</span>
            </div>
          )}
        </div>

        <div className="flex-1 p-3.5 overflow-y-auto max-h-[360px] text-xs leading-relaxed whitespace-pre-wrap break-words text-slate-200">
          {result.status === 'idle' && (
            <p className="text-slate-500 text-[11px]">{t('modelArena.compareHint')}</p>
          )}
          {result.status === 'loading' && !result.text && (
            <div className="flex items-center gap-2 text-cyan-300 py-8 justify-center">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{t('modelArena.runningLabel')}</span>
            </div>
          )}
          {result.status === 'loading' && result.text && result.text}
          {result.status === 'error' && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/50 p-3 text-rose-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <div className="min-w-0">
                <div className="font-semibold text-[11px]">
                  {t('modelArena.errorTitle')} ({formatLatencyLabel(result.metrics.totalLatencyMs)})
                </div>
                <div className="text-[11px] opacity-90 break-words">{result.error}</div>
              </div>
            </div>
          )}
          {result.status === 'done' && result.text}
        </div>

        {result.status === 'done' && (
          <div className="px-3 py-2 border-t border-slate-800/90 bg-[#0F131C] flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[10px] font-mono text-slate-500 truncate tabular-nums">
              {hideIdentity
                ? `${result.metrics.wordCount}w · ${result.metrics.charCount}c`
                : `${activeMeta.providerName} · ${result.metrics.wordCount}w · ${result.metrics.charCount}c`}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => handleCopyText(result.text, copyId)}
                className="h-8 px-2.5 rounded-md border border-slate-700 bg-[#141923] hover:bg-slate-800 text-slate-200 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                {copiedKey === copyId ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === copyId ? t('modelArena.copied') : t('modelArena.copy')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onUseAnswer({
                    prompt: prompt.trim(),
                    answer: result.text,
                    modelId: result.modelUsed || activeMeta.modelId,
                    modelName: activeMeta.modelName,
                    provider: result.providerUsed || activeMeta.providerId,
                    latencyMs: result.metrics.totalLatencyMs,
                  });
                  onClose();
                }}
                className="h-8 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{t('modelArena.useAnswer')}</span>
              </button>
            </div>
          </div>
        )}
      </section>
    );
  };

  const renderCompareSummaryPanel = () => {
    const latPctA =
      resultA.metrics.totalLatencyMs > 0
        ? Math.max(6, Math.round((resultA.metrics.totalLatencyMs / maxLatency) * 100))
        : 0;
    const latPctB =
      resultB.metrics.totalLatencyMs > 0
        ? Math.max(6, Math.round((resultB.metrics.totalLatencyMs / maxLatency) * 100))
        : 0;
    const tpsPctA =
      resultA.metrics.tokensPerSec && resultA.metrics.tokensPerSec > 0
        ? Math.max(6, Math.round((resultA.metrics.tokensPerSec / maxTps) * 100))
        : 0;
    const tpsPctB =
      resultB.metrics.tokensPerSec && resultB.metrics.tokensPerSec > 0
        ? Math.max(6, Math.round((resultB.metrics.tokensPerSec / maxTps) * 100))
        : 0;

    return (
      <div className="rounded-xl border border-slate-800 bg-[#0C0F16] p-3.5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <BarChart3 className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>{t('modelArena.speedCompareHeading')}</span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {(vote === 'A' || vote === 'B' || judgeVerdict?.winner === 'A' || judgeVerdict?.winner === 'B') && (
              <button
                type="button"
                onClick={handleCopyWinner}
                className="h-8 px-2.5 rounded-md border border-emerald-500/40 bg-emerald-950/40 hover:bg-emerald-900/50 text-emerald-200 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                {copiedKey === 'winner' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'winner' ? t('modelArena.copied') : t('modelArena.copyWinner')}</span>
              </button>
            )}
            <button
              type="button"
              disabled={!bothFinished}
              onClick={handleExportMarkdown}
              className="h-8 px-2.5 rounded-md border border-slate-700 bg-[#141923] hover:bg-slate-800 disabled:opacity-40 text-slate-200 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('modelArena.exportMarkdown')}</span>
            </button>
          </div>
        </div>

        {/* Proportional CSS Bars */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[11px]">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-slate-400 font-medium">
              <span>{t('modelArena.metricLatency')}</span>
              <span className="font-mono text-[10px]">lower is faster</span>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="w-16 truncate text-slate-300 font-mono text-[10px]">
                  {t('modelArena.tabModelA')}
                </span>
                <div className="flex-1 h-2.5 rounded bg-slate-900 overflow-hidden">
                  <div
                    className="h-full rounded bg-cyan-500 transition-all duration-300"
                    style={{ width: `${latPctA}%` }}
                  />
                </div>
                <span className="w-14 text-right font-mono tabular-nums text-cyan-300 text-[10px]">
                  {formatLatencyLabel(resultA.metrics.totalLatencyMs)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-16 truncate text-slate-300 font-mono text-[10px]">
                  {t('modelArena.tabModelB')}
                </span>
                <div className="flex-1 h-2.5 rounded bg-slate-900 overflow-hidden">
                  <div
                    className="h-full rounded bg-violet-500 transition-all duration-300"
                    style={{ width: `${latPctB}%` }}
                  />
                </div>
                <span className="w-14 text-right font-mono tabular-nums text-violet-300 text-[10px]">
                  {formatLatencyLabel(resultB.metrics.totalLatencyMs)}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-slate-400 font-medium">
              <span>{t('modelArena.metricTps')}</span>
              <span className="font-mono text-[10px]">higher is faster</span>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="w-16 truncate text-slate-300 font-mono text-[10px]">
                  {t('modelArena.tabModelA')}
                </span>
                <div className="flex-1 h-2.5 rounded bg-slate-900 overflow-hidden">
                  <div
                    className="h-full rounded bg-emerald-500 transition-all duration-300"
                    style={{ width: `${tpsPctA}%` }}
                  />
                </div>
                <span className="w-14 text-right font-mono tabular-nums text-emerald-300 text-[10px]">
                  {formatTpsLabel(resultA.metrics.tokensPerSec)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-16 truncate text-slate-300 font-mono text-[10px]">
                  {t('modelArena.tabModelB')}
                </span>
                <div className="flex-1 h-2.5 rounded bg-slate-900 overflow-hidden">
                  <div
                    className="h-full rounded bg-amber-500 transition-all duration-300"
                    style={{ width: `${tpsPctB}%` }}
                  />
                </div>
                <span className="w-14 text-right font-mono tabular-nums text-amber-300 text-[10px]">
                  {formatTpsLabel(resultB.metrics.tokensPerSec)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Response Summary Metrics Table */}
        <div className="overflow-x-auto border border-slate-800/90 rounded-lg">
          <table className="w-full text-left text-[11px] font-mono tabular-nums">
            <thead className="bg-[#11151E] text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2 px-3 font-sans font-medium">{t('modelArena.summaryCompareHeading')}</th>
                <th className="py-2 px-3 text-right text-cyan-300">{t('modelArena.tabModelA')}</th>
                <th className="py-2 px-3 text-right text-violet-300">{t('modelArena.tabModelB')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-slate-200">
              <tr>
                <td className="py-1.5 px-3 font-sans text-slate-400">{t('modelArena.metricTtft')}</td>
                <td className="py-1.5 px-3 text-right">{formatTtftLabel(resultA.metrics.ttftMs)}</td>
                <td className="py-1.5 px-3 text-right">{formatTtftLabel(resultB.metrics.ttftMs)}</td>
              </tr>
              <tr>
                <td className="py-1.5 px-3 font-sans text-slate-400">{t('modelArena.metricTokens')}</td>
                <td className="py-1.5 px-3 text-right">{resultA.metrics.completionTokens || '—'}</td>
                <td className="py-1.5 px-3 text-right">{resultB.metrics.completionTokens || '—'}</td>
              </tr>
              <tr>
                <td className="py-1.5 px-3 font-sans text-slate-400">{t('modelArena.metricWords')}</td>
                <td className="py-1.5 px-3 text-right">{resultA.metrics.wordCount}</td>
                <td className="py-1.5 px-3 text-right">{resultB.metrics.wordCount}</td>
              </tr>
              <tr>
                <td className="py-1.5 px-3 font-sans text-slate-400">{t('modelArena.metricChars')}</td>
                <td className="py-1.5 px-3 text-right">{resultA.metrics.charCount}</td>
                <td className="py-1.5 px-3 text-right">{resultB.metrics.charCount}</td>
              </tr>
              <tr>
                <td className="py-1.5 px-3 font-sans text-slate-400">{t('modelArena.metricCodeBlocks')}</td>
                <td className="py-1.5 px-3 text-right">{resultA.metrics.codeBlockCount}</td>
                <td className="py-1.5 px-3 text-right">{resultB.metrics.codeBlockCount}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const judgeCriteriaRows = judgeVerdict
    ? [
        { label: t('modelArena.judgeCriterionAccuracy'), pair: judgeVerdict.scores.accuracy },
        { label: t('modelArena.judgeCriterionClarity'), pair: judgeVerdict.scores.clarity },
        { label: t('modelArena.judgeCriterionCompleteness'), pair: judgeVerdict.scores.completeness },
        { label: t('modelArena.judgeCriterionFormatting'), pair: judgeVerdict.scores.formatting },
        { label: t('modelArena.judgeCriterionConciseness'), pair: judgeVerdict.scores.conciseness },
      ]
    : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('modelArena.title')}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 safe-top safe-bottom bg-black/80 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          cancelAllComparisons();
          onClose();
        }
      }}
    >
      <div className="w-full max-w-6xl max-h-[94dvh] rounded-2xl border border-slate-800 bg-[#090B10] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <header className="px-4 py-3 border-b border-slate-800 bg-[#0D1017] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Swords className="w-4 h-4 text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">{t('modelArena.title')}</h2>
              <p className="text-[11px] text-slate-400 truncate hidden sm:block">
                {t('modelArena.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Mode Switcher */}
            <div className="flex items-center bg-[#090B10] border border-slate-800 rounded-lg p-0.5">
              <button
                type="button"
                disabled={isRunning}
                onClick={() => handleSwitchMode('manual')}
                className={`h-8 px-2.5 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  mode === 'manual' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('modelArena.modeManual')}
              </button>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => handleSwitchMode('blind')}
                className={`h-8 px-2.5 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  mode === 'blind' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('modelArena.modeBlind')}
              </button>
            </div>

            {mode === 'blind' && (
              <>
                <label
                  title={t('modelArena.aiJudgeHint')}
                  className="h-8 px-2.5 rounded-lg border border-slate-700/80 bg-[#121621] flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer select-none whitespace-nowrap"
                >
                  <input
                    type="checkbox"
                    checked={aiJudgeEnabled}
                    disabled={isRunning}
                    onChange={(e) => setAiJudgeEnabled(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-600 bg-slate-900 text-violet-500"
                  />
                  <Scale className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                  <span>{t('modelArena.aiJudgeToggle')}</span>
                </label>

                <button
                  type="button"
                  disabled={isRunning}
                  onClick={rollNewBlindPair}
                  className="h-8 px-2.5 rounded-lg border border-slate-700/80 bg-[#121621] hover:bg-slate-800 disabled:opacity-50 text-slate-200 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t('modelArena.shufflePair')}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                cancelAllComparisons();
                onClose();
              }}
              aria-label={t('modelArena.closeAria')}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Prompt Bar & Presets */}
        <form onSubmit={handleRunBattle} className="p-3 border-b border-slate-800 bg-[#0C0F16] space-y-2 shrink-0">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={t('modelArena.promptPlaceholder')}
              className="flex-1 min-w-0 rounded-lg bg-[#11151E] border border-slate-700/80 px-3 py-2 text-[15px] sm:text-xs text-white placeholder-slate-500 focus:border-cyan-500 outline-none"
            />
            {isRunning ? (
              <button
                type="button"
                onClick={cancelAllComparisons}
                className="h-10 sm:h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>{t('modelArena.stop')}</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!prompt.trim()}
                className="h-10 sm:h-9 px-4 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-semibold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{mode === 'blind' ? t('modelArena.runBlind') : t('modelArena.runCompare')}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            {ARENA_PROMPT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={isRunning}
                onClick={() => setPrompt(preset.prompt)}
                className="h-7 px-2.5 rounded-md border border-slate-800 bg-[#11151E] hover:border-cyan-500/50 text-[11px] text-slate-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {presetLabel(preset.id)}
              </button>
            ))}
          </div>
        </form>

        {/* Mobile Segmented Tabs (< md) */}
        <nav
          aria-label="Arena views"
          className="md:hidden grid grid-cols-3 border-b border-slate-800 bg-[#0D1017] shrink-0"
        >
          {(
            [
              { id: 'A', label: t('modelArena.tabModelA') },
              { id: 'B', label: t('modelArena.tabModelB') },
              { id: 'compare', label: t('modelArena.tabCompare') },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`min-h-[44px] text-xs font-semibold border-b-2 cursor-pointer transition-colors ${
                mobileTab === tab.id
                  ? 'border-cyan-400 text-white bg-[#131722]'
                  : 'border-transparent text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {/* Main Scrollable Stage */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3.5">
          {/* Desktop 2-column split */}
          <div className="hidden md:grid md:grid-cols-2 gap-3.5">
            {renderSideCard('A', modelA, setModelA, resultA)}
            {renderSideCard('B', modelB, setModelB, resultB)}
          </div>

          {/* Mobile single active tab */}
          <div className="md:hidden space-y-3">
            {mobileTab === 'A' && renderSideCard('A', modelA, setModelA, resultA)}
            {mobileTab === 'B' && renderSideCard('B', modelB, setModelB, resultB)}
            {mobileTab === 'compare' && renderCompareSummaryPanel()}
          </div>

          {/* Autonomous AI Judge Verdict */}
          {judgeStatus === 'loading' && (
            <div className="rounded-xl border border-violet-500/35 bg-violet-950/25 p-3 flex items-center gap-2 text-xs text-violet-200">
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-violet-400" />
              <span>{t('modelArena.judgeRunning')}</span>
            </div>
          )}

          {judgeStatus === 'error' && judgeMessage && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-3 flex items-center gap-2 text-xs text-amber-200">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
              <span>{judgeMessage}</span>
            </div>
          )}

          {judgeStatus === 'done' && judgeVerdict && (
            <div className="rounded-xl border border-violet-500/40 bg-[#10121E] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Scale className="w-4 h-4 text-violet-300 shrink-0" />
                  <span className="text-xs font-semibold text-white">{t('modelArena.judgeHeading')}</span>
                  <span className="text-[11px] font-mono text-violet-300 tabular-nums">
                    · {judgeVerdict.winner === 'tie'
                      ? t('modelArena.judgeWinnerTie')
                      : judgeVerdict.winner === 'A'
                      ? t('modelArena.judgeWinnerA')
                      : t('modelArena.judgeWinnerB')}
                    {' '}({judgeVerdict.totalA}/50 vs {judgeVerdict.totalB}/50)
                  </span>
                </div>
                {hideIdentity && (
                  <button
                    type="button"
                    onClick={() => setIsRevealed(true)}
                    className="h-8 px-2.5 rounded-md border border-violet-400/50 bg-violet-600/20 hover:bg-violet-600/35 text-violet-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{t('modelArena.revealModels')}</span>
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">{judgeVerdict.reasoning}</p>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-[10px] font-mono tabular-nums">
                {judgeCriteriaRows.map((row) => (
                  <div key={row.label} className="p-2 rounded-lg bg-[#090B10] border border-slate-800 space-y-1">
                    <div className="text-slate-400 font-sans truncate">{row.label}</div>
                    <div className="flex items-center justify-between">
                      <span className="text-cyan-300">A: {row.pair.A}</span>
                      <span className="text-violet-300">B: {row.pair.B}</span>
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[10px] text-slate-400">{t('modelArena.judgeOverrideHint')}</p>
            </div>
          )}

          {/* Voting Bar (4 options + Reveal Models) */}
          {(bothSucceeded || (bothFinished && mode === 'blind')) && (
            <div className="rounded-xl border border-slate-800 bg-[#0D1017] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  {vote
                    ? `${t('modelArena.winnerPrefix')}: ${
                        vote === 'A'
                          ? displayLabelA
                          : vote === 'B'
                          ? displayLabelB
                          : vote === 'tie'
                          ? t('modelArena.voteTie')
                          : t('modelArena.voteBothBad')
                      }`
                    : t('modelArena.voteHeading')}
                </span>
                <div className="flex items-center gap-2">
                  {voteSaved && (
                    <span className="text-[10px] font-medium text-emerald-400">
                      {t('modelArena.voteSaved')}
                    </span>
                  )}
                  {hideIdentity && (
                    <button
                      type="button"
                      onClick={() => setIsRevealed(true)}
                      className="h-7 px-2.5 rounded-md border border-slate-700 bg-[#141923] hover:bg-slate-800 text-slate-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{t('modelArena.revealModels')}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => handleCastVote('A')}
                  className={`min-h-[40px] px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    vote === 'A'
                      ? 'bg-cyan-600 border-cyan-400 text-white'
                      : 'bg-[#121621] border-slate-700 hover:border-cyan-500/60 text-slate-200'
                  }`}
                >
                  <ThumbsUp className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('modelArena.voteA')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCastVote('B')}
                  className={`min-h-[40px] px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    vote === 'B'
                      ? 'bg-violet-600 border-violet-400 text-white'
                      : 'bg-[#121621] border-slate-700 hover:border-violet-500/60 text-slate-200'
                  }`}
                >
                  <ThumbsUp className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('modelArena.voteB')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCastVote('tie')}
                  className={`min-h-[40px] px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    vote === 'tie'
                      ? 'bg-amber-600 border-amber-400 text-white'
                      : 'bg-[#121621] border-slate-700 hover:border-amber-500/60 text-slate-200'
                  }`}
                >
                  <Minus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('modelArena.voteTie')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCastVote('both_bad')}
                  className={`min-h-[40px] px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    vote === 'both_bad'
                      ? 'bg-rose-600 border-rose-400 text-white'
                      : 'bg-[#121621] border-slate-700 hover:border-rose-500/60 text-slate-200'
                  }`}
                >
                  <ThumbsDown className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('modelArena.voteBothBad')}</span>
                </button>
              </div>
            </div>
          )}

          {/* Desktop Comparison Summary Bar */}
          <div className="hidden md:block">
            {renderCompareSummaryPanel()}
          </div>
        </div>

        <footer className="px-4 py-2.5 border-t border-slate-800 bg-[#0D1017] flex items-center justify-between gap-2 text-[11px] text-slate-400 shrink-0">
          <span className="truncate">{t('modelArena.footerNote')}</span>
          <button
            type="button"
            onClick={() => {
              cancelAllComparisons();
              onClose();
            }}
            className="text-slate-300 hover:text-white cursor-pointer shrink-0 font-medium"
          >
            {t('common.close')}
          </button>
        </footer>
      </div>
    </div>
  );
};
