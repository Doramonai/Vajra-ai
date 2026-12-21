import React from 'react';
import { AgentMode, Language } from '../types';
import { UI_STRINGS } from '../data/translations';
import { Zap, Users, Compass, Terminal, Wand2 } from 'lucide-react';

interface ModeSelectorProps {
  currentMode: AgentMode;
  onSelectMode: (mode: AgentMode) => void;
  language: Language;
}

export const ModeSelector: React.FC<ModeSelectorProps> = ({
  currentMode,
  onSelectMode,
  language,
}) => {
  const t = UI_STRINGS[language];

  const modes: {
    id: AgentMode;
    icon: React.ReactNode;
    color: string;
    activeBorder: string;
    activeGlow: string;
  }[] = [
    {
      id: 'autonomous',
      icon: <Zap className="w-4 h-4 text-cyan-400" />,
      color: 'from-cyan-500/20 to-blue-500/10',
      activeBorder: 'border-cyan-500 shadow-cyan-500/20',
      activeGlow: 'bg-cyan-500/10',
    },
    {
      id: 'council',
      icon: <Users className="w-4 h-4 text-purple-400" />,
      color: 'from-purple-500/20 to-pink-500/10',
      activeBorder: 'border-purple-500 shadow-purple-500/20',
      activeGlow: 'bg-purple-500/10',
    },
    {
      id: 'research',
      icon: <Compass className="w-4 h-4 text-emerald-400" />,
      color: 'from-emerald-500/20 to-teal-500/10',
      activeBorder: 'border-emerald-500 shadow-emerald-500/20',
      activeGlow: 'bg-emerald-500/10',
    },
    {
      id: 'code',
      icon: <Terminal className="w-4 h-4 text-amber-400" />,
      color: 'from-amber-500/20 to-orange-500/10',
      activeBorder: 'border-amber-500 shadow-amber-500/20',
      activeGlow: 'bg-amber-500/10',
    },
    {
      id: 'prompt_optimizer',
      icon: <Wand2 className="w-4 h-4 text-rose-400" />,
      color: 'from-rose-500/20 to-red-500/10',
      activeBorder: 'border-rose-500 shadow-rose-500/20',
      activeGlow: 'bg-rose-500/10',
    },
  ];

  return (
    <div className="w-full">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {modes.map((item) => {
          const modeInfo = t.modes[item.id];
          const isActive = currentMode === item.id;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectMode(item.id)}
              className={`relative flex flex-col text-left p-2.5 sm:p-3 rounded-xl border min-w-0 transition-all duration-200 cursor-pointer ${
                isActive
                  ? `${item.activeBorder} ${item.activeGlow} shadow-lg bg-slate-900`
                  : 'border-slate-800/80 bg-slate-900/40 hover:bg-slate-900/80 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1 w-full mb-1.5 min-w-0">
                <div className="p-1.5 rounded-lg bg-slate-950/80 border border-slate-800 shrink-0">
                  {item.icon}
                </div>
                <span
                  className={`text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded truncate max-w-full ${
                    isActive
                      ? 'bg-slate-800 text-slate-200 border border-slate-700'
                      : 'bg-slate-950/60 text-slate-500'
                  }`}
                >
                  {modeInfo.tag}
                </span>
              </div>

              <div className="text-xs font-bold text-slate-200 mb-0.5 line-clamp-1">
                {modeInfo.name}
              </div>
              <div className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                {modeInfo.desc}
              </div>

              {isActive && (
                <div className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-cyan-400 shadow-sm shadow-cyan-400 animate-pulse" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
