import React, { useState } from 'react';
import {
  Globe,
  Sparkles,
  Trash2,
  CheckCircle2,
  Layers,
  HelpCircle,
  Youtube,
  Brain,
  Zap,
  Sun,
  Moon,
} from 'lucide-react';
import { Language, AppViewMode } from '../types';
import { resolveActiveBrandIdentity, getLocalizedBrandNames } from '../lib/brandIdentity';
import { useI18n } from '../i18n';
import { AppDialog } from './ui/RadixPrimitives';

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
  colorMode?: 'dark' | 'light';
  onToggleColorMode?: () => void;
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
  colorMode = 'dark',
  onToggleColorMode,
}) => {
  const [showInfoModal, setShowInfoModal] = useState(false);
  const { t, uiLanguage, setUiLanguage } = useI18n();
  const brand = resolveActiveBrandIdentity(appName);
  const localizedBrand = getLocalizedBrandNames(brand, uiLanguage);
  const activeHeaderLang = uiLanguage === 'hi' || language === 'hi' ? 'hi' : 'en';

  const handleSelectQuickLang = (next: Language) => {
    onLanguageChange(next);
    setUiLanguage(next);
  };

  const whyBetterPoints = [
    { title: t('header.whyPoint1Title'), desc: t('header.whyPoint1Desc') },
    { title: t('header.whyPoint2Title'), desc: t('header.whyPoint2Desc') },
    { title: t('header.whyPoint3Title'), desc: t('header.whyPoint3Desc') },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-[#262935] bg-white/95 dark:bg-[#08090C]/95 px-3 sm:px-4 py-2.5 sm:py-3 safe-top text-slate-900 dark:text-slate-100">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        {/* Brand / Logo */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="relative flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-[12px] bg-gradient-to-br from-indigo-600 to-teal-500 p-0.5 shadow-sm shrink-0">
            <div className="w-full h-full bg-white dark:bg-[#0c0f16] rounded-[10px] flex items-center justify-center">
              <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-600 dark:text-teal-400" aria-hidden="true" />
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-base sm:text-lg md:text-xl font-bold accent-gradient-text tracking-tight truncate">
                {localizedBrand.isDevanagari && !appName
                  ? `${localizedBrand.fullName} · ${brand.englishShortName}`
                  : localizedBrand.fullName}
              </h1>
              <span className="hidden sm:inline-block text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-500/40 text-indigo-700 dark:text-teal-300 whitespace-nowrap shrink-0">
                v3.8
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 hidden sm:block truncate">
              {t('header.badgeEngine')}
            </p>
          </div>
        </div>

        {/* Main View Mode Selector */}
        <div className="flex items-center bg-slate-100 dark:bg-[#111318] border border-slate-200 dark:border-[#262935] p-0.5 rounded-[12px] max-w-full overflow-x-auto no-scrollbar order-3 lg:order-2 w-full lg:w-auto">
          <button
            type="button"
            onClick={() => onViewModeChange('foundational_preview')}
            aria-label={t('header.openModelStudio')}
            className={`flex-1 lg:flex-initial min-h-[38px] flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-[10px] text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              viewMode === 'foundational_preview'
                ? 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Brain className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t('header.modelStudio')}</span>
          </button>

          <button
            type="button"
            onClick={() => onViewModeChange('chat_workstation')}
            aria-label={t('header.openAgentChat')}
            className={`flex-1 lg:flex-initial min-h-[38px] flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-[10px] text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              viewMode === 'chat_workstation'
                ? 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{t('header.agentChat')}</span>
          </button>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2 order-2 lg:order-3 overflow-x-auto no-scrollbar max-w-full shrink-0">
          {onToggleColorMode && (
            <button
              type="button"
              onClick={onToggleColorMode}
              aria-label={colorMode === 'light' ? t('app.switchToDark') : t('app.switchToLight')}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-[12px] bg-slate-100 dark:bg-[#141720] border border-slate-200 dark:border-[#262935] text-slate-700 dark:text-slate-200 hover:border-teal-500 transition-colors cursor-pointer shrink-0"
              title={colorMode === 'light' ? t('nav.darkMode') : t('nav.lightMode')}
            >
              {colorMode === 'light' ? (
                <Moon className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Sun className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          )}

          {/* Live Search Grounding Toggle */}
          <button
            type="button"
            onClick={onToggleSearch}
            aria-label={`${t('header.searchGrounding')} ${searchEnabled ? 'ON' : 'OFF'}`}
            className={`min-h-[40px] flex items-center gap-1.5 px-2.5 py-1.5 rounded-[12px] text-xs font-medium whitespace-nowrap shrink-0 transition-all border cursor-pointer ${
              searchEnabled
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-400 dark:border-emerald-500/50 text-emerald-800 dark:text-emerald-200'
                : 'bg-slate-100 dark:bg-[#141720] border-slate-200 dark:border-[#262935] text-slate-700 dark:text-slate-300'
            }`}
            title={t('header.searchGrounding')}
          >
            <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden md:inline">{t('header.searchGrounding')}</span>
            <span className="text-xs font-mono">{searchEnabled ? 'ON' : 'OFF'}</span>
          </button>

          {/* YouTube Hub Trigger */}
          {onOpenYouTubeHub && (
            <button
              type="button"
              onClick={onOpenYouTubeHub}
              aria-label="Open YouTube Hub"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-[12px] text-xs font-medium whitespace-nowrap shrink-0 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-200 transition-colors cursor-pointer"
              title="YouTube Hub"
            >
              <Youtube className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">YouTube</span>
            </button>
          )}

          {/* Comparison Dialog Trigger */}
          <button
            type="button"
            onClick={() => setShowInfoModal(true)}
            aria-label={t('header.whySuperior')}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-[12px] text-xs font-medium whitespace-nowrap shrink-0 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-200 transition-colors cursor-pointer"
            title={t('header.whySuperior')}
          >
            <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">{t('header.whySuperior')}</span>
          </button>

          {/* Language Switcher */}
          <div className="hidden sm:flex items-center bg-slate-100 dark:bg-[#111318] border border-slate-200 dark:border-[#262935] rounded-[12px] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => handleSelectQuickLang('hi')}
              aria-label="Select Hindi language"
              className={`min-h-[36px] px-2.5 py-1 rounded-[10px] text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                activeHeaderLang === 'hi'
                  ? 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              हिन्दी
            </button>
            <button
              type="button"
              onClick={() => handleSelectQuickLang('en')}
              aria-label="Select English language"
              className={`min-h-[36px] px-2.5 py-1 rounded-[10px] text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                activeHeaderLang === 'en'
                  ? 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              English
            </button>
          </div>

          {/* Clear History */}
          <button
            type="button"
            onClick={onClearChat}
            aria-label={t('header.clearChat')}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-[12px] transition-colors shrink-0 cursor-pointer"
            title={t('header.clearChat')}
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Radix Comparison Dialog */}
      <AppDialog
        open={showInfoModal}
        onOpenChange={setShowInfoModal}
        title={t('header.whyBetterHeader')}
        description={t('header.whyBetterSubtitle', { brand: localizedBrand.fullName })}
        closeLabel={t('app.close')}
      >
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-[12px] bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-500/30">
              <Layers className="w-5 h-5 text-indigo-600 dark:text-teal-400" aria-hidden="true" />
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('header.whyBetterSubtitle', { brand: localizedBrand.fullName })}
            </p>
          </div>

          <div className="grid gap-3">
            {whyBetterPoints.map((point, idx) => (
              <div
                key={idx}
                className="p-3.5 rounded-[12px] bg-slate-50 dark:bg-[#0d1017] border border-slate-200 dark:border-[#262935]"
              >
                <div className="flex items-center gap-2 mb-1">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" aria-hidden="true" />
                  <h4 className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                    {point.title}
                  </h4>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed pl-6">
                  {point.desc}
                </p>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-[#262935] text-xs">
            <h4 className="font-semibold text-slate-800 dark:text-slate-200 mb-2">
              {t('header.comparativeMatrix')}:
            </h4>
            <div className="overflow-x-auto rounded-[12px] border border-slate-200 dark:border-[#262935]">
              <table className="w-full text-left">
                <thead className="bg-slate-100 dark:bg-[#0c0e14] text-slate-600 dark:text-slate-400 uppercase text-xs">
                  <tr>
                    <th className="p-2.5">{t('header.featureCol')}</th>
                    <th className="p-2.5">{t('header.singleModelCol')}</th>
                    <th className="p-2.5 text-indigo-700 dark:text-teal-300 font-bold">{localizedBrand.fullName}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#222634] text-slate-700 dark:text-slate-300">
                  <tr>
                    <td className="p-2.5 font-medium">{t('header.consensusLabel')}</td>
                    <td className="p-2.5 text-rose-600 dark:text-rose-400">{t('header.singleModelVal')}</td>
                    <td className="p-2.5 text-emerald-700 dark:text-emerald-400 font-medium">{t('header.triBrainSynthesis')}</td>
                  </tr>
                  <tr>
                    <td className="p-2.5 font-medium">{t('header.liveWebGrounding')}</td>
                    <td className="p-2.5 text-amber-700 dark:text-amber-300">{t('header.limitedLabel')}</td>
                    <td className="p-2.5 text-emerald-700 dark:text-emerald-400 font-medium">{t('header.realtimeSearch')}</td>
                  </tr>
                  <tr>
                    <td className="p-2.5 font-medium">{t('header.thoughtsTrace')}</td>
                    <td className="p-2.5">{t('header.unclearLabel')}</td>
                    <td className="p-2.5 text-emerald-700 dark:text-emerald-400 font-medium">{t('header.separateThoughtsTab')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={() => setShowInfoModal(false)}
              className="min-h-[40px] px-4 py-2 rounded-[12px] accent-gradient-bg font-semibold text-xs cursor-pointer"
            >
              {t('header.gotItProceed')}
            </button>
          </div>
        </div>
      </AppDialog>
    </header>
  );
};
