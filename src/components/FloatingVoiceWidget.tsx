/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Floating Voice Widget with Offline Speech Synthesis & Recognition
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Mic, MicOff, Volume2, VolumeX, Sparkles, Radio, Loader2, X, RefreshCw } from 'lucide-react';
import { ThemeAccent } from '../types';
import { useI18n } from '../i18n';

interface FloatingVoiceWidgetProps {
  themeAccent?: ThemeAccent;
  onSendTranscript?: (text: string) => void;
  autoSpeakResponse?: boolean;
  preferredVoice?: string;
}

export const FloatingVoiceWidget: React.FC<FloatingVoiceWidgetProps> = ({
  onSendTranscript,
  autoSpeakResponse = false,
  preferredVoice = 'Aoede',
}) => {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechSupported(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = 'hi-IN';

      recognition.onresult = (event: any) => {
        let currentText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          currentText += event.results[i][0].transcript;
        }
        setTranscript(currentText);
      };

      recognition.onend = () => {
        setIsListening(false);
        if (transcript.trim() && onSendTranscript) {
          onSendTranscript(transcript.trim());
          setTranscript('');
        }
      };

      recognition.onerror = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
    } catch {
      setSpeechSupported(false);
    }
  }, [transcript, onSendTranscript]);

  const toggleListening = () => {
    if (!speechSupported || !recognitionRef.current) {
      setInlineNotice('Speech recognition is not supported in this browser. You can type your message instead.');
      return;
    }
    setInlineNotice(null);

    if (isListening) {
      try {
        recognitionRef.current.stop();
      } catch {}
      setIsListening(false);
    } else {
      setTranscript('');
      try {
        recognitionRef.current.start();
        setIsListening(true);
      } catch {
        setIsListening(false);
      }
    }
  };

  const speakText = useCallback((text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'hi-IN';
    utterance.rate = 1.0;
    utterance.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const selected = voices.find((v) => v.name.includes(preferredVoice) || v.lang.includes('hi'));
    if (selected) utterance.voice = selected;

    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    window.speechSynthesis.speak(utterance);
  }, [preferredVoice]);

  const stopSpeaking = () => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    }
  };

  return (
    <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] right-3 sm:right-6 z-50 flex flex-col items-end gap-3">
      {isOpen && (
        <div className="bg-[#0e1424] border border-cyan-500/40 rounded-2xl p-4 shadow-2xl w-80 max-w-[calc(100vw-1.5rem)] max-h-[70dvh] overflow-y-auto custom-scrollbar backdrop-blur-md animate-fadeIn space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2 min-w-0">
              <Radio className="w-4 h-4 text-cyan-400 animate-pulse shrink-0" />
              <span className="text-xs font-semibold text-white truncate">{t('floatingVoice.title')}</span>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close voice widget"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {inlineNotice && (
            <div role="alert" className="rounded-xl bg-amber-950/60 border border-amber-500/40 px-3 py-2 text-[11px] text-amber-200">
              {inlineNotice}
            </div>
          )}

          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 min-h-[70px] flex flex-col justify-center text-xs text-slate-300 font-mono">
            {isListening ? (
              <span className="text-cyan-400 animate-pulse">{t('floatingVoice.listening', { text: transcript || '...' })}</span>
            ) : transcript ? (
              <span>{transcript}</span>
            ) : (
              <span className="text-slate-500 text-center">{t('floatingVoice.idleHint')}</span>
            )}
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={toggleListening}
              className={`min-h-[44px] p-3 rounded-xl flex items-center justify-center gap-2 flex-1 font-semibold text-xs transition-all cursor-pointer ${
                isListening
                  ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-lg shadow-rose-900/40 animate-pulse'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-950/40'
              }`}
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{isListening ? t('floatingVoice.stopListening') : t('floatingVoice.askByVoice')}</span>
            </button>

            {isSpeaking && (
              <button
                type="button"
                onClick={stopSpeaking}
                aria-label="Stop speaking"
                className="ml-2 min-w-[44px] min-h-[44px] flex items-center justify-center p-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 text-xs font-semibold cursor-pointer"
                title={t('floatingVoice.stopSpeaking')}
              >
                <VolumeX className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Toggle voice assistant"
        className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-tr from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white shadow-xl shadow-cyan-900/40 flex items-center justify-center transition-transform hover:scale-105 active:scale-95 cursor-pointer relative"
        title={t('floatingVoice.openAssistant')}
      >
        <Mic className="w-5 h-5 sm:w-6 sm:h-6" />
        {isListening && (
          <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 animate-ping" />
        )}
      </button>
    </div>
  );
};
