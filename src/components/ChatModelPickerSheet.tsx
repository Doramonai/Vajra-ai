import React, { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { AVAILABLE_MODELS } from '../lib/models';
import { CONSUMER_ENGINE_TIERS, resolveConsumerEngineTier } from '../lib/consumerEngineTiers';
import { getVisibleSelectableModels } from '../lib/modelSelectorStatus';
import { AppBottomSheet } from './ui/RadixPrimitives';
import { useI18n } from '../i18n';

type ThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export interface ChatModelPickerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  primaryModel?: string;
  thinkingLevel?: ThinkingLevel;
  activeEngineLabel: string;
  onModelChange: (modelId: string) => void;
  onSelectEngineTier?: (selection: { primaryModel: string; thinkingLevel: ThinkingLevel }) => void;
}

type ProviderFilter =
  | 'all'
  | 'hybrid'
  | 'groq'
  | 'nvidia'
  | 'gemini'
  | 'cloudflare'
  | 'openrouter'
  | 'sarvam';

const PROVIDER_TABS: ReadonlyArray<{ id: ProviderFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'hybrid', label: 'Auto' },
  { id: 'groq', label: 'Groq' },
  { id: 'nvidia', label: 'NVIDIA' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'cloudflare', label: 'Cloudflare' },
  { id: 'openrouter', label: 'OpenRouter' },
  { id: 'sarvam', label: 'Sarvam' },
];

export const ChatModelPickerSheet: React.FC<ChatModelPickerSheetProps> = ({
  open,
  onOpenChange,
  primaryModel,
  thinkingLevel,
  activeEngineLabel,
  onModelChange,
  onSelectEngineTier,
}) => {
  const { t } = useI18n();
  const [modelSheetSearch, setModelSheetSearch] = useState('');
  const [modelSheetProvider, setModelSheetProvider] = useState<ProviderFilter>('all');

  const selectableModels = useMemo(() => getVisibleSelectableModels(AVAILABLE_MODELS), []);
  const filteredSheetModels = useMemo(() => {
    const q = modelSheetSearch.trim().toLowerCase();
    return selectableModels.filter((m) => {
      if (modelSheetProvider !== 'all' && m.tier !== modelSheetProvider) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.desc.toLowerCase().includes(q) ||
        m.tier.toLowerCase().includes(q)
      );
    });
  }, [selectableModels, modelSheetProvider, modelSheetSearch]);

  return (
    <AppBottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('modelPicker.title')}
      subtitle={t('modelPicker.activeSubtitle', { label: activeEngineLabel })}
      testId="chat-model-picker-sheet"
      closeLabel={t('modelPicker.closeLabel')}
    >
      <div className="space-y-3">
        <div className="space-y-1.5">
          <span className="text-caption font-semibold uppercase tracking-wider block">
            {t('modelPicker.quickTiers')}
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {CONSUMER_ENGINE_TIERS.map((tier) => {
              const activeTierId = resolveConsumerEngineTier(primaryModel, thinkingLevel);
              const isSelected = activeTierId === tier.id;
              return (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => {
                    if (onSelectEngineTier) {
                      onSelectEngineTier({
                        primaryModel: tier.primaryModel,
                        thinkingLevel: tier.thinkingLevel,
                      });
                    } else {
                      onModelChange(tier.primaryModel);
                    }
                    onOpenChange(false);
                  }}
                  className={`min-h-[44px] px-3 py-2 rounded-[12px] border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-400 dark:border-teal-500 text-indigo-900 dark:text-teal-100'
                      : 'bg-slate-50 dark:bg-[#111318] border-slate-200 dark:border-[#262935] text-slate-800 dark:text-slate-200 hover:border-teal-500'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold leading-snug">{tier.label}</div>
                    <div className="text-caption leading-snug">{tier.subtitle}</div>
                  </div>
                  {isSelected && <Check className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#262935]">
          <input
            type="text"
            value={modelSheetSearch}
            onChange={(e) => setModelSheetSearch(e.target.value)}
            placeholder={t('modelPicker.searchPlaceholder')}
            aria-label={t('modelPicker.searchPlaceholder')}
            className="w-full min-h-[42px] rounded-[12px] bg-slate-50 dark:bg-[#111318] border border-slate-300 dark:border-[#262935] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-500 focus:outline-none focus:border-teal-500"
          />

          <div className="flex flex-wrap items-center gap-1.5 pb-1">
            {PROVIDER_TABS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setModelSheetProvider(p.id)}
                className={`min-h-[40px] px-2.5 py-1.5 rounded-[10px] text-xs font-semibold whitespace-nowrap border cursor-pointer transition-colors ${
                  modelSheetProvider === p.id
                    ? 'accent-gradient-bg border-transparent text-white'
                    : 'bg-slate-50 dark:bg-[#111318] border-slate-200 dark:border-[#262935] text-slate-700 dark:text-slate-300'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            {filteredSheetModels.map((m) => {
              const isSelected = m.id === 'auto' ? !primaryModel || primaryModel === 'auto' : primaryModel === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    if (onSelectEngineTier) {
                      onSelectEngineTier({
                        primaryModel: m.id,
                        thinkingLevel: m.category === 'reasoning' ? 'HIGH' : 'MEDIUM',
                      });
                    } else {
                      onModelChange(m.id);
                    }
                    onOpenChange(false);
                  }}
                  className={`w-full min-h-[44px] px-3 py-2 rounded-[12px] border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-400 dark:border-teal-500 text-indigo-900 dark:text-teal-100'
                      : 'bg-white dark:bg-[#111318] border-slate-200 dark:border-[#262935] text-slate-800 dark:text-slate-200 hover:border-teal-500'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold truncate">{m.name}</div>
                    <div className="text-caption truncate">
                      {m.tier} · {m.category}
                    </div>
                  </div>
                  {isSelected && <Check className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />}
                </button>
              );
            })}
            {filteredSheetModels.length === 0 && (
              <p className="text-center text-caption py-3">{t('modelPicker.noMatch')}</p>
            )}
          </div>
        </div>
      </div>
    </AppBottomSheet>
  );
};
