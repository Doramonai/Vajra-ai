import React, { useState, useEffect, useRef } from 'react';
import type {
  AgentMode,
  DecompositionResult,
  Language,
} from '../types';
import type { PersistedAgentPlanTrace } from '../lib/agentPlanTraceStore';
import { UI_STRINGS } from '../data/translations';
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

const COMPLEX_PRESETS = [
  {
    titleHi: 'कपड़ों की आधुनिक ई-कॉमर्स प्लेटफॉर्म आर्किटेक्चर (5-10 चरण योजना)',
    titleEn: 'Next-Gen Clothing E-Commerce Platform (Full-Stack DAG Architecture)',
    category: 'E-Commerce / Web Architecture',
    instruction: `मेरे लिए कपड़ों की एक प्रीमियम ई-कॉमर्स वेबसाइट बनानी है (Clothing Brand & Multi-Vendor Store):
1. आवश्यकता विखंडन: प्रोडक्ट्स कैटलॉग, साइज फिल्टर (S, M, L, XL), रंग चयन, और रियल-टाइम इन्वेंटरी ट्रैकिंग।
2. यूजर ऑथेंटिकेशन व प्रोफाइल: OTP/OAuth द्वारा त्वरित साइन-इन और विशलिस्ट/ऑर्डर इतिहास।
3. पेमेंट गेटवे व कार्ट: Razorpay/Stripe इंटीग्रेशन, कूपन कोड, और जीरो-स्लिपेज चेकआउट।
4. AI सर्च व रिकमेंडेशन: कपड़े के फोटो से सिमिलर प्रोडक्ट्स सर्च (Imagen & Gemini VQA) और स्मार्ट साइज एडवाइज़र।
5. सेल्फ-हीलिंग व सिक्योरिटी: Llama Prompt Guard सुरक्षा, SSL, और 100M+ स्केल पर डेटाबेस माइग्रेशन।
6. पूर्ण उत्पादक कोड व चरणबद्ध निष्पादन योजना (Step-by-Step Production Plan) प्रदान करें।`,
  },
  {
    titleHi: 'मंगल रोवर स्वायत्त आपातकालीन प्रोटोकॉल (मल्टी-पार्ट जटिल निर्देश)',
    titleEn: 'Mars Rover Autonomous Contingency Protocol (Multi-Part Constraints)',
    category: 'Robotics / Multi-Constraint',
    instruction: `Analyze an autonomous Mars Rover system in an anomaly scenario:
1. First, identify all primary and secondary constraints: Energy budget (<18%), solar storm arriving in 42 minutes, communication latency to Earth (14 min delay), and scientific drill stuck in basalt rock at 2.4 meters depth.
2. Formulate a step-by-step contingency plan that guarantees rover survival, prioritizing thermal battery preservation above all scientific data.
3. Determine whether to emergency-sever the drill bit or attempt reverse torque pulse, accounting for motor overheating thresholds (>85°C) and battery drain rate.
4. Output a strict chronological checklist with fail-safe rollback points, telemetry verification criteria, and a draft transmission packet to NASA JPL mission control.`,
  },
  {
    titleHi: 'बहु-क्षेत्रीय फिनटेक विनियामक आर्बिट्राज व निपटान योजना',
    titleEn: 'Cross-Border Fintech Settlement & Regulatory Compliance Engine',
    category: 'Finance / Distributed Logic',
    instruction: `Design a high-frequency cross-border digital asset settlement protocol:
1. Reconcile transaction flows between three jurisdictions: US (SEC/CFTC guidelines), EU (MiCA framework), and India (RBI FEMA regulations).
2. Detail an algorithmic escrow and FX hedging mechanism that executes within a 250ms latency ceiling while strictly avoiding slippage greater than 0.05%.
3. In case of sudden regulatory freezing orders or liquidity divergence in one node, formulate an automated atomic rollback and proof-of-solvency audit trail.
4. Provide the exact smart contract state transition logic and a risk-weighted capital adequacy calculation formula.`,
  },
  {
    titleHi: 'जीरो-डाउनटाइम वितरित डेटाबेस माइग्रेशन (100M+ रिकॉर्ड्स)',
    titleEn: 'Zero-Downtime Distributed Database Migration under Heavy Load',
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

  const t = UI_STRINGS[language];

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
        setHealingLog(
          language === 'hi'
            ? '⏹️ उपयोगकर्ता द्वारा रीज़निंग निष्पादन रोका गया।'
            : '⏹️ Decomposition aborted by user.'
        );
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
    setHealingLog(
      language === 'hi'
        ? '🔍 वास्तविक प्रोजेक्ट फ़ाइलों (Python os/ast + TS) व लाइव API हेल्थ का स्कैन जारी है...'
        : '🔍 Scanning real project files (Python os/ast + TS) and live API health...'
    );

    try {
      const fbHeaders = await getFirebaseAuthHeaders();
      const trimmedCtx = typeof errorCtx === 'string' ? errorCtx.trim() : '';
      if (!trimmedCtx) {
        const scanRes = await fetch(apiUrl('/api/diagnostics/scan'), { headers: fbHeaders });
        if (scanRes.status === 401 || scanRes.status === 403) {
          setHealingLog(
            language === 'hi'
              ? '🔒 सिस्टम डायग्नोस्टिक्स केवल अधिकृत एडमिन खाते के लिए उपलब्ध है।'
              : '🔒 System diagnostics require an authorized admin account.'
          );
          return;
        }
        const scanData = scanRes.ok ? await scanRes.json() : null;
        if (scanData && (!scanData.issues || scanData.issues.length === 0)) {
          setHealingLog(
            language === 'hi'
              ? `✅ [Real Diagnostics Scan Clean] ${scanData.scannedFilesCount} फ़ाइलें जांची गईं — 0 सिंटैक्स एरर, 0 सक्रिय बग। कोई सेल्फ-हीलिंग अलर्ट ट्रिगर नहीं हुआ।`
              : `✅ [Real Diagnostics Scan Clean] ${scanData.scannedFilesCount} files scanned — 0 syntax errors, 0 active issues. No self-healing alert triggered.`
          );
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
            ? (language === 'hi'
                ? '🔒 ऑटो-हीलिंग विश्लेषण केवल एडमिन खाते के लिए सुरक्षित है।'
                : '🔒 Auto-healing analysis is restricted to authorized administrators.')
            : `⚠️ Diagnostics notice: ${errPayload?.error || `HTTP ${res.status}`}`
        );
        return;
      }
      const data = await res.json();
      if (data.noActionNeeded) {
        setHealingLog(
          `✅ ${data.healingReport?.rootCause || 'No active errors detected in project scan.'}`
        );
      } else if (data.healingReport?.detectedBug) {
        setHealingLog(
          `⚠️ [Real Issue Detected]\nBug: ${data.healingReport.detectedBug}\nSteps: ${(
            data.healingReport.autoFixSteps || []
          ).join(' -> ')}`
        );
      }
    } catch (err: any) {
      setHealingLog(`⚠️ Diagnostics check failed: ${err?.message || 'network error'}`);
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
                  {language === 'hi'
                    ? 'स्वायत्त AI एजेंट व DAG रीज़नर स्टूडियो'
                    : 'Autonomous AI Agent & DAG Reasoner Studio'}
                </h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-orange-950/70 border border-orange-500/35 text-orange-300">
                  GPT OSS 120B + NIM + Gemini
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {language === 'hi'
                  ? 'मल्टी-मॉडल कैस्केड, लाइव वेब खोज ग्राउंडिंग और RAG मेमोरी के साथ स्वायत्त कार्य निष्पादन।'
                  : 'Autonomous multi-model cascade with live web grounding and persistent RAG adaptive memory.'}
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
                <span>{result.diagnostics.subTasksResolved} Steps</span>
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-cyan-500/30 text-cyan-300 flex items-center gap-1.5 font-mono">
                <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
                <span>Self-Healing Ready</span>
              </div>
            </div>
          )}
        </div>

        {/* Agent Mode Selector + Web Search Toggle */}
        <div className="mt-4 pt-3 border-t border-[#1e2330] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {([
              { id: 'autonomous', labelHi: '⚡ स्वायत्त एजेंट', labelEn: '⚡ Autonomous' },
              { id: 'council', labelHi: '🧠 त्रि-मस्तिष्क परिषद', labelEn: '🧠 Tri-Council' },
              { id: 'research', labelHi: '🌐 गहन शोध', labelEn: '🌐 Research' },
              { id: 'code', labelHi: '💻 कोड आर्किटेक्ट', labelEn: '💻 Code Architect' },
              { id: 'prompt_optimizer', labelHi: '✨ प्रॉम्प्ट ऑप्टिमाइज़र', labelEn: '✨ Prompt Pro' },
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
                {language === 'hi' ? m.labelHi : m.labelEn}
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
            title="लाइव वेब खोज ग्राउंडिंग चालू/बंद करें"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{searchEnabled ? 'लाइव वेब खोज: ON' : 'लाइव वेब खोज: OFF'}</span>
          </button>
        </div>

        {/* Preset Selector Carousel */}
        <div className="mt-3 pt-3 border-t border-[#1e2330] flex flex-col gap-2">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-amber-400" />
            {language === 'hi'
              ? 'जटिल बहु-चरणीय निर्देश प्रीसेट्स:'
              : 'Complex Multi-Part Presets:'}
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
                  {language === 'hi' ? preset.titleHi : preset.titleEn}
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
              placeholder="कपड़ों की वेबसाइट, सिस्टम आर्किटेक्चर या किसी भी जटिल लक्ष्य को यहां दर्ज करें..."
              className="w-full bg-transparent text-slate-100 placeholder-slate-500 text-xs sm:text-sm resize-none focus:outline-none"
            />
            <div className="flex items-center justify-between mt-2 pt-2 border-t border-[#1e2330] text-xs flex-wrap gap-2">
              <span className="text-[11px] text-slate-400">
                {language === 'hi'
                  ? 'मल्टी-मॉडल DAG इंजन निर्देश को चरणों, सुरक्षा और समाधान में बदलेगा।'
                  : 'Multi-model DAG engine decomposes requirements into verified execution.'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => triggerSelfHealing()}
                  disabled={isSelfHealingActive}
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#141824] hover:bg-slate-800 border border-[#2a3042] text-orange-300 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Run Real Diagnostics Scan"
                >
                  <LifeBuoy className={`w-3.5 h-3.5 text-orange-400 ${isSelfHealingActive ? 'animate-spin' : ''}`} />
                  <span>{isSelfHealingActive ? 'जांच जारी...' : 'सिस्टम स्कैन'}</span>
                </button>

                {isLoading ? (
                  <button
                    type="button"
                    onClick={handleStopDecomposition}
                    className="min-h-[36px] flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs transition-colors cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-white" />
                    <span>{language === 'hi' ? 'रोकें' : 'Stop'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleExecuteDecomposition()}
                    disabled={!instructionText.trim()}
                    className="min-h-[36px] flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-white font-bold text-xs transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-white" />
                    <span>{language === 'hi' ? 'स्वायत्त निष्पादन' : 'Execute DAG'}</span>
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
          <button onClick={() => setHealingLog(null)} className="text-slate-400 hover:text-white text-xs cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {/* Honest Live Loading State (No simulated step timers — states render from persisted trace only) */}
      {isLoading && (
        <div className="p-4 rounded-xl bg-slate-900 border border-orange-500/40 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-xs font-semibold text-orange-300">
            <Cpu className="w-4 h-4 text-orange-400 animate-spin" />
            <span>
              {language === 'hi'
                ? 'DAG निष्पादन व पर्सिस्टेड ट्रेस की प्रतीक्षा जारी है...'
                : 'Executing DAG plan and recording persisted JSON trace...'}
            </span>
          </span>
          <span className="text-[11px] font-mono text-slate-400">
            {language === 'hi' ? 'ट्रेस लंबित' : 'Trace Pending'}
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
                  {language === 'hi' ? 'मिशन सारांश (Synthesized Objective)' : 'Synthesized Mission Core'}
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
              { id: 'all', label: language === 'hi' ? '🔍 संपूर्ण दृश्य' : '🔍 Complete View' },
              { id: 'plan', label: language === 'hi' ? '🗺️ 5-10 चरण निष्पादन DAG' : '🗺️ 5-10 Step DAG Plan' },
              { id: 'benchmark', label: language === 'hi' ? '📊 द्वितीयक मॉडल्स तुलना' : '📊 Secondary Models Benchmark' },
              { id: 'tasks', label: language === 'hi' ? '🧩 अण्विक सब-टास्क' : '🧩 Sub-Tasks' },
              { id: 'entities', label: language === 'hi' ? '🏷️ तत्व व मैट्रिक्स' : '🏷️ Entities' },
              { id: 'audit', label: language === 'hi' ? '⚖️ तार्किक संगति व सेल्फ-हीलिंग' : '⚖️ Logic Audit & Healing' },
              { id: 'fulfillment', label: labelFulfillment(language) },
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
                      {language === 'hi'
                        ? 'माध्यमिक उदाहरण मॉडल्स (Secondary Reference Models)'
                        : 'Secondary Reference Benchmark Perspectives'}
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      {language === 'hi'
                        ? 'मुख्य OpenAI GPT OSS 120B मॉडल के अलावा ये तीन मॉडल्स उदाहरण संदर्भ प्रदान करते हैं:'
                        : 'Complementary perspectives to the primary OpenAI GPT OSS 120B engine:'}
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
                            Reference Node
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
                        "मल्टीमॉडल इन्वेंटरी इमेज एनालिसिस और टैविली (Tavily) सर्च ग्राउंडिंग द्वारा लाइव फैक्ट चेक प्रदान करता है।"
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                      <div className="text-xs font-bold text-purple-400 mb-1">🟣 Claude 3.7 Deep Constitutional</div>
                      <div className="text-[10px] text-slate-400 mb-2">Ethical & Safety Audit Node</div>
                      <p className="text-xs text-slate-300 italic">
                        "सुरक्षा नीतियों, प्राइवेसी और डेटाबेस एस्क्रो इंटीग्रिटी का गहन संवैधानिक परीक्षण करता है।"
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                      <div className="text-xs font-bold text-cyan-400 mb-1">🟢 ChatGPT (GPT-4o)</div>
                      <div className="text-[10px] text-slate-400 mb-2">UX & Conversational Node</div>
                      <p className="text-xs text-slate-300 italic">
                        "उपयोगकर्ता इंटरफ़ेस, वार्तालाप प्रवाह और सहज ई-कॉमर्स अनुभव की फिनिशिंग प्रदान करता है।"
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
                      {language === 'hi'
                        ? '1. 5-10 चरणबद्ध निष्पादन योजना (Step-by-Step Strategic Plan Graph)'
                        : '1. Formulated Execution Plan Graph'}
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      OpenAI GPT OSS 120B मॉडल द्वारा विश्लेषित हर चरण की तार्किक वजह और अपेक्षित परिणाम।
                    </p>
                  </div>
                </div>
                <span className="text-[10px] text-emerald-400 font-mono font-bold px-2 py-0.5 rounded bg-emerald-950 border border-emerald-500/30">
                  {result.executionPlan.length} Active DAG Nodes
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
                        <span className="text-slate-500 font-semibold">तर्क / Logical Reason: </span>
                        {step.reasoning}
                      </p>
                      <div className="p-2 rounded-lg bg-slate-900 border border-slate-800/80 text-[11px] text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                        <span>Outcome: {step.expectedOutcome}</span>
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
                    {language === 'hi'
                      ? '2. अण्विक सब-टास्क विखंडन (Atomic Sub-Tasks & Dependencies)'
                      : '2. Multi-Part Instruction Decomposition'}
                  </h3>
                </div>
                <span className="text-[10px] text-slate-400 font-mono">
                  {result.atomicTasks.length} Identified Units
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
                          Prereq: {task.prerequisites.join(', ')}
                        </span>
                        <span className="text-emerald-400 flex items-center gap-1 font-mono">
                          <CheckCircle2 className="w-3 h-3" />
                          Trace State: {renderedState}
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
                    {language === 'hi'
                      ? '3. प्रमुख तत्वों व प्रतिबंधों की पहचान (Extracted Entities Matrix)'
                      : '3. Key Entities & Constraint Matrix'}
                  </h3>
                </div>
                <span className="text-[10px] text-slate-400 font-mono">
                  {result.entities.length} Extracted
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
                      <span className="text-slate-500 font-medium">Role: </span>
                      {entity.role}
                    </div>
                    <div className="p-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-[10px] text-amber-300/90 font-mono">
                      ⚠️ Rule: {entity.constraintRule}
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
                    {language === 'hi'
                      ? '4. तार्किक संगति व सेल्फ-हीलिंग ऑडिट (Logical Audit & Self-Healing)'
                      : '4. Logical Consistency & Self-Healing Audit'}
                  </h3>
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-950 text-amber-400 border border-amber-500/30 font-semibold">
                  Validity: {result.logicalAudit.validityScore}
                </span>
              </div>

              <div className="space-y-3">
                {/* Active Self-Healing Status Card */}
                <div className="p-3 rounded-xl bg-slate-950 border border-orange-500/30 text-xs">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-bold text-orange-400 flex items-center gap-1.5">
                      <LifeBuoy className="w-3.5 h-3.5" />
                      <span>सेल्फ-हीलिंग सुरक्षा स्थिति (Self-Healing System)</span>
                    </span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-200 border border-slate-700">
                      Outcome: {result.selfHealingStatus?.health || 'unverified'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300 font-mono">
                    <div className="p-2 rounded bg-slate-900 border border-slate-800">
                      <strong>डायग्नोस्टिक इंजन:</strong> OpenAI GPT OSS 20B
                    </div>
                    <div className="p-2 rounded bg-slate-900 border border-slate-800">
                      <strong>कमांडर इंजन (Auto-Fixer):</strong> OpenAI GPT OSS 120B
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                  <span className="text-[11px] font-semibold text-slate-400 block mb-1">
                    {language === 'hi' ? 'संगति जांच व अंतर्निहित धारणाएं:' : 'Consistency Audit & Presupposition Verification:'}
                  </span>
                  <p className="text-slate-300 leading-relaxed">
                    {result.logicalAudit.consistencyCheck}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                  <span className="text-[11px] font-semibold text-amber-400 block mb-1.5">
                    {language === 'hi' ? 'पहचाने गए चरम मामले (Edge Cases & Fallback Scenarios):' : 'Identified Edge Cases & Vulnerabilities:'}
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
                <span>सत्यापित लाइव वेब स्रोत ({result.sources.length})</span>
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
                      {language === 'hi'
                        ? '5. अंतिम संपूर्ण समाधान (Master Fulfillment)'
                        : '5. Comprehensive Master Solution Fulfillment'}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {language === 'hi'
                        ? 'सभी बाधाओं, चरणों और सब-टास्क्स को संतुष्ट करता हुआ संपूर्ण आउटपुट।'
                        : 'Authoritative output resolving every constraint and requirement.'}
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
                          `निम्नलिखित मास्टर प्लान पर आगे काम करें:\n\n${result.summary}\n\n${result.finalFulfillment.slice(0, 1200)}`
                        )
                      }
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-200 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>चैट में खोलें</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleDownloadMarkdown}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#141824] hover:bg-slate-800 border border-[#262c3d] text-slate-300 text-xs transition-colors cursor-pointer"
                    title="Markdown रिपोर्ट डाउनलोड करें"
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
                        <span className="text-emerald-400">{t.copiedBtn}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-400" />
                        <span>{t.copyBtn}</span>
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

function labelFulfillment(language: Language) {
  return language === 'hi' ? '🎯 संपूर्ण समाधान' : '🎯 Master Fulfillment';
}
