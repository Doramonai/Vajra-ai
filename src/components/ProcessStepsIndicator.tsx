import React, { useId, useState, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudSun,
  Code2,
  Copy,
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
  thoughtSummary?: string;
  isStreaming?: boolean;
  hasFinalText: boolean;
  thinkingLevel?: string;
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
  thoughtSummary,
  isStreaming = false,
  hasFinalText,
  thinkingLevel,
}) => {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<'thoughts' | 'steps'>(() =>
    thoughtSummary ? 'thoughts' : 'steps'
  );
  const [copiedThoughts, setCopiedThoughts] = useState(false);
  const thoughtsContainerRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  const safeSteps = steps ?? [];
  const hasThoughts = Boolean(thoughtSummary && thoughtSummary.trim().length > 0);
  const shouldRender = Boolean(isStreaming || safeSteps.length > 0 || hasThoughts);

  // Switch to thoughts tab automatically when first thought arrives during stream
  useEffect(() => {
    if (hasThoughts && userExpanded === null) {
      setActiveTab('thoughts');
    }
  }, [hasThoughts, userExpanded]);

  // Auto-scroll thoughts container while streaming
  useEffect(() => {
    if (isStreaming && thoughtsContainerRef.current) {
      thoughtsContainerRef.current.scrollTop = thoughtsContainerRef.current.scrollHeight;
    }
  }, [thoughtSummary, isStreaming]);

  if (!shouldRender) return null;

  // Auto-open while executing/streaming before the main response starts,
  // and cleanly collapse once completed unless toggled by the user.
  const isExpanded = userExpanded !== null ? userExpanded : Boolean(isStreaming && !hasFinalText);

  const runningStep = [...safeSteps].reverse().find((s) => s.status === 'running');
  const completedStepsCount = safeSteps.filter((s) => s.status !== 'running').length;
  const isDeepThinking = thinkingLevel === 'HIGH' || thinkingLevel === 'XHIGH';

  const totalLatencyMs = safeSteps.reduce(
    (sum, s) => (typeof s.latencyMs === 'number' && s.status !== 'running' ? sum + s.latencyMs : sum),
    0
  );

  const wordsCount = hasThoughts ? thoughtSummary!.trim().split(/\s+/).length : 0;

  const headerTitle =
    isStreaming && !hasFinalText
      ? runningStep?.label ||
        (hasThoughts
          ? 'गहन विचार प्रक्रिया चल रही है (Thinking)...'
          : 'विश्लेषण व निष्पादन शुरू हो रहा है...')
      : hasThoughts
      ? 'विचार प्रक्रिया व निष्पादन चरण'
      : safeSteps.length > 0
      ? 'प्रोसेसिंग व निष्पादन चरण'
      : 'विचार प्रक्रिया';

  const metaParts: string[] = [];
  if (safeSteps.length > 0) {
    metaParts.push(
      isStreaming && !hasFinalText
        ? `${completedStepsCount}/${safeSteps.length} चरण`
        : `${safeSteps.length} चरण`
    );
  }
  if (totalLatencyMs > 0 && !(isStreaming && !hasFinalText)) {
    metaParts.push(formatStepDuration(totalLatencyMs));
  }
  if (hasThoughts) {
    metaParts.push(`${wordsCount} शब्द विचार`);
  }
  if (isDeepThinking && thinkingLevel) {
    metaParts.push(`${thinkingLevel} चिंतन`);
  }

  const handleCopyThoughts = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!thoughtSummary) return;
    navigator.clipboard.writeText(thoughtSummary);
    setCopiedThoughts(true);
    setTimeout(() => setCopiedThoughts(false), 2000);
  };

  return (
    <section
      aria-label="Agent reasoning and execution steps"
      className="mb-3 rounded-2xl border border-[#232734] bg-[#0c0e14] overflow-hidden shadow-lg transition-all"
    >
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-[#0e111a] hover:bg-[#131722] transition-colors border-b border-[#1f2330]">
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-controls={panelId}
          onClick={() => setUserExpanded((prev) => !(prev ?? isExpanded))}
          className="flex-1 min-h-[40px] flex items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/70 cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {isStreaming && !hasFinalText ? (
              <div className="relative flex items-center justify-center w-5 h-5 shrink-0">
                <span className="absolute w-5 h-5 rounded-full bg-cyan-400/20 animate-ping" />
                <Brain className="w-4 h-4 text-cyan-400 animate-pulse shrink-0" aria-hidden="true" />
              </div>
            ) : hasThoughts ? (
              <Brain className="w-4 h-4 text-violet-400 shrink-0" aria-hidden="true" />
            ) : (
              <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
            )}

            <div className="min-w-0 flex flex-col">
              <span className="text-xs font-semibold text-slate-200 truncate flex items-center gap-1.5">
                <span>{headerTitle}</span>
                {isStreaming && !hasFinalText && (
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                )}
              </span>
              {metaParts.length > 0 && (
                <span className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
                  {metaParts.join(' · ')}
                </span>
              )}
            </div>
          </div>

          <span className="flex items-center gap-1 text-[11px] font-medium text-slate-400 whitespace-nowrap shrink-0">
            <span>{isExpanded ? 'छिपाएं' : 'देखें'}</span>
            {isExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            )}
          </span>
        </button>
      </div>

      {isExpanded && (
        <div id={panelId} className="px-3.5 pb-3 pt-2.5 space-y-3 bg-[#0a0c12]">
          {/* Segmented Switcher if both Thoughts & Steps are available */}
          {hasThoughts && safeSteps.length > 0 && (
            <div className="flex items-center justify-between gap-2 border-b border-[#1b1f2b] pb-2">
              <div className="flex items-center gap-1 bg-[#131620] p-1 rounded-xl border border-[#232734]">
                <button
                  type="button"
                  onClick={() => setActiveTab('thoughts')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    activeTab === 'thoughts'
                      ? 'bg-violet-600 text-white shadow-sm shadow-violet-600/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Brain className="w-3.5 h-3.5" />
                  <span>आंतरिक सोच (Thoughts)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('steps')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    activeTab === 'steps'
                      ? 'bg-cyan-600 text-white shadow-sm shadow-cyan-600/30'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5" />
                  <span>निष्पादन चरण ({safeSteps.length})</span>
                </button>
              </div>

              {activeTab === 'thoughts' && (
                <button
                  type="button"
                  onClick={handleCopyThoughts}
                  className="px-2.5 py-1 rounded-lg bg-[#141824] hover:bg-[#1c2234] border border-[#2a3044] text-[10px] font-semibold text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer transition-colors"
                  title="सोच टेक्स्ट कॉपी करें"
                >
                  {copiedThoughts ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span className="text-emerald-400">कॉपी हुआ</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3 text-slate-400" />
                      <span>कॉपी</span>
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          {/* TAB 1: Live Internal Chain of Thought Stream */}
          {(activeTab === 'thoughts' || !safeSteps.length) && hasThoughts && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
                <span className="flex items-center gap-1.5 text-violet-300">
                  <Brain className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  <span>मॉडल की वास्तविक विचार प्रक्रिया (Live Chain of Thought)</span>
                </span>
                <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                  {wordsCount} शब्द {isStreaming ? '· सोच जारी...' : '· पूर्ण'}
                </span>
              </div>

              <div
                ref={thoughtsContainerRef}
                className="max-h-64 overflow-y-auto custom-scrollbar p-3 rounded-xl bg-[#08090f] border border-[#1f2434] text-[11px] leading-relaxed text-slate-300 font-sans whitespace-pre-wrap selection:bg-violet-600/30"
              >
                {thoughtSummary}
                {isStreaming && (
                  <span className="inline-block w-2 h-3.5 ml-1 bg-cyan-400 animate-pulse align-middle" />
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Execution Timeline Steps */}
          {(activeTab === 'steps' || !hasThoughts) && (
            <div>
              {safeSteps.length > 0 ? (
                <ol className="space-y-0">
                  {safeSteps.map((step, index) => {
                    const isLast = index === safeSteps.length - 1;
                    const isRunning = step.status === 'running';
                    const isFallback = step.status === 'fallback';

                    return (
                      <li key={step.id} className="relative flex items-start justify-between gap-3 pb-2.5 last:pb-0">
                        {/* Vertical timeline connector */}
                        {!isLast && (
                          <span
                            aria-hidden="true"
                            className="absolute left-[7px] top-5 bottom-0 w-px bg-[#232734]"
                          />
                        )}

                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="mt-0.5 relative z-10 bg-[#0c0e14] rounded-full">
                            {isRunning ? (
                              <Loader2
                                className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0"
                                aria-label="In progress"
                              />
                            ) : isFallback ? (
                              <AlertTriangle
                                className="w-3.5 h-3.5 text-amber-400 shrink-0"
                                aria-label="Fallback triggered"
                              />
                            ) : (
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                                aria-label="Completed"
                              />
                            )}
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 leading-snug text-xs">
                              {getStepPhaseIcon(step.phase)}
                              <span
                                className={
                                  isRunning
                                    ? 'text-cyan-200 font-semibold'
                                    : isFallback
                                    ? 'text-amber-200 font-semibold'
                                    : 'text-slate-200 font-medium'
                                }
                              >
                                {step.label}
                              </span>
                            </div>
                            {step.detail && (
                              <p className="text-[11px] text-slate-400 mt-0.5 pl-5 break-words leading-relaxed">
                                {step.detail}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 mt-0.5 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-400">
                          {isRunning ? (
                            <span className="text-cyan-400 font-bold">सक्रिय</span>
                          ) : isFallback ? (
                            <span className="text-amber-400">
                              शिफ्ट{typeof step.latencyMs === 'number' ? ` · ${formatStepDuration(step.latencyMs)}` : ''}
                            </span>
                          ) : typeof step.latencyMs === 'number' ? (
                            <span>{formatStepDuration(step.latencyMs)}</span>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <div className="flex items-center gap-2 text-xs text-slate-400 py-1">
                  <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" aria-hidden="true" />
                  <span>प्रॉम्प्ट विश्लेषण और मॉडल कनेक्शन शुरू हो रहा है...</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
