import React, { useState, useEffect } from 'react';
import { Volume2, VolumeX, Pause, Square } from 'lucide-react';
import { Language } from '../types';
import { UI_STRINGS } from '../data/translations';
import { useI18n } from '../i18n';
import { speakTextSequence, stopSpeech, getPreferredVoice } from '../utils/voiceEngine';

interface VoiceReaderProps {
  text: string;
  language: Language;
}

export const VoiceReader: React.FC<VoiceReaderProps> = ({ text, language }) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentChunk, setCurrentChunk] = useState({ index: 0, total: 1 });
  const { t: ti } = useI18n();
  const t = UI_STRINGS[language] || { readAloud: ti('voiceReader.listen'), stopAudio: ti('voiceReader.stop') };
  const snippetLabel = text.replace(/\s+/g, ' ').trim().slice(0, 32);

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  const handleToggleSpeak = () => {
    if (isPlaying) {
      stopSpeech();
      setIsPlaying(false);
      return;
    }

    speakTextSequence(text, {
      lang: language === 'hi' ? 'hi-IN' : 'en-US',
      rate: 1.0,
      voice: getPreferredVoice(),
      onStart: () => {
        setIsPlaying(true);
      },
      onEnd: () => {
        setIsPlaying(false);
      },
      onError: () => {
        setIsPlaying(false);
      },
      onChunkChange: (index, total) => {
        setCurrentChunk({ index: index + 1, total });
      },
    });
  };

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={handleToggleSpeak}
        className={`min-h-[40px] sm:min-h-[34px] flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-all shadow-md active:scale-95 ${
          isPlaying
            ? 'bg-violet-900/90 border border-violet-400 text-violet-200 shadow-violet-500/30'
            : 'bg-white dark:bg-[#151821] border border-slate-300 dark:border-[#262935] hover:border-violet-500/40 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
        }`}
        title={isPlaying ? ti('voiceReader.stop') : t.readAloud || ti('voiceReader.listenAloud')}
        aria-label={
          isPlaying
            ? `Stop reading message: ${snippetLabel}`
            : `Listen to message: ${snippetLabel}`
        }
      >
        {isPlaying ? (
          <>
            {/* Animated Equalizer Waveform Bars */}
            <div className="flex items-end gap-0.5 h-3.5 px-0.5">
              <span className="w-0.5 bg-violet-400 rounded-full animate-[bounce_0.6s_infinite_100ms] h-2" />
              <span className="w-0.5 bg-cyan-400 rounded-full animate-[bounce_0.6s_infinite_300ms] h-3.5" />
              <span className="w-0.5 bg-violet-400 rounded-full animate-[bounce_0.6s_infinite_200ms] h-2.5" />
            </div>
            <span>{ti('voiceReader.speaking')} {currentChunk.total > 1 ? `(${currentChunk.index}/${currentChunk.total})` : ''}</span>
          </>
        ) : (
          <>
            <Volume2 className="w-3.5 h-3.5 text-violet-400" />
            <span>{t.readAloud || ti('voiceReader.listenAloud')}</span>
          </>
        )}
      </button>

      {isPlaying && (
        <button
          onClick={() => {
            stopSpeech();
            setIsPlaying(false);
          }}
          className="p-1 rounded-lg bg-rose-950/80 border border-rose-500/40 text-rose-300 hover:bg-rose-900 transition-colors"
          title={ti('voiceReader.stopImmediately')}
        >
          <Square className="w-3 h-3 fill-current" />
        </button>
      )}
    </div>
  );
};
