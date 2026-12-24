/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Sparkles, Radio, Smartphone, Zap, CheckCircle2, X, ArrowRight, ShieldCheck, HelpCircle } from 'lucide-react';
import { ThemeAccent } from '../types';
import { RobotAvatar } from './RobotAvatar';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';

interface GestureOnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent?: ThemeAccent;
  appName?: string;
}

export const GestureOnboardingModal: React.FC<GestureOnboardingModalProps> = ({
  isOpen,
  onClose,
  themeAccent = 'cyan',
  appName,
}) => {
  if (!isOpen) return null;
  const brand = resolveActiveBrandIdentity(appName);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-fadeIn font-sans">
      <div className="relative w-full max-w-md bg-[#0c0e14] border border-cyan-500/40 rounded-3xl p-6 shadow-2xl space-y-4 text-left">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[#262935]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-950 border border-cyan-500/40 text-cyan-400">
              <Sparkles className="w-4 h-4 animate-pulse" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">{brand.fullName} जेस्चर गाइड (Gesture Guide)</h2>
              <p className="text-[10px] text-slate-400">पावर बटन और लॉन्ग-प्रेस जेस्चर सेटिंग्स</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="जेस्चर गाइड बंद करें"
            className="p-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Robot Visual Accent */}
        <div className="flex items-center justify-center py-2">
          <div className="w-20 h-20 rounded-full bg-cyan-950/60 border border-cyan-500/40 flex items-center justify-center shadow-lg shadow-cyan-500/20">
            <RobotAvatar size="lg" accent={themeAccent} pulse />
          </div>
        </div>

        {/* Instructions Steps */}
        <div className="space-y-3">
          <div className="p-3 rounded-2xl bg-[#08090C] border border-[#262935] flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-cyan-950 border border-cyan-500/40 flex items-center justify-center font-mono font-bold text-xs text-cyan-300 flex-shrink-0 mt-0.5">
              1
            </span>
            <div className="space-y-0.5 text-xs">
              <h3 className="font-bold text-slate-200">पावर बटन / लॉन्ग-प्रेस जेस्चर (Power Button Long-Press)</h3>
              <p className="text-slate-400 leading-relaxed">
                अपने फोन या डिवाइस पर पावर बटन या <code className="text-cyan-300 bg-cyan-950 px-1 py-0.5 rounded font-mono">Ctrl + Space</code> को 350-400ms तक दबाकर रखें (Long-Press)।
              </p>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#08090C] border border-[#262935] flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-indigo-950 border border-indigo-500/40 flex items-center justify-center font-mono font-bold text-xs text-indigo-300 flex-shrink-0 mt-0.5">
              2
            </span>
            <div className="space-y-0.5 text-xs">
              <h3 className="font-bold text-slate-200">Gemini इंटरसेप्शन को बायपास करना</h3>
              <p className="text-slate-400 leading-relaxed">
                {brand.fullName} का उच्च-प्राथमिकता वाला कैप्चर लिसनर (High-Priority Capturing) डिफ़ॉल्ट OS असिस्टेंट को ओवरराइड करके सीधे <span className="text-indigo-300 font-bold">{brand.liveName}</span> ओवर्ले को ट्रिगर करता है।
              </p>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#08090C] border border-[#262935] flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-emerald-950 border border-emerald-500/40 flex items-center justify-center font-mono font-bold text-xs text-emerald-300 flex-shrink-0 mt-0.5">
              3
            </span>
            <div className="space-y-0.5 text-xs">
              <h3 className="font-bold text-slate-200">फ्लोटिंग विजेट (Floating Assistant Orb)</h3>
              <p className="text-slate-400 leading-relaxed">
                स्क्रीन के कोने में मौजूद फ्लोटिंग ऑर्ब पर टैप करके भी आप कभी भी तुरंत चैट समरी, टॉर्च कंट्रोल या वॉइस कॉल शुरू कर सकते हैं।
              </p>
            </div>
          </div>
        </div>

        {/* Action Button */}
        <div className="pt-2">
          <button
            onClick={onClose}
            className="w-full py-3 rounded-2xl bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 text-white font-bold text-xs shadow-lg shadow-cyan-500/30 transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>समझ गया, जेस्चर चालू है</span>
          </button>
        </div>
      </div>
    </div>
  );
};
