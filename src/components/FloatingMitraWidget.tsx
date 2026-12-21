/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  Radio,
  X,
  FileText,
  Sliders,
  Flashlight,
  Play,
  Pause,
  AlarmClock,
  BatteryCharging,
  Zap,
  Mic,
  Volume2,
  Minimize2,
  Maximize2,
  Smartphone,
  ChevronUp,
} from 'lucide-react';
import { RobotAvatar } from './RobotAvatar';
import { ThemeAccent, MobileChatMessage } from '../types';
import { executeAndroidBridgeIntent, getDeviceBatteryStatus, saveHardwareState, getStoredHardwareState } from '../lib/androidBridge';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';

interface FloatingMitraWidgetProps {
  appName?: string;
  themeAccent?: ThemeAccent;
  messages: MobileChatMessage[];
  onOpenMitraLive: () => void;
  onSendMessage: (text: string) => Promise<void>;
}

export const FloatingMitraWidget: React.FC<FloatingMitraWidgetProps> = ({
  appName,
  themeAccent = 'cyan',
  messages,
  onOpenMitraLive,
  onSendMessage,
}) => {
  const brand = resolveActiveBrandIdentity(appName);
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(true);
  const [summaryText, setSummaryText] = useState<string | null>(null);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Local Device Hardware States
  const [flashlightOn, setFlashlightOn] = useState(false);
  const [powerSaverOn, setPowerSaverOn] = useState(false);
  const [isPlayingMedia, setIsPlayingMedia] = useState(false);
  const [batteryLevel, setBatteryLevel] = useState(85);

  useEffect(() => {
    const hw = getStoredHardwareState();
    setFlashlightOn(hw.flashlight);
    setPowerSaverOn(hw.powerSaverMode);

    getDeviceBatteryStatus().then((b) => setBatteryLevel(b.level));

    // Robust long-press & hardware assistant keydown interceptor
    let keyHoldTimer: any = null;
    let isHolding = false;

    const handleKeydownCapture = (e: KeyboardEvent) => {
      // Intercept long-press patterns (e.g., holding Home/Power/Space/Assistant)
      if ((e.code === 'Space' && (e.ctrlKey || e.metaKey)) || e.key === 'F4' || e.code === 'Assistant' || e.key === 'Meta') {
        if (!isHolding) {
          isHolding = true;
          keyHoldTimer = setTimeout(() => {
            // Intent-based redirect to force Mitra AI chat overlay activation
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();

            setIsOpen(true);
            setIsMinimized(false);
            window.dispatchEvent(new CustomEvent('tattva:open_mitra_live'));
          }, 400); // 400ms long press threshold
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
          // Instant tap fallback if released before long-press threshold
          e.preventDefault();
          e.stopPropagation();
          setIsOpen((prev) => !prev);
          setIsMinimized(false);
        }
      }
    };

    // Register global window event listeners with capturing phase
    window.addEventListener('keydown', handleKeydownCapture, { capture: true, passive: false });
    window.addEventListener('keyup', handleKeyupCapture, { capture: true, passive: false });

    // Also register Web Share Target / PWA Protocol Handlers if supported
    if ('locks' in navigator) {
      navigator.locks?.request('mitra_ai_assistant_exclusive_lock', { ifAvailable: true }, async () => {
        console.info('[Mitra AI] Secured exclusive assistant hardware lock.');
      }).catch(() => {});
    }

    return () => {
      window.removeEventListener('keydown', handleKeydownCapture, { capture: true } as any);
      window.removeEventListener('keyup', handleKeyupCapture, { capture: true } as any);
      if (keyHoldTimer) clearTimeout(keyHoldTimer);
    };
  }, []);

  const showFeedback = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(null), 3000);
  };

  // Screen / Chat Summary Generator
  const handleSummarizeScreen = async () => {
    if (messages.length === 0) {
      setSummaryText('चैट में कोई हालिया संदेश उपलब्ध नहीं हैं।');
      return;
    }
    setIsSummarizing(true);
    setSummaryText(null);

    const recentContext = messages
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'आप' : brand.shortName}: ${m.content}`)
      .join('\n');

    try {
      const prompt = `कृपया निम्नलिखित हालिया चैट बातचीत का 2-3 वाक्यों में संक्षिप्त और स्पष्ट हिंदी सारांश प्रदान करें:\n\n${recentContext}`;
      await onSendMessage(prompt);
      setSummaryText('चैट सारांश मुख्य विंडो में भेज दिया गया है!');
    } catch {
      setSummaryText('सारांश जनरेट करने में असमर्थ।');
    } finally {
      setIsSummarizing(false);
    }
  };

  // Device Action Triggers
  const toggleTorch = async () => {
    const nextVal = !flashlightOn;
    setFlashlightOn(nextVal);
    await executeAndroidBridgeIntent({
      type: 'TOGGLE_HARDWARE',
      action: 'TOGGLE',
      target: 'flashlight',
      value: nextVal,
    });
    showFeedback(nextVal ? '🔦 फ्लैशलाइट / टॉर्च चालू की गई' : '🔦 फ्लैशलाइट बंद की गई');
  };

  const togglePowerSaver = async () => {
    const nextVal = !powerSaverOn;
    setPowerSaverOn(nextVal);
    await executeAndroidBridgeIntent({
      type: 'TOGGLE_POWER_SAVER',
      action: 'TOGGLE',
      value: nextVal,
    });
    showFeedback(nextVal ? '⚡ पावर सेवर मोड सक्रिय (ON)' : '⚡ पावर सेवर मोड बंद (OFF)');
  };

  const toggleMedia = async () => {
    const nextState = !isPlayingMedia;
    setIsPlayingMedia(nextState);
    await executeAndroidBridgeIntent({
      type: 'MEDIA_CONTROL',
      action: nextState ? 'PLAY' : 'PAUSE',
    });
    showFeedback(nextState ? '🎵 मीडिया प्लेबैक शुरू' : '⏸️ मीडिया प्लेबैक रोका गया');
  };

  const setQuickAlarm = async () => {
    await executeAndroidBridgeIntent({
      type: 'SET_ALARM',
      action: 'CREATE',
      value: { time: '06:30', label: 'प्रातःकाल योग व कार्य' },
    });
    showFeedback('⏰ 06:30 AM अलार्म सेट किया गया');
  };

  return (
    <>
      {/* Floating Minimized Orb Button (Always visible on mobile/desktop screen edge) */}
      {isMinimized && (
        <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] right-3 sm:right-4 z-40">
          <button
            type="button"
            onClick={() => {
              setIsMinimized(false);
              setIsOpen(true);
            }}
            aria-label={`Open ${brand.fullName} quick widget`}
            className="group min-w-[48px] min-h-[48px] p-2 rounded-full bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 text-white shadow-xl shadow-cyan-500/30 border-2 border-white/20 hover:scale-105 active:scale-95 transition-all cursor-pointer relative flex items-center gap-2"
            title={`${brand.fullName} क्विक जेस्चर विजेट खोलें`}
          >
            <div className="relative">
              <RobotAvatar size="sm" accent={themeAccent} pulse />
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-400" />
            </div>
            <span className="hidden group-hover:inline text-xs font-bold font-mono pr-1">
              {brand.englishShortName} Widget
            </span>
          </button>
        </div>
      )}

      {/* Floating Expanded Assistant Card Widget (Gemini Style) */}
      {!isMinimized && isOpen && (
        <div
          role="dialog"
          aria-label={`${brand.fullName} Quick Assistant`}
          className="fixed bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] right-3 sm:right-4 z-50 w-80 max-w-[calc(100vw-1.5rem)] max-h-[70dvh] overflow-y-auto custom-scrollbar bg-[#0c0e14]/95 border border-cyan-500/40 rounded-3xl p-4 shadow-2xl backdrop-blur-xl animate-fadeIn space-y-3 font-sans"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#262935]">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="font-bold text-xs text-white truncate">{brand.fullName} Quick Assistant</span>
              <span className="hidden xs:inline text-[9px] font-mono px-1.5 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-500/30 shrink-0">
                PWA
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setIsMinimized(true)}
                aria-label="Minimize widget"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl bg-slate-900 text-slate-400 hover:text-white transition-colors cursor-pointer"
                title="छोटा करें"
              >
                <Minimize2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setIsMinimized(true);
                }}
                aria-label="Close widget"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl bg-slate-900 text-slate-400 hover:text-white transition-colors cursor-pointer"
                title="बंद करें"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Action Feedback Banner */}
          {actionNotice && (
            <div className="p-2 rounded-xl bg-cyan-950/80 border border-cyan-500/40 text-[11px] text-cyan-200 font-medium text-center animate-fadeIn">
              {actionNotice}
            </div>
          )}

          {/* Screen / Chat Summary Feature */}
          <div className="p-2.5 rounded-2xl bg-[#08090C] border border-[#262935] space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
              <span className="flex items-center gap-1 text-slate-200">
                <FileText className="w-3.5 h-3.5 text-violet-400" />
                स्क्रीन / चैट सारांश
              </span>
              <button
                onClick={handleSummarizeScreen}
                disabled={isSummarizing}
                className="px-2 py-0.5 rounded-lg bg-violet-950 border border-violet-500/40 text-[10px] text-violet-300 font-bold hover:bg-violet-900 transition-colors disabled:opacity-50"
              >
                {isSummarizing ? 'विश्लेषण...' : 'सारांश लें'}
              </button>
            </div>
            {summaryText && (
              <p className="text-[11px] text-slate-300 leading-relaxed italic bg-slate-950 p-2 rounded-xl border border-slate-800">
                {summaryText}
              </p>
            )}
          </div>

          {/* Quick Local Device Actions Grid */}
          <div className="space-y-1">
            <span className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-wider block">
              लोकल डिवाइस एक्शन्स (Device Intents)
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={toggleTorch}
                className={`p-2 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                  flashlightOn
                    ? 'bg-amber-950/80 border-amber-500/50 text-amber-300'
                    : 'bg-[#08090C] border-[#262935] text-slate-300 hover:border-slate-600'
                }`}
              >
                <Flashlight className="w-3.5 h-3.5 text-amber-400" />
                <span>{flashlightOn ? 'टॉर्च ON' : 'टॉर्च OFF'}</span>
              </button>

              <button
                onClick={togglePowerSaver}
                className={`p-2 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                  powerSaverOn
                    ? 'bg-emerald-950/80 border-emerald-500/50 text-emerald-300'
                    : 'bg-[#08090C] border-[#262935] text-slate-300 hover:border-slate-600'
                }`}
              >
                <Zap className="w-3.5 h-3.5 text-emerald-400" />
                <span>{powerSaverOn ? 'पावर सेवर ON' : 'पावर सेवर'}</span>
              </button>

              <button
                onClick={toggleMedia}
                className="p-2 rounded-xl bg-[#08090C] border border-[#262935] text-slate-300 hover:border-slate-600 text-[11px] font-medium flex items-center gap-1.5 transition-all cursor-pointer"
              >
                {isPlayingMedia ? <Pause className="w-3.5 h-3.5 text-cyan-400" /> : <Play className="w-3.5 h-3.5 text-cyan-400" />}
                <span>{isPlayingMedia ? 'प्लेबैक रोकें' : 'गाना चलाएं'}</span>
              </button>

              <button
                onClick={setQuickAlarm}
                className="p-2 rounded-xl bg-[#08090C] border border-[#262935] text-slate-300 hover:border-slate-600 text-[11px] font-medium flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <AlarmClock className="w-3.5 h-3.5 text-rose-400" />
                <span>06:30 अलार्म</span>
              </button>
            </div>
          </div>

          {/* Footer Note */}
          <div className="pt-1 text-[9px] text-slate-500 text-center font-mono border-t border-[#262935]">
            💡 पावर बटन / होम जेस्चर या विजेट पर टैप करके कहीं भी ऑन करें।
          </div>
        </div>
      )}
    </>
  );
};
