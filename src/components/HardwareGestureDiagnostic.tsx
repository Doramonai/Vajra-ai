/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { ShieldCheck, Activity, Terminal, RefreshCw, Zap, Cpu, CheckCircle2 } from 'lucide-react';
import { ThemeAccent } from '../types';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';

interface GestureEventLog {
  id: string;
  timestamp: string;
  eventType: 'keydown' | 'keyup' | 'longpress' | 'intercepted';
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  targetCaptured: string;
}

export const HardwareGestureDiagnostic: React.FC<{
  appName?: string;
  themeAccent?: ThemeAccent;
  onBack?: () => void;
}> = ({ appName, themeAccent = 'cyan', onBack }) => {
  const brand = resolveActiveBrandIdentity(appName);
  const [logs, setLogs] = useState<GestureEventLog[]>([]);
  const [isCapturing, setIsCapturing] = useState(true);
  const [interceptStats, setInterceptStats] = useState({
    totalEvents: 0,
    interceptedCount: 0,
    longPressDetected: 0,
  });

  useEffect(() => {
    if (!isCapturing) return;

    let pressTimer: any = null;
    let pressStartTime = 0;

    const recordEvent = (eventType: GestureEventLog['eventType'], e: KeyboardEvent) => {
      const logEntry: GestureEventLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 } as any),
        eventType,
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        targetCaptured: (e.target as HTMLElement)?.tagName || 'UNKNOWN',
      };

      setLogs((prev) => [logEntry, ...prev].slice(0, 30));
      setInterceptStats((prev) => ({
        totalEvents: prev.totalEvents + 1,
        interceptedCount: eventType === 'intercepted' ? prev.interceptedCount + 1 : prev.interceptedCount,
        longPressDetected: eventType === 'longpress' ? prev.longPressDetected + 1 : prev.longPressDetected,
      }));
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      recordEvent('keydown', e);

      // Check for assistant long-press keys (Meta, Control+Space, F4, Assistant)
      if ((e.code === 'Space' && (e.ctrlKey || e.metaKey)) || e.key === 'F4' || e.code === 'Assistant' || e.key === 'Meta') {
        if (!pressStartTime) {
          pressStartTime = Date.now();
          pressTimer = setTimeout(() => {
            recordEvent('longpress', e);
            recordEvent('intercepted', e);
            e.preventDefault();
            e.stopPropagation();
          }, 400);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      recordEvent('keyup', e);
      if ((e.code === 'Space' && (e.ctrlKey || e.metaKey)) || e.key === 'F4' || e.code === 'Assistant' || e.key === 'Meta') {
        if (pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
        pressStartTime = 0;
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true, passive: false });
    window.addEventListener('keyup', handleKeyUp, { capture: true, passive: false });

    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true } as any);
      window.removeEventListener('keyup', handleKeyUp, { capture: true } as any);
      if (pressTimer) clearTimeout(pressTimer);
    };
  }, [isCapturing]);

  return (
    <div className="flex flex-col h-screen bg-[#08090C] text-slate-100 font-sans p-4 sm:p-6 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between pb-4 border-b border-[#262935] flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-cyan-950 border border-cyan-500/40 text-cyan-400">
            <Activity className="w-5 h-5 animate-pulse" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              Hardware Gesture & Event Diagnostic Console
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-950 text-cyan-300 border border-cyan-500/40">
                Live Capture Active
              </span>
            </h1>
            <p className="text-xs text-slate-400">
              रियल-टाइम हार्डवेयर की-डाउन और लॉन्ग-प्रेस जेस्चर इवेंट्स का विश्लेषण (Gemini vs {brand.fullName} Interceptor)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setLogs([])}
            className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white font-medium text-xs transition-colors cursor-pointer"
          >
            Clear Logs
          </button>
          {onBack && (
            <button
              onClick={onBack}
              className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-violet-600 text-white font-bold text-xs transition-all cursor-pointer shadow-md"
            >
              वापस जाएं
            </button>
          )}
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 my-4 flex-shrink-0">
        <div className="p-3.5 rounded-2xl bg-[#0c0e14] border border-[#262935] flex items-center justify-between">
          <div>
            <span className="text-[11px] text-slate-400 font-mono">Total Key Events</span>
            <div className="text-lg font-bold text-white font-mono mt-0.5">{interceptStats.totalEvents}</div>
          </div>
          <Terminal className="w-5 h-5 text-cyan-400" />
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0c0e14] border border-[#262935] flex items-center justify-between">
          <div>
            <span className="text-[11px] text-slate-400 font-mono">Long-Press Detected</span>
            <div className="text-lg font-bold text-amber-400 font-mono mt-0.5">{interceptStats.longPressDetected}</div>
          </div>
          <Zap className="w-5 h-5 text-amber-400" />
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0c0e14] border border-[#262935] flex items-center justify-between">
          <div>
            <span className="text-[11px] text-slate-400 font-mono">{brand.englishShortName} Intercepts</span>
            <div className="text-lg font-bold text-emerald-400 font-mono mt-0.5">{interceptStats.interceptedCount}</div>
          </div>
          <ShieldCheck className="w-5 h-5 text-emerald-400" />
        </div>
      </div>

      {/* Diagnostic Explanation Banner */}
      <div className="p-3 rounded-2xl bg-cyan-950/40 border border-cyan-500/30 text-xs text-cyan-200 flex items-start gap-2.5 flex-shrink-0 mb-3">
        <CheckCircle2 className="w-4 h-4 text-cyan-400 mt-0.5 flex-shrink-0" />
        <div className="space-y-1">
          <span className="font-bold">डिबगिंग गाइड:</span> यदि आप पावर बटन या `Ctrl + Space` दबाते हैं और यहाँ `keydown` लॉग दिखाई देता है, तो इसका अर्थ है कि {brand.fullName} इवेंट को सफलतापूर्वक कैप्चर कर रहा है। यदि इवेंट गायब रहता है, तो इसका मतलब है कि ऑपरेटिंग सिस्टम (OS/Browser) स्तर पर वह जेस्चर सीधे Gemini या सिस्टम असिस्टेंट द्वारा इंटरसेप्ट किया जा रहा है।
        </div>
      </div>

      {/* Live Event Logs Table */}
      <div className="flex-1 bg-[#0c0e14] border border-[#262935] rounded-2xl overflow-hidden flex flex-col min-h-0">
        <div className="px-4 py-2.5 bg-[#08090C] border-b border-[#262935] flex items-center justify-between text-xs font-mono text-slate-400">
          <span>Real-Time Gesture Stream</span>
          <span className="text-emerald-400">Capturing...</span>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar font-mono text-xs">
          {logs.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-500 space-y-1">
              <Activity className="w-8 h-8 opacity-40 animate-pulse" />
              <p>कोई कीबोर्ड या हार्डवेयर जेस्चर इवेंट दर्ज नहीं हुआ।</p>
              <p className="text-[10px]">कृपया अपने कीबोर्ड की कोई भी कुंजी या Ctrl + Space दबाएं।</p>
            </div>
          ) : (
            logs.map((log) => (
              <div
                key={log.id}
                className={`p-2.5 rounded-xl border flex items-center justify-between transition-all ${
                  log.eventType === 'intercepted' || log.eventType === 'longpress'
                    ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-200'
                    : 'bg-[#08090C] border-[#262935] text-slate-300'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      log.eventType === 'intercepted'
                        ? 'bg-emerald-600 text-white'
                        : log.eventType === 'longpress'
                        ? 'bg-amber-600 text-slate-950'
                        : log.eventType === 'keydown'
                        ? 'bg-cyan-950 text-cyan-300 border border-cyan-500/30'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {log.eventType}
                  </span>
                  <div className="truncate">
                    <span className="font-bold text-white">Key:</span> {log.key || '(empty)'} &bull;{' '}
                    <span className="font-bold text-white">Code:</span> {log.code}
                    {(log.ctrlKey || log.metaKey) && (
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-violet-950 text-violet-300 text-[10px]">
                        {log.ctrlKey ? 'Ctrl' : 'Meta'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-4 text-[10px] text-slate-400 flex-shrink-0 font-mono">
                  <span>Target: {log.targetCaptured}</span>
                  <span className="text-slate-500">{log.timestamp}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
