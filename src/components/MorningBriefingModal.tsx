import React, { useState, useEffect, useCallback } from 'react';
import { X, Sun, Volume2, Play, Pause, RotateCcw, CheckSquare, CloudSun, Newspaper, Sparkles, Loader2, Radio } from 'lucide-react';
import { ThemeAccent } from '../types';
import { triggerBlobDownload } from '../utils/fileDownload';
import { speakTextSequence, stopSpeech } from '../utils/voiceEngine';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { authenticatedFetch } from '../lib/firebase';

import { apiUrl } from '../lib/apiBase';
import { useI18n } from '../i18n';

interface BriefingData {
  greeting: string;
  weatherSummary: string;
  topHeadlines: string[];
  pendingPriorities: string[];
  audioScript: string;
}

interface MorningBriefingModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent?: ThemeAccent;
  appName?: string;
}

export const MorningBriefingModal: React.FC<MorningBriefingModalProps> = ({
  isOpen,
  onClose,
  themeAccent = 'cyan',
  appName,
}) => {
  const { t } = useI18n();
  const brand = resolveActiveBrandIdentity(appName);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [briefing, setBriefing] = useState<BriefingData | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState<boolean>(false);

  const fetchBriefing = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authenticatedFetch(apiUrl('/api/briefing'));
      const json = await res.json();
      if (!res.ok || json.status !== 'success') {
        throw new Error(json.error || 'Failed to fetch executive briefing');
      }
      setBriefing(json.briefing);
    } catch (err: any) {
      setError(err?.message || t('briefing.loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (isOpen) {
      fetchBriefing();
    } else {
      stopSpeech();
      setIsPlayingAudio(false);
    }
  }, [isOpen, fetchBriefing]);

  const handleListenBriefing = async () => {
    if (!briefing?.audioScript) return;
    if (isPlayingAudio) {
      stopSpeech();
      setIsPlayingAudio(false);
      return;
    }

    setIsPlayingAudio(true);
    try {
      await speakTextSequence(briefing.audioScript, { voice: 'Aoede' });
    } catch {
      // ignore
    } finally {
      setIsPlayingAudio(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="briefing-title"
    >
      <div className="relative w-full max-w-xl bg-[#0c0e14] border border-[#262935] rounded-2xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden text-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#262935] bg-[#12151e]/80 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <Sun className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <h2 id="briefing-title" className="text-base font-bold text-white flex items-center gap-2">
                <span>{t('briefing.title', { brand: brand.fullName })}</span>
              </h2>
              <p className="text-[11px] text-slate-400">{t('briefing.subtitle', { brand: brand.englishName })}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {briefing && (
              <button
                onClick={handleListenBriefing}
                className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isPlayingAudio
                    ? 'bg-amber-500 text-slate-950 border-amber-300'
                    : 'bg-[#151822] hover:bg-[#1e2332] border-[#282d3f] text-amber-300'
                }`}
              >
                {isPlayingAudio ? <Pause className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span>{isPlayingAudio ? t('briefing.stop') : t('briefing.listen')}</span>
              </button>
            )}
            <button
              onClick={() => {
                stopSpeech();
                onClose();
              }}
              aria-label="Close"
              className="p-1.5 text-slate-400 hover:text-white hover:bg-[#1a1e2b] rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs sm:text-sm">
          {loading && (
            <div className="py-16 text-center space-y-3">
              <Loader2 className="w-8 h-8 text-amber-400 animate-spin mx-auto" />
              <p className="text-sm text-slate-300 font-medium">
                {t('briefing.preparing', { brand: brand.fullName })}
              </p>
            </div>
          )}

          {error && !loading && (
            <div className="p-4 rounded-xl bg-red-950/30 border border-red-800/40 text-red-300 text-sm space-y-2">
              <p className="font-medium">{error}</p>
              <button
                onClick={fetchBriefing}
                className="text-xs text-amber-400 hover:underline flex items-center gap-1 font-medium cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> {t('app.retry')}
              </button>
            </div>
          )}

          {briefing && !loading && (
            <div className="space-y-4">
              {/* Greeting Card */}
              <div className="p-4 rounded-xl bg-gradient-to-r from-amber-950/40 via-[#131722] to-[#131722] border border-amber-500/30 space-y-1.5">
                <span className="text-[10px] font-mono text-amber-400 uppercase tracking-wider">{t('briefing.greetingLabel')}</span>
                <p className="text-sm font-semibold text-white leading-relaxed">{briefing.greeting}</p>
              </div>

              {/* Weather & Environment */}
              <div className="p-3.5 rounded-xl bg-[#0e1118] border border-[#232838] flex items-center gap-3">
                <div className="p-2 rounded-lg bg-cyan-950/60 border border-cyan-500/30 text-cyan-400">
                  <CloudSun className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-cyan-300">{t('briefing.weatherHeading')}</h4>
                  <p className="text-slate-300 text-xs mt-0.5">{briefing.weatherSummary}</p>
                </div>
              </div>

              {/* Pending Priorities & Follow-ups */}
              <div className="p-4 rounded-xl bg-[#0e1118] border border-[#232838] space-y-2.5">
                <h4 className="text-xs font-bold text-amber-300 flex items-center gap-2">
                  <CheckSquare className="w-4 h-4" />
                  <span>{t('briefing.prioritiesHeading')}</span>
                </h4>
                <ul className="space-y-1.5 pl-5 list-disc text-slate-200">
                  {briefing.pendingPriorities.map((item, idx) => (
                    <li key={idx} className="leading-snug">{item}</li>
                  ))}
                </ul>
              </div>

              {/* Verified Headlines */}
              <div className="p-4 rounded-xl bg-[#0e1118] border border-[#232838] space-y-2.5">
                <h4 className="text-xs font-bold text-emerald-300 flex items-center gap-2">
                  <Newspaper className="w-4 h-4" />
                  <span>{t('briefing.headlinesHeading')}</span>
                </h4>
                <ul className="space-y-1.5 pl-5 list-disc text-slate-300">
                  {briefing.topHeadlines.map((h, idx) => (
                    <li key={idx} className="leading-snug">{h}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
