import React from 'react';
import { GroundingSource, Language } from '../types';
import { UI_STRINGS } from '../data/translations';
import { ExternalLink, Globe2 } from 'lucide-react';

interface SourcesPanelProps {
  sources: GroundingSource[];
  language: Language;
}

export const SourcesPanel: React.FC<SourcesPanelProps> = ({
  sources,
  language,
}) => {
  const t = UI_STRINGS[language];

  if (!sources || sources.length === 0) return null;

  return (
    <div className="my-3 p-3 rounded-xl border border-emerald-500/30 bg-emerald-950/20 text-xs">
      <div className="flex items-center gap-2 mb-2 text-emerald-400 font-semibold">
        <Globe2 className="w-4 h-4 text-emerald-400" />
        <span>{t.sourcesTitle} ({sources.length})</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {sources.map((source, index) => {
          let domain = '';
          try {
            domain = new URL(source.url).hostname.replace('www.', '');
          } catch {
            domain = 'web';
          }

          return (
            <a
              key={index}
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between p-2 rounded-lg bg-slate-900/80 border border-slate-800 hover:border-emerald-500/50 hover:bg-slate-900 transition-colors group"
            >
              <div className="flex flex-col min-w-0 pr-2">
                <span className="text-slate-200 font-medium truncate group-hover:text-emerald-300 transition-colors">
                  {source.title}
                </span>
                <span className="text-[10px] text-slate-500 truncate font-mono">
                  {domain}
                </span>
              </div>
              <ExternalLink className="w-3.5 h-3.5 text-slate-500 group-hover:text-emerald-400 flex-shrink-0 transition-colors" />
            </a>
          );
        })}
      </div>
    </div>
  );
};
