/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Floating Voice Widget with Offline Speech Synthesis & Recognition
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Mic, MicOff, Volume2, VolumeX, Sparkles, Radio, Loader2, X, RefreshCw } from 'lucide-react';
import { ThemeAccent } from '../types';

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
  const [isOpen, setIsOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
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
      alert('Speech recognition is not supported in this browser. You can type your message instead.');
      return;
    }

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
    <div className="fixed bottom-6 right-6 z-50 flex flex-col items-end gap-3">
      {isOpen && (
        <div className="bg-[#0e1424] border border-cyan-500/40 rounded-2xl p-4 shadow-2xl w-80 backdrop-blur-md animate-fadeIn space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-cyan-400 animate-pulse" />
              <span className="text-xs font-semibold text-white">वाइब्रेंट वॉयस असिस्टेंट (Offline TTS)</span>
            </div>
            <button
              onClick={() => setIsOpen(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 min-h-[70px] flex flex-col justify-center text-xs text-slate-300 font-mono">
            {isListening ? (
              <span className="text-cyan-400 animate-pulse">सुन रहा हूँ... बोलिए: "{transcript || '...'}"</span>
            ) : transcript ? (
              <span>{transcript}</span>
            ) : (
              <span className="text-slate-500 text-center">माइक बटन दबाकर बोलें या ऑफ़लाइन वॉयस सिंथेसिस का उपयोग करें</span>
            )}
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              onClick={toggleListening}
              className={`p-3 rounded-xl flex items-center justify-center gap-2 flex-1 font-semibold text-xs transition-all cursor-pointer ${
                isListening
                  ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-lg shadow-rose-900/40 animate-pulse'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-950/40'
              }`}
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{isListening ? 'सुनना बंद करें' : 'बोलकर पूछें (Voice)'}</span>
            </button>

            {isSpeaking && (
              <button
                onClick={stopSpeaking}
                className="ml-2 p-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 text-xs font-semibold cursor-pointer"
                title="बोलना बंद करें"
              >
                <VolumeX className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white shadow-xl shadow-cyan-900/40 flex items-center justify-center transition-transform hover:scale-105 active:scale-95 cursor-pointer relative"
        title="वॉइस असिस्टेंट खोलें"
      >
        <Mic className="w-6 h-6" />
        {isListening && (
          <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 animate-ping" />
        )}
      </button>
    </div>
  );
};
