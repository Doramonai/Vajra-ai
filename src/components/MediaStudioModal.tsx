/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 100% Client-Side, Privacy-First Media Studio Modal (Lazy Loaded)
 * Local Video/Audio Converter, Trimmer, GIF Maker, Compressor & Frame Snapshot.
 * Strictly for the user's OWN local files — zero server uploads, zero URL ripping.
 */

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  X,
  Upload,
  Film,
  Music,
  Scissors,
  Image as ImageIcon,
  Minimize2,
  Camera,
  Download,
  Loader2,
  AlertTriangle,
  ShieldCheck,
  RotateCcw,
  Square,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { ThemeAccent } from '../types';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/types';
import {
  type AudioFormat,
  type MediaConvertResult,
  type MediaMode,
  type MediaProbeInfo,
  type MediaQuality,
  clampTimeRange,
  computeSizeDelta,
  convertLocalMedia,
  detectWebCodecsSupport,
  evaluateMobileRamGuard,
  formatBytes,
  formatTimeSec,
  isMobileDevice,
  probeMediaFile,
  terminateMediaEngine,
} from '../lib/mediaConverter';

export interface MediaStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent?: ThemeAccent;
}

interface ModeOption {
  id: MediaMode;
  labelKey: TranslationKey;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
  videoOnly: boolean;
}

const MODE_OPTIONS: ModeOption[] = [
  { id: 'to_audio', labelKey: 'mediaStudio.modeAudio', shortLabel: 'Audio', icon: Music, videoOnly: false },
  { id: 'trim', labelKey: 'mediaStudio.modeTrim', shortLabel: 'Trim', icon: Scissors, videoOnly: false },
  { id: 'to_gif', labelKey: 'mediaStudio.modeGif', shortLabel: 'GIF', icon: ImageIcon, videoOnly: true },
  { id: 'compress', labelKey: 'mediaStudio.modeCompress', shortLabel: 'Compress', icon: Minimize2, videoOnly: true },
  { id: 'snapshot', labelKey: 'mediaStudio.modeSnapshot', shortLabel: 'Snapshot', icon: Camera, videoOnly: true },
];

const QUALITY_OPTIONS: Array<{ id: MediaQuality; labelKey: TranslationKey; hint: string }> = [
  { id: 'fast', labelKey: 'mediaStudio.qualityFast', hint: 'Smaller file · quickest' },
  { id: 'balanced', labelKey: 'mediaStudio.qualityBalanced', hint: 'Recommended balance' },
  { id: 'high', labelKey: 'mediaStudio.qualityHigh', hint: 'Sharper detail · larger' },
];

export const MediaStudioModal: React.FC<MediaStudioModalProps> = ({ isOpen, onClose }) => {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string>('');
  const [probe, setProbe] = useState<MediaProbeInfo | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [mode, setMode] = useState<MediaMode>('trim');
  const [audioFormat, setAudioFormat] = useState<AudioFormat>('mp3');
  const [quality, setQuality] = useState<MediaQuality>('balanced');
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(10);
  const [frameTimeSec, setFrameTimeSec] = useState(0);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressPercent, setProgressPercent] = useState(0);
  const [progressStage, setProgressStage] = useState('');
  const [activeEngine, setActiveEngine] = useState<'native' | 'ffmpeg'>('native');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<MediaConvertResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string>('');

  const isMobile = useMemo(() => isMobileDevice(), []);
  const capabilities = useMemo(() => detectWebCodecsSupport(), []);

  const clearResult = useCallback(() => {
    setResult(null);
    setResultUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
  }, []);

  const resetAll = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsProcessing(false);
    setProgressPercent(0);
    setProgressStage('');
    setErrorMsg(null);
    clearResult();
    setSelectedFile(null);
    setProbe(null);
    setSourceUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    setStartSec(0);
    setEndSec(10);
    setFrameTimeSec(0);
  }, [clearResult]);

  useEffect(() => {
    if (!isOpen) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      if (resultUrl) URL.revokeObjectURL(resultUrl);
    };
  }, [sourceUrl, resultUrl]);

  const ramGuard = useMemo(
    () => (selectedFile ? evaluateMobileRamGuard(selectedFile.size, isMobile) : null),
    [selectedFile, isMobile]
  );

  const isAudioOnly = useMemo(() => {
    if (!selectedFile) return false;
    if (selectedFile.type.startsWith('audio/')) return true;
    return Boolean(probe && !probe.hasVideo && !selectedFile.type.startsWith('video/'));
  }, [selectedFile, probe]);

  const handleSelectFile = useCallback(
    async (file: File | null) => {
      if (!file) return;
      const looksMedia =
        file.type.startsWith('video/') ||
        file.type.startsWith('audio/') ||
        /\.(mp4|mov|mkv|webm|avi|m4v|3gp|mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name);
      if (!looksMedia) {
        setErrorMsg('Please choose a local video or audio file.');
        return;
      }

      abortControllerRef.current?.abort();
      clearResult();
      setErrorMsg(null);
      setProgressPercent(0);
      setProgressStage('');

      const url = URL.createObjectURL(file);
      setSourceUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      setSelectedFile(file);

      const info = await probeMediaFile(file);
      setProbe(info);

      const safeDur = info.durationSec > 0 ? info.durationSec : 10;
      setStartSec(0);
      setEndSec(Number(safeDur.toFixed(2)));
      setFrameTimeSec(Number((safeDur > 1 ? safeDur * 0.25 : 0).toFixed(2)));

      if (file.type.startsWith('audio/') || (!info.hasVideo && !file.type.startsWith('video/'))) {
        setMode('to_audio');
      }
    },
    [clearResult]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDragging(false);
      const dropped = e.dataTransfer.files?.[0] || null;
      void handleSelectFile(dropped);
    },
    [handleSelectFile]
  );

  const handleSeekPreview = useCallback((sec: number) => {
    const v = previewVideoRef.current;
    if (v && Number.isFinite(sec)) {
      try {
        v.currentTime = Math.max(0, sec);
      } catch {
        // ignore seek before ready
      }
    }
  }, []);

  const handleCancel = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    terminateMediaEngine();
    setIsProcessing(false);
    setProgressStage(t('mediaStudio.cancelled'));
    setProgressPercent(0);
  }, [t]);

  const handleProcess = useCallback(async () => {
    if (!selectedFile || isProcessing) return;
    if (ramGuard && !ramGuard.allowed) {
      setErrorMsg(ramGuard.reason || t('mediaStudio.ramBlocked'));
      return;
    }

    clearResult();
    setErrorMsg(null);
    setIsProcessing(true);
    setProgressPercent(2);
    setProgressStage('Starting on-device processing...');

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const totalDur = probe?.durationSec || 10;
    const clamped = clampTimeRange(startSec, endSec, totalDur);

    try {
      const output = await convertLocalMedia({
        file: selectedFile,
        mode,
        quality,
        audioFormat,
        startSec: clamped.startSec,
        endSec: clamped.endSec,
        frameTimeSec,
        durationSec: totalDur,
        isMobile,
        signal: controller.signal,
        onProgress: (upd) => {
          setProgressPercent(upd.percent);
          setProgressStage(upd.stage);
          setActiveEngine(upd.engine);
        },
      });

      const outUrl = URL.createObjectURL(output.blob);
      setResultUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return outUrl;
      });
      setResult(output);
      setProgressPercent(100);
      setProgressStage('Complete');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setErrorMsg(null);
        setProgressStage(t('mediaStudio.cancelled'));
      } else {
        const msg = err instanceof Error ? err.message : 'Processing failed. Please try another preset.';
        setErrorMsg(msg);
      }
    } finally {
      abortControllerRef.current = null;
      setIsProcessing(false);
    }
  }, [
    selectedFile,
    isProcessing,
    ramGuard,
    t,
    clearResult,
    probe?.durationSec,
    startSec,
    endSec,
    mode,
    quality,
    audioFormat,
    frameTimeSec,
    isMobile,
  ]);

  const handleDownload = useCallback(() => {
    if (!result || !resultUrl) return;
    const a = document.createElement('a');
    a.href = resultUrl;
    a.download = result.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [result, resultUrl]);

  const duration = probe?.durationSec && probe.durationSec > 0 ? probe.durationSec : 10;
  const clampedRange = clampTimeRange(startSec, endSec, duration);
  const sizeDelta = result ? computeSizeDelta(result.beforeBytes, result.afterBytes) : null;

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('mediaStudio.title')}
    >
      <div className="relative w-full max-w-5xl max-h-[95vh] sm:max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-slate-950 border border-slate-800 text-slate-100 shadow-2xl overflow-hidden">
        {/* Compact Header */}
        <header className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-800 bg-slate-950 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0">
              <Film className="w-5 h-5 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight text-slate-100 truncate">
                {t('mediaStudio.title')}
              </h2>
              <p className="text-xs text-slate-400 flex items-center gap-1.5 truncate">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">{t('mediaStudio.privacyNote')}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (isProcessing) handleCancel();
              onClose();
            }}
            aria-label="Close Media Studio"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {!selectedFile ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`rounded-2xl border-2 border-dashed p-8 sm:p-12 text-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                isDragging
                  ? 'border-cyan-400 bg-cyan-500/10'
                  : 'border-slate-700 bg-slate-900/50 hover:border-slate-500 hover:bg-slate-900'
              }`}
            >
              <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-800 flex items-center justify-center mb-4">
                <Upload className="w-6 h-6 text-cyan-400" />
              </div>
              <p className="text-base font-semibold text-slate-100 mb-1.5">
                {t('mediaStudio.dropTitle')}
              </p>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                {t('mediaStudio.dropHint')}
              </p>
              <p className="mt-4 text-xs text-slate-500 tabular-nums">
                {isMobile ? 'Mobile safe limit: 120 MB (warn above 50 MB)' : 'Desktop safe limit: 500 MB'}
                {' · '}
                {capabilities.videoEncoder ? 'WebCodecs ready' : 'Native Canvas + FFmpeg WASM'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Column: Source Preview & File Summary */}
              <div className="lg:col-span-5 space-y-4">
                <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
                  {selectedFile.type.startsWith('video/') || probe?.hasVideo ? (
                    <video
                      ref={previewVideoRef}
                      src={sourceUrl}
                      controls
                      playsInline
                      className="w-full max-h-64 bg-black object-contain"
                    />
                  ) : (
                    <div className="p-6 flex flex-col items-center justify-center gap-3 bg-slate-900">
                      <Music className="w-10 h-10 text-cyan-400" />
                      <audio src={sourceUrl} controls className="w-full" />
                    </div>
                  )}

                  {/* Unboxed clean metadata summary */}
                  <div className="p-4 space-y-2 border-t border-slate-800">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-medium text-slate-100 break-all leading-snug">
                        {selectedFile.name}
                      </p>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isProcessing}
                        className="min-h-[36px] px-3 text-xs font-medium text-cyan-300 hover:text-cyan-200 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {t('mediaStudio.changeFile')}
                      </button>
                    </div>
                    <p className="text-xs text-slate-400 tabular-nums">
                      {formatBytes(selectedFile.size)}
                      {probe?.durationSec ? (
                        <>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          {formatTimeSec(probe.durationSec)}
                        </>
                      ) : null}
                      {probe && probe.width > 0 ? (
                        <>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          {probe.width}×{probe.height}
                        </>
                      ) : null}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {selectedFile.type || 'local media'}
                    </p>
                  </div>
                </div>

                {/* Mobile RAM Guard Notice */}
                {ramGuard?.warn && (
                  <div
                    role="alert"
                    className={`rounded-xl p-3.5 text-xs flex items-start gap-2.5 border ${
                      ramGuard.level === 'blocked'
                        ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                        : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      {ramGuard.level === 'blocked'
                        ? ramGuard.reason || t('mediaStudio.ramBlocked')
                        : ramGuard.reason || t('mediaStudio.ramWarnMobile')}
                    </span>
                  </div>
                )}

                {/* Result Preview Card */}
                {result && resultUrl && (
                  <div className="rounded-2xl bg-slate-900 border border-emerald-500/40 overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-emerald-300 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        {t('mediaStudio.resultTitle')}
                      </span>
                      <span className="text-xs text-slate-400 tabular-nums">
                        {result.engine === 'native' ? 'Browser Native' : 'FFmpeg WASM'}
                      </span>
                    </div>

                    <div className="bg-black/60 flex items-center justify-center p-2">
                      {result.mimeType.startsWith('image/') ? (
                        <img
                          src={resultUrl}
                          alt={result.filename}
                          className="max-h-56 w-auto rounded-lg object-contain"
                        />
                      ) : result.mimeType.startsWith('audio/') ? (
                        <div className="w-full p-3">
                          <audio src={resultUrl} controls className="w-full" />
                        </div>
                      ) : (
                        <video src={resultUrl} controls playsInline className="max-h-56 w-full rounded-lg object-contain" />
                      )}
                    </div>

                    <div className="p-4 space-y-3">
                      <div className="grid grid-cols-3 gap-2 text-center bg-slate-950/70 rounded-xl p-2.5 tabular-nums">
                        <div>
                          <div className="text-[11px] text-slate-400">{t('mediaStudio.beforeLabel')}</div>
                          <div className="text-xs font-semibold text-slate-200 mt-0.5">
                            {formatBytes(result.beforeBytes)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400">{t('mediaStudio.afterLabel')}</div>
                          <div className="text-xs font-semibold text-emerald-300 mt-0.5">
                            {formatBytes(result.afterBytes)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400">Change</div>
                          <div
                            className={`text-xs font-semibold mt-0.5 ${
                              sizeDelta?.isSmaller ? 'text-emerald-300' : 'text-amber-300'
                            }`}
                          >
                            {sizeDelta
                              ? sizeDelta.percentSaved > 0
                                ? `-${sizeDelta.percentSaved}%`
                                : sizeDelta.percentSaved < 0
                                ? `+${Math.abs(sizeDelta.percentSaved)}%`
                                : '0%'
                              : '0%'}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleDownload}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>{t('mediaStudio.downloadBtn')}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Right Column: Mode, Trim, Quality & Actions */}
              <div className="lg:col-span-7 space-y-5">
                {/* Mode Selector */}
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-400">Operation</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {MODE_OPTIONS.map((opt) => {
                      const Icon = opt.icon;
                      const disabled = isProcessing || (isAudioOnly && opt.videoOnly);
                      const active = mode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            setMode(opt.id);
                            setErrorMsg(null);
                          }}
                          className={`min-h-[44px] px-3 py-2 rounded-xl text-left border flex items-center gap-2.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                            active
                              ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200 font-semibold'
                              : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600 hover:text-slate-100'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="text-xs truncate">{t(opt.labelKey)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Audio Sub-format */}
                {mode === 'to_audio' && (
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-slate-400">Audio Format</label>
                    <div className="flex items-center gap-2">
                      {(['mp3', 'wav'] as AudioFormat[]).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          disabled={isProcessing}
                          onClick={() => setAudioFormat(fmt)}
                          className={`min-h-[44px] px-5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer uppercase ${
                            audioFormat === fmt
                              ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200'
                              : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Trim / GIF Range Sliders */}
                {(mode === 'trim' || mode === 'to_gif') && (
                  <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-4 space-y-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">
                        {t('mediaStudio.startTime')}:{' '}
                        <span className="font-mono tabular-nums text-cyan-300">{formatTimeSec(clampedRange.startSec)}</span>
                      </span>
                      <span className="text-slate-400 tabular-nums">
                        Clip: {clampedRange.durationSec.toFixed(1)}s{mode === 'to_gif' ? ' (max 15s for GIF)' : ''}
                      </span>
                      <span className="text-slate-300 font-medium">
                        {t('mediaStudio.endTime')}:{' '}
                        <span className="font-mono tabular-nums text-cyan-300">{formatTimeSec(clampedRange.endSec)}</span>
                      </span>
                    </div>

                    <div className="space-y-3">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-400">{t('mediaStudio.startTime')}</span>
                        <input
                          type="range"
                          min={0}
                          max={duration}
                          step={0.1}
                          value={clampedRange.startSec}
                          disabled={isProcessing}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setStartSec(Math.min(val, Math.max(0, endSec - 0.25)));
                            handleSeekPreview(val);
                          }}
                          className="w-full accent-cyan-400 cursor-pointer h-2"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-400">{t('mediaStudio.endTime')}</span>
                        <input
                          type="range"
                          min={0}
                          max={duration}
                          step={0.1}
                          value={clampedRange.endSec}
                          disabled={isProcessing}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setEndSec(Math.max(val, startSec + 0.25));
                            handleSeekPreview(val);
                          }}
                          className="w-full accent-cyan-400 cursor-pointer h-2"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {/* Frame Snapshot Slider */}
                {mode === 'snapshot' && (
                  <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-4 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">{t('mediaStudio.frameTime')}</span>
                      <span className="font-mono tabular-nums text-cyan-300">{formatTimeSec(frameTimeSec)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={duration}
                      step={0.05}
                      value={frameTimeSec}
                      disabled={isProcessing}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setFrameTimeSec(val);
                        handleSeekPreview(val);
                      }}
                      className="w-full accent-cyan-400 cursor-pointer h-2"
                    />
                  </div>
                )}

                {/* Quality Preset */}
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-400">Quality Preset</label>
                  <div className="grid grid-cols-3 gap-2">
                    {QUALITY_OPTIONS.map((q) => {
                      const active = quality === q.id;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          disabled={isProcessing}
                          onClick={() => setQuality(q.id)}
                          className={`min-h-[44px] px-3 py-2 rounded-xl border text-center transition-colors cursor-pointer disabled:opacity-40 ${
                            active
                              ? 'bg-slate-800 border-cyan-400/60 text-cyan-200 font-semibold'
                              : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <div className="text-xs whitespace-nowrap">{t(q.labelKey)}</div>
                          <div className="text-[10px] text-slate-400 hidden sm:block mt-0.5">{q.hint}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Progress Bar */}
                {(isProcessing || progressPercent > 0) && (
                  <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-200 flex items-center gap-2 truncate">
                        {isProcessing && <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0" />}
                        <span className="truncate">{progressStage || 'Processing...'}</span>
                      </span>
                      <span className="font-mono tabular-nums text-cyan-300 shrink-0">
                        {progressPercent}%
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-cyan-400 transition-all duration-150"
                        style={{ width: `${Math.max(0, Math.min(100, progressPercent))}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Engine: {activeEngine === 'native' ? 'Browser Native (instant, zero download)' : 'Single-threaded FFmpeg WASM (local)'}
                    </p>
                  </div>
                )}

                {/* Error Banner with Retry */}
                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-xl p-3.5 bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleProcess()}
                      disabled={isProcessing || Boolean(ramGuard && !ramGuard.allowed)}
                      className="min-h-[38px] px-3.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-100 font-medium flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{t('mediaStudio.retryBtn')}</span>
                    </button>
                  </div>
                )}

                {/* Primary Actions */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                  {!isProcessing ? (
                    <button
                      type="button"
                      onClick={() => void handleProcess()}
                      disabled={Boolean(ramGuard && !ramGuard.allowed)}
                      className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Film className="w-4 h-4" />
                      <span>{t('mediaStudio.processBtn')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleCancel}
                      className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Square className="w-4 h-4 fill-current" />
                      <span>{t('mediaStudio.cancelBtn')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={resetAll}
                    disabled={isProcessing}
                    className="min-h-[48px] px-4 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              void handleSelectFile(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>
    </div>
  );
};
