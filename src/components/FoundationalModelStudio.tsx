import React, { useState, useEffect } from 'react';
import {
  DecompositionResult,
  Language,
} from '../types';
import { UI_STRINGS } from '../data/translations';
import { VoiceReader } from './VoiceReader';
import {
  Brain,
  Cpu,
  Layers,
  CheckCircle2,
  AlertTriangle,
  GitBranch,
  Target,
  ArrowRight,
  Sparkles,
  Copy,
  Check,
  Play,
  RotateCw,
  Terminal,
  ShieldAlert,
  Sliders,
  Maximize2,
  Clock,
  Zap,
  ShieldCheck,
  LifeBuoy,
  RefreshCw,
} from 'lucide-react';

interface FoundationalModelStudioProps {
  language: Language;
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
}) => {
  const [selectedPresetIdx, setSelectedPresetIdx] = useState(0);
  const [instructionText, setInstructionText] = useState(
    COMPLEX_PRESETS[0].instruction
  );
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<DecompositionResult | null>(null);
  const [activeTab, setActiveTab] = useState<
    'all' | 'tasks' | 'entities' | 'plan' | 'audit' | 'benchmark' | 'fulfillment'
  >('all');
  const [copiedFulfillment, setCopiedFulfillment] = useState(false);
  const [simulatedInferenceStep, setSimulatedInferenceStep] = useState(0);

  // Self-Healing Auto-Fix Trigger State
  const [isSelfHealingActive, setIsSelfHealingActive] = useState(false);
  const [healingLog, setHealingLog] = useState<string | null>(null);

  const t = UI_STRINGS[language];

  // Execute decomposition using OpenAI GPT OSS 120B Primary Engine
  const handleExecuteDecomposition = async (customText?: string) => {
    const textToRun = (customText || instructionText).trim();
    if (!textToRun || isLoading) return;

    setIsLoading(true);
    setSimulatedInferenceStep(1);

    // Progressive step indicator simulation
    const interval = setInterval(() => {
      setSimulatedInferenceStep((prev) => (prev < 5 ? prev + 1 : prev));
    }, 900);

    try {
      const response = await fetch('/api/foundational-model/decompose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction: textToRun,
          language,
        }),
      });

      if (!response.ok) {
        throw new Error(`Failed to decompose: ${response.status}`);
      }

      const data: DecompositionResult = await response.json();
      setResult(data);
      setSimulatedInferenceStep(5);
    } catch (err: any) {
      console.error('Error during decomposition:', err);
      // Trigger Self-Healing Commander automatically if error occurs
      triggerSelfHealing(err.message || 'Decomposition network fault');
    } finally {
      clearInterval(interval);
      setIsLoading(false);
    }
  };

  // Run initial preset on first render if no result
  useEffect(() => {
    if (!result) {
      handleExecuteDecomposition(COMPLEX_PRESETS[0].instruction);
    }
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
    setTimeout(() => setCopiedFulfillment(false), 2000);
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
      const trimmedCtx = typeof errorCtx === 'string' ? errorCtx.trim() : '';
      if (!trimmedCtx) {
        const scanRes = await fetch('/api/diagnostics/scan');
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

      const res = await fetch('/api/self-healing/auto-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          errorContext: trimmedCtx,
          component: 'DAG Reasoner Core',
        }),
      });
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
      setTimeout(() => setIsSelfHealingActive(false), 4500);
    }
  };

  return (
    <div className="flex flex-col gap-5 text-slate-100">
      {/* Foundational Model Header HUD - Powered by OpenAI GPT OSS 120B */}
      <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950/40 to-slate-900 border border-cyan-500/30 shadow-xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-wrap items-center justify-between gap-3 relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-cyan-500 via-indigo-500 to-purple-600 p-0.5 shadow-lg shadow-cyan-500/20">
              <div className="w-full h-full bg-slate-950 rounded-[14px] flex items-center justify-center">
                <Brain className="w-6 h-6 text-cyan-400 animate-pulse" />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg sm:text-xl font-bold bg-gradient-to-r from-cyan-300 via-white to-purple-300 bg-clip-text text-transparent">
                  {language === 'hi'
                    ? 'DAG रीज़नर - OpenAI GPT OSS 120B मास्टर इंजन'
                    : 'DAG Reasoner Studio - OpenAI GPT OSS 120B Engine'}
                </h2>
                <span className="text-[10px] uppercase font-bold tracking-wider px-2.5 py-0.5 rounded-full bg-orange-950 border border-orange-500/50 text-orange-300 shadow-sm">
                  ⚡ Primary Model: OpenAI GPT OSS 120B
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {language === 'hi'
                  ? 'मुख्य रीज़निंग क्लस्टर: OpenAI GPT OSS 120B (मास्टर रीज़नर) एवं Google Gemini 4 Hydrogen (फास्ट वेरिफिकेशन नोड)।'
                  : 'Main reasoning cluster powered by OpenAI GPT OSS 120B (Master Reasoner) & Google Gemini 4 Hydrogen (Fast Verification Node).'}
              </p>
            </div>
          </div>

          {/* Model Status Metrics & Self-Healing Badge */}
          {result && (
            <div className="flex items-center gap-2 text-xs flex-wrap">
              <div className="px-3 py-1.5 rounded-xl bg-slate-950/80 border border-slate-800 text-slate-300 flex items-center gap-1.5 font-mono">
                <Clock className="w-3.5 h-3.5 text-cyan-400" />
                <span>{result.diagnostics.latencyMs}ms</span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-slate-950/80 border border-emerald-500/30 text-emerald-400 flex items-center gap-1.5 font-mono">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{result.diagnostics.subTasksResolved} DAG Steps</span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-slate-950/80 border border-orange-500/40 text-orange-300 flex items-center gap-1.5 font-mono">
                <ShieldCheck className="w-3.5 h-3.5 text-orange-400" />
                <span>Self-Healing: Active (GPT OSS 20B/120B)</span>
              </div>
            </div>
          )}
        </div>

        {/* Preset Selector Carousel */}
        <div className="mt-4 pt-3 border-t border-slate-800/80 flex flex-col gap-2">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-amber-400" />
            {language === 'hi'
              ? 'जटिल बहु-चरणीय निर्देश टेस्ट प्रीसेट्स (5-10 Step Reasoner Tests):'
              : 'Complex Multi-Part Presets to Test (5-10 Step Reasoner Tests):'}
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
            {COMPLEX_PRESETS.map((preset, idx) => (
              <button
                key={idx}
                onClick={() => handleSelectPreset(idx)}
                disabled={isLoading}
                className={`p-2.5 rounded-xl text-left border transition-all ${
                  selectedPresetIdx === idx
                    ? 'bg-slate-950 border-cyan-500 shadow-md shadow-cyan-500/10 ring-1 ring-cyan-500/30'
                    : 'bg-slate-950/40 border-slate-800/80 hover:bg-slate-900/60 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[9px] font-mono text-cyan-400 font-semibold px-1.5 py-0.2 rounded bg-cyan-950 border border-cyan-500/30 truncate max-w-[80%]">
                    {preset.category}
                  </span>
                  {selectedPresetIdx === idx && (
                    <span className="w-2 h-2 rounded-full bg-cyan-400 flex-shrink-0" />
                  )}
                </div>
                <div className="text-xs font-semibold text-slate-200 line-clamp-2">
                  {language === 'hi' ? preset.titleHi : preset.titleEn}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Instruction Input Area */}
        <div className="mt-4 flex flex-col gap-2">
          <div className="relative bg-slate-950 border border-slate-700/80 focus-within:border-cyan-500 rounded-xl p-2.5 transition-all">
            <textarea
              value={instructionText}
              onChange={(e) => setInstructionText(e.target.value)}
              disabled={isLoading}
              rows={4}
              placeholder="कपड़ों की वेबसाइट, सिस्टम आर्किटेक्चर या किसी भी जटिल सवाल को यहां दर्ज करें..."
              className="w-full bg-transparent text-slate-100 placeholder-slate-500 text-xs sm:text-sm resize-none focus:outline-none"
            />
            <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-800 text-xs flex-wrap gap-2">
              <span className="text-[11px] text-slate-400">
                {language === 'hi'
                  ? 'OpenAI GPT OSS 120B मॉडल निर्देशों को 5-10 चरणों में तोड़कर गहन तर्क और समाधान देगा।'
                  : 'OpenAI GPT OSS 120B will parse requirements, form a 5-10 step DAG & synthesize master solution.'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => triggerSelfHealing()}
                  disabled={isSelfHealingActive}
                  className="px-2.5 py-1.5 rounded-lg bg-orange-950/60 hover:bg-orange-900/80 border border-orange-500/40 text-orange-300 font-semibold text-xs flex items-center gap-1 transition-all"
                  title="Test Self-Healing System (GPT OSS 20B/120B)"
                >
                  <LifeBuoy className={`w-3.5 h-3.5 text-orange-400 ${isSelfHealingActive ? 'animate-spin' : ''}`} />
                  <span>{isSelfHealingActive ? 'हीलिंग जारी...' : 'सेल्फ-हीलिंग टेस्ट'}</span>
                </button>

                <button
                  onClick={() => handleExecuteDecomposition()}
                  disabled={isLoading || !instructionText.trim()}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-gradient-to-r from-orange-500 via-indigo-600 to-cyan-500 hover:from-orange-400 hover:to-cyan-400 text-white font-bold text-xs shadow-md shadow-orange-500/20 transition-all disabled:opacity-50"
                >
                  {isLoading ? (
                    <>
                      <RotateCw className="w-3.5 h-3.5 animate-spin" />
                      <span>{language === 'hi' ? 'GPT OSS 120B रीज़निंग जारी...' : 'GPT OSS 120B Decomposing...'}</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 fill-white" />
                      <span>{language === 'hi' ? 'विश्लेषण व 120B निष्पादन' : 'Decompose & Execute'}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Self-Healing Live Alert Banner */}
      {healingLog && (
        <div className="p-3 rounded-xl bg-orange-950/40 border border-orange-500/40 text-xs font-mono text-orange-200 flex items-start justify-between gap-2 animate-fadeIn">
          <div className="flex items-start gap-2">
            <LifeBuoy className="w-4 h-4 text-orange-400 flex-shrink-0 mt-0.5 animate-spin" />
            <div className="whitespace-pre-wrap">{healingLog}</div>
          </div>
          <button onClick={() => setHealingLog(null)} className="text-slate-400 hover:text-white text-xs">
            ✕
          </button>
        </div>
      )}

      {/* Inference Step Visualizer Animation */}
      {isLoading && (
        <div className="p-4 rounded-xl bg-slate-900 border border-orange-500/40 flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs font-semibold text-orange-300">
            <span className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-orange-400 animate-spin" />
              <span>
                {language === 'hi'
                  ? 'OpenAI GPT OSS 120B DAG रीज़निंग पाइपलाइन सक्रिय है...'
                  : 'OpenAI GPT OSS 120B Master Reasoning Active...'}
              </span>
            </span>
            <span className="font-mono text-slate-400">Step {simulatedInferenceStep} of 5</span>
          </div>

          <div className="grid grid-cols-5 gap-1.5">
            {[
              { num: 1, label: 'Requirement Tokenizer' },
              { num: 2, label: 'Entity Matrix' },
              { num: 3, label: 'Logical Audit' },
              { num: 4, label: '5-10 Step DAG Plan' },
              { num: 5, label: 'GPT OSS 120B Synthesis' },
            ].map((st) => (
              <div
                key={st.num}
                className={`p-2 rounded-lg text-center border transition-all ${
                  simulatedInferenceStep >= st.num
                    ? 'bg-orange-950/60 border-orange-500 text-orange-300 font-bold'
                    : 'bg-slate-950 border-slate-800 text-slate-600'
                }`}
              >
                <div className="text-[10px] font-mono">0{st.num}</div>
                <div className="text-[10px] truncate">{st.label}</div>
              </div>
            ))}
          </div>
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
            {[
              { id: 'all', label: language === 'hi' ? '🔍 संपूर्ण दृश्य' : '🔍 Complete View' },
              { id: 'plan', label: language === 'hi' ? '🗺️ 5-10 चरण निष्पादन DAG' : '🗺️ 5-10 Step DAG Plan' },
              { id: 'benchmark', label: language === 'hi' ? '📊 द्वितीयक मॉडल्स तुलना' : '📊 Secondary Models Benchmark' },
              { id: 'tasks', label: language === 'hi' ? '🧩 अण्विक सब-टास्क' : '🧩 Sub-Tasks' },
              { id: 'entities', label: language === 'hi' ? '🏷️ तत्व व मैट्रिक्स' : '🏷️ Entities' },
              { id: 'audit', label: language === 'hi' ? '⚖️ तार्किक संगति व सेल्फ-हीलिंग' : '⚖️ Logic Audit & Healing' },
              { id: 'fulfillment', label: labelFulfillment(language) },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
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
                        "मल्टीमॉडल इन्वेंटरी इमेज एनालिसिस और टेलवी (Tavily) सर्च ग्राउंडिंग द्वारा लाइव फैक्ट चेक प्रदान करता है।"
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
                {result.atomicTasks.map((task) => (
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
                      <span className="text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        Status: {task.status}
                      </span>
                    </div>
                  </div>
                ))}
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
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-500/30">
                      Status: Nominal 🟢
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

          {/* Section 5: Master Fulfillment Output */}
          {(activeTab === 'all' || activeTab === 'fulfillment') && (
            <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900 border-2 border-orange-500/40 shadow-2xl">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-xl bg-orange-950 border border-orange-500/40 text-orange-400">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-orange-300">
                      {language === 'hi'
                        ? '5. अंतिम संपूर्ण समाधान (OpenAI GPT OSS 120B Master Fulfillment)'
                        : '5. Comprehensive Master Solution Fulfillment'}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {language === 'hi'
                        ? 'सभी बाधाओं, 5-10 चरणों और सब-टास्क्स को पूर्ण रूप से संतुष्ट करता हुआ आधिकारिक आउटपुट।'
                        : 'Authoritative output resolving every atomic constraint and requirement.'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <VoiceReader text={result.finalFulfillment} language={language} />

                  <button
                    onClick={handleCopyFulfillment}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition-colors"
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
