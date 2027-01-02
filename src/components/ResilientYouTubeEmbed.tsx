/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight click-to-load YouTube embed facade using youtube-nocookie.com
 * to prevent simultaneous eager iframes from crashing Chromium tabs with the
 * grey sad-face error. Includes load timeout detection, isolated per-embed
 * reload key, clean unmount cleanup, and a localized error fallback card.
 */

import React, { useEffect, useReducer, useRef, useState, useCallback } from 'react';
import { AlertCircle, ExternalLink, Loader2, Play, RotateCw, ShieldCheck } from 'lucide-react';
import {
  FALLBACK_YOUTUBE_THUMBNAIL_SVG,
  YOUTUBE_EMBED_ALLOW,
  YOUTUBE_EMBED_SANDBOX,
  YOUTUBE_EMBED_TIMEOUT_MS,
  buildYouTubeEmbedUrl,
  buildYouTubeThumbnailUrl,
  buildYouTubeWatchUrl,
  createInitialYouTubeEmbedState,
  extractYouTubeVideoId,
  getYouTubeEmbedLabels,
  reduceYouTubeEmbedState,
} from '../utils/youtubeEmbed';

export interface ResilientYouTubeEmbedProps {
  videoId: string;
  title: string;
  sourceUrl?: string;
  watchUrl?: string;
  thumbnailUrl?: string;
  openOnYouTubeLabel?: string;
  uiLanguage?: string;
  /** External counter incremented by an inline header Reload (↻) button */
  reloadSignal?: number;
  captionsEnabled?: boolean;
  captionsLang?: string;
  seekToSeconds?: number | null;
  className?: string;
  onStateChange?: (state: { isActivated: boolean; hasError: boolean; isLoading: boolean; reloadKey: number }) => void;
}

export const ResilientYouTubeEmbed: React.FC<ResilientYouTubeEmbedProps> = ({
  videoId,
  title,
  sourceUrl,
  watchUrl,
  thumbnailUrl,
  openOnYouTubeLabel = 'Open on YouTube',
  uiLanguage,
  reloadSignal = 0,
  captionsEnabled = false,
  captionsLang,
  seekToSeconds = null,
  className = '',
  onStateChange,
}) => {
  const safeVideoId = extractYouTubeVideoId(videoId);
  const labels = getYouTubeEmbedLabels(uiLanguage);
  const [embedState, dispatch] = useReducer(
    reduceYouTubeEmbedState,
    undefined,
    createInitialYouTubeEmbedState
  );
  const [thumbFailed, setThumbFailed] = useState(false);
  const [useStandardDomain, setUseStandardDomain] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const lastVideoIdRef = useRef(safeVideoId);
  const lastReloadSignalRef = useRef(reloadSignal);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resolvedWatchUrl =
    watchUrl || buildYouTubeWatchUrl(sourceUrl || safeVideoId);
  const resolvedThumbUrl = thumbFailed
    ? FALLBACK_YOUTUBE_THUMBNAIL_SVG
    : (thumbnailUrl || buildYouTubeThumbnailUrl(safeVideoId));
  const resolvedEmbedUrl = buildYouTubeEmbedUrl(safeVideoId, {
    sourceUrl: sourceUrl || watchUrl,
    autoplay: embedState.isActivated,
    captionsEnabled,
    captionsLang: captionsLang || uiLanguage || 'hi',
    useStandardDomain,
  });

  const sendIframeCommand = useCallback((func: string, args: unknown[] = []) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func, args }),
        '*'
      );
    } catch {
      // ignore cross-origin error
    }
  }, []);

  // Reset cleanly whenever the selected video changes
  useEffect(() => {
    if (lastVideoIdRef.current !== safeVideoId) {
      lastVideoIdRef.current = safeVideoId;
      setThumbFailed(false);
      setUseStandardDomain(false);
      dispatch({ type: 'RESET' });
    }
  }, [safeVideoId]);

  // Honor external inline toolbar Reload (↻) trigger
  useEffect(() => {
    if (lastReloadSignalRef.current !== reloadSignal) {
      lastReloadSignalRef.current = reloadSignal;
      if (safeVideoId) {
        dispatch({ type: 'RELOAD' });
      }
    }
  }, [reloadSignal, safeVideoId]);

  // Report state transitions to parent if requested
  useEffect(() => {
    onStateChange?.(embedState);
  }, [embedState, onStateChange]);

  // Handle seekTo prop changes (e.g. clicking timestamps in transcript)
  useEffect(() => {
    if (typeof seekToSeconds === 'number' && Number.isFinite(seekToSeconds) && seekToSeconds >= 0) {
      if (!embedState.isActivated) {
        dispatch({ type: 'ACTIVATE' });
      } else {
        sendIframeCommand('seekTo', [seekToSeconds, true]);
        sendIframeCommand('playVideo', []);
      }
    }
  }, [seekToSeconds, embedState.isActivated, sendIframeCommand]);

  // Handle global custom event 'tattva:seek_youtube'
  useEffect(() => {
    const handleCustomSeek = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail || typeof detail.seconds !== 'number') return;
      if (!detail.videoId || detail.videoId === safeVideoId) {
        if (!embedState.isActivated) {
          dispatch({ type: 'ACTIVATE' });
        }
        const delayMs = embedState.isActivated ? 30 : 900;
        setTimeout(() => {
          sendIframeCommand('seekTo', [detail.seconds, true]);
          sendIframeCommand('playVideo', []);
        }, delayMs);
      }
    };

    window.addEventListener('tattva:seek_youtube', handleCustomSeek);
    return () => {
      window.removeEventListener('tattva:seek_youtube', handleCustomSeek);
    };
  }, [safeVideoId, embedState.isActivated, sendIframeCommand]);

  // Guard against stalled/blocked iframes with a clean timeout + unmount cleanup
  useEffect(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (embedState.isActivated && embedState.isLoading && !embedState.hasError) {
      timeoutRef.current = setTimeout(() => {
        if (!useStandardDomain) {
          // Automatic seamless fallback to standard domain on first timeout
          setUseStandardDomain(true);
        } else {
          dispatch({ type: 'LOAD_ERROR' });
        }
      }, YOUTUBE_EMBED_TIMEOUT_MS);
    }
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [embedState.isActivated, embedState.isLoading, embedState.hasError, embedState.reloadKey, safeVideoId, useStandardDomain]);

  // Ensure iframe state resets cleanly on unmount (e.g. closing modal stops playback)
  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, []);

  const handleReload = () => {
    if (!safeVideoId) return;
    dispatch({ type: 'RELOAD' });
  };

  const handleToggleDomainFallback = () => {
    setUseStandardDomain((prev) => !prev);
    dispatch({ type: 'RELOAD' });
  };

  if (!safeVideoId || !resolvedEmbedUrl) {
    return (
      <div
        className={`relative w-full aspect-video bg-[#0b0d13] flex flex-col items-center justify-center p-4 text-center ${className}`}
      >
        <AlertCircle className="w-7 h-7 text-rose-400 mb-2" />
        <p className="text-xs sm:text-sm font-semibold text-white">{labels.fallbackTitle}</p>
        <p className="text-[11px] text-slate-400 mt-1 max-w-sm">{labels.fallbackDesc}</p>
      </div>
    );
  }

  return (
    <div className={`relative w-full aspect-video bg-black overflow-hidden ${className}`}>
      {!embedState.isActivated ? (
        <button
          type="button"
          onClick={() => dispatch({ type: 'ACTIVATE' })}
          aria-label={`${labels.playLabel}: ${title}`}
          className="group relative w-full h-full block cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
        >
          <img
            src={resolvedThumbUrl}
            alt={title}
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            onError={() => setThumbFailed(true)}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-black/15 flex flex-col items-center justify-center gap-2.5 transition-colors group-hover:bg-black/35">
            <span className="w-16 h-11 rounded-2xl bg-rose-600/95 group-hover:bg-rose-500 text-white shadow-xl shadow-rose-950/60 flex items-center justify-center transition-transform duration-200 group-hover:scale-105">
              <Play className="w-6 h-6 fill-current ml-0.5" />
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-black/70 border border-white/15 text-[11px] font-medium text-slate-100 backdrop-blur-sm">
              {labels.clickToLoadHint}
            </span>
          </div>
        </button>
      ) : embedState.hasError ? (
        <div
          role="alert"
          className="w-full h-full bg-[#0e1118] flex flex-col items-center justify-center p-4 sm:p-6 text-center"
        >
          <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center text-rose-400 mb-3">
            <AlertCircle className="w-5 h-5" />
          </div>
          <p className="text-xs sm:text-sm font-bold text-white">{labels.fallbackTitle}</p>
          <p className="text-[11px] sm:text-xs text-slate-400 mt-1 max-w-md leading-relaxed">
            {labels.fallbackDesc}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={handleReload}
              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>{labels.reloadLabel}</span>
            </button>
            <button
              type="button"
              onClick={handleToggleDomainFallback}
              className="px-3 py-1.5 rounded-xl bg-cyan-950 hover:bg-cyan-900 border border-cyan-500/40 text-cyan-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
              <span>{useStandardDomain ? labels.switchToPrivacyLabel : labels.switchToStandardLabel}</span>
            </button>
            {resolvedWatchUrl && (
              <a
                href={resolvedWatchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-xl bg-[#181c28] hover:bg-[#222838] border border-[#2e3548] text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-rose-400" />
                <span>{openOnYouTubeLabel}</span>
              </a>
            )}
          </div>
        </div>
      ) : (
        <>
          {embedState.isLoading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#0b0d13]/90 text-slate-200 pointer-events-none">
              <Loader2 className="w-6 h-6 text-rose-400 animate-spin" />
              <span className="text-xs font-medium">{labels.loadingLabel}</span>
            </div>
          )}
          <iframe
            ref={iframeRef}
            key={`${safeVideoId}-${embedState.reloadKey}-${useStandardDomain ? 'std' : 'nocookie'}-${captionsEnabled ? 'cc1' : 'cc0'}-${captionsLang || ''}`}
            src={resolvedEmbedUrl}
            title={title || 'YouTube Video Player'}
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            allow={YOUTUBE_EMBED_ALLOW}
            allowFullScreen
            onLoad={() => {
              dispatch({ type: 'LOAD_SUCCESS' });
              if (typeof seekToSeconds === 'number' && seekToSeconds > 0) {
                setTimeout(() => {
                  sendIframeCommand('seekTo', [seekToSeconds, true]);
                }, 300);
              }
            }}
            onError={() => {
              if (!useStandardDomain) {
                setUseStandardDomain(true);
              } else {
                dispatch({ type: 'LOAD_ERROR' });
              }
            }}
            className="w-full h-full border-0"
          />
        </>
      )}
    </div>
  );
};

