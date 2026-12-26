import React from 'react';
import { Globe, ExternalLink } from 'lucide-react';
import type { UrlPreviewMeta } from '../types';

interface Source {
  title: string;
  url: string;
}

interface SearchSourcesProps {
  sources: Source[];
  urlPreviews?: UrlPreviewMeta[];
}

function getSafeExternalUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function getStatusBadge(status: UrlPreviewMeta['status']): { label: string; className: string } {
  if (status === 'read') {
    return {
      label: 'Read',
      className:
        'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    };
  }
  if (status === 'js_required') {
    return {
      label: 'JS Required',
      className:
        'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    };
  }
  return {
    label: 'Blocked',
    className:
      'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  };
}

/**
 * SearchSources - Displays interactive citation cards and favicon-free public URL reader chips.
 */
export const SearchSources: React.FC<SearchSourcesProps> = ({ sources, urlPreviews }) => {
  const hasPreviews = Array.isArray(urlPreviews) && urlPreviews.length > 0;
  const previewUrls = new Set(
    (urlPreviews || []).flatMap((p) => [p.url, p.finalUrl].filter((u): u is string => Boolean(u)))
  );
  const filteredSources = (sources || []).filter((s) => !previewUrls.has(s.url));

  if (!hasPreviews && filteredSources.length === 0) return null;

  const getDomain = (url: string) => {
    try {
      const domain = new URL(url).hostname;
      return domain.replace(/^www\./, '');
    } catch {
      return url;
    }
  };

  const getFaviconUrl = (url: string) => {
    const domain = getDomain(url);
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`;
  };

  const hasJsOnlyPage = hasPreviews && urlPreviews!.some((p) => p.status === 'js_required');

  return (
    <div className="mt-4 pt-3 border-t border-slate-200 dark:border-[#262935]/60 animate-fadeIn max-w-full overflow-hidden">
      {hasPreviews && (
        <div className="mb-3 max-w-full">
          <div className="flex flex-wrap items-center gap-2 max-w-full">
            {urlPreviews!.map((preview, idx) => {
              const badge = getStatusBadge(preview.status);
              const safeHref = getSafeExternalUrl(preview.finalUrl || preview.url);
              const label = (preview.title || preview.domain || preview.url).trim();
              const chipInner = (
                <>
                  <Globe className="w-4 h-4 flex-shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  <span className="min-w-0 flex-1 flex flex-col text-start">
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {label}
                    </span>
                    <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {preview.domain}
                    </span>
                  </span>
                  <span
                    className={`flex-shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                </>
              );

              if (safeHref) {
                return (
                  <a
                    key={`url-preview-${preview.url}-${idx}`}
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] max-w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-slate-100/90 dark:bg-[#0d0f14]/85 border border-slate-300 dark:border-[#262935] hover:border-sky-500/60 transition-colors min-w-0"
                  >
                    {chipInner}
                  </a>
                );
              }

              return (
                <div
                  key={`url-preview-${preview.url}-${idx}`}
                  className="min-h-[44px] max-w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-slate-100/90 dark:bg-[#0d0f14]/85 border border-slate-300 dark:border-[#262935] min-w-0"
                >
                  {chipInner}
                </div>
              );
            })}
          </div>
          {hasJsOnlyPage && (
            <p className="mt-1.5 px-1 text-[11px] text-amber-700 dark:text-amber-300/90">
              This site relies heavily on JavaScript, so full content couldn&apos;t be read.
            </p>
          )}
        </div>
      )}

      {filteredSources.length > 0 && (
        <>
          <div className="flex items-center gap-1.5 mb-3 px-1">
            <Globe className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
            <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">
              Verified Sources ({filteredSources.length})
            </span>
          </div>

          <div className="flex items-center gap-3 overflow-x-auto pb-2 -mx-1 px-1 no-scrollbar sm:flex-wrap sm:overflow-visible">
            {filteredSources.map((source, idx) => {
              const domain = getDomain(source.url);
              const safeHref = getSafeExternalUrl(source.url) || '#';
              return (
                <a
                  key={`${source.url}-${idx}`}
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-shrink-0 flex items-center gap-3 p-2.5 rounded-xl bg-slate-100/90 dark:bg-[#0d0f14]/80 border border-slate-300 dark:border-[#262935] hover:border-emerald-500/50 hover:bg-slate-200/60 dark:hover:bg-[#11141d] transition-all group min-h-[44px] min-w-[160px] max-w-[240px] shadow-sm active:scale-[0.98]"
                >
                  <div className="w-7 h-7 rounded-lg bg-slate-200/80 dark:bg-slate-800/50 flex items-center justify-center flex-shrink-0 overflow-hidden border border-slate-300/50 dark:border-white/5 group-hover:border-emerald-500/30 transition-colors">
                    <img
                      src={getFaviconUrl(source.url)}
                      alt={domain}
                      className="w-4 h-4 object-contain"
                      onError={(e) => {
                        (e.target as HTMLImageElement).src = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9InN0cmVha2JsdWUiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48Y2lyY2xlIGN4PSIxMiIgY3k9IjEyIiByPSIxMCI+PC9jaXJjbGU+PGxpbmUgeDE9IjIiIHkxPSIxMiIgeDI9IjIyIiB5Mj0iMTIiPjwvbGluZT48cGF0aCBkPSJNMTIgMmE0IDQgMCAwIDAgMCAyMG0wLTIwYTQgNCAwIDAgMSAwIDIwIj48L3BhdGg+PC9zdmc+';
                      }}
                    />
                  </div>

                  <div className="flex-1 min-w-0 flex flex-col gap-0.5 text-start">
                    <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate group-hover:text-emerald-600 dark:group-hover:text-emerald-300 transition-colors">
                      {source.title}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="text-[9px] font-mono text-slate-500 truncate uppercase tracking-tighter">
                        {domain}
                      </span>
                      <ExternalLink className="w-2 h-2 text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                  </div>
                </a>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
