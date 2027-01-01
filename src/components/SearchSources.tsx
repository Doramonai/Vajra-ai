import React, { useEffect, useState } from 'react';
import {
  Globe,
  ExternalLink,
  CheckCircle2,
  Loader2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Circle,
} from 'lucide-react';
import type { UrlPreviewMeta, UrlPreviewStage } from '../types';
import { useI18n } from '../i18n';
import { canonicalizeSourceUrlKey } from '../utils/youtubeEmbed';

interface Source {
  title: string;
  url: string;
}

interface SearchSourcesProps {
  sources: Source[];
  urlPreviews?: UrlPreviewMeta[];
}

const ORDERED_STAGES: UrlPreviewStage[] = [
  'validating',
  'safety_check',
  'fetching',
  'extracting',
];

export function stripUntrustedWrapperMarkers(raw: string): string {
  return String(raw || '')
    .replace(/&lt;\s*\/?\s*UNTRUSTED_EXTERNAL_DATA\b[^&]*&gt;/gi, ' ')
    .replace(/<\s*\/?\s*UNTRUSTED_EXTERNAL_DATA\b[^>]*>/gi, ' ')
    .replace(/<\/?\s*UNTRUSTED_EXTERNAL_DATA\b.*$/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getSafeExternalUrl(rawUrl: string): string | null {
  const cleaned = stripUntrustedWrapperMarkers(rawUrl);
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function getCleanHostname(rawUrl: string): string {
  const safeUrl = getSafeExternalUrl(rawUrl);
  if (!safeUrl) return '';
  try {
    return new URL(safeUrl).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

export function sanitizeSourceDisplayTitle(rawTitle: string, rawUrl: string): string {
  const cleanedTitle = stripUntrustedWrapperMarkers(rawTitle);
  if (cleanedTitle) return cleanedTitle;
  const host = getCleanHostname(rawUrl);
  return host || 'Source';
}

interface UrlProgressCardProps {
  preview: UrlPreviewMeta;
}

const UrlProgressCard: React.FC<UrlProgressCardProps> = ({ preview }) => {
  const { t } = useI18n();
  const isReading = preview.status === 'reading';
  const [expanded, setExpanded] = useState<boolean>(isReading);

  // Auto-collapse cleanly to a compact 1-line summary header once extraction completes
  useEffect(() => {
    if (!isReading) {
      setExpanded(false);
    } else {
      setExpanded(true);
    }
  }, [isReading]);

  const safeHref = getSafeExternalUrl(preview.finalUrl || preview.url);
  const historySet = new Set<UrlPreviewStage>(preview.stageHistory || []);
  const currentStage = preview.stage;
  const currentStageIndex = currentStage ? ORDERED_STAGES.indexOf(currentStage) : -1;

  const getStageLabel = (stage: UrlPreviewStage): string => {
    switch (stage) {
      case 'validating':
        return t('urlReader.stageValidating');
      case 'safety_check':
        return t('urlReader.stageSafetyCheck');
      case 'fetching':
        return t('urlReader.stageFetching');
      case 'extracting':
        return t('urlReader.stageExtracting');
      default:
        return t('urlReader.stageComplete');
    }
  };

  const getStageStatus = (stage: UrlPreviewStage, idx: number): 'pending' | 'active' | 'done' | 'error' => {
    if (preview.status === 'blocked' && (currentStage === stage || (currentStageIndex === -1 && idx === 1))) {
      return 'error';
    }
    if (preview.status === 'read' || preview.status === 'js_required' || currentStage === 'complete') {
      return 'done';
    }
    if (historySet.has(stage) && currentStage !== stage) {
      return 'done';
    }
    if (currentStage === stage && isReading) {
      return 'active';
    }
    if (currentStageIndex > idx) {
      return 'done';
    }
    return 'pending';
  };

  const badge = (() => {
    if (preview.status === 'reading') {
      return {
        label: t('urlReader.statusReading'),
        className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
      };
    }
    if (preview.status === 'read') {
      return {
        label: t('urlReader.statusRead'),
        className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      };
    }
    if (preview.status === 'js_required') {
      return {
        label: t('urlReader.statusJsRequired'),
        className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      };
    }
    return {
      label: t('urlReader.statusBlocked'),
      className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    };
  })();

  const formattedDuration =
    typeof preview.durationMs === 'number' && Number.isFinite(preview.durationMs) && preview.durationMs >= 0
      ? preview.durationMs < 1000
        ? `${Math.round(preview.durationMs)}ms`
        : `${(preview.durationMs / 1000).toFixed(1)}s`
      : null;

  const localizedErrorMessage = (() => {
    if (preview.status === 'js_required') {
      return t('urlReader.jsRequiredDesc');
    }
    if (preview.status === 'timeout') {
      return t('urlReader.errorTimeout');
    }
    if (
      preview.status === 'blocked' ||
      preview.status === 'error' ||
      preview.status === 'too_large' ||
      preview.status === 'unsupported_type'
    ) {
      const reason = String(preview.reason || preview.note || '').toLowerCase();
      if (reason.includes('timeout') || reason.includes('timed out')) return t('urlReader.errorTimeout');
      if (reason.includes('dns') || reason.includes('ssrf') || reason.includes('private') || reason.includes('blocked') || reason.includes('disallowed')) {
        return t('urlReader.errorSecurityBlocked');
      }
      return t('urlReader.errorBlocked');
    }
    return null;
  })();

  const faviconUrl = preview.domain
    ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(preview.domain)}&sz=32`
    : null;

  return (
    <div className="rounded-xl border border-slate-300 dark:border-[#262935] bg-slate-100/90 dark:bg-[#0d0f14]/85 overflow-hidden transition-colors max-w-full">
      <div className="flex items-center gap-2 px-3 py-2 min-h-[44px]">
        <div className="w-6 h-6 rounded-md bg-slate-200/80 dark:bg-slate-800/70 flex items-center justify-center flex-shrink-0 overflow-hidden">
          {isReading ? (
            <Loader2 className="w-3.5 h-3.5 text-sky-500 animate-spin" aria-hidden="true" />
          ) : preview.status === 'read' && faviconUrl ? (
            <img
              src={faviconUrl}
              alt=""
              className="w-4 h-4 object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          ) : preview.status === 'read' ? (
            <Globe className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
          ) : preview.status === 'js_required' ? (
            <AlertCircle className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 text-rose-500" aria-hidden="true" />
          )}
        </div>

        <div className="min-w-0 flex-1 flex flex-col text-start">
          {safeHref ? (
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-medium text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-300 inline-flex items-center gap-1 min-w-0 max-w-full"
            >
              <span className="truncate">{sanitizeSourceDisplayTitle(preview.title || preview.domain || '', safeHref)}</span>
              <ExternalLink className="w-3 h-3 flex-shrink-0 opacity-60" aria-hidden="true" />
            </a>
          ) : (
            <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
              {sanitizeSourceDisplayTitle(preview.title || preview.domain || '', preview.url)}
            </span>
          )}
          <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
            <span className="truncate">{stripUntrustedWrapperMarkers(preview.domain || '') || getCleanHostname(safeHref || preview.url)}</span>
            {formattedDuration && <span className="flex-shrink-0">• {formattedDuration}</span>}
          </div>
        </div>

        <span
          className={`flex-shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${badge.className}`}
        >
          {badge.label}
        </span>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-label={expanded ? t('urlReader.collapseSteps') : t('urlReader.expandSteps')}
          className="min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800/70 transition-colors flex-shrink-0"
        >
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {expanded && (
        <div className="px-3 pb-2.5 pt-1 border-t border-slate-200/80 dark:border-[#262935]/70 space-y-1.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {ORDERED_STAGES.map((stage, idx) => {
              const stageState = getStageStatus(stage, idx);
              return (
                <div
                  key={`${preview.url}-${stage}`}
                  className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] min-w-0 ${
                    stageState === 'done'
                      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : stageState === 'active'
                      ? 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                      : stageState === 'error'
                      ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {stageState === 'done' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                  ) : stageState === 'active' ? (
                    <Loader2 className="w-3.5 h-3.5 flex-shrink-0 animate-spin" aria-hidden="true" />
                  ) : stageState === 'error' ? (
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                  ) : (
                    <Circle className="w-3 h-3 flex-shrink-0 opacity-60" aria-hidden="true" />
                  )}
                  <span className="truncate">{getStageLabel(stage)}</span>
                </div>
              );
            })}
          </div>

          {localizedErrorMessage && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300/90 leading-snug">
              {localizedErrorMessage}
            </p>
          )}
        </div>
      )}

      {!expanded && localizedErrorMessage && (
        <div className="px-3 pb-2 -mt-0.5">
          <p className="text-[11px] text-amber-700 dark:text-amber-300/90 leading-snug truncate">
            {localizedErrorMessage}
          </p>
        </div>
      )}
    </div>
  );
};

/**
 * SearchSources - Displays interactive citation cards and Antigravity-style live URL progress step cards.
 */
export const SearchSources: React.FC<SearchSourcesProps> = ({ sources, urlPreviews }) => {
  const { t } = useI18n();
  const hasPreviews = Array.isArray(urlPreviews) && urlPreviews.length > 0;
  const previewKeys = new Set(
    (urlPreviews || [])
      .flatMap((p) =>
        [getSafeExternalUrl(p.url), p.finalUrl ? getSafeExternalUrl(p.finalUrl) : null].filter(
          (u): u is string => Boolean(u)
        )
      )
      .map((u) => canonicalizeSourceUrlKey(u))
      .filter(Boolean)
  );
  const seenSourceKeys = new Set<string>();
  const filteredSources: Array<{ url: string; title: string; domain: string }> = [];
  for (const s of sources || []) {
    const safeUrl = getSafeExternalUrl(s?.url || '');
    if (!safeUrl) continue;
    const dedupeKey = canonicalizeSourceUrlKey(safeUrl);
    if (!dedupeKey || previewKeys.has(dedupeKey) || seenSourceKeys.has(dedupeKey)) continue;
    seenSourceKeys.add(dedupeKey);
    filteredSources.push({
      url: safeUrl,
      title: sanitizeSourceDisplayTitle(s?.title || '', safeUrl),
      domain: getCleanHostname(safeUrl) || safeUrl,
    });
  }

  if (!hasPreviews && filteredSources.length === 0) return null;

  const getFaviconUrl = (domain: string) =>
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`;

  return (
    <div className="mt-4 pt-3 border-t border-slate-200 dark:border-[#262935]/60 animate-fadeIn max-w-full overflow-hidden">
      {hasPreviews && (
        <div className="mb-3 space-y-2 max-w-full">
          {urlPreviews!.map((preview, idx) => (
            <UrlProgressCard key={`url-preview-${preview.url}-${idx}`} preview={preview} />
          ))}
        </div>
      )}

      {filteredSources.length > 0 && (
        <>
          <div className="flex items-center gap-1.5 mb-3 px-1">
            <Globe className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
            <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">
              {t('urlReader.verifiedSources', { count: filteredSources.length })}
            </span>
          </div>

          <div className="flex items-center gap-3 overflow-x-auto pb-2 -mx-1 px-1 no-scrollbar sm:flex-wrap sm:overflow-visible">
            {filteredSources.map((source, idx) => {
              return (
                <a
                  key={`${source.url}-${idx}`}
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-shrink-0 flex items-center gap-3 p-2.5 rounded-xl bg-slate-100/90 dark:bg-[#0d0f14]/80 border border-slate-300 dark:border-[#262935] hover:border-emerald-500/50 hover:bg-slate-200/60 dark:hover:bg-[#11141d] transition-all group min-h-[44px] min-w-[160px] max-w-[240px] shadow-sm active:scale-[0.98]"
                >
                  <div className="w-7 h-7 rounded-lg bg-slate-200/80 dark:bg-slate-800/50 flex items-center justify-center flex-shrink-0 overflow-hidden border border-slate-300/50 dark:border-white/5 group-hover:border-emerald-500/30 transition-colors">
                    <img
                      src={getFaviconUrl(source.domain)}
                      alt={source.domain}
                      className="w-4 h-4 object-contain"
                      onError={(e) => {
                        (e.target as HTMLImageElement).src =
                          'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9InN0cmVha2JsdWUiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48Y2lyY2xlIGN4PSIxMiIgY3k9IjEyIiByPSIxMCI+PC9jaXJjbGU+PGxpbmUgeDE9IjIiIHkxPSIxMiIgeDI9IjIyIiB5Mj0iMTIiPjwvbGluZT48cGF0aCBkPSJNMTIgMmE0IDQgMCAwIDAgMCAyMG0wLTIwYTQgNCAwIDAgMSAwIDIwIj48L3BhdGg+PC9zdmc+';
                      }}
                    />
                  </div>

                  <div className="flex-1 min-w-0 flex flex-col gap-0.5 text-start">
                    <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate group-hover:text-emerald-600 dark:group-hover:text-emerald-300 transition-colors">
                      {source.title}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="text-[9px] font-mono text-slate-500 truncate uppercase tracking-tighter">
                        {source.domain}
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
