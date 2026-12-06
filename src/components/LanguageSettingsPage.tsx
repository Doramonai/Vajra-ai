import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Globe,
  Languages,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  WORLD_LANGUAGES,
  WorldLanguageItem,
  getLanguageDisplayLabel,
} from '../data/languages';
import { ThemeAccent } from '../types';

interface LanguageSettingsPageProps {
  selectedLanguage: string;
  themeAccent: ThemeAccent;
  onSelectLanguage: (langCodeOrName: string, sttCode?: string) => void;
  onBack: () => void;
}

type RegionFilter = 'all' | 'indian' | 'world';

const QUICK_POPULAR_IDS = [
  'hi',
  'en',
  'hinglish',
  'bn',
  'mr',
  'ta',
  'te',
  'gu',
  'pa',
  'es',
  'ar',
  'ja',
];

export const LanguageSettingsPage: React.FC<LanguageSettingsPageProps> = ({
  selectedLanguage,
  themeAccent,
  onSelectLanguage,
  onBack,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const deferredQuery = useDeferredValue(searchQuery);
  const [regionFilter, setRegionFilter] = useState<RegionFilter>('all');
  const [customDialect, setCustomDialect] = useState('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const accent = useMemo(() => {
    switch (themeAccent) {
      case 'amber':
        return {
          borderActive: 'border-orange-500/80 bg-orange-950/35 text-orange-100',
          btn: 'bg-orange-600 hover:bg-orange-500 text-white',
          tabActive: 'bg-orange-600 text-white',
          text: 'text-orange-400',
          ring: 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400',
        };
      case 'cyan':
        return {
          borderActive: 'border-cyan-500/80 bg-cyan-950/35 text-cyan-100',
          btn: 'bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-semibold',
          tabActive: 'bg-cyan-500 text-slate-950 font-semibold',
          text: 'text-cyan-400',
          ring: 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400',
        };
      case 'emerald':
        return {
          borderActive: 'border-emerald-500/80 bg-emerald-950/35 text-emerald-100',
          btn: 'bg-emerald-600 hover:bg-emerald-500 text-white',
          tabActive: 'bg-emerald-600 text-white',
          text: 'text-emerald-400',
          ring: 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400',
        };
      default:
        return {
          borderActive: 'border-violet-500/80 bg-violet-950/35 text-violet-100',
          btn: 'bg-violet-600 hover:bg-violet-500 text-white',
          tabActive: 'bg-violet-600 text-white',
          text: 'text-violet-400',
          ring: 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400',
        };
    }
  }, [themeAccent]);

  const { indianCount, worldCount, selectableLanguages, quickPopularLanguages } = useMemo(() => {
    let indian = 0;
    let world = 0;
    const selectable: WorldLanguageItem[] = [];
    const mapById = new Map<string, WorldLanguageItem>();

    for (const lang of WORLD_LANGUAGES) {
      mapById.set(lang.id, lang);
      if (lang.region === 'indian') indian += 1;
      else if (lang.region === 'world') world += 1;
      if (lang.region !== 'auto') selectable.push(lang);
    }

    const popular = QUICK_POPULAR_IDS.map((id) => mapById.get(id)).filter(
      (item): item is WorldLanguageItem => Boolean(item)
    );

    return {
      indianCount: indian,
      worldCount: world,
      selectableLanguages: selectable,
      quickPopularLanguages: popular,
    };
  }, []);

  const filteredLanguages = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return selectableLanguages.filter((lang) => {
      if (regionFilter !== 'all' && lang.region !== regionFilter) return false;
      if (!q) return true;
      return (
        lang.nameEn.toLowerCase().includes(q) ||
        lang.nameNative.toLowerCase().includes(q) ||
        lang.nameHi.toLowerCase().includes(q) ||
        lang.id.toLowerCase().includes(q)
      );
    });
  }, [regionFilter, deferredQuery, selectableLanguages]);

  const activeCode = selectedLanguage || 'auto';
  const activeLabel = getLanguageDisplayLabel(activeCode);

  const triggerSelect = (codeOrName: string, sttCode?: string, displayLabel?: string) => {
    onSelectLanguage(codeOrName, sttCode);
    const label = displayLabel || getLanguageDisplayLabel(codeOrName);
    setToastMessage(`भाषा अपडेट हुई: ${label}`);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 2800);
  };

  const handleApplyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customDialect.trim();
    if (!cleaned) return;
    triggerSelect(cleaned, 'auto', cleaned);
    setCustomDialect('');
  };

  return (
    <div className="h-[100dvh] bg-[#08090C] text-slate-100 flex flex-col overflow-hidden font-sans">
      {/* Top Bar */}
      <header className="shrink-0 px-4 py-3 flex items-center justify-between gap-4 border-b border-[#262935] bg-[#08090C]/90 backdrop-blur-md z-20 safe-top">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0 ${accent.ring}`}
            title="सेटिंग्स पर वापस जाएँ"
            aria-label="सेटिंग्स पर वापस जाएँ"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display font-bold text-base text-white truncate">
              विश्व एवं भारतीय भाषा सेटिंग्स (Languages)
            </h1>
            <p className="text-[11px] text-slate-400 truncate">
              सक्रिय भाषा: <span className="text-slate-200 font-medium">{activeLabel}</span>
            </p>
          </div>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
          {selectableLanguages.length}+ भाषाएँ
        </span>
      </header>

      {/* Main Content */}
      <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y w-full">
        <div className="max-w-5xl w-full mx-auto p-4 sm:p-6 space-y-5 pb-16">
        {/* Confirmation Toast */}
        {toastMessage && (
          <div
            role="status"
            aria-live="polite"
            className="px-4 py-2.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-xs font-medium flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{toastMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              className="p-1 text-emerald-300 hover:text-white cursor-pointer"
              aria-label="संदेश बंद करें"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Auto-Detect Card (Recommended Default) */}
        <section className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-lg bg-[#151821] border border-[#262935] shrink-0">
                <Sparkles className={`w-4 h-4 ${accent.text}`} />
              </div>
              <div className="space-y-1">
                <h2 className="text-sm font-bold text-white">
                  Auto-Detect Mirror Mode (स्वतः भाषा पहचान)
                </h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  आप चैट या Live में जिस भी भाषा (English, हिन्दी, Hinglish, तमिल, बांग्ला, जापानी, अरबी आदि) में बात करेंगे, AI अपने आप उसी भाषा में स्वाभाविक और दोस्ताना जवाब देगा।
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-pressed={activeCode === 'auto'}
              onClick={() => triggerSelect('auto', 'auto', 'Auto-Detect (स्वतः पहचान)')}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center justify-center gap-1.5 ${accent.ring} ${
                activeCode === 'auto'
                  ? accent.btn
                  : 'bg-[#151821] border border-[#262935] text-slate-300 hover:text-white'
              }`}
            >
              {activeCode === 'auto' && <Check className="w-3.5 h-3.5" />}
              <span>{activeCode === 'auto' ? 'Auto-Detect सक्रिय' : 'Auto-Detect चुनें'}</span>
            </button>
          </div>
        </section>

        {/* Quick Select Popular Languages Strip */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              लोकप्रिय भाषाएँ (Quick Select)
            </h2>
            <span className="text-[11px] text-slate-500">एक टैप में चुनें</span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-thin">
            <button
              type="button"
              aria-pressed={activeCode === 'auto'}
              onClick={() => triggerSelect('auto', 'auto', 'Auto-Detect (स्वतः पहचान)')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer flex items-center gap-1.5 ${accent.ring} ${
                activeCode === 'auto'
                  ? accent.borderActive
                  : 'bg-[#111318] border-[#262935] text-slate-300 hover:border-slate-600'
              }`}
            >
              <Sparkles className={`w-3.5 h-3.5 ${accent.text}`} />
              <span>Auto-Detect</span>
            </button>
            {quickPopularLanguages.map((lang) => {
              const isSelected = activeCode.toLowerCase() === lang.id.toLowerCase();
              return (
                <button
                  key={`quick-${lang.id}`}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() =>
                    triggerSelect(lang.id, lang.sttCode, `${lang.nameNative} (${lang.nameHi})`)
                  }
                  className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer flex items-center gap-1.5 ${accent.ring} ${
                    isSelected
                      ? accent.borderActive
                      : 'bg-[#111318] border-[#262935] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {isSelected && <Check className={`w-3.5 h-3.5 ${accent.text}`} />}
                  <span>{lang.nameNative}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Search & Filter Controls */}
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative flex-1 flex items-center min-h-[44px] bg-[#111318] border border-[#262935] focus-within:border-slate-500 rounded-xl px-3 py-2">
              <Search className="w-4 h-4 text-slate-400 mr-2 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="कोई भी भाषा खोजें (जैसे Hindi, English, Tamil, Bhojpuri, Japanese, Arabic)..."
                aria-label="कोई भी भाषा खोजें"
                className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer shrink-0"
                  title="साफ़ करें"
                  aria-label="खोज साफ़ करें"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#111318] border border-[#262935] rounded-xl shrink-0">
              {(
                [
                  { id: 'all', label: `सभी (${indianCount + worldCount})` },
                  { id: 'indian', label: `भारत (${indianCount})` },
                  { id: 'world', label: `विश्व (${worldCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={regionFilter === tab.id}
                  onClick={() => setRegionFilter(tab.id)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${accent.ring} ${
                    regionFilter === tab.id
                      ? accent.tabActive
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Language Selection Grid */}
          {filteredLanguages.length === 0 ? (
            <div className="p-6 rounded-xl bg-[#111318] border border-[#262935] text-center space-y-2">
              <p className="text-xs text-slate-300">
                &ldquo;{searchQuery}&rdquo; सूची में सीधे नहीं मिला — नीचे कस्टम भाषा/बोली में इसका नाम लिखकर सीधे लागू कर सकते हैं।
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {filteredLanguages.map((lang: WorldLanguageItem) => {
                const isSelected = activeCode.toLowerCase() === lang.id.toLowerCase();
                return (
                  <button
                    key={lang.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      triggerSelect(lang.id, lang.sttCode, `${lang.nameNative} (${lang.nameHi})`)
                    }
                    className={`min-h-[56px] p-3 rounded-xl border text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${accent.ring} ${
                      isSelected
                        ? accent.borderActive
                        : 'bg-[#111318] border-[#262935] hover:border-slate-600 text-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{lang.nameNative}</div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {lang.nameHi} · {lang.nameEn}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] font-mono text-slate-500">{lang.id}</span>
                      {isSelected && <Check className={`w-4 h-4 ${accent.text}`} />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Custom / Any Dialect Input */}
        <section className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <Languages className={`w-4 h-4 ${accent.text}`} />
            <span>कोई भी क्षेत्रीय बोली या कस्टम भाषा जोड़ें (Custom Language / Dialect)</span>
          </div>
          <p className="text-[11px] text-slate-400">
            यदि आप किसी विशिष्ट क्षेत्रीय बोली (जैसे गढ़वाली, कुमाऊँनी, मारवाड़ी, अंगिका, ब्रजभाषा या कोई भी अंतरराष्ट्रीय बोली) में जवाब चाहते हैं, तो यहाँ नाम लिखकर सेट करें:
          </p>
          <form onSubmit={handleApplyCustom} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              value={customDialect}
              onChange={(e) => setCustomDialect(e.target.value)}
              placeholder="उदा. Garhwali, Braj Bhasha, Swiss German..."
              aria-label="कस्टम भाषा या बोली लिखें"
              className="flex-1 min-h-[44px] bg-[#08090C] border border-[#262935] focus:border-slate-500 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!customDialect.trim()}
              className={`min-h-[44px] px-5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 transition-colors ${accent.ring} ${accent.btn}`}
            >
              लागू करें
            </button>
          </form>
        </section>

        {/* Security Shield Info */}
        <section className="p-3.5 rounded-xl bg-[#111318] border border-[#262935] flex items-start gap-2.5 text-[11px] text-slate-400 leading-relaxed">
          <Globe className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>
            सभी भारतीय व विश्व भाषाओं में मित्रवत उत्तर देने के साथ-साथ <strong className="text-slate-200">Llama Prompt Guard 2</strong> बहुभाषी सुरक्षा शील्ड हर भाषा में प्रॉम्प्ट इंजेक्शन और आंतरिक डेटा निकालने के प्रयासों को तुरंत ब्लॉक करती है।
          </span>
        </section>
        </div>
      </main>
    </div>
  );
};
