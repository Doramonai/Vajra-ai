/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Heart, Code2, GraduationCap, Zap, Sparkles } from 'lucide-react';
import { PersonaMode, ThemeAccent } from '../types';
import { useI18n } from '../i18n';

interface PersonaSelectorBarProps {
  activePersona: PersonaMode;
  onChangePersona: (persona: PersonaMode) => void;
  themeAccent: ThemeAccent;
  compact?: boolean;
}

export const PERSONA_CONFIGS: Record<
  PersonaMode,
  {
    label: string;
    description: string;
    icon: React.ComponentType<{ className?: string }>;
    accentColor: string;
    activeBorder: string;
    bgActive: string;
    badgeText: string;
  }
> = {
  mitra: {
    label: 'Mitra',
    description: 'Warm, empathetic companion',
    icon: Heart,
    accentColor: 'text-[#F43F5E]',
    activeBorder: 'border-[#F43F5E]/60 shadow-[#F43F5E]/20',
    bgActive: 'bg-[#881337]/50',
    badgeText: 'Mitra',
  },
  engineer: {
    label: 'Engineer',
    description: 'Deep code & architecture expert',
    icon: Code2,
    accentColor: 'text-cyan-400',
    activeBorder: 'border-cyan-500/60 shadow-cyan-500/20',
    bgActive: 'bg-cyan-950/50',
    badgeText: 'Engineer',
  },
  guru: {
    label: 'Guru',
    description: 'Step-by-step teacher with examples',
    icon: GraduationCap,
    accentColor: 'text-amber-400',
    activeBorder: 'border-amber-500/60 shadow-amber-500/20',
    bgActive: 'bg-amber-950/50',
    badgeText: 'Guru',
  },
  rapid: {
    label: 'Rapid',
    description: 'Fast, crisp, direct answers',
    icon: Zap,
    accentColor: 'text-emerald-400',
    activeBorder: 'border-emerald-500/60 shadow-emerald-500/20',
    bgActive: 'bg-emerald-950/50',
    badgeText: 'Rapid',
  },
};

export const PersonaSelectorBar: React.FC<PersonaSelectorBarProps> = ({
  activePersona = 'mitra',
  onChangePersona,
  themeAccent,
  compact = false,
}) => {
  const { t } = useI18n();
  const personas: PersonaMode[] = ['mitra', 'engineer', 'guru', 'rapid'];
  const getPersonaText = (mode: PersonaMode) => {
    switch (mode) {
      case 'mitra':
        return { label: t('persona.mitraLabel'), description: t('persona.mitraDesc') };
      case 'engineer':
        return { label: t('persona.engineerLabel'), description: t('persona.engineerDesc') };
      case 'guru':
        return { label: t('persona.guruLabel'), description: t('persona.guruDesc') };
      default:
        return { label: t('persona.rapidLabel'), description: t('persona.rapidDesc') };
    }
  };

  if (compact) {
    return (
      <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-[#0d0f14] border border-[#262935] overflow-x-auto no-scrollbar">
        {personas.map((mode) => {
          const config = PERSONA_CONFIGS[mode];
          const text = getPersonaText(mode);
          const Icon = config.icon;
          const isActive = activePersona === mode;

          return (
            <button
              key={mode}
              type="button"
              onClick={() => onChangePersona(mode)}
              className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                isActive
                  ? `${config.bgActive} border ${config.activeBorder} text-white shadow-lg`
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
              }`}
              title={text.description}
            >
              <Icon className={`w-3.5 h-3.5 shrink-0 ${config.accentColor}`} />
              <span>{text.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="w-full space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-300">
          <Sparkles className="w-4 h-4 text-violet-400" />
          <span>{t('persona.modeHeading')}</span>
        </div>
        <span className="text-[10px] font-mono text-cyan-400">{t('persona.dynamicActive')}</span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {personas.map((mode) => {
          const config = PERSONA_CONFIGS[mode];
          const Icon = config.icon;
          const isActive = activePersona === mode;

          return (
            <button
              key={mode}
              type="button"
              onClick={() => onChangePersona(mode)}
              className={`min-w-0 p-2.5 sm:p-3 rounded-2xl text-left border transition-all relative overflow-hidden active:scale-95 flex flex-col justify-between space-y-2 cursor-pointer ${
                isActive
                  ? `${config.bgActive} ${config.activeBorder} shadow-xl ring-1 ring-violet-500/30`
                  : 'bg-[#0d0f14] border-[#262935] text-slate-400 hover:border-slate-700 hover:text-white'
              }`}
            >
              <div className="flex items-center justify-between w-full">
                <Icon className={`w-5 h-5 ${config.accentColor}`} />
                {isActive && (
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                )}
              </div>

              <div>
                <span className="font-display font-bold text-xs text-white block">
                  {getPersonaText(mode).label}
                </span>
                <span className="text-[10px] text-slate-400 line-clamp-2 mt-0.5 leading-snug">
                  {getPersonaText(mode).description}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
