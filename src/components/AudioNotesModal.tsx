import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Play,
  Pause,
  RotateCcw,
  Download,
  FileText,
  Volume2,
  VolumeX,
  Sparkles,
  Loader2,
  Radio,
  Check,
  ChevronRight,
  Headphones,
} from 'lucide-react';
import { ThemeAccent } from '../types';
import { triggerBlobDownload } from '../utils/fileDownload';
import { authenticatedFetch } from '../lib/firebase';

import { apiUrl } from '../lib/apiBase';

interface AudioSegment {
  speaker: 'Host' | 'Mitra';
  voice: 'Puck' | 'Kore';
  text: string;
}

interface AudioNotesPayload {
  title: string;
  language: string;
  segments: AudioSegment[];
}

interface AudioNotesModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialContent?: string;
  initialTitle?: string;
  themeAccent?: ThemeAccent;
}

export const AudioNotesModal: React.FC<AudioNotesModalProps> = ({
  isOpen,
  onClose,
  initialContent = '',
  initialTitle = 'Desi Audio Notes',
  themeAccent = 'cyan',
}) => {
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AudioNotesPayload | null>(null);

  // Playback state
  const [currentSegmentIdx, setCurrentSegmentIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [synthesizingSegment, setSynthesizingSegment] = useState<number | null>(null);
  const [audioCache, setAudioCache] = useState<Record<number, string>>({}); // idx -> base64/objectUrl

  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const isPlayingRef = useRef<boolean>(false);
  const segmentsRef = useRef<AudioSegment[]>([]);

  isPlayingRef.current = isPlaying;
  if (data?.segments) {
    segmentsRef.current = data.segments;
  }

  // Generate Audio Notes script from content
  const generateScript = async (content: string, title?: string) => {
    if (!content || content.trim().length < 15) {
      setError('ऑडियो नोट्स बनाने के लिए सामग्री बहुत छोटी है। (Content too short)');
      return;
    }
    setLoading(true);
    setError(null);
    setData(null);
    setCurrentSegmentIdx(0);
    stopPlayback();
    setAudioCache({});

    try {
      const res = await authenticatedFetch(apiUrl('/api/audio-notes'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          title: title || 'Audio Notes',
          language: 'Hindi/Hinglish',
        }),
      });

      const json = await res.json();
      if (!res.ok || json.status !== 'success') {
        throw new Error(json.error || 'Failed to generate Audio Notes script');
      }

      setData({
        title: json.title || title || 'Desi Audio Notes',
        language: json.language || 'Hindi/Hinglish',
        segments: json.segments || [],
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ऑडियो नोट्स बनाने में विफल। कृपया पुनः प्रयास करें।');
    } finally {
      setLoading(false);
    }
  };

  const generateScriptRef = useRef(generateScript);
  generateScriptRef.current = generateScript;
  const dataTitleRef = useRef<string | undefined>(undefined);
  dataTitleRef.current = data?.title;

  // Trigger on open with initialContent
  useEffect(() => {
    if (isOpen && initialContent && dataTitleRef.current !== initialTitle) {
      generateScriptRef.current(initialContent, initialTitle);
    }
  }, [isOpen, initialContent, initialTitle]);

  // Cleanup on close or unmount + Escape key dismissal
  useEffect(() => {
    if (!isOpen) {
      stopPlayback();
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopPlayback();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const stopPlayback = () => {
    if (currentAudioRef.current) {
      currentAudioRef.current.pause();
      currentAudioRef.current = null;
    }
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setIsPlaying(false);
    setSynthesizingSegment(null);
  };

  // Synthesize and play a specific segment
  const playSegment = async (index: number) => {
    const segments = segmentsRef.current;
    if (!segments || index < 0 || index >= segments.length) {
      setIsPlaying(false);
      return;
    }

    setCurrentSegmentIdx(index);
    setIsPlaying(true);
    setSynthesizingSegment(index);

    const segment = segments[index];

    // Check cached audio
    if (audioCache[index]) {
      try {
        const audio = new Audio(audioCache[index]);
        audio.playbackRate = playbackSpeed;
        currentAudioRef.current = audio;
        setSynthesizingSegment(null);

        audio.onended = () => {
          if (isPlayingRef.current) {
            if (index + 1 < segments.length) {
              playSegment(index + 1);
            } else {
              setIsPlaying(false);
              setCurrentSegmentIdx(0);
            }
          }
        };

        audio.onerror = () => {
          fallbackSpeechSynthesis(segment.text, index);
        };

        await audio.play();
        return;
      } catch {
        // Fallback
      }
    }

    // Call /api/tts
    try {
      const res = await authenticatedFetch(apiUrl('/api/tts'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: segment.text,
          voice: segment.voice,
        }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.audioBase64) {
          const mime = json.mimeType || 'audio/wav';
          const audioSrc = `data:${mime};base64,${json.audioBase64}`;
          setAudioCache((prev) => ({ ...prev, [index]: audioSrc }));

          if (!isPlayingRef.current) return;

          const audio = new Audio(audioSrc);
          audio.playbackRate = playbackSpeed;
          currentAudioRef.current = audio;
          setSynthesizingSegment(null);

          audio.onended = () => {
            if (isPlayingRef.current) {
              if (index + 1 < segments.length) {
                playSegment(index + 1);
              } else {
                setIsPlaying(false);
                setCurrentSegmentIdx(0);
              }
            }
          };

          await audio.play();
          return;
        }
      }
    } catch {
      // ignore and use fallback
    }

    // Fallback: Web SpeechSynthesis API
    fallbackSpeechSynthesis(segment.text, index);
  };

  const fallbackSpeechSynthesis = (text: string, index: number) => {
    setSynthesizingSegment(null);
    if (!window.speechSynthesis) {
      setIsPlaying(false);
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = playbackSpeed;
    utterance.pitch = index % 2 === 0 ? 1.05 : 0.95; // Vary pitch between Host and Mitra

    utterance.onend = () => {
      if (isPlayingRef.current) {
        const segments = segmentsRef.current;
        if (index + 1 < segments.length) {
          playSegment(index + 1);
        } else {
          setIsPlaying(false);
          setCurrentSegmentIdx(0);
        }
      }
    };

    utterance.onerror = () => {
      setIsPlaying(false);
    };

    window.speechSynthesis.speak(utterance);
  };

  const togglePlayPause = () => {
    if (isPlaying) {
      stopPlayback();
    } else {
      playSegment(currentSegmentIdx);
    }
  };

  const handleSpeedChange = () => {
    const nextSpeed = playbackSpeed === 1 ? 1.25 : playbackSpeed === 1.25 ? 1.5 : 1;
    setPlaybackSpeed(nextSpeed);
    if (currentAudioRef.current) {
      currentAudioRef.current.playbackRate = nextSpeed;
    }
  };

  const handleDownloadScript = () => {
    if (!data?.segments) return;
    const lines = [
      `🎙️ ${data.title} — AI Audio Notes Podcast Script`,
      `Language: ${data.language}`,
      `Total Turns: ${data.segments.length}`,
      '='.repeat(50),
      '',
    ];

    data.segments.forEach((s, idx) => {
      lines.push(`[${idx + 1}] ${s.speaker} (${s.voice}):`);
      lines.push(s.text);
      lines.push('');
    });

    const scriptText = lines.join('\n');
    triggerBlobDownload(scriptText, `${data.title.replace(/[^a-zA-Z0-9_-]/g, '_')}_script.txt`, 'text/plain;charset=utf-8');
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 safe-top safe-bottom bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audio-notes-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopPlayback();
          onClose();
        }
      }}
    >
      <div className="relative w-full max-w-2xl bg-[#0c0e14] border border-[#262935] rounded-xl shadow-2xl flex flex-col max-h-[85dvh] overflow-hidden text-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#262935] bg-[#12151e]/80 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
              <Radio className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="audio-notes-title" className="text-sm sm:text-base font-semibold text-slate-100 truncate">
                {data?.title || initialTitle || 'Desi Audio Notes'}
              </h2>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-slate-400 mt-0.5">
                <span>2-Speaker AI Podcast</span>
                <span aria-hidden="true">·</span>
                <span>Hindi & Hinglish</span>
                {data?.segments && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{data.segments.length} turns</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {data && (
              <button
                type="button"
                onClick={handleDownloadScript}
                title="Download Script (.txt)"
                aria-label="Download script"
                className="min-h-[40px] min-w-[40px] justify-center text-slate-400 hover:text-slate-100 hover:bg-[#1a1e2b] rounded-lg transition-colors border border-transparent hover:border-[#262935] text-xs flex items-center gap-1.5 px-2 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Script</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                stopPlayback();
                onClose();
              }}
              aria-label="Close"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-[#1a1e2b] rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading && (
            <div className="py-16 text-center space-y-3">
              <Loader2 className="w-8 h-8 text-cyan-400 animate-spin mx-auto" />
              <p className="text-sm text-slate-300 font-medium">
                देसी ऑडियो नोट्स और 2-स्पीकर पॉडकास्ट स्क्रिप्ट तैयार की जा रही है...
              </p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                होस्ट (Puck) और मित्रा (Kore) के बीच जीवंत हिंदी/हिंग्लिश संवाद रचा जा रहा है।
              </p>
            </div>
          )}

          {error && !loading && (
            <div className="p-4 rounded-lg bg-red-950/30 border border-red-800/40 text-red-300 text-sm space-y-2">
              <p className="font-medium">{error}</p>
              <button
                onClick={() => generateScript(initialContent, initialTitle)}
                className="text-xs text-cyan-400 hover:underline flex items-center gap-1 font-medium"
              >
                <RotateCcw className="w-3.5 h-3.5" /> पुनः प्रयास करें (Retry)
              </button>
            </div>
          )}

          {data && !loading && (
            <div className="space-y-3">
              {data.segments.map((seg, idx) => {
                const isCurrent = idx === currentSegmentIdx && isPlaying;
                const isHost = seg.speaker === 'Host';

                return (
                  <div
                    key={idx}
                    onClick={() => playSegment(idx)}
                    className={`cursor-pointer p-3.5 rounded-lg border transition-all text-sm leading-relaxed ${
                      isCurrent
                        ? 'bg-cyan-950/20 border-cyan-500/40 text-slate-100 shadow-sm'
                        : 'bg-[#12151e]/50 border-[#262935] text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5 text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-semibold ${
                            isHost ? 'text-amber-400' : 'text-cyan-400'
                          }`}
                        >
                          {seg.speaker}
                        </span>
                        <span className="text-slate-500 text-[11px] font-mono tabular-nums">
                          ({seg.voice})
                        </span>
                      </div>
                      <div className="flex items-center gap-1 text-[11px] text-slate-500 font-mono tabular-nums">
                        {isCurrent && (
                          <span className="text-cyan-400 font-medium flex items-center gap-1">
                            <Volume2 className="w-3 h-3 animate-pulse" /> Playing
                          </span>
                        )}
                        <span>#{idx + 1}</span>
                      </div>
                    </div>
                    <p className="text-slate-200 text-[13px]">{seg.text}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Playback Controls */}
        {data && !loading && (
          <div className="px-4 sm:px-5 py-3 border-t border-[#262935] bg-[#12151e] flex flex-wrap items-center justify-between gap-3 shrink-0">
            {/* Left: Speaker indicators & progress */}
            <div className="flex items-center gap-2 text-xs text-slate-400 min-w-0">
              <span className="font-mono tabular-nums whitespace-nowrap">
                Turn {currentSegmentIdx + 1} of {data.segments.length}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-slate-300 truncate">
                {data.segments[currentSegmentIdx]?.speaker} speaks
              </span>
            </div>

            {/* Center: Play/Pause, Rewind, Forward */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (currentSegmentIdx > 0) playSegment(currentSegmentIdx - 1);
                }}
                disabled={currentSegmentIdx <= 0}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-200 disabled:opacity-30 rounded-lg hover:bg-[#1a1e2b] transition-colors cursor-pointer"
                title="Previous turn"
                aria-label="Previous turn"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={togglePlayPause}
                className="w-10 h-10 rounded-full bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center justify-center font-medium shadow transition-transform active:scale-95 cursor-pointer"
                title={isPlaying ? 'Pause' : 'Play all'}
                aria-label={isPlaying ? 'Pause audio' : 'Play all audio'}
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (currentSegmentIdx + 1 < data.segments.length) playSegment(currentSegmentIdx + 1);
                }}
                disabled={currentSegmentIdx >= data.segments.length - 1}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-200 disabled:opacity-30 rounded-lg hover:bg-[#1a1e2b] transition-colors cursor-pointer"
                title="Next turn"
                aria-label="Next turn"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Right: Speed */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSpeedChange}
                className="min-h-[36px] px-2.5 py-1 bg-[#1a1e2b] border border-[#262935] hover:border-slate-600 rounded text-xs font-mono tabular-nums text-slate-300 hover:text-slate-100 transition-colors cursor-pointer"
                title="Adjust playback speed"
                aria-label="Adjust playback speed"
              >
                {playbackSpeed}x
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
