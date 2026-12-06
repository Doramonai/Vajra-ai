import React from 'react';
import { Globe, ExternalLink } from 'lucide-react';

interface Source {
  title: string;
  url: string;
}

interface SearchSourcesProps {
  sources: Source[];
}

/**
 * SearchSources - Displays interactive citation cards for grounded AI responses.
 * Follows the 'citation cards' design pattern with favicons and domains.
 */
export const SearchSources: React.FC<SearchSourcesProps> = ({ sources }) => {
  if (!sources || sources.length === 0) return null;

  const getDomain = (url: string) => {
    try {
      const domain = new URL(url).hostname;
      return domain.replace('www.', '');
    } catch {
      return url;
    }
  };

  const getFaviconUrl = (url: string) => {
    const domain = getDomain(url);
    return `https://www.google.com/s2/favicons?domain=${domain}&sz=32`;
  };

  return (
    <div className="mt-4 pt-3 border-t border-[#262935]/60 animate-fadeIn">
      <div className="flex items-center gap-1.5 mb-3 px-1">
        <Globe className="w-3.5 h-3.5 text-emerald-400" />
        <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-widest">
          Verified Sources ({sources.length})
        </span>
      </div>

      <div className="flex items-center gap-3 overflow-x-auto pb-2 -mx-1 px-1 no-scrollbar sm:flex-wrap sm:overflow-visible">
        {sources.map((source, idx) => {
          const domain = getDomain(source.url);
          return (
            <a
              key={`${source.url}-${idx}`}
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-shrink-0 flex items-center gap-3 p-2.5 rounded-xl bg-[#0d0f14]/80 border border-[#262935] hover:border-emerald-500/50 hover:bg-[#11141d] transition-all group min-w-[160px] max-w-[240px] shadow-sm active:scale-[0.98]"
            >
              <div className="w-7 h-7 rounded-lg bg-slate-800/50 flex items-center justify-center flex-shrink-0 overflow-hidden border border-white/5 group-hover:border-emerald-500/30 transition-colors">
                <img
                  src={getFaviconUrl(source.url)}
                  alt={domain}
                  className="w-4 h-4 object-contain"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9InN0cmVha2JsdWUiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48Y2lyY2xlIGN4PSIxMiIgY3k9IjEyIiByPSIxMCI+PC9jaXJjbGU+PGxpbmUgeDE9IjIiIHkxPSIxMiIgeDI9IjIyIiB5Mj0iMTIiPjwvbGluZT48cGF0aCBkPSJNMTIgMmE0IDQgMCAwIDAgMCAyMG0wLTIwYTQgNCAwIDAgMSAwIDIwIj48L3BhdGg+PC9zdmc+';
                  }}
                />
              </div>
              
              <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                <span className="text-[11px] font-semibold text-slate-100 truncate group-hover:text-emerald-300 transition-colors">
                  {source.title}
                </span>
                <div className="flex items-center gap-1">
                  <span className="text-[9px] font-mono text-slate-500 truncate uppercase tracking-tighter">
                    {domain}
                  </span>
                  <ExternalLink className="w-2 h-2 text-slate-600 opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
              </div>
            </a>
          );
        })}
      </div>
    </div>
  );
};
