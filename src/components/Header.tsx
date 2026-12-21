import React, { useState, useEffect } from 'react';
import {
  Cpu,
  Globe,
  Radio,
  Sparkles,
  Info,
  Trash2,
  CheckCircle2,
  Layers,
  HelpCircle,
  X,
  Youtube,
} from 'lucide-react';
import { Language, AppViewMode } from '../types';
import { UI_STRINGS } from '../data/translations';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { Brain, MessageSquare, Zap } from 'lucide-react';

interface HeaderProps {
  appName?: string;
  language: Language;
  onLanguageChange: (lang: Language) => void;
  searchEnabled: boolean;
  onToggleSearch: () => void;
  onClearChat: () => void;
  viewMode: AppViewMode;
  onViewModeChange: (mode: AppViewMode) => void;
  onOpenYouTubeHub?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  appName,
  language,
  onLanguageChange,
  searchEnabled,
  onToggleSearch,
  onClearChat,
  viewMode,
  onViewModeChange,
  onOpenYouTubeHub,
}) => {
  const [showInfoModal, setShowInfoModal] = useState(false);
  const t = UI_STRINGS[language];
  const brand = resolveActiveBrandIdentity(appName);

  useEffect(() => {
    if (!showInfoModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowInfoModal(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showInfoModal]);

  return (
    <header className="sticky top-0 z-30 border-b border-cyan-500/20 bg-slate-950/85 backdrop-blur-md px-3 sm:px-4 py-2.5 sm:py-3 safe-top text-slate-100">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        {/* Brand / Logo */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="relative flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-cyan-500 via-indigo-600 to-purple-600 p-0.5 shadow-lg shadow-cyan-500/20 shrink-0">
            <div className="w-full h-full bg-slate-950 rounded-[10px] flex items-center justify-center">
              <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-400 animate-pulse" />
            </div>
            <span className="absolute -top-1 -right-1 flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
            </span>
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-base sm:text-lg md:text-xl font-bold bg-gradient-to-r from-cyan-300 via-indigo-200 to-purple-300 bg-clip-text text-transparent tracking-tight truncate">
                {appName ? brand.fullName : t.appTitle}
              </h1>
              <span className="hidden sm:inline-block text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded-full bg-cyan-950/80 border border-cyan-500/40 text-cyan-300 whitespace-nowrap shrink-0">
                v3.8 Ultra
              </span>
            </div>
            <p className="text-xs text-slate-400 hidden sm:block truncate">
              {t.badgeEngine}
            </p>
          </div>
        </div>

        {/* Main View Mode Selector (Foundational Model Studio vs. Agent Workstation) */}
        <div className="flex items-center bg-slate-900/90 border border-slate-800 p-0.5 rounded-xl shadow-inner max-w-full overflow-x-auto no-scrollbar order-3 lg:order-2 w-full lg:w-auto">
          <button
            type="button"
            onClick={() => onViewModeChange('foundational_preview')}
            className={`flex-1 lg:flex-initial min-h-[38px] flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              viewMode === 'foundational_preview'
                ? 'bg-gradient-to-r from-cyan-600 via-indigo-600 to-purple-600 text-white shadow-md shadow-cyan-500/20'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Brain className="w-3.5 h-3.5 shrink-0" />
            <span>{language === 'hi' ? 'नींव मॉडल' : 'Model Studio'}</span>
            <span className="hidden sm:inline text-[9px] px-1 py-0.2 rounded bg-cyan-950/80 border border-cyan-400/40 text-cyan-300 font-mono">
              PREVIEW
            </span>
          </button>

          <button
            type="button"
            onClick={() => onViewModeChange('chat_workstation')}
            className={`flex-1 lg:flex-initial min-h-[38px] flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              viewMode === 'chat_workstation'
                ? 'bg-slate-800 text-cyan-300 border border-cyan-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Zap className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>{language === 'hi' ? 'स्वायत्त एजेंट' : 'Agent Chat'}</span>
          </button>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2 order-2 lg:order-3 overflow-x-auto no-scrollbar max-w-full shrink-0">
          {/* Live Search Grounding Toggle */}
          <button
            type="button"
            onClick={onToggleSearch}
            aria-label={`Search grounding ${searchEnabled ? 'on' : 'off'}`}
            className={`min-h-[40px] flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-all border cursor-pointer ${
              searchEnabled
                ? 'bg-emerald-950/50 border-emerald-500/50 text-emerald-300 hover:bg-emerald-900/50 shadow-sm shadow-emerald-500/20'
                : 'bg-slate-900/60 border-slate-700/60 text-slate-400 hover:bg-slate-800/80'
            }`}
            title="Toggle Live Tavily Search Grounding"
          >
            <Globe className={`w-3.5 h-3.5 shrink-0 ${searchEnabled ? 'text-emerald-400' : 'text-slate-500'}`} />
            <span className="hidden md:inline">{t.searchGrounding}</span>
            <span
              className={`text-[10px] px-1 py-0.2 rounded ${
                searchEnabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
              }`}
            >
              {searchEnabled ? 'ON' : 'OFF'}
            </span>
          </button>

          {/* YouTube Hub Trigger */}
          {onOpenYouTubeHub && (
            <button
              type="button"
              onClick={onOpenYouTubeHub}
              aria-label="Open YouTube Hub"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 bg-rose-950/40 border border-rose-500/30 text-rose-300 hover:bg-rose-900/40 transition-colors cursor-pointer"
              title="Open YouTube Hub"
            >
              <Youtube className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span className="hidden md:inline">YouTube</span>
            </button>
          )}

          {/* Why Apex Better Modal Trigger */}
          <button
            type="button"
            onClick={() => setShowInfoModal(true)}
            aria-label="Comparison with single models"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 bg-indigo-950/40 border border-indigo-500/30 text-indigo-300 hover:bg-indigo-900/40 transition-colors cursor-pointer"
            title="Comparison with single models"
          >
            <HelpCircle className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <span className="hidden lg:inline">{language === 'hi' ? 'क्यों अधिक शक्तिशाली?' : 'Why Superior?'}</span>
          </button>

          {/* Language Switcher */}
          <div className="hidden sm:flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onLanguageChange('hi')}
              className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                language === 'hi'
                  ? 'bg-gradient-to-r from-orange-500 to-amber-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              हिन्दी
            </button>
            <button
              type="button"
              onClick={() => onLanguageChange('en')}
              className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                language === 'en'
                  ? 'bg-gradient-to-r from-cyan-600 to-blue-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              English
            </button>
          </div>

          {/* Clear History */}
          <button
            type="button"
            onClick={onClearChat}
            aria-label={t.clearChat}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-rose-400 hover:bg-rose-950/30 border border-transparent hover:border-rose-500/20 rounded-lg transition-colors shrink-0 cursor-pointer"
            title={t.clearChat}
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Comparison Modal */}
      {showInfoModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 safe-top safe-bottom bg-black/70 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowInfoModal(false);
          }}
        >
          <div className="relative w-full max-w-2xl bg-slate-900 border border-cyan-500/40 rounded-2xl p-4 sm:p-6 shadow-2xl text-slate-100 max-h-[90dvh] overflow-y-auto custom-scrollbar">
            <button
              type="button"
              onClick={() => setShowInfoModal(false)}
              aria-label="Close comparison dialog"
              className="absolute top-3 right-3 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-slate-200 rounded-xl bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="p-2.5 rounded-xl bg-gradient-to-br from-cyan-500/20 to-purple-500/20 border border-cyan-500/40">
                <Layers className="w-6 h-6 text-cyan-400" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-100">
                  {t.whyBetterHeader}
                </h3>
                <p className="text-xs text-cyan-400">
                  Single Model vs. Multi-Agent Autonomous Consensus
                </p>
              </div>
            </div>

            <div className="grid gap-3 my-4">
              {t.whyBetterPoints.map((point, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 hover:border-cyan-500/30 transition-colors"
                >
                  <div className="flex items-center gap-2 mb-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                    <h4 className="font-semibold text-sm text-slate-200">
                      {point.title}
                    </h4>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed pl-6">
                    {point.desc}
                  </p>
                </div>
              ))}
            </div>

            {/* Model Comparison Table */}
            <div className="mt-4 pt-4 border-t border-slate-800 text-xs">
              <h4 className="font-semibold text-slate-300 mb-2">
                {language === 'hi' ? 'तुलनात्मक मैट्रिक्स' : 'Comparative Matrix'}:
              </h4>
              <div className="overflow-x-auto rounded-lg border border-slate-800">
                <table className="w-full text-left">
                  <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                    <tr>
                      <th className="p-2">फ़ीचर (Feature)</th>
                      <th className="p-2 text-slate-400">Gemini / GPT / Claude</th>
                      <th className="p-2 text-cyan-400 font-bold">{brand.fullName}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 text-slate-300">
                    <tr>
                      <td className="p-2 font-medium">त्रिमूर्ति सर्वसम्मति (Consensus)</td>
                      <td className="p-2 text-rose-400/80">❌ केवल एकल मॉडल</td>
                      <td className="p-2 text-emerald-400 font-medium">✅ Tri-Brain सिंथेसिस</td>
                    </tr>
                    <tr>
                      <td className="p-2 font-medium">लाइव वेब ग्राउंडिंग</td>
                      <td className="p-2 text-amber-400/80">⚠️ सीमित या असंगत</td>
                      <td className="p-2 text-emerald-400 font-medium">✅ रीयल-टाइम Tavily सर्च</td>
                    </tr>
                    <tr>
                      <td className="p-2 font-medium">संज्ञानात्मक विचार ट्रेस</td>
                      <td className="p-2 text-slate-500">अस्पष्ट / छिपा हुआ</td>
                      <td className="p-2 text-emerald-400 font-medium">✅ पूर्ण पारदर्शी ट्रेस</td>
                    </tr>
                    <tr>
                      <td className="p-2 font-medium">कोड सैंडबॉक्स व Big-O</td>
                      <td className="p-2 text-slate-500">केवल टेक्स्ट</td>
                      <td className="p-2 text-emerald-400 font-medium">✅ सैंडबॉक्स सिमुलेशन</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                onClick={() => setShowInfoModal(false)}
                className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-semibold text-xs transition-colors"
              >
                {language === 'hi' ? 'समझ गया, आगे बढ़ें' : 'Got it, Proceed'}
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
