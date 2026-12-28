import React, { useState } from 'react';
import { AgentStep, Language } from '../types';
import { UI_STRINGS } from '../data/translations';
import { useI18n } from '../i18n';
import { ChevronDown, ChevronUp, Cpu, CheckCircle2, Clock } from 'lucide-react';

interface ThoughtTraceProps {
  steps: AgentStep[];
  executionTimeMs: number;
  confidenceScore: string;
  language: Language;
}

export const ThoughtTrace: React.FC<ThoughtTraceProps> = ({
  steps,
  executionTimeMs,
  confidenceScore,
  language,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const t = UI_STRINGS[language];
  const { t: tr } = useI18n();

  if (!steps || steps.length === 0) return null;

  return (
    <div className="my-3 rounded-xl border border-cyan-500/30 bg-slate-950/70 overflow-hidden shadow-sm">
      {/* Header / Toggle */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between px-3.5 py-2.5 bg-slate-900/60 hover:bg-slate-900 text-left transition-colors"
      >
        <div className="flex items-center gap-2">
          <div className="p-1 rounded-md bg-cyan-950 border border-cyan-500/40 text-cyan-400">
            <Cpu className="w-3.5 h-3.5" />
          </div>
          <span className="text-xs font-semibold text-cyan-300">
            {t.traceTitle} ({steps.length} {tr('common.steps')})
          </span>
          <span className="text-[10px] text-slate-400 flex items-center gap-1 bg-slate-800/80 px-2 py-0.5 rounded-full">
            <Clock className="w-3 h-3 text-slate-400" />
            {(executionTimeMs / 1000).toFixed(2)}s
          </span>
          <span className="text-[10px] text-emerald-400 bg-emerald-950/60 border border-emerald-500/30 px-2 py-0.5 rounded-full font-medium">
            {t.confidence}: {confidenceScore}
          </span>
        </div>

        <div className="flex items-center gap-1 text-slate-400 text-xs">
          <span>{isOpen ? tr('common.hide') : tr('common.expand')}</span>
          {isOpen ? (
            <ChevronUp className="w-4 h-4 text-cyan-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          )}
        </div>
      </button>

      {/* Expanded Step Pipeline */}
      {isOpen && (
        <div className="p-3.5 border-t border-slate-800/80 space-y-2.5 bg-slate-950/90 text-xs">
          {steps.map((step) => (
            <div
              key={step.step}
              className="flex items-start gap-2.5 p-2 rounded-lg bg-slate-900/40 border border-slate-800/60 hover:border-cyan-500/30 transition-colors"
            >
              <div className="flex-shrink-0 mt-0.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-200">
                    {step.step}. {step.title}
                  </span>
                  <span className="text-[10px] font-mono text-cyan-400/80">
                    +{step.time}ms
                  </span>
                </div>
                <p className="text-slate-400 mt-0.5 text-[11px] leading-relaxed">
                  {step.detail}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
