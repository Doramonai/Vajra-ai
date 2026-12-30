/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  FileText,
  Flashlight,
  Play,
  Pause,
  AlarmClock,
  Zap,
} from 'lucide-react';
import { RobotAvatar } from './RobotAvatar';
import { ThemeAccent, MobileChatMessage } from '../types';
import { executeAndroidBridgeIntent, getDeviceBatteryStatus, getStoredHardwareState } from '../lib/androidBridge';
import { resolveActiveBrandIdentity, getLocalizedBrandNames } from '../lib/brandIdentity';
import { useI18n } from '../i18n';
import { AppBottomSheet } from './ui/RadixPrimitives';

interface FloatingMitraWidgetProps {
  appName?: string;
  themeAccent?: ThemeAccent;
  messages: MobileChatMessage[];
  onOpenMitraLive: () => void;
  onSendMessage: (text: string) => Promise<void>;
  dockMode?: 'fixed' | 'stage';
}

export const FloatingMitraWidget: React.FC<FloatingMitraWidgetProps> = ({
  appName,
  themeAccent = 'cyan',
  messages,
  onOpenMitraLive,
  onSendMessage,
  dockMode = 'fixed',
}) => {
  const brand = resolveActiveBrandIdentity(appName);
  const { t, uiLanguage } = useI18n();
  const localizedBrand = getLocalizedBrandNames(brand, uiLanguage);
  const [isOpen, setIsOpen] = useState(false);
  const [summaryText, setSummaryText] = useState<string | null>(null);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [flashlightOn, setFlashlightOn] = useState(false);
  const [powerSaverOn, setPowerSaverOn] = useState(false);
  const [isPlayingMedia, setIsPlayingMedia] = useState(false);
  const [batteryLevel, setBatteryLevel] = useState(85);

  useEffect(() => {
    const hw = getStoredHardwareState();
    setFlashlightOn(hw.flashlight);
    setPowerSaverOn(hw.powerSaverMode);

    getDeviceBatteryStatus().then((b) => setBatteryLevel(b.level));

    let keyHoldTimer: ReturnType<typeof setTimeout> | null = null;
    let isHolding = false;

    const handleKeydownCapture = (e: KeyboardEvent) => {
      if ((e.code === 'Space' && (e.ctrlKey || e.metaKey)) || e.key === 'F4' || e.code === 'Assistant' || e.key === 'Meta') {
        if (!isHolding) {
          isHolding = true;
          keyHoldTimer = setTimeout(() => {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            setIsOpen(true);
            onOpenMitraLive();
          }, 400);
        }
      }
    };

    const handleKeyupCapture = (e: KeyboardEvent) => {
      if ((e.code === 'Space' && (e.ctrlKey || e.metaKey)) || e.key === 'F4' || e.code === 'Assistant' || e.key === 'Meta') {
        if (keyHoldTimer) {
          clearTimeout(keyHoldTimer);
          keyHoldTimer = null;
        }
        if (isHolding) {
          isHolding = false;
          e.preventDefault();
          e.stopPropagation();
          setIsOpen((prev) => !prev);
        }
      }
    };

    window.addEventListener('keydown', handleKeydownCapture, { capture: true, passive: false });
    window.addEventListener('keyup', handleKeyupCapture, { capture: true, passive: false });

    if ('locks' in navigator) {
      navigator.locks?.request('mitra_ai_assistant_exclusive_lock', { ifAvailable: true }, async () => {
        console.info('[Mitra AI] Secured exclusive assistant hardware lock.');
      }).catch(() => {});
    }

    return () => {
      window.removeEventListener('keydown', handleKeydownCapture, { capture: true });
      window.removeEventListener('keyup', handleKeyupCapture, { capture: true });
      if (keyHoldTimer) clearTimeout(keyHoldTimer);
    };
  }, [onOpenMitraLive]);

  const showFeedback = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(null), 3000);
  };

  const handleSummarizeScreen = async () => {
    if (messages.length === 0) {
      setSummaryText(t('floatingMitra.noRecentMessages'));
      return;
    }
    setIsSummarizing(true);
    setSummaryText(null);

    const recentContext = messages
      .slice(-6)
      .map((m) => `${m.role === 'user' ? t('floatingMitra.roleYou') : localizedBrand.shortName}: ${m.content}`)
      .join('\n');

    try {
      const prompt = t('floatingMitra.summaryPrompt', { context: recentContext });
      await onSendMessage(prompt);
      setSummaryText(t('floatingMitra.summarySent'));
    } catch {
      setSummaryText(t('floatingMitra.summaryFailed'));
    } finally {
      setIsSummarizing(false);
    }
  };

  const toggleTorch = async () => {
    const nextVal = !flashlightOn;
    setFlashlightOn(nextVal);
    await executeAndroidBridgeIntent({
      type: 'TOGGLE_HARDWARE',
      action: 'TOGGLE',
      target: 'flashlight',
      value: nextVal,
    });
    showFeedback(nextVal ? t('floatingMitra.flashlightOn') : t('floatingMitra.flashlightOff'));
  };

  const togglePowerSaver = async () => {
    const nextVal = !powerSaverOn;
    setPowerSaverOn(nextVal);
    await executeAndroidBridgeIntent({
      type: 'TOGGLE_POWER_SAVER',
      action: 'TOGGLE',
      value: nextVal,
    });
    showFeedback(nextVal ? t('floatingMitra.powerSaverOnMsg') : t('floatingMitra.powerSaverOffMsg'));
  };

  const toggleMedia = async () => {
    const nextState = !isPlayingMedia;
    setIsPlayingMedia(nextState);
    await executeAndroidBridgeIntent({
      type: 'MEDIA_CONTROL',
      action: nextState ? 'PLAY' : 'PAUSE',
    });
    showFeedback(nextState ? t('floatingMitra.mediaStarted') : t('floatingMitra.mediaPaused'));
  };

  const setQuickAlarm = async () => {
    await executeAndroidBridgeIntent({
      type: 'SET_ALARM',
      action: 'CREATE',
      value: { time: '06:30', label: t('floatingMitra.morningAlarmLabel') },
    });
    showFeedback(t('floatingMitra.alarmSetMsg'));
  };

  return (
    <>
      {/* Safe-offset Floating Trigger positioned well clear of composer & header controls */}
      {!isOpen && (
        <div
          data-testid="floating-mitra-trigger"
          className={
            dockMode === 'stage'
              ? 'absolute bottom-2 right-2.5 sm:bottom-3 sm:right-5 z-30 pointer-events-auto'
              : 'fixed bottom-[calc(env(safe-area-inset-bottom)+18.5rem)] sm:bottom-[calc(env(safe-area-inset-bottom)+12.25rem)] right-3 sm:right-5 z-30 pointer-events-auto'
          }
        >
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            aria-label={`Open ${localizedBrand.fullName} quick widget`}
            className="group min-w-[44px] min-h-[44px] p-2 rounded-full accent-gradient-bg shadow-lg border border-white/25 hover:scale-105 active:scale-95 transition-transform cursor-pointer flex items-center gap-2"
            title={`${localizedBrand.fullName} Quick Widget`}
          >
            <RobotAvatar size="sm" accent={themeAccent} pulse={false} />
            <span className="hidden md:group-hover:inline text-xs font-semibold pr-1">
              {localizedBrand.shortName}
            </span>
          </button>
        </div>
      )}

      {/* Radix Bottom Sheet Quick Assistant (zero control overlap on mobile viewports) */}
      <AppBottomSheet
        open={isOpen}
        onOpenChange={setIsOpen}
        title={`${localizedBrand.fullName} Quick Assistant`}
        subtitle={`Battery ${batteryLevel}% • Quick Actions`}
        testId="floating-mitra-sheet"
        closeLabel="Close quick assistant"
      >
        {actionNotice && (
          <div className="p-2.5 rounded-[12px] bg-teal-50 dark:bg-teal-950/70 border border-teal-300 dark:border-teal-500/40 text-xs text-teal-800 dark:text-teal-200 font-medium text-center">
            {actionNotice}
          </div>
        )}

        <div className="p-3 rounded-[12px] bg-slate-50 dark:bg-[#0d1017] border border-slate-200 dark:border-[#262935] space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
            <span className="flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>{t('floatingMitra.summaryHeading')}</span>
            </span>
            <button
              type="button"
              onClick={handleSummarizeScreen}
              disabled={isSummarizing}
              aria-label="Summarize recent chat messages"
              className="min-h-[40px] px-3 py-1 rounded-[10px] accent-gradient-bg text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {isSummarizing ? t('floatingMitra.analyzing') : t('floatingMitra.getSummary')}
            </button>
          </div>
          {summaryText && (
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed bg-white dark:bg-[#111318] p-2.5 rounded-[10px] border border-slate-200 dark:border-[#262935]">
              {summaryText}
            </p>
          )}
        </div>

        <div className="space-y-2">
          <span className="text-caption font-semibold uppercase tracking-wider block">
            Quick Device Actions
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={toggleTorch}
              aria-label={flashlightOn ? 'Turn flashlight off' : 'Turn flashlight on'}
              className={`min-h-[44px] p-2.5 rounded-[12px] border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                flashlightOn
                  ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-400 text-amber-800 dark:text-amber-200'
                  : 'bg-slate-50 dark:bg-[#0d1017] border-slate-200 dark:border-[#262935] text-slate-800 dark:text-slate-200'
              }`}
            >
              <Flashlight className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>{flashlightOn ? t('floatingMitra.torchOn') : t('floatingMitra.torchOff')}</span>
            </button>

            <button
              type="button"
              onClick={togglePowerSaver}
              aria-label={powerSaverOn ? 'Disable power saver' : 'Enable power saver'}
              className={`min-h-[44px] p-2.5 rounded-[12px] border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                powerSaverOn
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-400 text-emerald-800 dark:text-emerald-200'
                  : 'bg-slate-50 dark:bg-[#0d1017] border-slate-200 dark:border-[#262935] text-slate-800 dark:text-slate-200'
              }`}
            >
              <Zap className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>{powerSaverOn ? t('floatingMitra.powerSaverOn') : t('floatingMitra.powerSaver')}</span>
            </button>

            <button
              type="button"
              onClick={toggleMedia}
              aria-label={isPlayingMedia ? 'Pause media playback' : 'Play media'}
              className="min-h-[44px] p-2.5 rounded-[12px] bg-slate-50 dark:bg-[#0d1017] border border-slate-200 dark:border-[#262935] text-slate-800 dark:text-slate-200 text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer"
            >
              {isPlayingMedia ? (
                <Pause className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              ) : (
                <Play className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              )}
              <span>{isPlayingMedia ? t('floatingMitra.pauseMedia') : t('floatingMitra.playMedia')}</span>
            </button>

            <button
              type="button"
              onClick={setQuickAlarm}
              aria-label="Set 06:30 morning alarm"
              className="min-h-[44px] p-2.5 rounded-[12px] bg-slate-50 dark:bg-[#0d1017] border border-slate-200 dark:border-[#262935] text-slate-800 dark:text-slate-200 text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer"
            >
              <AlarmClock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>{t('floatingMitra.alarmTile')}</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setIsOpen(false);
            onOpenMitraLive();
          }}
          className="w-full min-h-[44px] rounded-[12px] accent-gradient-bg text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" aria-hidden="true" />
          <span>{t('floatingMitra.openLive', { liveName: brand.liveName })}</span>
        </button>
      </AppBottomSheet>
    </>
  );
};
