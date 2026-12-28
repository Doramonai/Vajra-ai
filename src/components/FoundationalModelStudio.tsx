import React, { useState, useEffect, useRef } from 'react';
import type {
  AgentMode,
  DecompositionResult,
  Language,
} from '../types';
import type { PersistedAgentPlanTrace } from '../lib/agentPlanTraceStore';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/types';
import { VoiceReader } from './VoiceReader';
import { triggerBlobDownload } from '../utils/fileDownload';
import { getFirebaseAuthHeaders } from '../lib/firebase';
import {
  Brain,
  Cpu,
  Layers,
  CheckCircle2,
  AlertTriangle,
  GitBranch,
  Target,
  Sparkles,
  Copy,
  Check,
  Play,
  RotateCw,
  ShieldAlert,
  Sliders,
  Clock,
  ShieldCheck,
  LifeBuoy,
  Globe,
  Square,
  Download,
  ExternalLink,
  MessageSquare,
} from 'lucide-react';

import { apiUrl } from '../lib/apiBase';

interface FoundationalModelStudioProps {
  language: Language;
  userId?: string;
  onAskInChat?: (prompt: string) => void;
}

const COMPLEX_PRESETS: Array<{
  titleKey: TranslationKey;
  category: string;
  instruction: string;
}> = [
  {
    titleKey: 'studio.presetEcommerceTitle',
    category: 'E-Commerce / Web Architecture',
    instruction: `Build a premium clothing e-commerce website (Clothing Brand & Multi-Vendor Store):
1. Requirements decomposition: Product catalog, size filters (S, M, L, XL), color selection, and real-time inventory tracking.
2. User authentication & profile: Quick OTP/OAuth sign-in, wishlist, and order history.
3. Payment gateway & cart: Razorpay/Stripe integration, coupon codes, and zero-slippage checkout.
4. AI search & recommendations: Visual product similarity search (Imagen & Gemini VQA) and smart size advisor.
5. Self-healing & security: Llama Prompt Guard safety, SSL, and database migration at 100M+ scale.
6. Provide complete production code and a step-by-step execution plan.`,
  },
  {
    titleKey: 'studio.presetMarsTitle',
    category: 'Robotics / Multi-Constraint',
    instruction: `Analyze an autonomous Mars Rover system in an anomaly scenario:
1. First, identify all primary and secondary constraints: Energy budget (<18%), solar storm arriving in 42 minutes, communication latency to Earth (14 min delay), and scientific drill stuck in basalt rock at 2.4 meters depth.
2. Formulate a step-by-step contingency plan that guarantees rover survival, prioritizing thermal battery preservation above all scientific data.
3. Determine whether to emergency-sever the drill bit or attempt reverse torque pulse, accounting for motor overheating thresholds (>85°C) and battery drain rate.
4. Output a strict chronological checklist with fail-safe rollback points, telemetry verification criteria, and a draft transmission packet to NASA JPL mission control.`,
  },
  {
    titleKey: 'studio.presetFintechTitle',
    category: 'Finance / Distributed Logic',
    instruction: `Design a high-frequency cross-border digital asset settlement protocol:
1. Reconcile transaction flows between three jurisdictions: US (SEC/CFTC guidelines), EU (MiCA framework), and India (RBI FEMA regulations).
2. Detail an algorithmic escrow and FX hedging mechanism that executes within a 250ms latency ceiling while strictly avoiding slippage greater than 0.05%.
3. In case of sudden regulatory freezing orders or liquidity divergence in one node, formulate an automated atomic rollback and proof-of-solvency audit trail.
4. Provide the exact smart contract state transition logic and a risk-weighted capital adequacy calculation formula.`,
  },
  {
    titleKey: 'studio.presetDbMigrationTitle',
    category: 'Systems Architecture',
    instruction: `Formulate a zero-downtime database migration architecture from legacy monolithic MySQL to distributed CockroachDB:
1. The system serves 80,000 active read/write queries per second with a p99 latency SLA under 15ms.
2. Outline the dual-write synchronization strategy, conflict resolution rules for concurrent mutating rows, and CDC (Change Data Capture) pipeline.
3. Design a verification reconciler that continuously audits data integrity without locking tables or degrading production throughput.
4. Define precise cutover criteria, rollback threshold metrics, and post-migration validation checks.`,
  },
];

export const FoundationalModelStudio: React.FC<FoundationalModelStudioProps> = ({
  language,
  userId = 'anonymous',
  onAskInChat,
}) => {
  const [selectedPresetIdx, setSelectedPresetIdx] = useState(0);
  const [instructionText, setInstructionText] = useState(
    COMPLEX_PRESETS[0].instruction
  );
  const [agentMode, setAgentMode] = useState<AgentMode>('autonomous');
  const [searchEnabled, setSearchEnabled] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<DecompositionResult | null>(null);
  const [persistedTrace, setPersistedTrace] = useState<PersistedAgentPlanTrace | null>(null);
  const [activeTab, setActiveTab] = useState<
    'all' | 'tasks' | 'entities' | 'plan' | 'audit' | 'benchmark' | 'fulfillment'
  >('all');
  const [copiedFulfillment, setCopiedFulfillment] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Self-Healing Auto-Fix Trigger State
  const [isSelfHealingActive, setIsSelfHealingActive] = useState(false);
  const [healingLog, setHealingLog] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const healingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  const { t } = useI18n();

  const handleStopDecomposition = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsLoading(false);
  };

  // Execute decomposition using Multi-Tier Autonomous DAG Engine and load persisted JSON trace
  const handleExecuteDecomposition = async (customText?: string) => {
    const textToRun = (customText || instructionText).trim();
    if (!textToRun || isLoading) return;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsLoading(true);
    setPersistedTrace(null);

    try {
      const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({}));
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...fbHeaders,
      };
      try {
        const raw = localStorage.getItem('tatva_ai_settings');
        if (raw) {
          const s = JSON.parse(raw) as Record<string, unknown>;
          if (typeof s?.geminiApiKey === 'string') headers['x-gemini-api-key'] = s.geminiApiKey.trim();
          if (typeof s?.groqApiKey === 'string') headers['x-groq-api-key'] = s.groqApiKey.trim();
          if (typeof s?.nvidiaApiKey === 'string') headers['x-nvidia-api-key'] = s.nvidiaApiKey.trim();
          if (typeof s?.openrouterApiKey === 'string') headers['x-openrouter-api-key'] = s.openrouterApiKey.trim();
          if (typeof s?.sarvamApiKey === 'string') headers['x-sarvam-api-key'] = s.sarvamApiKey.trim();
          if (typeof s?.cloudflareAccountId === 'string') headers['x-cloudflare-account-id'] = s.cloudflareAccountId.trim();
          if (typeof s?.cloudflareApiToken === 'string') headers['x-cloudflare-api-token'] = s.cloudflareApiToken.trim();
        }
      } catch {
        // Ignore malformed local settings
      }

      const response = await fetch(apiUrl('/api/foundational-model/decompose'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          instruction: textToRun,
          language,
          mode: agentMode,
          searchEnabled,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Failed to decompose: ${response.status}`);
      }

      const data = (await response.json()) as DecompositionResult;
      setResult(data);

      // Load canonical persisted JSON execution trace from GET /api/admin/agent/plans/:id when permitted
      let loadedTrace: PersistedAgentPlanTrace | null = null;
      if (data.planId) {
        try {
          const traceRes = await fetch(apiUrl(`/api/admin/agent/plans/${encodeURIComponent(data.planId)}`), {
            headers,
            signal: controller.signal,
          });
          if (traceRes.ok) {
            const tracePayload = (await traceRes.json()) as { trace?: PersistedAgentPlanTrace };
            if (tracePayload?.trace) {
              loadedTrace = tracePayload.trace;
            }
          }
        } catch {
          // Non-admin users cannot access admin endpoint; fall through to response trace snapshot if present
        }
      }
      if (!loadedTrace && data.trace) {
        loadedTrace = {
          id: data.trace.id,
          prompt: textToRun,
          mode: data.mode || agentMode,
          goalSummary: data.summary,
          complexity: 'moderate',
          planningStrategy: 'llm_assisted',
          ok: true,
          partialSuccess: false,
          verificationVerdict: data.trace.verificationVerdict || data.logicalAudit?.consistencyCheck || '',
          citedObservations: [],
          waves: data.trace.waves || [],
          subtasks: data.trace.subtasks || [],
          steps: data.trace.steps || [],
          executionTimeMs: data.diagnostics?.latencyMs ?? 0,
          createdAt: data.diagnostics?.timestamp || new Date().toISOString(),
          updatedAt: data.diagnostics?.timestamp || new Date().toISOString(),
        };
      }
      setPersistedTrace(loadedTrace);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        setHealingLog(t('studio.abortLog'));
      } else {
        console.error('Error during decomposition:', err);
        triggerSelfHealing(err instanceof Error ? err.message : 'Decomposition network fault');
      }
    } finally {
      abortControllerRef.current = null;
      setIsLoading(false);
    }
  };

  const handleExecuteDecompositionRef = useRef(handleExecuteDecomposition);
  handleExecuteDecompositionRef.current = handleExecuteDecomposition;
  const hasResultRef = useRef(Boolean(result));
  hasResultRef.current = Boolean(result);

  // Run initial preset on first render if no result
  useEffect(() => {
    isMountedRef.current = true;
    if (!hasResultRef.current) {
      handleExecuteDecompositionRef.current(COMPLEX_PRESETS[0].instruction);
    }
    return () => {
      isMountedRef.current = false;
      abortControllerRef.current?.abort();
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (healingTimerRef.current) clearTimeout(healingTimerRef.current);
    };
  }, [language]);

  const handleSelectPreset = (idx: number) => {
    setSelectedPresetIdx(idx);
    setInstructionText(COMPLEX_PRESETS[idx].instruction);
    handleExecuteDecomposition(COMPLEX_PRESETS[idx].instruction);
  };

  const handleCopyFulfillment = () => {
    if (!result?.finalFulfillment) return;
    navigator.clipboard.writeText(result.finalFulfillment);
    setCopiedFulfillment(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setCopiedFulfillment(false);
    }, 2000);
  };

  const handleDownloadMarkdown = () => {
    if (!result) return;
    const mdLines = [
      `# ${result.summary}`,
      ``,
      `**Engine:** ${result.diagnostics?.architecture || result.primaryModel || 'OpenAI GPT OSS 120B'}`,
      `**Mode:** ${result.mode || agentMode} | **Latency:** ${result.diagnostics?.latencyMs ?? 0}ms`,
      ``,
      `## Execution Plan`,
      ...(result.executionPlan || []).map((s) => `- **${s.step}. ${s.title}** (${s.phase}): ${s.reasoning} -> _${s.expectedOutcome}_`),
      ``,
      `## Master Fulfillment`,
      result.finalFulfillment || '',
    ].join('\n');
    const blob = new Blob([mdLines], { type: 'text/markdown;charset=utf-8' });
    triggerBlobDownload(blob, `autonomous_dag_report_${Date.now()}.md`);
  };

  // Trigger Real Diagnostics Scan & Self-Healing only when an actual runtime or file issue exists
  const triggerSelfHealing = async (errorCtx?: string) => {
    setIsSelfHealingActive(true);
    setHealingLog(t('studio.scanningLog'));

    try {
      const fbHeaders = await getFirebaseAuthHeaders();
      const trimmedCtx = typeof errorCtx === 'string' ? errorCtx.trim() : '';
      if (!trimmedCtx) {
        const scanRes = await fetch(apiUrl('/api/diagnostics/scan'), { headers: fbHeaders });
        if (scanRes.status === 401 || scanRes.status === 403) {
          setHealingLog(t('studio.adminOnlyDiagnostics'));
          return;
        }
        const scanData = scanRes.ok ? await scanRes.json() : null;
        if (scanData && (!scanData.issues || scanData.issues.length === 0)) {
          setHealingLog(t('studio.scanCleanLog', { count: String(scanData.scannedFilesCount) }));
          return;
        }
      }

      const res = await fetch(apiUrl('/api/self-healing/auto-fix'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...fbHeaders,
        },
        body: JSON.stringify({
          errorContext: trimmedCtx,
          component: 'DAG Reasoner Core',
        }),
      });
      if (!res.ok) {
        const errPayload = await res.json().catch(() => ({}));
        setHealingLog(
          res.status === 401 || res.status === 403
            ? t('studio.adminOnlyAutoHeal')
            : t('studio.diagnosticsNotice', { error: errPayload?.error || `HTTP ${res.status}` })
        );
        return;
      }
      const data = await res.json();
      if (data.noActionNeeded) {
        setHealingLog(
          `✅ ${data.healingReport?.rootCause || t('studio.noActiveErrors')}`
        );
      } else if (data.healingReport?.detectedBug) {
        setHealingLog(
          t('studio.issueDetectedLog', {
            bug: data.healingReport.detectedBug,
            steps: (data.healingReport.autoFixSteps || []).join(' -> '),
          })
        );
      }
    } catch (err: any) {
      setHealingLog(t('studio.diagnosticsFailed', { error: err?.message || 'network error' }));
    } finally {
      if (healingTimerRef.current) clearTimeout(healingTimerRef.current);
      healingTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) setIsSelfHealingActive(false);
      }, 4500);
    }
  };

  return (
    <div className="flex flex-col gap-5 text-slate-100">
      {/* Foundational Model Header HUD - Clean Flat SaaS Workspace */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0e1118] border border-[#222736] shadow-xl relative overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-cyan-500/80 via-indigo-500/80 to-purple-600/80 p-0.5 shrink-0">
              <div className="w-full h-full bg-[#090b10] rounded-[10px] flex items-center justify-center">
                <Brain className="w-5 h-5 text-cyan-400" />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                  {t('studio.title')}
                </h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-orange-950/70 border border-orange-500/35 text-orange-300">
                  GPT OSS 120B + NIM + Gemini
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {t('studio.subtitle')}
              </p>
            </div>
          </div>

          {/* Model Status Metrics (Tabular Nums) */}
          {result && (
            <div className="flex items-center gap-2 text-xs flex-wrap tabular-nums">
              <div className="px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-[#222736] text-slate-300 flex items-center gap-1.5 font-mono">
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                <span>{result.diagnostics.latencyMs}ms</span>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-emerald-500/30 text-emerald-400 flex items-center gap-1.5 font-mono">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{t('studio.stepsResolved', { count: String(result.diagnostics.subTasksResolved) })}</span>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-cyan-500/30 text-cyan-300 flex items-center gap-1.5 font-mono">
                <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
                <span>{t('studio.selfHealingReady')}</span>
              </div>
            </div>
          )}
        </div>

        {/* Agent Mode Selector + Web Search Toggle */}
        <div className="mt-4 pt-3 border-t border-[#1e2330] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {([
              { id: 'autonomous', labelKey: 'studio.modeAutonomous' },
              { id: 'council', labelKey: 'studio.modeCouncil' },
              { id: 'research', labelKey: 'studio.modeResearch' },
              { id: 'code', labelKey: 'studio.modeCode' },
              { id: 'prompt_optimizer', labelKey: 'studio.modePromptPro' },
            ] as const).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setAgentMode(m.id)}
                disabled={isLoading}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border whitespace-nowrap transition-colors cursor-pointer ${
                  agentMode === m.id
                    ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200'
                    : 'bg-[#090b10] border-[#222736] text-slate-400 hover:text-slate-200'
                }`}
              >
                {t(m.labelKey)}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSearchEnabled((prev) => !prev)}
            disabled={isLoading}
            className={`min-h-[34px] px-3 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1.5 transition-colors cursor-pointer ${
              searchEnabled
                ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                : 'bg-[#090b10] border-[#222736] text-slate-400 hover:text-slate-200'
            }`}
            title={t('studio.webSearchToggleTitle')}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{searchEnabled ? t('studio.webSearchOn') : t('studio.webSearchOff')}</span>
          </button>
        </div>

        {/* Preset Selector Carousel */}
        <div className="mt-3 pt-3 border-t border-[#1e2330] flex flex-col gap-2">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-amber-400" />
            {t('studio.presetsLabel')}
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
            {COMPLEX_PRESETS.map((preset, idx) => (
              <button
                key={idx}
                onClick={() => handleSelectPreset(idx)}
                disabled={isLoading}
                className={`p-2.5 rounded-xl text-left border transition-colors cursor-pointer ${
                  selectedPresetIdx === idx
                    ? 'bg-[#090b10] border-cyan-500/60'
                    : 'bg-[#090b10]/60 border-[#222736] hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[9px] font-mono text-cyan-400 font-semibold px-1.5 py-0.5 rounded bg-cyan-950/60 border border-cyan-500/25 truncate max-w-[85%]">
                    {preset.category}
                  </span>
                </div>
                <div className="text-xs font-semibold text-slate-200 line-clamp-2">
                  {t(preset.titleKey)}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Instruction Input Area */}
        <div className="mt-3 flex flex-col gap-2">
          <div className="relative bg-[#090b10] border border-[#262c3d] focus-within:border-cyan-500/70 rounded-xl p-2.5 transition-colors">
            <textarea
              value={instructionText}
              onChange={(e) => setInstructionText(e.target.value)}
              disabled={isLoading}
              rows={4}
              placeholder={t('studio.instructionPlaceholder')}
              className="w-full bg-transparent text-slate-100 placeholder-slate-500 text-xs sm:text-sm resize-none focus:outline-none"
            />
            <div className="flex items-center justify-between mt-2 pt-2 border-t border-[#1e2330] text-xs flex-wrap gap-2">
              <span className="text-[11px] text-slate-400">
                {t('studio.engineHint')}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => triggerSelfHealing()}
                  disabled={isSelfHealingActive}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#141824] hover:bg-slate-800 border border-[#2a3042] text-orange-300 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                  title={t('studio.scanTitle')}
                >
                  <LifeBuoy className={`w-3.5 h-3.5 text-orange-400 ${isSelfHealingActive ? 'animate-spin' : ''}`} />
                  <span>{isSelfHealingActive ? t('studio.scanningBtn') : t('studio.systemScanBtn')}</span>
                </button>

                {isLoading ? (
                  <button
                    type="button"
                    onClick={handleStopDecomposition}
                    className="min-h-[36px] flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs transition-colors cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-white" />
                    <span>{t('studio.stopBtn')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleExecuteDecomposition()}
                    disabled={!instructionText.trim()}
                    className="min-h-[36px] flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-white font-bold text-xs transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-white" />
                    <span>{t('studio.executeBtn')}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Self-Healing Live Alert Banner */}
      {healingLog && (
        <div className="p-3 rounded-xl bg-[#141214] border border-orange-500/35 text-xs font-mono text-orange-200 flex items-start justify-between gap-2 animate-fadeIn">
          <div className="flex items-start gap-2">
            <LifeBuoy className={`w-4 h-4 text-orange-400 flex-shrink-0 mt-0.5 ${isSelfHealingActive ? 'animate-spin' : ''}`} />
            <div className="whitespace-pre-wrap">{healingLog}</div>
          </div>
          <button onClick={() => setHealingLog(null)} className="text-slate-400 hover:text-white text-xs cursor-pointer" aria-label={t('common.close')}>
            ✕
          </button>
        </div>
      )}

      {/* Honest Live Loading State (No simulated step timers — states render from persisted trace only) */}
      {isLoading && (
        <div className="p-4 rounded-xl bg-slate-900 border border-orange-500/40 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-xs font-semibold text-orange-300">
            <Cpu className="w-4 h-4 text-orange-400 animate-spin" />
            <span>{t('studio.executingTrace')}</span>
          </span>
          <span className="text-[11px] font-mono text-slate-400">
            {t('studio.tracePending')}
          </span>
        </div>
      )}

      {/* Main Results Display */}
      {result && !isLoading && (
        <div className="space-y-4">
          {/* Mission Core Summary Banner */}
          <div className="p-3.5 rounded-xl bg-slate-900/90 border border-indigo-500/40 flex items-start gap-3">
            <div className="p-2 rounded-lg bg-indigo-950 text-indigo-400 flex-shrink-0 mt-0.5">
              <Target className="w-4 h-4" />
            </div>
            <div className="flex-1">
              <div className="flex items-center justify-between flex-wrap gap-2 mb-0.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-400">
                  {t('studio.missionSummary')}
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-orange-950 text-orange-300 border border-orange-500/30">
                  {result.primaryModel || 'OpenAI GPT OSS 120B'}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed font-medium">
                {result.summary}
              </p>
            </div>
          </div>

          {/* Tab Navigation for Deep Dive */}
          <div className="flex items-center gap-1.5 border-b border-slate-800 pb-2 overflow-x-auto">
            {([
              { id: 'all', label: t('studio.tabAll') },
              { id: 'plan', label: t('studio.tabPlan') },
              { id: 'benchmark', label: t('studio.tabBenchmark') },
              { id: 'tasks', label: t('studio.tabTasks') },
              { id: 'entities', label: t('studio.tabEntities') },
              { id: 'audit', label: t('studio.tabAudit') },
              { id: 'fulfillment', label: t('studio.tabFulfillment') },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                  activeTab === tab.id
                    ? 'bg-orange-950 text-orange-300 border border-orange-500/50 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Section 0: Secondary Benchmark Models Showcase */}
          {(activeTab === 'all' || activeTab === 'benchmark') && (
            <div className="p-4 rounded-2xl bg-slate-900/60 border border-indigo-500/30">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1 rounded bg-indigo-950 text-indigo-400">
                    <Sliders className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-indigo-300">
                      {t('studio.secondaryModelsTitle')}
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      {t('studio.secondaryModelsDesc')}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {result.secondaryModels && result.secondaryModels.length > 0 ? (
                  result.secondaryModels.map((m, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-indigo-500/40 transition-all flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-xs font-bold text-indigo-300">{m.name}</span>
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-indigo-950 text-indigo-400 border border-indigo-500/30">
                            {t('studio.referenceNode')}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono mb-2">{m.role}</div>
                        <p className="text-xs text-slate-300 leading-relaxed italic bg-slate-900/70 p-2 rounded-lg border border-slate-800">
                          "{m.perspective}"
                        </p>
                      </div>
                    </div>
                  ))
                ) : (
                  <>
                    <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                      <div className="text-xs font-bold text-emerald-400 mb-1">🟢 Gemini 3.8 Flash</div>
                      <div className="text-[10px] text-slate-400 mb-2">Multimodal & Grounding Node</div>
                      <p className="text-xs text-slate-300 italic">
                        "{t('studio.refGeminiPerspective')}"
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                      <div className="text-xs font-bold text-purple-400 mb-1">🟣 Claude 3.7 Deep Constitutional</div>
                      <div className="text-[10px] text-slate-400 mb-2">Ethical & Safety Audit Node</div>
                      <p className="text-xs text-slate-300 italic">
                        "{t('studio.refClaudePerspective')}"
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                      <div className="text-xs font-bold text-cyan-400 mb-1">🟢 ChatGPT (GPT-4o)</div>
                      <div className="text-[10px] text-slate-400 mb-2">UX & Conversational Node</div>
                      <p className="text-xs text-slate-300 italic">
                        "{t('studio.refGptPerspective')}"
                      </p>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Section 1: Execution Plan (5-10 Step DAG) */}
          {(activeTab === 'all' || activeTab === 'plan') && (
            <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1 rounded bg-emerald-950 text-emerald-400">
                    <GitBranch className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-200">
                      {t('studio.planHeading')}
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      {t('studio.planDesc')}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] text-emerald-400 font-mono font-bold px-2 py-0.5 rounded bg-emerald-950 border border-emerald-500/30">
                  {t('studio.activeDagNodes', { count: String(result.executionPlan.length) })}
                </span>
              </div>

              <div className="space-y-2.5">
                {result.executionPlan.map((step) => (
                  <div
                    key={step.step}
                    className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/80 hover:border-emerald-500/30 transition-all flex flex-col sm:flex-row sm:items-start gap-3"
                  >
                    <div className="flex items-center gap-2 sm:flex-col sm:items-center sm:justify-center w-12 flex-shrink-0">
                      <span className="w-7 h-7 rounded-full bg-emerald-950 border border-emerald-500/50 flex items-center justify-center font-mono font-bold text-xs text-emerald-300">
                        0{step.step}
                      </span>
                      <span className="text-[9px] uppercase font-mono text-slate-500">
                        {step.phase}
                      </span>
                    </div>

                    <div className="flex-1 min-w-0">
                      <h4 className="text-xs sm:text-sm font-bold text-slate-200 mb-1">
                        {step.title}
                      </h4>
                      <p className="text-xs text-slate-400 leading-relaxed mb-2">
                        <span className="text-slate-500 font-semibold">{t('studio.logicalReasonLabel')} </span>
                        {step.reasoning}
                      </p>
                      <div className="p-2 rounded-lg bg-slate-900 border border-slate-800/80 text-[11px] text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                        <span>{t('studio.outcomeLabel')} {step.expectedOutcome}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Section 2: Atomic Tasks Decomposition */}
          {(activeTab === 'all' || activeTab === 'tasks') && (
            <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1 rounded bg-cyan-950 text-cyan-400">
                    <Layers className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-200">
                    {t('studio.tasksHeading')}
                  </h3>
                </div>
                <span className="text-[10px] text-slate-400 font-mono">
                  {t('studio.identifiedUnits', { count: String(result.atomicTasks.length) })}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {result.atomicTasks.map((task) => {
                  const tracedSubtask = persistedTrace?.subtasks.find((s) => s.id === task.id);
                  const tracedStep = persistedTrace?.steps.find((s) => s.subtaskId === task.id);
                  const renderedState = tracedSubtask?.status || tracedStep?.status || 'untraced';
                  return (
                    <div
                      key={task.id}
                      className="p-3 rounded-xl bg-slate-950/80 border border-slate-800/80 hover:border-cyan-500/30 transition-all flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-xs font-mono font-bold text-cyan-400 bg-cyan-950 px-2 py-0.5 rounded border border-cyan-500/30">
                            {task.id}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded ${
                                task.priority === 'Critical'
                                  ? 'bg-rose-950 text-rose-300 border border-rose-500/40'
                                  : 'bg-amber-950 text-amber-300 border border-amber-500/40'
                              }`}
                            >
                              {task.priority}
                            </span>
                            <span className="text-[9px] font-mono text-slate-400 bg-slate-900 px-1.5 py-0.2 rounded">
                              {task.category}
                            </span>
                          </div>
                        </div>
                        <p className="text-xs text-slate-200 font-medium leading-relaxed">
                          {task.instruction}
                        </p>
                      </div>

                      <div className="mt-2.5 pt-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-500">
                        <span className="flex items-center gap-1">
                          <GitBranch className="w-3 h-3 text-cyan-400" />
                          {t('studio.prereqLabel')}: {task.prerequisites.join(', ')}
                        </span>
                        <span className="text-emerald-400 flex items-center gap-1 font-mono">
                          <CheckCircle2 className="w-3 h-3" />
                          {t('studio.traceStateLabel')}: {renderedState}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Section 3: Entity & Constraint Matrix */}
          {(activeTab === 'all' || activeTab === 'entities') && (
            <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1 rounded bg-purple-950 text-purple-400">
                    <Target className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-200">
                    {t('studio.entitiesHeading')}
                  </h3>
                </div>
                <span className="text-[10px] text-slate-400 font-mono">
                  {t('studio.extractedCount', { count: String(result.entities.length) })}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {result.entities.map((entity, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-slate-950/80 border border-slate-800/80 hover:border-purple-500/30 transition-all"
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-bold text-purple-300">
                        {entity.name}
                      </span>
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-500/30">
                        {entity.type}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mb-1 leading-snug">
                      <span className="text-slate-500 font-medium">{t('studio.roleLabel')}: </span>
                      {entity.role}
                    </div>
                    <div className="p-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-[10px] text-amber-300/90 font-mono">
                      ⚠️ {t('studio.ruleLabel')}: {entity.constraintRule}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Section 4: Logical Reasoning & Self-Healing Audit */}
          {(activeTab === 'all' || activeTab === 'audit') && (
            <div className="p-4 rounded-2xl bg-slate-900/60 border border-amber-500/30">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-1 rounded bg-amber-950 text-amber-400">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-bold text-amber-300">
                    {t('studio.auditHeading')}
                  </h3>
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-950 text-amber-400 border border-amber-500/30 font-semibold">
                  {t('studio.validityLabel')}: {result.logicalAudit.validityScore}
                </span>
              </div>

              <div className="space-y-3">
                {/* Active Self-Healing Status Card */}
                <div className="p-3 rounded-xl bg-slate-950 border border-orange-500/30 text-xs">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-bold text-orange-400 flex items-center gap-1.5">
                      <LifeBuoy className="w-3.5 h-3.5" />
                      <span>{t('studio.selfHealingSystemTitle')}</span>
                    </span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-200 border border-slate-700">
                      {t('studio.outcomeLabel')} {result.selfHealingStatus?.health || 'unverified'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300 font-mono">
                    <div className="p-2 rounded bg-slate-900 border border-slate-800">
                      <strong>{t('studio.diagnosticEngineLabel')}:</strong> OpenAI GPT OSS 20B
                    </div>
                    <div className="p-2 rounded bg-slate-900 border border-slate-800">
                      <strong>{t('studio.commanderEngineLabel')}:</strong> OpenAI GPT OSS 120B
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                  <span className="text-[11px] font-semibold text-slate-400 block mb-1">
                    {t('studio.consistencyCheckLabel')}
                  </span>
                  <p className="text-slate-300 leading-relaxed">
                    {result.logicalAudit.consistencyCheck}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                  <span className="text-[11px] font-semibold text-amber-400 block mb-1.5">
                    {t('studio.edgeCasesLabel')}
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    {result.logicalAudit.edgeCases.map((edge, idx) => (
                      <div
                        key={idx}
                        className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-[11px] text-slate-300 flex items-start gap-1.5"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 mt-0.5" />
                        <span>{edge}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Verified Live Web Sources (if grounded) */}
          {result.sources && result.sources.length > 0 && (
            <div className="p-3.5 rounded-xl bg-[#0e1118] border border-emerald-500/30">
              <div className="text-[11px] font-bold text-emerald-300 flex items-center gap-1.5 mb-2">
                <Globe className="w-3.5 h-3.5" />
                <span>{t('studio.verifiedWebSources', { count: String(result.sources.length) })}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {result.sources.map((src, i) => (
                  <a
                    key={i}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-[#222736] hover:border-emerald-500/40 text-xs text-slate-300 hover:text-white flex items-center justify-between gap-2 truncate transition-colors"
                  >
                    <span className="truncate">{src.title || src.url}</span>
                    <ExternalLink className="w-3 h-3 text-emerald-400 shrink-0" />
                  </a>
                ))}
              </div>
            </div>
          )}

          {/* Section 5: Master Fulfillment Output */}
          {(activeTab === 'all' || activeTab === 'fulfillment') && (
            <div className="p-5 rounded-2xl bg-[#0e1118] border border-orange-500/35 shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-3 border-b border-[#1e2330]">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-xl bg-orange-950/70 border border-orange-500/35 text-orange-400">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-orange-300">
                      {t('studio.fulfillmentHeading')}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {t('studio.fulfillmentDesc')}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <VoiceReader text={result.finalFulfillment} language={language} />

                  {onAskInChat && (
                    <button
                      type="button"
                      onClick={() =>
                        onAskInChat(
                          `${t('studio.continueInChatPrefix')}\n\n${result.summary}\n\n${result.finalFulfillment.slice(0, 1200)}`
                        )
                      }
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-200 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>{t('studio.openInChat')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleDownloadMarkdown}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#141824] hover:bg-slate-800 border border-[#262c3d] text-slate-300 text-xs transition-colors cursor-pointer"
                    title={t('studio.downloadMdTitle')}
                  >
                    <Download className="w-3.5 h-3.5 text-cyan-400" />
                    <span>.MD</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyFulfillment}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#141824] hover:bg-slate-800 border border-[#262c3d] text-slate-300 text-xs transition-colors cursor-pointer"
                  >
                    {copiedFulfillment ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-400">{t('studio.copiedBtn')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-400" />
                        <span>{t('studio.copyBtn')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Formatted Markdown Content */}
              <div className="prose prose-invert max-w-none text-slate-200 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap font-sans">
                {result.finalFulfillment}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
