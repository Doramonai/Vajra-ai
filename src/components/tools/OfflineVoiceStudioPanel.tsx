/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-Loaded Tool 4: Offline Voice Studio (Client-Side TTS)
 * - Script box with 0.7x-1.5x speed control, Web Speech voice picker,
 *   Hindi danda (।) + English sentence-by-sentence playback & active highlight,
 *   plus script export (.txt) and tab-audio capture export where supported.
 */

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Volume2, Play, Square, Download, AlertCircle, FileDown } from 'lucide-react';
import { clampSpeechRate, splitMultilingualSentences } from '../../lib/smartToolsUtils';

export const OfflineVoiceStudioPanel: React.FC = () => {
  const [script, setScript] = useState(
    'नमस्ते! यह ऑफ़लाइन वॉयस स्टूडियो है। यह हिंदी पूर्ण विराम और English sentences को बिल्कुल साफ़ बोलता है।'
  );
  const [rate, setRate] = useState(1.0);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [activeSentenceIdx, setActiveSentenceIdx] = useState<number>(-1);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const cancelledRef = useRef(false);

  const speechSupported =
    typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined';

  useEffect(() => {
    if (!speechSupported) return;
    const syncVoices = () => {
      const list = window.speechSynthesis.getVoices();
      setVoices(list);
      if (!selectedVoiceUri && list.length > 0) {
        const preferred =
          list.find((v) => /hi[-_]IN/i.test(v.lang)) ||
          list.find((v) => /en[-_]IN/i.test(v.lang)) ||
          list[0];
        if (preferred) setSelectedVoiceUri(preferred.voiceURI);
      }
    };
    syncVoices();
    window.speechSynthesis.onvoiceschanged = syncVoices;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
      window.speechSynthesis.cancel();
    };
  }, [speechSupported, selectedVoiceUri]);

  const sentences = useMemo(() => splitMultilingualSentences(script), [script]);

  const stopPlayback = useCallback(() => {
    cancelledRef.current = true;
    if (speechSupported) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setActiveSentenceIdx(-1);
  }, [speechSupported]);

  const speakIndex = useCallback(
    (idx: number) => {
      if (!speechSupported || cancelledRef.current || idx >= sentences.length) {
        setIsSpeaking(false);
        setActiveSentenceIdx(-1);
        return;
      }

      const sentence = sentences.at(idx) || '';
      if (!sentence) {
        speakIndex(idx + 1);
        return;
      }

      setActiveSentenceIdx(idx);
      const utter = new SpeechSynthesisUtterance(sentence);
      utter.rate = clampSpeechRate(rate);

      const chosen = voices.find((v) => v.voiceURI === selectedVoiceUri);
      if (chosen) {
        utter.voice = chosen;
        utter.lang = chosen.lang;
      } else if (/[\u0900-\u097F]/.test(sentence)) {
        utter.lang = 'hi-IN';
      } else {
        utter.lang = 'en-IN';
      }

      utter.onend = () => {
        if (!cancelledRef.current) speakIndex(idx + 1);
      };
      utter.onerror = () => {
        if (!cancelledRef.current) {
          setIsSpeaking(false);
          setActiveSentenceIdx(-1);
          setStatusNote('Speech playback stopped by browser engine.');
        }
      };

      window.speechSynthesis.speak(utter);
    },
    [speechSupported, sentences, rate, voices, selectedVoiceUri]
  );

  const handleSpeak = () => {
    if (!speechSupported) {
      setStatusNote('Web Speech API is not supported in this browser.');
      return;
    }
    if (sentences.length === 0) return;
    window.speechSynthesis.cancel();
    cancelledRef.current = false;
    setStatusNote(null);
    setIsSpeaking(true);
    speakIndex(0);
  };

  const handleSaveScriptTxt = () => {
    const blob = new Blob([script], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'voice_script.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  const supportsAudioCapture =
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function' &&
    typeof MediaRecorder !== 'undefined';

  const handleRecordAndExport = async () => {
    if (!supportsAudioCapture || sentences.length === 0) {
      setStatusNote('Direct audio file capture of system voices is unsupported on this mobile browser. Use Play for instant offline speech or Download Script.');
      return;
    }
    try {
      setStatusNote('Choose "This Tab" with audio sharing enabled to save spoken output cleanly.');
      const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        setStatusNote('No tab audio track shared. Script playback remains available offline.');
        return;
      }
      const audioStream = new MediaStream(audioTracks);
      const chunks: BlobPart[] = [];
      const rec = new MediaRecorder(audioStream);
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (chunks.length === 0) return;
        const blob = new Blob(chunks, { type: 'audio/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'offline_voice_note.webm';
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
        setStatusNote('Saved spoken audio note locally.');
      };

      rec.start(250);
      cancelledRef.current = false;
      setIsSpeaking(true);
      const finishWatcher = window.setInterval(() => {
        if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
          window.clearInterval(finishWatcher);
          if (rec.state !== 'inactive') rec.stop();
        }
      }, 300);
      speakIndex(0);
    } catch {
      setStatusNote('Audio capture cancelled or unavailable on this device.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-base font-semibold text-slate-100">Offline Voice Studio (TTS)</h3>
        <p className="text-xs text-slate-400">
          Speaks Hindi (।) and English scripts directly on your device using local voices — zero API calls.
        </p>
      </div>

      <div className="space-y-2">
        <label className="block text-xs font-medium text-slate-400">
          Script ({sentences.length} sentence{sentences.length === 1 ? '' : 's'})
        </label>
        <textarea
          rows={5}
          value={script}
          onChange={(e) => setScript(e.target.value)}
          placeholder="Type or paste Hindi / English script here..."
          className="w-full p-3.5 rounded-2xl bg-slate-900 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400 leading-relaxed"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="block space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="text-slate-400">Speed</span>
            <span className="font-mono tabular-nums text-cyan-300">{rate.toFixed(2)}x</span>
          </div>
          <input
            type="range"
            min={0.7}
            max={1.5}
            step={0.05}
            value={rate}
            onChange={(e) => setRate(clampSpeechRate(Number(e.target.value)))}
            className="w-full accent-cyan-400 cursor-pointer"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="block text-xs text-slate-400">Device Voice ({voices.length} available)</span>
          <select
            value={selectedVoiceUri}
            onChange={(e) => setSelectedVoiceUri(e.target.value)}
            className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
          >
            {voices.length === 0 ? (
              <option value="">Default System Voice</option>
            ) : (
              voices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang})
                </option>
              ))
            )}
          </select>
        </label>
      </div>

      {activeSentenceIdx >= 0 && sentences.at(activeSentenceIdx) && (
        <div className="rounded-xl p-3 bg-cyan-950/30 border border-cyan-500/40 text-xs text-cyan-100 flex items-start gap-2">
          <Volume2 className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <span>{sentences.at(activeSentenceIdx)}</span>
        </div>
      )}

      {statusNote && (
        <div className="rounded-xl p-3 bg-slate-900 border border-slate-800 text-xs text-amber-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
          <span>{statusNote}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-2.5">
        {!isSpeaking ? (
          <button
            type="button"
            disabled={sentences.length === 0 || !speechSupported}
            onClick={handleSpeak}
            className="flex-1 min-h-[48px] px-5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>Speak on Device</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={stopPlayback}
            className="flex-1 min-h-[48px] px-5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Square className="w-4 h-4 fill-current" />
            <span>Stop</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleSaveScriptTxt}
          disabled={!script.trim()}
          className="min-h-[48px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
        >
          <FileDown className="w-4 h-4" />
          <span>Save Script</span>
        </button>

        {supportsAudioCapture && (
          <button
            type="button"
            onClick={() => void handleRecordAndExport()}
            disabled={sentences.length === 0 || isSpeaking}
            className="min-h-[48px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Capture Audio</span>
          </button>
        )}
      </div>
    </div>
  );
};
