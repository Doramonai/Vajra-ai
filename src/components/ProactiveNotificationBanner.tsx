import React, { useState, useEffect } from 'react';
import { Sparkles, Moon, Bell, Volume2, VolumeX, X, ShieldAlert } from 'lucide-react';
import { ProactiveAlert } from '../types';
import { getPreferredVoice, speakTextSequence, stopSpeech } from '../utils/voiceEngine';
import { useI18n } from '../i18n';

export const ProactiveNotificationBanner: React.FC = () => {
  const { t } = useI18n();
  const [activeAlert, setActiveAlert] = useState<ProactiveAlert | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);

  useEffect(() => {
    // Only listen to explicit custom events, NO repeating 45-second auto-polling!
    const handleCustomAlert = (e: any) => {
      if (e.detail) {
        const dismissedKey = `dismissed_${e.detail.id}`;
        if (sessionStorage.getItem(dismissedKey)) return;
        setActiveAlert(e.detail);
      }
    };

    window.addEventListener('mitra:proactive_alert', handleCustomAlert);

    return () => {
      window.removeEventListener('mitra:proactive_alert', handleCustomAlert);
    };
  }, []);

  const speakAlertText = (text: string) => {
    speakTextSequence(text, {
      lang: 'hi-IN',
      rate: 1.0,
      voice: getPreferredVoice(),
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
      onError: () => setIsSpeaking(false),
    });
  };

  const handleDismiss = () => {
    stopSpeech();
    setIsSpeaking(false);
    if (activeAlert) {
      sessionStorage.setItem(`dismissed_${activeAlert.id}`, 'true');
    }
    setActiveAlert(null);
  };

  if (!activeAlert) return null;

  const iconMap = {
    sleep_reminder: <Moon className="w-5 h-5 text-indigo-400" />,
    daily_wrapup: <Sparkles className="w-5 h-5 text-amber-400" />,
    memory_nudge: <Bell className="w-5 h-5 text-cyan-400" />,
    system: <ShieldAlert className="w-5 h-5 text-emerald-400" />,
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-[max(1rem,env(safe-area-inset-top))] right-3 sm:right-4 z-50 max-w-md w-[calc(100vw-1.5rem)] sm:w-[calc(100vw-2rem)] bg-slate-900/95 backdrop-blur-xl border border-indigo-500/40 shadow-2xl rounded-2xl p-4 font-sans text-slate-100 animate-slideInRight"
    >
      <div className="flex items-start gap-3">
        <div className="p-2.5 rounded-xl bg-indigo-950/80 border border-indigo-500/30 flex-shrink-0">
          {iconMap[activeAlert.category] || <Bell className="w-5 h-5 text-indigo-400" />}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-display font-bold text-sm text-indigo-200 truncate">
              {activeAlert.title}
            </h4>
            <span className="text-[10px] font-mono text-slate-400">
              {activeAlert.timestamp}
            </span>
          </div>

          <p className="text-xs text-slate-200 mt-1 leading-relaxed font-medium">
            {activeAlert.message}
          </p>

          <div className="flex items-center gap-2 mt-3 pt-2 border-t border-slate-800">
            {activeAlert.spokenText && (
              <button
                onClick={() => {
                  if (isSpeaking) {
                    stopSpeech();
                    setIsSpeaking(false);
                  } else {
                    speakAlertText(activeAlert.spokenText!);
                  }
                }}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-950 hover:bg-indigo-900 border border-indigo-500/30 text-indigo-300 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {isSpeaking ? (
                  <>
                    <VolumeX className="w-3.5 h-3.5 text-indigo-400" />
                    <span>{t('proactiveBanner.stop')}</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-indigo-400" />
                    <span>{t('proactiveBanner.listen')}</span>
                  </>
                )}
              </button>
            )}

            <button
              onClick={handleDismiss}
              className="ml-auto min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
              title="Dismiss"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
