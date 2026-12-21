/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Side-by-Side Model Arena (v20)
 * Compare 2 free-tier providers/models in parallel with live latency (ms),
 * approximate token count, and 1-tap "Use This Answer" insertion into the chat thread.
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, Swords, Play, CheckCircle2, Clock, Sparkles, AlertCircle, Loader2, Square } from 'lucide-react';
import { AVAILABLE_MODELS } from '../lib/models';
import { authenticatedFetch } from '../lib/firebase';
import { apiUrl } from '../lib/apiBase';

interface ArenaSideResult {
  status: 'idle' | 'loading' | 'done' | 'error';
  text: string;
  latencyMs: number;
  approxTokens: number;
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

const EMPTY_RESULT: ArenaSideResult = {
  status: 'idle',
  text: '',
  latencyMs: 0,
  approxTokens: 0,
};

export const ModelArenaModal: React.FC<ModelArenaModalProps> = ({
  isOpen,
  onClose,
  initialPrompt = '',
  sessionId,
  onUseAnswer,
}) => {
  const selectableModels = useMemo(
    () =>
      AVAILABLE_MODELS.filter(
        (m) => m.id !== 'auto' && !m.backgroundOnly && m.userSelectableInChat !== false
      ),
    []
  );

  const [prompt, setPrompt] = useState(initialPrompt);
  const [modelA, setModelA] = useState('gemini-helium');
  const [modelB, setModelB] = useState('openai/gpt-oss-120b');
  const [resultA, setResultA] = useState<ArenaSideResult>(EMPTY_RESULT);
  const [resultB, setResultB] = useState<ArenaSideResult>(EMPTY_RESULT);
  const abortControllersRef = useRef<AbortController[]>([]);

  const cancelAllComparisons = () => {
    for (const ac of abortControllersRef.current) {
      try {
        ac.abort();
      } catch {}
    }
    abortControllersRef.current = [];
  };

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
    };
  }, [isOpen, initialPrompt, selectableModels, modelA, modelB, onClose]);

  if (!isOpen) return null;

  const isRunning = resultA.status === 'loading' || resultB.status === 'loading';

  const runSingleSide = async (
    targetModelId: string,
    query: string,
    setter: React.Dispatch<React.SetStateAction<ArenaSideResult>>
  ) => {
    const start = performance.now();
    const controller = new AbortController();
    let timedOut = false;
    abortControllersRef.current.push(controller);
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch {}
    }, 45_000);
    setter({ status: 'loading', text: '', latencyMs: 0, approxTokens: 0 });
    try {
      const res = await authenticatedFetch(apiUrl('/api/chat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: query,
          model: targetModelId,
          stream: false,
          sessionId: sessionId ? `${sessionId}-arena-${targetModelId}` : undefined,
        }),
      });
      const elapsed = Math.round(performance.now() - start);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setter({
          status: 'error',
          text: '',
          latencyMs: elapsed,
          approxTokens: 0,
          error: data?.error || data?.message || `Provider returned HTTP ${res.status}`,
        });
        return;
      }
      const reply = String(data?.text || data?.reply || data?.response || '').trim();
      if (!reply) {
        setter({
          status: 'error',
          text: '',
          latencyMs: elapsed,
          approxTokens: 0,
          error: 'Empty response returned by provider.',
        });
        return;
      }
      setter({
        status: 'done',
        text: reply,
        latencyMs: elapsed,
        approxTokens: Math.ceil(reply.length / 4),
        modelUsed: data?.modelUsed || data?.modelId || targetModelId,
        providerUsed: data?.providerUsed || data?.provider || '',
      });
    } catch (err: any) {
      const isAbort = err?.name === 'AbortError' || controller.signal.aborted;
      setter({
        status: 'error',
        text: '',
        latencyMs: Math.round(performance.now() - start),
        approxTokens: 0,
        error: isAbort
          ? timedOut
            ? 'Request timed out after 45s. Try a faster model or shorter prompt.'
            : 'Comparison cancelled by user.'
          : err?.message || 'Network error',
      });
    } finally {
      window.clearTimeout(timeoutId);
      abortControllersRef.current = abortControllersRef.current.filter((ac) => ac !== controller);
    }
  };

  const handleCompare = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = prompt.trim();
    if (!cleaned || isRunning) return;
    cancelAllComparisons();
    await Promise.allSettled([
      runSingleSide(modelA, cleaned, setResultA),
      runSingleSide(modelB, cleaned, setResultB),
    ]);
  };

  const renderSideCard = (
    label: string,
    selectedId: string,
    onSelect: (id: string) => void,
    result: ArenaSideResult
  ) => {
    const modelMeta = selectableModels.find((m) => m.id === selectedId);
    return (
      <div className="flex flex-col rounded-2xl border border-[#262935] bg-[#0c0e14] overflow-hidden min-h-[260px]">
        <div className="p-3 border-b border-[#222634] bg-[#12151f] flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
              {label}
            </span>
            {result.status === 'done' && (
              <div className="flex items-center gap-2 text-[10px] font-mono text-slate-300">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-950/70 border border-emerald-500/30 text-emerald-300">
                  <Clock className="w-2.5 h-2.5" />
                  {result.latencyMs}ms
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[#181c28] border border-[#2a3042]">
                  ~{result.approxTokens} tok · {result.text.length} ch
                </span>
              </div>
            )}
          </div>
          <select
            value={selectedId}
            disabled={isRunning}
            onChange={(e) => onSelect(e.target.value)}
            className="w-full rounded-xl bg-[#08090C] border border-[#2b3040] px-2.5 py-1.5 min-h-[38px] text-[16px] sm:text-xs text-slate-100 focus:border-cyan-500 outline-none"
          >
            {selectableModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.tier.toUpperCase()})
              </option>
            ))}
          </select>
        </div>

        <div className="flex-1 p-3 overflow-y-auto max-h-[340px] custom-scrollbar text-xs leading-relaxed whitespace-pre-wrap text-slate-200">
          {result.status === 'idle' && (
            <p className="text-slate-500 text-[11px]">
              प्रॉम्प्ट लिखें और &ldquo;Compare Both&rdquo; दबाएं — दोनों मॉडल समानांतर (parallel) उत्तर देंगे।
            </p>
          )}
          {result.status === 'loading' && (
            <div className="flex items-center gap-2 text-cyan-300 py-6 justify-center">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Running {modelMeta?.name || selectedId}...</span>
            </div>
          )}
          {result.status === 'error' && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/60 p-3 text-rose-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <div>
                <div className="font-semibold">Error ({result.latencyMs}ms)</div>
                <div className="text-[11px] opacity-90">{result.error}</div>
              </div>
            </div>
          )}
          {result.status === 'done' && result.text}
        </div>

        {result.status === 'done' && (
          <div className="p-2.5 border-t border-[#222634] bg-[#10131b] flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-400 truncate font-mono">
              {result.providerUsed || modelMeta?.tier} · {result.modelUsed || selectedId}
            </span>
            <button
              type="button"
              onClick={() => {
                onUseAnswer({
                  prompt: prompt.trim(),
                  answer: result.text,
                  modelId: result.modelUsed || selectedId,
                  modelName: modelMeta?.name || selectedId,
                  provider: result.providerUsed || modelMeta?.tier || 'arena',
                  latencyMs: result.latencyMs,
                });
                onClose();
              }}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Use This Answer</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Model Arena comparison"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 safe-top safe-bottom bg-black/80 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          cancelAllComparisons();
          onClose();
        }
      }}
    >
      <div className="w-full max-w-5xl max-h-[92dvh] rounded-3xl border border-[#262935] bg-[#101218] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#222634] bg-[#151822] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-cyan-950/80 border border-cyan-500/40 text-cyan-300 shrink-0">
              <Swords className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="truncate">Model Arena — Side-by-Side Compare</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-violet-950 text-violet-300 border border-violet-500/30 whitespace-nowrap shrink-0">
                  Parallel Free Providers
                </span>
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                दो मॉडलों के उत्तर, लेटेंसी (ms) और टोकन लंबाई की सीधी तुलना करें
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close model arena"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleCompare} className="p-3 sm:p-4 border-b border-[#222634] bg-[#0c0e14] flex flex-col sm:flex-row gap-2.5 shrink-0">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Compare karne ke liye apna prompt likhein..."
            className="flex-1 min-w-0 rounded-xl bg-[#151822] border border-[#2b3040] px-3.5 py-2.5 text-[16px] sm:text-xs text-white placeholder-slate-500 focus:border-cyan-500 outline-none"
          />
          {isRunning ? (
            <button
              type="button"
              onClick={cancelAllComparisons}
              className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!prompt.trim()}
              className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Compare Both</span>
            </button>
          )}
        </form>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 md:grid-cols-2 gap-3.5 custom-scrollbar">
          {renderSideCard('Model A', modelA, setModelA, resultA)}
          {renderSideCard('Model B', modelB, setModelB, resultB)}
        </div>

        <div className="px-5 py-2.5 border-t border-[#222634] bg-[#12151e] flex items-center justify-between text-[11px] text-slate-400">
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>Zero extra paid APIs — uses your existing free provider keys/quotas.</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
