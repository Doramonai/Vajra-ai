import React from 'react';
import { Activity, Eye, EyeOff, RefreshCw, Save } from 'lucide-react';
import { useI18n } from '../i18n';

export interface ProviderApiKeyCardProps {
  id: string;
  title: string;
  icon: React.ReactNode;
  description: React.ReactNode;
  badgeLabel: string;
  badgeClassName: string;
  statusText: string;
  hasCustomKey: boolean;
  hasServerKey: boolean;
  inputId: string;
  inputLabel: string;
  inputValue: string;
  inputPlaceholder: string;
  showKey: boolean;
  onInputChange: (value: string) => void;
  onToggleShowKey: () => void;
  onSave: () => void;
  onRemove?: () => void;
  saveMessage?: string | null;
  pingLabel: string;
  isPinging: boolean;
  onPing: () => void;
  borderClassName: string;
  focusClassName: string;
  saveButtonClassName: string;
  pingButtonClassName: string;
  saveMessageClassName: string;
  extraField?: React.ReactNode;
  extraBadges?: React.ReactNode;
}

export const ProviderApiKeyCard: React.FC<ProviderApiKeyCardProps> = ({
  id,
  title,
  icon,
  description,
  badgeLabel,
  badgeClassName,
  statusText,
  hasCustomKey,
  hasServerKey,
  inputId,
  inputLabel,
  inputValue,
  inputPlaceholder,
  showKey,
  onInputChange,
  onToggleShowKey,
  onSave,
  onRemove,
  saveMessage,
  pingLabel,
  isPinging,
  onPing,
  borderClassName,
  focusClassName,
  saveButtonClassName,
  pingButtonClassName,
  saveMessageClassName,
  extraField,
  extraBadges,
}) => {
  const { t } = useI18n();
  const isActuallyConfigured = hasCustomKey || hasServerKey;

  return (
    <div
      data-testid={`provider-card-${id}`}
      className={`p-4 rounded-2xl bg-[#111318] border ${borderClassName} space-y-3 shadow-lg`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
          {icon}
          <span>{title}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {extraBadges}
          <span
            className={`text-[11px] font-medium px-2 py-0.5 rounded-md border whitespace-nowrap ${badgeClassName}`}
          >
            {badgeLabel}
          </span>
        </div>
      </div>

      <p className="text-[11px] text-slate-300/85 leading-relaxed">{description}</p>

      {/* Clean status strip — NEVER displays fake masked dots when unconfigured */}
      <div className="px-3 py-2 rounded-xl bg-[#08090C] border border-[#262935] flex items-center justify-between gap-2 text-xs">
        <div className="min-w-0">
          <div className={`text-[11px] font-semibold flex items-center gap-1.5 ${isActuallyConfigured ? 'text-emerald-300' : 'text-slate-400'}`}>
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                hasCustomKey ? 'bg-emerald-400' : hasServerKey ? 'bg-sky-400' : 'bg-slate-600'
              }`}
            />
            <span className="truncate">{statusText}</span>
          </div>
          {isActuallyConfigured && (
            <div className="font-mono text-[11px] text-slate-400 tracking-widest select-none mt-0.5">
              {hasCustomKey ? `${t('settings.customKeyBadgePrefix')} ••••••••` : `${t('settings.serverKeyBadgePrefix')} ••••••••`}
            </div>
          )}
        </div>
        {hasCustomKey && onRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="min-h-[40px] sm:min-h-[32px] px-2.5 py-1 rounded-lg bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/40 text-[11px] text-rose-300 font-semibold transition-colors flex items-center gap-1 cursor-pointer shrink-0"
            title={t('settings.clearSavedKeyTitle')}
          >
            <RefreshCw className="w-3 h-3" />
            <span>{t('settings.clearBtn')}</span>
          </button>
        )}
      </div>

      {extraField}

      {/* Standardized empty-by-default API key input with always-available eye toggle */}
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-[11px] font-medium text-slate-300">
          {inputLabel}
        </label>
        <div className="flex items-center gap-2">
          <div className={`flex-1 relative bg-[#08090C] border border-[#262935] ${focusClassName} rounded-xl flex items-center`}>
            <input
              id={inputId}
              type={showKey ? 'text' : 'password'}
              value={inputValue}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder={inputPlaceholder}
              autoComplete="off"
              spellCheck={false}
              className="w-full min-h-[44px] bg-transparent px-3 py-2 pr-12 text-xs text-slate-100 placeholder-slate-400 focus:outline-none font-mono"
            />
            <button
              type="button"
              onClick={onToggleShowKey}
              aria-label={showKey ? t('settings.hideProviderKeyAria', { provider: title }) : t('settings.showProviderKeyAria', { provider: title })}
              title={showKey ? t('settings.hideKeyTitle') : t('settings.showKeyTitle')}
              className="min-w-[44px] min-h-[44px] absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-400 hover:text-white transition-colors cursor-pointer"
            >
              {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <button
            type="button"
            onClick={onSave}
            aria-label={t('settings.saveProviderKeyAria', { provider: title })}
            className={`px-3.5 py-2 min-h-[44px] rounded-xl font-bold text-xs shadow-md transition-all flex items-center gap-1.5 active:scale-95 shrink-0 cursor-pointer ${saveButtonClassName}`}
          >
            <Save className="w-3.5 h-3.5" />
            <span>{t('app.save')}</span>
          </button>
        </div>
        {saveMessage && (
          <p className={`text-[11px] font-medium animate-fadeIn ${saveMessageClassName}`}>
            {saveMessage}
          </p>
        )}
      </div>

      {/* Real-time Ping button */}
      <div className="pt-0.5">
        <button
          type="button"
          onClick={onPing}
          disabled={isPinging}
          className={`w-full py-2 px-3 min-h-[40px] rounded-xl bg-[#08090C] border text-xs font-semibold flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 cursor-pointer ${pingButtonClassName}`}
        >
          <Activity className={`w-3.5 h-3.5 ${isPinging ? 'animate-spin' : ''}`} />
          <span>{pingLabel}</span>
        </button>
      </div>
    </div>
  );
};
