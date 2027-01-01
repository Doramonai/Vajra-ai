/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Model Benchmark Comparison Dashboard
 * Comprehensive, production-grade latency (TTFT & total ms), token generation speed
 * (tokens/sec, characters/sec), and reliability comparison matrix across all 6 AI providers:
 * Groq Cloud, NVIDIA NIM, Google Gemini, Cloudflare Workers AI, OpenRouter, and Sarvam AI.
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  Gauge,
  Zap,
  Clock,
  Cpu,
  Play,
  Square,
  RotateCw,
  Download,
  Copy,
  Check,
  CheckCircle2,
  AlertCircle,
  BarChart3,
  Search,
  FileText,
  ShieldCheck,
  Sparkles,
  ExternalLink,
  ChevronRight,
  Sliders,
  Share2,
  Swords,
  Trash2,
} from 'lucide-react';
import { AVAILABLE_MODELS } from '../lib/models';
import { authenticatedFetch } from '../lib/firebase';
import { apiUrl } from '../lib/apiBase';
import { AppScreen, ThemeAccent, ProviderBenchmarkMetric } from '../types';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/types';
import {
  ARENA_BATTLES_UPDATED_EVENT,
  ArenaBattleRecord,
  BENCHMARK_STORAGE_KEY,
  computeArenaWinRates,
  parseBenchmarkStoragePayload,
  resetArenaBattlesInStorage,
  serializeBenchmarkStoragePayload,
} from '../lib/modelArena';

interface ProviderConfig {
  id: 'groq' | 'nvidia' | 'gemini' | 'cloudflare' | 'openrouter' | 'sarvam';
  name: string;
  taglineKey: TranslationKey;
  accentColor: string;
  badgeBg: string;
  defaultModelId: string;
  speedTierDesc: string;
}

const PROVIDERS: ProviderConfig[] = [
  {
    id: 'groq',
    name: 'Groq Cloud',
    taglineKey: 'bench.providerGroqTagline',
    accentColor: '#f59e0b',
    badgeBg: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
    defaultModelId: 'openai/gpt-oss-120b',
    speedTierDesc: '200 - 500 t/s',
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    taglineKey: 'bench.providerNvidiaTagline',
    accentColor: '#10b981',
    badgeBg: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
    defaultModelId: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    speedTierDesc: '50 - 120 t/s',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    taglineKey: 'bench.providerGeminiTagline',
    accentColor: '#38bdf8',
    badgeBg: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
    defaultModelId: 'gemini-helium',
    speedTierDesc: '60 - 140 t/s',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare Workers AI',
    taglineKey: 'bench.providerCloudflareTagline',
    accentColor: '#f97316',
    badgeBg: 'bg-orange-500/10 text-orange-300 border-orange-500/30',
    defaultModelId: '@cf/google/gemma-4-26b-a4b-it',
    speedTierDesc: '30 - 70 t/s',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter Free',
    taglineKey: 'bench.providerOpenrouterTagline',
    accentColor: '#a855f7',
    badgeBg: 'bg-purple-500/10 text-purple-300 border-purple-500/30',
    defaultModelId: 'openrouter/free',
    speedTierDesc: '30 - 80 t/s',
  },
  {
    id: 'sarvam',
    name: 'Sarvam AI Indic',
    taglineKey: 'bench.providerSarvamTagline',
    accentColor: '#14b8a6',
    badgeBg: 'bg-teal-500/10 text-teal-300 border-teal-500/30',
    defaultModelId: 'sarvam-105b',
    speedTierDesc: '40 - 90 t/s',
  },
];

interface BenchmarkPreset {
  id: string;
  nameKey: TranslationKey;
  descriptionKey: TranslationKey;
  prompt: string;
  promptKey?: TranslationKey;
}

const PRESET_QUERIES: BenchmarkPreset[] = [
  {
    id: 'reasoning',
    nameKey: 'bench.presetReasoningName',
    descriptionKey: 'bench.presetReasoningDesc',
    prompt:
      'A farmer has 17 sheep, and all but 9 die. How many sheep are left alive? State the answer clearly in the first sentence and provide a concise 2-sentence explanation.',
  },
  {
    id: 'coding',
    nameKey: 'bench.presetCodingName',
    descriptionKey: 'bench.presetCodingDesc',
    prompt:
      'Write an optimized Python 3 function to compute the nth Fibonacci number using matrix exponentiation in O(log n) time. Include type annotations, brief docstring, and return only the code with explanation.',
  },
  {
    id: 'knowledge',
    nameKey: 'bench.presetKnowledgeName',
    descriptionKey: 'bench.presetKnowledgeDesc',
    prompt:
      'Explain the key differences between L1, L2, and L3 CPU cache in terms of typical latency, capacity, and architectural placement. Format as 3 crisp bullet points.',
  },
  {
    id: 'indic',
    nameKey: 'bench.presetIndicName',
    descriptionKey: 'bench.presetIndicDesc',
    prompt: '',
    promptKey: 'bench.presetIndicPrompt',
  },
  {
    id: 'fast_summary',
    nameKey: 'bench.presetSummaryName',
    descriptionKey: 'bench.presetSummaryDesc',
    prompt:
      'Explain quantum computing superposition and entanglement to a 12-year-old student using a coin-flip analogy. Keep the response strictly under 70 words.',
  },
];

interface ServerTelemetrySummary {
  ok: boolean;
  timestamp: string;
  providerMetrics: Array<{
    id: string;
    name: string;
    defaultModel: string;
    speedTier: string;
    configured: boolean;
    circuitState: 'CLOSED' | 'HALF_OPEN' | 'OPEN';
    rollingLatencyMs: number;
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    lastSuccessAt: string | null;
    lastSuccessModel: string | null;
    candidateModels: Array<{ id: string; name: string; category: string; desc: string }>;
  }>;
  activeRouterFallbackOrder: string[];
}

interface ModelBenchmarkDashboardProps {
  onNavigate: (screen: AppScreen) => void;
  themeAccent?: ThemeAccent;
  language?: 'hi' | 'en';
  onSendToChat?: (text: string) => void;
}

const STORAGE_KEY = BENCHMARK_STORAGE_KEY;

export const ModelBenchmarkDashboard: React.FC<ModelBenchmarkDashboardProps> = ({
  onNavigate,
  onSendToChat,
}) => {
  const { t } = useI18n();
  const brandName = t('brand.defaultAppName');
  // State
  const [selectedPresetId, setSelectedPresetId] = useState<string>('reasoning');
  const [customPrompt, setCustomPrompt] = useState<string>(PRESET_QUERIES[0].prompt);
  const [executionMode, setExecutionMode] = useState<'parallel' | 'sequential'>('parallel');
  const [useStreaming, setUseStreaming] = useState<boolean>(true);
  const [selectedModels, setSelectedModels] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const p of PROVIDERS) {
      map[p.id] = p.defaultModelId;
    }
    return map;
  });
  const [enabledProviders, setEnabledProviders] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const p of PROVIDERS) {
      map[p.id] = true;
    }
    return map;
  });

  const initialFallbackMetrics = useMemo(() => {
    const initial: Record<string, ProviderBenchmarkMetric> = {};
    for (const p of PROVIDERS) {
      initial[p.id] = {
        providerId: p.id,
        providerName: p.name,
        modelId: p.defaultModelId,
        modelName: p.defaultModelId,
        status: 'idle',
        ttftMs: 0,
        totalLatencyMs: 0,
        promptTokens: 0,
        completionTokens: 0,
        tokensPerSec: 0,
        charsPerSec: 0,
      };
    }
    return initial;
  }, []);

  const [metrics, setMetrics] = useState<Record<string, ProviderBenchmarkMetric>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return parseBenchmarkStoragePayload(saved, initialFallbackMetrics).metrics;
    } catch {
      return initialFallbackMetrics;
    }
  });

  const [arenaBattles, setArenaBattles] = useState<ArenaBattleRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return parseBenchmarkStoragePayload(saved).arenaBattles;
    } catch {
      return [];
    }
  });
  const [confirmResetBattles, setConfirmResetBattles] = useState(false);

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [activeRunningProvider, setActiveRunningProvider] = useState<string | null>(null);
  const [serverSummary, setServerSummary] = useState<ServerTelemetrySummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState<boolean>(false);
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [sortBy, setSortBy] = useState<'speed' | 'ttft' | 'latency' | 'provider'>('speed');
  const [selectedInspection, setSelectedInspection] = useState<ProviderBenchmarkMetric | null>(null);
  const [copiedState, setCopiedState] = useState<string | null>(null);

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  // Save metrics + arena battles using backward-compatible v2 envelope
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, serializeBenchmarkStoragePayload(metrics, arenaBattles));
    } catch {}
  }, [metrics, arenaBattles]);

  // Sync arena battles updated from ModelArenaModal
  useEffect(() => {
    const syncBattles = () => {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        setArenaBattles(parseBenchmarkStoragePayload(saved).arenaBattles);
      } catch {}
    };
    window.addEventListener(ARENA_BATTLES_UPDATED_EVENT, syncBattles);
    window.addEventListener('storage', syncBattles);
    return () => {
      window.removeEventListener(ARENA_BATTLES_UPDATED_EVENT, syncBattles);
      window.removeEventListener('storage', syncBattles);
    };
  }, []);

  const arenaWinRates = useMemo(() => computeArenaWinRates(arenaBattles), [arenaBattles]);

  const handleResetBattles = () => {
    if (!confirmResetBattles) {
      setConfirmResetBattles(true);
      window.setTimeout(() => setConfirmResetBattles(false), 3000);
      return;
    }
    resetArenaBattlesInStorage();
    setArenaBattles([]);
    setConfirmResetBattles(false);
  };

  // Fetch server telemetry summary
  const fetchServerSummary = useCallback(async () => {
    setSummaryLoading(true);
    try {
      const res = await authenticatedFetch(apiUrl('/api/benchmark/summary'));
      if (res.ok) {
        const data: ServerTelemetrySummary = await res.json();
        setServerSummary(data);

        // Update circuit states in metrics if available
        if (data.providerMetrics) {
          setMetrics((prev) => {
            const next = { ...prev };
            for (const pm of data.providerMetrics) {
              if (next[pm.id]) {
                next[pm.id] = {
                  ...next[pm.id],
                  circuitState: pm.circuitState,
                };
              }
            }
            return next;
          });
        }
      }
    } catch {
      // Graceful fallback
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchServerSummary();
  }, [fetchServerSummary]);

  // Handle Preset Selection
  const handleSelectPreset = (preset: BenchmarkPreset) => {
    setSelectedPresetId(preset.id);
    setCustomPrompt(preset.promptKey ? t(preset.promptKey) : preset.prompt);
  };

  // Model Selection
  const handleModelChange = (providerId: string, modelId: string) => {
    setSelectedModels((prev) => ({ ...prev, [providerId]: modelId }));
    setMetrics((prev) => {
      if (!prev[providerId]) return prev;
      return {
        ...prev,
        [providerId]: {
          ...prev[providerId],
          modelId,
          modelName: modelId,
        },
      };
    });
  };

  // Toggle Provider
  const toggleProvider = (providerId: string) => {
    setEnabledProviders((prev) => ({ ...prev, [providerId]: !prev[providerId] }));
  };

  // Cancel all runs
  const cancelAllRuns = useCallback(() => {
    abortControllersRef.current.forEach((controller) => {
      try {
        controller.abort();
      } catch {}
    });
    abortControllersRef.current.clear();
    setIsRunning(false);
    setActiveRunningProvider(null);
  }, []);

  // Run Benchmark Probe for a Single Provider
  const runProviderProbe = async (
    provider: ProviderConfig,
    promptText: string
  ): Promise<ProviderBenchmarkMetric> => {
    const modelId = selectedModels[provider.id] || provider.defaultModelId;
    const controller = new AbortController();
    abortControllersRef.current.set(provider.id, controller);

    const initialMetric: ProviderBenchmarkMetric = {
      providerId: provider.id,
      providerName: provider.name,
      modelId,
      modelName: modelId,
      status: 'running',
      ttftMs: 0,
      totalLatencyMs: 0,
      promptTokens: Math.ceil(promptText.trim().split(/\s+/).filter(Boolean).length * 1.33),
      completionTokens: 0,
      tokensPerSec: 0,
      charsPerSec: 0,
      timestamp: Date.now(),
    };

    setMetrics((prev) => ({
      ...prev,
      [provider.id]: initialMetric,
    }));

    const startTime = performance.now();
    let firstTokenTime = 0;
    let accumulatedText = '';

    try {
      const response = await authenticatedFetch(apiUrl('/api/chat'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: promptText,
          model: modelId,
          stream: useStreaming,
          temperature: 0.1,
          maxTokens: 512,
        }),
      });

      if (!response.ok) {
        const errorJson = await response.json().catch(() => ({}));
        const errMessage =
          errorJson.error || errorJson.message || `HTTP ${response.status} ${response.statusText}`;
        const totalMs = Math.round(performance.now() - startTime);

        const errorMetric: ProviderBenchmarkMetric = {
          ...initialMetric,
          status: 'error',
          totalLatencyMs: totalMs,
          error: errMessage,
        };

        setMetrics((prev) => ({
          ...prev,
          [provider.id]: errorMetric,
        }));
        return errorMetric;
      }

      if (useStreaming && response.body) {
        const reader = response.body.getReader();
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
            if (!trimmed || trimmed.startsWith(':')) continue;

            if (trimmed.startsWith('data: ')) {
              const rawData = trimmed.slice(6).trim();
              if (rawData === '[DONE]') continue;

              try {
                const parsed = JSON.parse(rawData);
                if (parsed.text) {
                  if (firstTokenTime === 0) {
                    firstTokenTime = performance.now();
                    const ttft = Math.round(firstTokenTime - startTime);
                    setMetrics((prev) => ({
                      ...prev,
                      [provider.id]: {
                        ...prev[provider.id],
                        ttftMs: ttft,
                      },
                    }));
                  }
                  accumulatedText += parsed.text;
                }
              } catch {}
            }
          }
        }
      } else {
        // Direct non-streaming mode
        const data = await response.json().catch(() => ({}));
        accumulatedText = String(data.text || data.reply || data.response || '').trim();
      }

      const totalEndTime = performance.now();
      const totalLatencyMs = Math.round(totalEndTime - startTime);
      const ttftMs = firstTokenTime > 0 ? Math.round(firstTokenTime - startTime) : totalLatencyMs;

      // Accurate token calculation
      const wordCount = accumulatedText.trim().split(/\s+/).filter(Boolean).length;
      const completionTokens = Math.max(1, Math.round(wordCount * 1.33));
      const charCount = accumulatedText.length;

      // Token speed (tokens / second)
      // If streamed, speed is calculated from first token to end, otherwise full duration
      const generationDurationSec =
        useStreaming && firstTokenTime > 0 && totalEndTime - firstTokenTime > 50
          ? (totalEndTime - firstTokenTime) / 1000
          : totalLatencyMs / 1000;

      const tokensPerSec =
        generationDurationSec > 0.05
          ? Math.round(completionTokens / generationDurationSec)
          : Math.round(completionTokens / (totalLatencyMs / 1000));

      const charsPerSec =
        totalLatencyMs > 0 ? Math.round((charCount / (totalLatencyMs / 1000)) * 10) / 10 : 0;

      const completedMetric: ProviderBenchmarkMetric = {
        ...initialMetric,
        status: 'success',
        ttftMs,
        totalLatencyMs,
        completionTokens,
        tokensPerSec,
        charsPerSec,
        fullOutput: accumulatedText,
        outputSnippet: accumulatedText.slice(0, 160).replace(/\n/g, ' '),
      };

      setMetrics((prev) => ({
        ...prev,
        [provider.id]: completedMetric,
      }));

      return completedMetric;
    } catch (err: any) {
      const isAborted = controller.signal.aborted || err.name === 'AbortError';
      const totalMs = Math.round(performance.now() - startTime);

      const failedMetric: ProviderBenchmarkMetric = {
        ...initialMetric,
        status: 'error',
        totalLatencyMs: totalMs,
        error: isAborted ? t('bench.probeAborted') : err.message || t('bench.networkFailed'),
      };

      setMetrics((prev) => ({
        ...prev,
        [provider.id]: failedMetric,
      }));

      return failedMetric;
    } finally {
      abortControllersRef.current.delete(provider.id);
    }
  };

  // Run All Benchmarks
  const handleRunAll = async () => {
    if (isRunning) {
      cancelAllRuns();
      return;
    }

    const activeProviders = PROVIDERS.filter((p) => enabledProviders[p.id]);
    if (activeProviders.length === 0) return;

    setIsRunning(true);
    const promptToTest = customPrompt.trim() || PRESET_QUERIES[0].prompt;

    try {
      if (executionMode === 'parallel') {
        // Run all selected providers concurrently
        await Promise.all(activeProviders.map((p) => runProviderProbe(p, promptToTest)));
      } else {
        // Run sequentially
        for (const p of activeProviders) {
          setActiveRunningProvider(p.id);
          await runProviderProbe(p, promptToTest);
        }
      }
    } finally {
      setIsRunning(false);
      setActiveRunningProvider(null);
      fetchServerSummary();
    }
  };

  // Run Single Provider on demand
  const handleRunSingle = async (provider: ProviderConfig) => {
    if (isRunning) return;
    setIsRunning(true);
    setActiveRunningProvider(provider.id);
    try {
      await runProviderProbe(provider, customPrompt.trim() || PRESET_QUERIES[0].prompt);
    } finally {
      setIsRunning(false);
      setActiveRunningProvider(null);
      fetchServerSummary();
    }
  };

  // Compute Winners & Highlights
  const successfulMetrics = useMemo(() => {
    return Object.values(metrics).filter((m) => m.status === 'success' && m.totalLatencyMs > 0);
  }, [metrics]);

  const lowestTtftWinner = useMemo(() => {
    if (successfulMetrics.length === 0) return null;
    return [...successfulMetrics].sort((a, b) => a.ttftMs - b.ttftMs)[0];
  }, [successfulMetrics]);

  const fastestSpeedWinner = useMemo(() => {
    if (successfulMetrics.length === 0) return null;
    return [...successfulMetrics].sort((a, b) => b.tokensPerSec - a.tokensPerSec)[0];
  }, [successfulMetrics]);

  const lowestTotalLatencyWinner = useMemo(() => {
    if (successfulMetrics.length === 0) return null;
    return [...successfulMetrics].sort((a, b) => a.totalLatencyMs - b.totalLatencyMs)[0];
  }, [successfulMetrics]);

  // Max values for relative bar chart scaling
  const maxTokensPerSec = useMemo(() => {
    const max = Math.max(...successfulMetrics.map((m) => m.tokensPerSec), 100);
    return Math.max(max, 300);
  }, [successfulMetrics]);

  const maxLatencyMs = useMemo(() => {
    const max = Math.max(...successfulMetrics.map((m) => m.totalLatencyMs), 1000);
    return Math.max(max, 2500);
  }, [successfulMetrics]);

  // Sorted list for Table & Cards
  const displayedProviders = useMemo(() => {
    let list = PROVIDERS.filter((p) => {
      if (!searchFilter.trim()) return true;
      const q = searchFilter.toLowerCase();
      const m = metrics[p.id];
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (m?.modelId && m.modelId.toLowerCase().includes(q))
      );
    });

    list = [...list].sort((a, b) => {
      const mA = metrics[a.id];
      const mB = metrics[b.id];
      if (sortBy === 'speed') {
        return (mB?.tokensPerSec || 0) - (mA?.tokensPerSec || 0);
      }
      if (sortBy === 'ttft') {
        const valA = mA?.ttftMs || 999999;
        const valB = mB?.ttftMs || 999999;
        return valA - valB;
      }
      if (sortBy === 'latency') {
        const valA = mA?.totalLatencyMs || 999999;
        const valB = mB?.totalLatencyMs || 999999;
        return valA - valB;
      }
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [metrics, searchFilter, sortBy]);

  // Copy Summary to Clipboard
  const handleCopySummary = async () => {
    const lines = [
      '========================================',
      t('bench.copyHeader', { brand: brandName }),
      `${t('bench.copyTimestamp')}: ${new Date().toISOString()}`,
      `${t('bench.copyPrompt')}: "${customPrompt.slice(0, 80)}..."`,
      '----------------------------------------',
    ];

    for (const p of PROVIDERS) {
      const m = metrics[p.id];
      if (m && m.status === 'success') {
        lines.push(
          t('bench.copyRowSuccess', {
            provider: p.name,
            model: m.modelId,
            ttft: String(m.ttftMs),
            latency: String(m.totalLatencyMs),
            speed: String(m.tokensPerSec),
            tokens: String(m.completionTokens),
          })
        );
      } else if (m && m.status === 'error') {
        lines.push(
          t('bench.copyRowError', {
            provider: p.name,
            model: m.modelId,
            error: m.error || t('bench.failed'),
          })
        );
      } else {
        lines.push(t('bench.copyRowUntested', { provider: p.name }));
      }
    }
    lines.push('========================================');

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedState('summary');
      setTimeout(() => setCopiedState(null), 2000);
    } catch {}
  };

  // Export JSON
  const handleExportJson = () => {
    const payload = {
      benchmarkVersion: '1.0',
      exportedAt: new Date().toISOString(),
      prompt: customPrompt,
      executionMode,
      streaming: useStreaming,
      serverTelemetry: serverSummary,
      providerMetrics: metrics,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tattva-model-benchmark-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Export CSV
  const handleExportCsv = () => {
    const headers = [
      'Provider',
      'Model ID',
      'Status',
      'TTFT (ms)',
      'Total Latency (ms)',
      'Prompt Tokens',
      'Completion Tokens',
      'Tokens Per Sec (t/s)',
      'Chars Per Sec',
      'Circuit State',
      'Error',
    ];

    const rows = PROVIDERS.map((p) => {
      const m = metrics[p.id];
      return [
        `"${p.name}"`,
        `"${m?.modelId || p.defaultModelId}"`,
        m?.status || 'idle',
        m?.ttftMs || 0,
        m?.totalLatencyMs || 0,
        m?.promptTokens || 0,
        m?.completionTokens || 0,
        m?.tokensPerSec || 0,
        m?.charsPerSec || 0,
        m?.circuitState || 'CLOSED',
        `"${(m?.error || '').replace(/"/g, '""')}"`,
      ].join(',');
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tattva-model-benchmark-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col font-sans">
      {/* 1. SaaS Breadcrumb & Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#0b0f19]/90 backdrop-blur-md border-b border-slate-800 px-4 md:px-8 py-3.5 flex items-center justify-between gap-4">
        {/* Breadcrumb Left */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => onNavigate('chat')}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer shrink-0"
            title={t('bench.backToChat')}
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2 text-xs md:text-sm text-slate-400 truncate">
            <span className="hover:text-slate-200 cursor-pointer" onClick={() => onNavigate('chat')}>
              {brandName}
            </span>
            <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span className="text-slate-300 font-medium">{t('bench.breadcrumbInfra')}</span>
            <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span className="text-cyan-400 font-semibold truncate">
              {t('bench.breadcrumbDashboard')}
            </span>
          </div>
        </div>

        {/* Top Bar Actions Right */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={fetchServerSummary}
            disabled={summaryLoading}
            className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 bg-slate-900 border border-slate-700/80 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            title={t('bench.refreshTitle')}
          >
            <RotateCw className={`w-3.5 h-3.5 ${summaryLoading ? 'animate-spin text-cyan-400' : ''}`} />
            <span>{t('bench.refresh')}</span>
          </button>

          <button
            onClick={handleCopySummary}
            className="hidden md:flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 bg-slate-900 border border-slate-700/80 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            title={t('bench.copySummaryTitle')}
          >
            {copiedState === 'summary' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>{copiedState === 'summary' ? t('bench.copied') : t('bench.copySummary')}</span>
          </button>

          <div className="hidden lg:flex items-center gap-1 bg-slate-900 p-0.5 rounded-lg border border-slate-800">
            <button
              onClick={handleExportJson}
              className="px-2.5 py-1 text-xs text-slate-300 hover:text-white transition-colors flex items-center gap-1 cursor-pointer"
              title={t('bench.exportJsonTitle')}
            >
              <Download className="w-3 h-3 text-cyan-400" />
              <span>JSON</span>
            </button>
            <span className="text-slate-700">|</span>
            <button
              onClick={handleExportCsv}
              className="px-2.5 py-1 text-xs text-slate-300 hover:text-white transition-colors flex items-center gap-1 cursor-pointer"
              title={t('bench.exportCsvTitle')}
            >
              <Download className="w-3 h-3 text-emerald-400" />
              <span>CSV</span>
            </button>
          </div>

          <button
            onClick={handleRunAll}
            className={`px-4 py-2 text-xs md:text-sm font-semibold rounded-lg flex items-center gap-2 shadow-lg transition-all whitespace-nowrap cursor-pointer ${
              isRunning
                ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-900/30'
                : 'bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-bold shadow-cyan-900/30'
            }`}
          >
            {isRunning ? (
              <>
                <Square className="w-4 h-4 fill-current" />
                <span>{t('bench.stopProbe')}</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 fill-current" />
                <span>{t('bench.runAll')}</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 md:px-8 py-6 space-y-6">
        {/* Title Section */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-cyan-400 mb-1">
              <Gauge className="w-4 h-4" />
              <span>{t('bench.subtitleEyebrow')}</span>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span className="text-slate-400">{t('bench.subtitleMatrix')}</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-white">
              {t('bench.mainHeading')}
            </h1>
            <p className="text-xs md:text-sm text-slate-400 mt-1 max-w-3xl">
              {t('bench.mainDesc')}
            </p>
          </div>

          {/* Mode Toggles */}
          <div className="flex items-center gap-3 bg-slate-900/80 border border-slate-800 p-1.5 rounded-xl self-start md:self-auto">
            <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-lg">
              <button
                onClick={() => setExecutionMode('parallel')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-all cursor-pointer ${
                  executionMode === 'parallel'
                    ? 'bg-cyan-500/20 text-cyan-300 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title={t('bench.modeParallelTitle')}
              >
                {t('bench.modeParallel')}
              </button>
              <button
                onClick={() => setExecutionMode('sequential')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-all cursor-pointer ${
                  executionMode === 'sequential'
                    ? 'bg-cyan-500/20 text-cyan-300 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title={t('bench.modeSequentialTitle')}
              >
                {t('bench.modeSequential')}
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-300 px-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useStreaming}
                onChange={(e) => setUseStreaming(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-950 text-cyan-500 focus:ring-0"
              />
              <span>{t('bench.sseStreaming')}</span>
            </label>
          </div>
        </div>

        {/* 2. Top Winners KPI Cards Grid (Zero Clutter, 4 Key Metrics) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {/* Card 1: Lowest TTFT Winner */}
          <div className="bg-[#0e1424] border border-slate-800/90 rounded-2xl p-4 transition-all hover:border-slate-700">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span className="flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('bench.kpiLowestTtft')}</span>
              </span>
              <span className="text-[11px] font-mono text-slate-500">{t('bench.kpiFirstByte')}</span>
            </div>
            {lowestTtftWinner ? (
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold font-mono tabular-nums text-amber-300">
                    {lowestTtftWinner.ttftMs}
                  </span>
                  <span className="text-xs text-slate-400 font-mono">ms</span>
                </div>
                <div className="mt-2 text-xs text-slate-300 font-medium truncate">
                  {lowestTtftWinner.providerName}
                </div>
                <div className="text-[11px] text-slate-500 truncate font-mono">
                  {lowestTtftWinner.modelId}
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-3">
                {t('bench.winnerPlaceholder')}
              </div>
            )}
          </div>

          {/* Card 2: Highest Token Speed Winner */}
          <div className="bg-[#0e1424] border border-slate-800/90 rounded-2xl p-4 transition-all hover:border-slate-700">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span className="flex items-center gap-1.5">
                <Gauge className="w-3.5 h-3.5 text-emerald-400" />
                <span>{t('bench.kpiTopSpeed')}</span>
              </span>
              <span className="text-[11px] font-mono text-slate-500">{t('bench.kpiSpeed')}</span>
            </div>
            {fastestSpeedWinner ? (
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold font-mono tabular-nums text-emerald-400">
                    {fastestSpeedWinner.tokensPerSec}
                  </span>
                  <span className="text-xs text-slate-400 font-mono">tokens/sec</span>
                </div>
                <div className="mt-2 text-xs text-slate-300 font-medium truncate">
                  {fastestSpeedWinner.providerName}
                </div>
                <div className="text-[11px] text-slate-500 truncate font-mono">
                  {fastestSpeedWinner.modelId}
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-3">
                {t('bench.winnerPlaceholder')}
              </div>
            )}
          </div>

          {/* Card 3: Lowest Total Latency Winner */}
          <div className="bg-[#0e1424] border border-slate-800/90 rounded-2xl p-4 transition-all hover:border-slate-700">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                <span>{t('bench.kpiLowestTotal')}</span>
              </span>
              <span className="text-[11px] font-mono text-slate-500">{t('bench.kpiEndToEnd')}</span>
            </div>
            {lowestTotalLatencyWinner ? (
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold font-mono tabular-nums text-cyan-300">
                    {lowestTotalLatencyWinner.totalLatencyMs}
                  </span>
                  <span className="text-xs text-slate-400 font-mono">ms</span>
                </div>
                <div className="mt-2 text-xs text-slate-300 font-medium truncate">
                  {lowestTotalLatencyWinner.providerName}
                </div>
                <div className="text-[11px] text-slate-500 truncate font-mono">
                  {lowestTotalLatencyWinner.modelId}
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-3">
                {t('bench.winnerPlaceholder')}
              </div>
            )}
          </div>

          {/* Card 4: Circuit Breaker & Health Status */}
          <div className="bg-[#0e1424] border border-slate-800/90 rounded-2xl p-4 transition-all hover:border-slate-700">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-purple-400" />
                <span>{t('bench.kpiResilience')}</span>
              </span>
              <span className="text-[11px] font-mono text-slate-500">{t('bench.kpiCircuits')}</span>
            </div>
            <div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono tabular-nums text-purple-300">
                  {
                    PROVIDERS.filter((p) => (metrics[p.id]?.circuitState || 'CLOSED') === 'CLOSED')
                      .length
                  }
                  /6
                </span>
                <span className="text-xs text-slate-400">{t('bench.kpiHealthyClosed')}</span>
              </div>
              <div className="mt-2 text-xs text-slate-300 font-medium">
                {t('bench.cascadeActive')}
              </div>
              <div className="text-[11px] text-slate-500">
                Groq → NVIDIA → Gemini → Cloudflare
              </div>
            </div>
          </div>
        </div>

        {/* 3. Benchmark Query Selector & Controls */}
        <section className="bg-[#0e1424] border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-slate-200">
                {t('bench.templatesHeading')}
              </h2>
            </div>
            <div className="text-xs text-slate-400">
              {t('bench.templatesSub')}
            </div>
          </div>

          {/* Preset Buttons Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {PRESET_QUERIES.map((preset) => {
              const isSelected = selectedPresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  onClick={() => handleSelectPreset(preset)}
                  className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-cyan-950/40 border-cyan-500/50 text-cyan-200 shadow-sm'
                      : 'bg-slate-900/60 border-slate-800 text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="text-xs font-semibold truncate">{t(preset.nameKey)}</div>
                  <div className="text-[11px] text-slate-400 mt-1 line-clamp-1">
                    {t(preset.descriptionKey)}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Query Prompt Textarea */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-medium">{t('bench.testPromptLabel')}</span>
              <span className="font-mono text-slate-500">
                {t('bench.promptStats', {
                  words: String(customPrompt.trim().split(/\s+/).filter(Boolean).length),
                  tokens: String(Math.round(customPrompt.trim().split(/\s+/).filter(Boolean).length * 1.33)),
                })}
              </span>
            </div>
            <textarea
              value={customPrompt}
              onChange={(e) => {
                setCustomPrompt(e.target.value);
                setSelectedPresetId('custom');
              }}
              rows={2}
              className="w-full bg-[#080b12] border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 transition-colors font-mono resize-y"
              placeholder={t('bench.promptPlaceholder')}
            />
          </div>
        </section>

        {/* 4. Visual Comparison Charts (Side-by-side or stacked) */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Chart 1: Latency (TTFT & Total) */}
          <div className="bg-[#0e1424] border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-cyan-400" />
                <h3 className="text-sm font-semibold text-slate-200">
                  {t('bench.chartLatencyTitle')}
                </h3>
              </div>
              <div className="text-[11px] text-slate-400 font-mono">{t('bench.lowerIsBetter')}</div>
            </div>

            <div className="space-y-3.5 pt-1">
              {PROVIDERS.map((p) => {
                const m = metrics[p.id];
                const isTested = m && m.status === 'success' && m.totalLatencyMs > 0;
                const totalMs = isTested ? m.totalLatencyMs : 0;
                const ttftMs = isTested ? m.ttftMs : 0;
                const widthPercent = isTested
                  ? Math.min(100, Math.max(8, (totalMs / maxLatencyMs) * 100))
                  : 0;
                const ttftPercent = totalMs > 0 ? (ttftMs / totalMs) * 100 : 0;
                const isFastest = lowestTotalLatencyWinner?.providerId === p.id;

                return (
                  <div key={p.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: p.accentColor }}
                        />
                        <span className="font-medium text-slate-200">{p.name}</span>
                        {isFastest && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-cyan-950 text-cyan-300 border border-cyan-800">
                            {t('bench.fastestBadge')}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-xs tabular-nums text-slate-300">
                        {isTested ? (
                          <>
                            <span className="text-slate-400 text-[11px]">
                              TTFT {ttftMs}ms
                            </span>
                            <span className="text-slate-600 mx-1">/</span>
                            <span className="font-semibold text-white">{totalMs} ms</span>
                          </>
                        ) : m?.status === 'running' ? (
                          <span className="text-cyan-400 animate-pulse text-[11px]">
                            {t('bench.measuring')}
                          </span>
                        ) : m?.status === 'error' ? (
                          <span className="text-rose-400 text-[11px]">{t('bench.statusError')}</span>
                        ) : (
                          <span className="text-slate-600 text-[11px]">{t('bench.statusWaiting')}</span>
                        )}
                      </div>
                    </div>

                    {/* Bar visualization */}
                    <div className="h-4 bg-slate-900 rounded-md overflow-hidden flex relative">
                      {isTested ? (
                        <div
                          className="h-full rounded-md transition-all duration-500 relative flex overflow-hidden"
                          style={{
                            width: `${widthPercent}%`,
                            backgroundColor: `${p.accentColor}33`,
                            border: `1px solid ${p.accentColor}66`,
                          }}
                        >
                          {/* TTFT inner segment */}
                          <div
                            className="h-full transition-all duration-500"
                            style={{
                              width: `${ttftPercent}%`,
                              backgroundColor: p.accentColor,
                            }}
                            title={`TTFT: ${ttftMs}ms`}
                          />
                        </div>
                      ) : (
                        <div className="w-full h-full bg-slate-900/60" />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-4 text-[11px] text-slate-400 pt-2 border-t border-slate-800/60">
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-2 rounded-xs bg-cyan-400" />
                <span>{t('bench.legendTtft')}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-3 h-2 rounded-xs bg-cyan-400/30 border border-cyan-400/50" />
                <span>{t('bench.legendTotal')}</span>
              </div>
            </div>
          </div>

          {/* Chart 2: Output Speed (Tokens / Sec) */}
          <div className="bg-[#0e1424] border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-slate-200">
                  {t('bench.chartSpeedTitle')}
                </h3>
              </div>
              <div className="text-[11px] text-slate-400 font-mono">{t('bench.higherIsBetter')}</div>
            </div>

            <div className="space-y-3.5 pt-1">
              {PROVIDERS.map((p) => {
                const m = metrics[p.id];
                const isTested = m && m.status === 'success' && m.tokensPerSec > 0;
                const speed = isTested ? m.tokensPerSec : 0;
                const widthPercent = isTested
                  ? Math.min(100, Math.max(6, (speed / maxTokensPerSec) * 100))
                  : 0;
                const isTopSpeed = fastestSpeedWinner?.providerId === p.id;

                return (
                  <div key={p.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: p.accentColor }}
                        />
                        <span className="font-medium text-slate-200">{p.name}</span>
                        {isTopSpeed && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">
                            {t('bench.topSpeedBadge')}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-xs tabular-nums text-slate-300">
                        {isTested ? (
                          <>
                            <span className="font-bold text-white text-sm">
                              {speed}
                            </span>
                            <span className="text-slate-400 text-[11px] ml-1">t/s</span>
                            <span className="text-slate-500 text-[11px] ml-2">
                              ({m.charsPerSec} c/s)
                            </span>
                          </>
                        ) : m?.status === 'running' ? (
                          <span className="text-cyan-400 animate-pulse text-[11px]">
                            {t('bench.measuring')}
                          </span>
                        ) : m?.status === 'error' ? (
                          <span className="text-rose-400 text-[11px]">{t('bench.statusError')}</span>
                        ) : (
                          <span className="text-slate-600 text-[11px]">{t('bench.statusWaiting')}</span>
                        )}
                      </div>
                    </div>

                    {/* Speed Bar */}
                    <div className="h-4 bg-slate-900 rounded-md overflow-hidden flex relative">
                      {isTested ? (
                        <div
                          className="h-full rounded-md transition-all duration-500 flex items-center justify-end pr-2"
                          style={{
                            width: `${widthPercent}%`,
                            backgroundColor: p.accentColor,
                          }}
                        />
                      ) : (
                        <div className="w-full h-full bg-slate-900/60" />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-400 pt-2 border-t border-slate-800/60 font-mono">
              <span>0 t/s</span>
              <span>{Math.round(maxTokensPerSec / 2)} t/s</span>
              <span>{maxTokensPerSec} t/s</span>
            </div>
          </div>
        </section>

        {/* Compact Arena Battle Win Rate Indicator (shown only when Arena battles exist) */}
        {arenaBattles.length > 0 && (
          <section className="bg-[#0e1424] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <Swords className="w-4 h-4 text-violet-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-200 truncate">
                  {t('bench.battleWinRateHeading')}
                </h2>
                <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap tabular-nums">
                  · {t('bench.battleWinRateSub', { count: String(arenaBattles.length) })}
                </span>
              </div>
              <button
                type="button"
                onClick={handleResetBattles}
                className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  confirmResetBattles
                    ? 'bg-rose-600 border-rose-400 text-white'
                    : 'bg-slate-900 border-slate-700 hover:border-rose-500/50 text-slate-300 hover:text-rose-200'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {confirmResetBattles ? t('bench.battleResetConfirm') : t('bench.battleReset')}
                </span>
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {arenaWinRates.map((entry) => (
                <div
                  key={entry.providerId}
                  className="rounded-xl bg-[#090d16] border border-slate-800/90 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-200 truncate">{entry.providerName}</span>
                    <span className="font-mono font-bold text-emerald-400 tabular-nums shrink-0">
                      {entry.winRatePct}%
                    </span>
                  </div>
                  <div className="h-2 rounded bg-slate-900 overflow-hidden">
                    <div
                      className="h-full rounded bg-violet-500 transition-all duration-300"
                      style={{ width: `${Math.max(entry.winRatePct > 0 ? 4 : 0, entry.winRatePct)}%` }}
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                    {t('bench.battleRecordLabel', {
                      wins: String(entry.wins),
                      losses: String(entry.losses),
                      ties: String(entry.ties),
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 5. Comprehensive Comparison Table & Matrix */}
        <section className="bg-[#0e1424] border border-slate-800 rounded-2xl overflow-hidden space-y-0">
          {/* Table Header Bar */}
          <div className="p-4 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-950/40">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-slate-200">
                {t('bench.matrixHeading')}
              </h2>
            </div>

            {/* Filter & Sort Controls */}
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder={t('bench.searchPlaceholder')}
                  className="bg-slate-900 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 w-44"
                />
              </div>

              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <span>{t('bench.sortLabel')}</span>
                <select
                  value={sortBy}
                  onChange={(e: any) => setSortBy(e.target.value)}
                  className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 cursor-pointer"
                >
                  <option value="speed">{t('bench.sortSpeed')}</option>
                  <option value="ttft">{t('bench.sortTtft')}</option>
                  <option value="latency">{t('bench.sortLatency')}</option>
                  <option value="provider">{t('bench.sortProvider')}</option>
                </select>
              </div>
            </div>
          </div>

          {/* Table Element */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#090d16] text-slate-400 border-b border-slate-800 font-medium">
                <tr>
                  <th className="py-3 px-4">{t('bench.colProvider')}</th>
                  <th className="py-3 px-4">{t('bench.colModel')}</th>
                  <th className="py-3 px-4 text-right">TTFT (ms)</th>
                  <th className="py-3 px-4 text-right">{t('bench.colTotalTime')}</th>
                  <th className="py-3 px-4 text-right">{t('bench.colTokens')}</th>
                  <th className="py-3 px-4 text-right">{t('bench.colSpeed')}</th>
                  <th className="py-3 px-4 text-center">{t('bench.colCircuit')}</th>
                  <th className="py-3 px-4 text-center">{t('bench.colStatus')}</th>
                  <th className="py-3 px-4 text-center">{t('bench.colAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {displayedProviders.map((p) => {
                  const m = metrics[p.id];
                  const isSuccess = m?.status === 'success';
                  const isRunningThis =
                    m?.status === 'running' || activeRunningProvider === p.id;
                  const isError = m?.status === 'error';
                  const candidateModels = AVAILABLE_MODELS.filter(
                    (item) => item.tier === p.id && item.id !== 'auto' && !item.backgroundOnly
                  );
                  const isEnabled = enabledProviders[p.id];

                  return (
                    <tr
                      key={p.id}
                      className={`hover:bg-slate-900/40 transition-colors ${
                        !isEnabled ? 'opacity-40' : ''
                      }`}
                    >
                      {/* Provider Column */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isEnabled}
                            onChange={() => toggleProvider(p.id)}
                            className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-950 text-cyan-500 focus:ring-0 cursor-pointer"
                            title={t('bench.toggleProviderTitle')}
                          />
                          <div>
                            <div className="font-sans font-semibold text-slate-200 flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-full inline-block"
                                style={{ backgroundColor: p.accentColor }}
                              />
                              <span>{p.name}</span>
                            </div>
                            <div className="text-[10px] text-slate-500 font-sans">
                              {t(p.taglineKey)}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Target Model Column with Dropdown */}
                      <td className="py-3 px-4">
                        <select
                          value={selectedModels[p.id] || p.defaultModelId}
                          onChange={(e) => handleModelChange(p.id, e.target.value)}
                          disabled={isRunning}
                          className="bg-slate-900 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-300 focus:outline-none focus:border-cyan-500 max-w-[200px] truncate cursor-pointer"
                        >
                          {candidateModels.length > 0 ? (
                            candidateModels.map((cand) => (
                              <option key={cand.id} value={cand.id}>
                                {cand.name}
                              </option>
                            ))
                          ) : (
                            <option value={p.defaultModelId}>{p.defaultModelId}</option>
                          )}
                        </select>
                      </td>

                      {/* TTFT ms */}
                      <td className="py-3 px-4 text-right tabular-nums">
                        {isSuccess ? (
                          <span className="text-amber-300 font-semibold">{m.ttftMs}</span>
                        ) : isRunningThis ? (
                          <span className="text-cyan-400 animate-pulse text-[11px]">
                            {t('bench.measuringShort')}
                          </span>
                        ) : isError ? (
                          <span className="text-slate-600">—</span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>

                      {/* Total Latency ms */}
                      <td className="py-3 px-4 text-right tabular-nums">
                        {isSuccess ? (
                          <span className="text-slate-200 font-semibold">
                            {m.totalLatencyMs}
                          </span>
                        ) : isRunningThis ? (
                          <span className="text-cyan-400 animate-pulse text-[11px]">
                            {t('bench.measuringShort')}
                          </span>
                        ) : isError ? (
                          <span className="text-rose-400 text-[11px]">{t('bench.errorShort')}</span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>

                      {/* Output / Prompt Tokens */}
                      <td className="py-3 px-4 text-right tabular-nums text-[11px] text-slate-300">
                        {isSuccess ? (
                          <span>
                            <strong className="text-white">{m.completionTokens}</strong>
                            <span className="text-slate-500"> / {m.promptTokens}</span>
                          </span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>

                      {/* Token Speed (t/s) */}
                      <td className="py-3 px-4 text-right tabular-nums">
                        {isSuccess ? (
                          <span className="text-emerald-400 font-bold text-sm">
                            {m.tokensPerSec}
                            <span className="text-[10px] text-slate-500 ml-1 font-normal">
                              t/s
                            </span>
                          </span>
                        ) : isRunningThis ? (
                          <span className="text-cyan-400 animate-pulse text-[11px]">
                            {t('bench.streamingShort')}
                          </span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>

                      {/* Circuit Breaker State */}
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                            (m?.circuitState || 'CLOSED') === 'CLOSED'
                              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                              : m?.circuitState === 'HALF_OPEN'
                              ? 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                              : 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                          }`}
                        >
                          {m?.circuitState || 'CLOSED'}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="py-3 px-4 text-center font-sans">
                        {isRunningThis ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-cyan-400">
                            <RotateCw className="w-3 h-3 animate-spin" />
                            <span>{t('bench.statusRunning')}</span>
                          </span>
                        ) : isSuccess ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{t('bench.statusSuccess')}</span>
                          </span>
                        ) : isError ? (
                          <span
                            className="inline-flex items-center gap-1 text-[11px] text-rose-400 cursor-pointer"
                            title={m?.error}
                            onClick={() => setSelectedInspection(m)}
                          >
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>{t('bench.failed')}</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500">{t('bench.statusWaiting')}</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-4 text-center">
                        <div className="flex items-center justify-center gap-1.5 font-sans">
                          <button
                            onClick={() => handleRunSingle(p)}
                            disabled={isRunning}
                            className="p-1.5 rounded-md hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
                            title={t('bench.retestProviderTitle', { provider: p.name })}
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                          </button>

                          {isSuccess && (
                            <button
                              onClick={() => setSelectedInspection(m)}
                              className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-cyan-300 text-[11px] transition-colors cursor-pointer"
                              title={t('bench.viewOutputTitle')}
                            >
                              {t('bench.outputBtn')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* 6. Technical Insights & Architecture Notes */}
        <section className="bg-[#0e1424]/60 border border-slate-800/80 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
            <Cpu className="w-4 h-4 text-cyan-400" />
            <span>{t('bench.methodologyHeading')}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-400 font-sans leading-relaxed">
            <div>
              <strong className="text-slate-200 block mb-1">
                {t('bench.method1Title')}
              </strong>
              {t('bench.method1Desc')}
            </div>
            <div>
              <strong className="text-slate-200 block mb-1">
                {t('bench.method2Title')}
              </strong>
              {t('bench.method2Desc')}
            </div>
            <div>
              <strong className="text-slate-200 block mb-1">
                {t('bench.method3Title')}
              </strong>
              {t('bench.method3Desc', { brand: brandName })}
            </div>
          </div>
        </section>
      </main>

      {/* 7. Response Inspector Drawer / Modal */}
      {selectedInspection && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#0e1424] border border-slate-700 w-full max-w-2xl rounded-2xl p-6 shadow-2xl flex flex-col max-h-[85vh] space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <div className="text-xs text-cyan-400 font-mono">{t('bench.inspectorEyebrow')}</div>
                <h3 className="text-base font-bold text-white">
                  {selectedInspection.providerName} — {selectedInspection.modelId}
                </h3>
              </div>
              <button
                onClick={() => setSelectedInspection(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label={t('common.close')}
              >
                ✕
              </button>
            </div>

            {/* Metrics Chips Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-950 p-3 rounded-xl border border-slate-800/80 font-mono text-xs">
              <div>
                <span className="text-slate-500 block text-[10px]">TTFT</span>
                <span className="text-amber-300 font-bold tabular-nums">
                  {selectedInspection.ttftMs} ms
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">{t('bench.inspectorTotalTime')}</span>
                <span className="text-cyan-300 font-bold tabular-nums">
                  {selectedInspection.totalLatencyMs} ms
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">{t('bench.inspectorTokenOut')}</span>
                <span className="text-white font-bold tabular-nums">
                  {selectedInspection.completionTokens} tokens
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">{t('bench.inspectorSpeed')}</span>
                <span className="text-emerald-400 font-bold tabular-nums">
                  {selectedInspection.tokensPerSec} t/s
                </span>
              </div>
            </div>

            {/* Error or Text Content */}
            <div className="flex-1 overflow-y-auto bg-[#07090e] border border-slate-800/80 rounded-xl p-4 text-xs font-mono text-slate-200 leading-relaxed whitespace-pre-wrap">
              {selectedInspection.status === 'error' ? (
                <div className="text-rose-400 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{t('bench.inspectorErrorPrefix', { error: selectedInspection.error || t('bench.unknownError') })}</span>
                </div>
              ) : (
                selectedInspection.fullOutput || t('bench.noOutput')
              )}
            </div>

            {/* Footer Actions */}
            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] text-slate-500 font-mono">
                {selectedInspection.timestamp
                  ? new Date(selectedInspection.timestamp).toLocaleTimeString()
                  : ''}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    if (selectedInspection.fullOutput) {
                      await navigator.clipboard.writeText(selectedInspection.fullOutput);
                      setCopiedState('inspector');
                      setTimeout(() => setCopiedState(null), 2000);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:bg-slate-800 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedState === 'inspector' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  <span>{copiedState === 'inspector' ? t('bench.copied') : t('bench.copyBtn')}</span>
                </button>

                {onSendToChat && selectedInspection.fullOutput && (
                  <button
                    onClick={() => {
                      onSendToChat(selectedInspection.fullOutput || '');
                      setSelectedInspection(null);
                      onNavigate('chat');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-slate-950 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{t('bench.openInChat')}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
