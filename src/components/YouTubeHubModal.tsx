import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Search,
  Youtube,
  ExternalLink,
  FileText,
  Sparkles,
  MessageSquare,
  Loader2,
  Play,
  Copy,
  Check,
  AlertCircle,
  GraduationCap,
  CheckCircle2,
  XCircle,
  RotateCcw,
  BookOpen,
  Clock,
} from 'lucide-react';
import { ThemeAccent, InChatQuizQuestion } from '../types';
import { toSafeIsoHeader } from '../lib/firebase';

export interface YouTubeVideoItem {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  thumbnail: string;
  watchUrl: string;
  embedUrl: string;
}

interface TranscriptSegment {
  startSec: number;
  timestamp: string;
  text: string;
}

interface TranscriptPayload {
  videoId: string;
  title: string;
  channel: string;
  watchUrl: string;
  transcript: string;
  transcriptLanguage?: string;
  transcriptSegments?: TranscriptSegment[];
  description: string;
  hasTranscript: boolean;
}

interface SummaryPayload {
  overview: string;
  keyTakeaways: string[];
  topicsCovered: string[];
  studyNotes: string;
}

interface QuizPayload {
  quizTitle: string;
  difficulty: 'easy' | 'medium' | 'hard';
  hasTranscript?: boolean;
  questions: InChatQuizQuestion[];
}

interface YouTubeHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSendToChat: (promptText: string) => void;
  themeAccent?: ThemeAccent;
  initialVideoUrlOrQuery?: string;
}

function extractDirectVideoId(input: string): string | null {
  const raw = (input || '').trim();
  if (!raw) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  const match = raw.match(
    /(?:youtube\.com\/(?:watch\?(?:[^&\s]*&)*v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i
  );
  return match?.[1] || null;
}

function buildSettingsHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const raw = localStorage.getItem('tatva_ai_settings');
    if (raw) {
      const s = JSON.parse(raw);
      const gem = toSafeIsoHeader(s?.geminiApiKey);
      const grq = toSafeIsoHeader(s?.groqApiKey);
      const or = toSafeIsoHeader(s?.openrouterApiKey);
      const cfAcct = toSafeIsoHeader(s?.cloudflareAccountId);
      const cfTok = toSafeIsoHeader(s?.cloudflareApiToken);
      if (gem) headers['x-gemini-api-key'] = gem;
      if (grq) headers['x-groq-api-key'] = grq;
      if (or) headers['x-openrouter-api-key'] = or;
      if (cfAcct) headers['x-cloudflare-account-id'] = cfAcct;
      if (cfTok) headers['x-cloudflare-api-token'] = cfTok;
    }
  } catch {
    // ignore localStorage read failures
  }
  return headers;
}

export const YouTubeHubModal: React.FC<YouTubeHubModalProps> = ({
  isOpen,
  onClose,
  onSendToChat,
  initialVideoUrlOrQuery,
}) => {
  const [hubTab, setHubTab] = useState<'youtube' | 'study_quiz'>('youtube');
  const [query, setQuery] = useState('');
  const [videos, setVideos] = useState<YouTubeVideoItem[]>([]);
  const [selectedVideo, setSelectedVideo] = useState<YouTubeVideoItem | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [activePanel, setActivePanel] = useState<'none' | 'transcript' | 'summary' | 'quiz'>('none');
  const [transcriptData, setTranscriptData] = useState<TranscriptPayload | null>(null);
  const [transcriptFilter, setTranscriptFilter] = useState('');
  const [showTimestamps, setShowTimestamps] = useState(true);
  const [summaryData, setSummaryData] = useState<SummaryPayload | null>(null);
  const [quizData, setQuizData] = useState<QuizPayload | null>(null);
  const [quizDifficulty, setQuizDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});
  const [loadingAction, setLoadingAction] = useState<'summary' | 'transcript' | 'quiz' | 'ask' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'transcript' | 'summary' | null>(null);

  // Standalone Topic Study Quiz state
  const [topicInput, setTopicInput] = useState('');
  const [topicDifficulty, setTopicDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [topicCount, setTopicCount] = useState<number>(5);
  const [topicQuiz, setTopicQuiz] = useState<QuizPayload | null>(null);
  const [topicAnswers, setTopicAnswers] = useState<Record<number, number>>({});
  const [topicLoading, setTopicLoading] = useState(false);
  const [topicError, setTopicError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen && initialVideoUrlOrQuery && initialVideoUrlOrQuery.trim()) {
      setHubTab('youtube');
      setQuery(initialVideoUrlOrQuery.trim());
      handleSearch(undefined, initialVideoUrlOrQuery.trim());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialVideoUrlOrQuery]);

  const filteredSegments = useMemo(() => {
    const segs = transcriptData?.transcriptSegments || [];
    const term = transcriptFilter.trim().toLowerCase();
    if (!term) return segs;
    return segs.filter((s) => s.text.toLowerCase().includes(term));
  }, [transcriptData, transcriptFilter]);

  if (!isOpen) return null;

  const resetVideoInsights = () => {
    setTranscriptData(null);
    setSummaryData(null);
    setQuizData(null);
    setSelectedAnswers({});
    setActivePanel('none');
    setActionError(null);
    setTranscriptFilter('');
  };

  const handleSearch = async (e?: React.FormEvent, overrideQuery?: string) => {
    e?.preventDefault();
    const targetQuery = (overrideQuery ?? query).trim();
    if (!targetQuery) return;

    const directId = extractDirectVideoId(targetQuery);
    if (directId) {
      setSearchError(null);
      resetVideoInsights();
      setSelectedVideo({
        videoId: directId,
        title: `YouTube Video (${directId})`,
        channel: 'YouTube',
        duration: 'Video',
        thumbnail: `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`,
        watchUrl: `https://www.youtube.com/watch?v=${directId}`,
        embedUrl: `https://www.youtube.com/embed/${directId}`,
      });
      return;
    }

    setIsSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(targetQuery)}&limit=8`);
      const data = await res.json();
      if (!res.ok || data.status !== 'success' || !Array.isArray(data.videos) || data.videos.length === 0) {
        setVideos([]);
        setSearchError(data.error || 'कोई वीडियो नहीं मिला। कृपया कोई दूसरा कीवर्ड खोजें।');
      } else {
        setVideos(data.videos);
        if (!selectedVideo) {
          resetVideoInsights();
          setSelectedVideo(data.videos[0]);
        }
      }
    } catch (err: any) {
      setSearchError(err?.message || 'YouTube search अनुरोध विफल रहा।');
    } finally {
      setIsSearching(false);
    }
  };

  const fetchTranscriptForSelected = async (video: YouTubeVideoItem): Promise<TranscriptPayload> => {
    if (transcriptData && transcriptData.videoId === video.videoId) {
      return transcriptData;
    }
    const res = await fetch('/api/youtube/transcript', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url_or_id: video.watchUrl || video.videoId }),
    });
    const data = await res.json();
    if (!res.ok || data.status !== 'success') {
      throw new Error(data.error || 'इस वीडियो की जानकारी या ट्रांसक्रिप्ट लोड नहीं हो सकी।');
    }
    const normalized: TranscriptPayload = {
      videoId: data.videoId || video.videoId,
      title: data.title || video.title,
      channel: data.channel || data.author || video.channel,
      watchUrl: data.watchUrl || video.watchUrl,
      transcript: String(data.transcript || '').trim(),
      transcriptLanguage: data.transcriptLanguage,
      transcriptSegments: Array.isArray(data.transcriptSegments) ? data.transcriptSegments : [],
      description: String(data.description || '').trim(),
      hasTranscript: Boolean(data.hasTranscript && data.transcript),
    };
    setTranscriptData(normalized);
    setSelectedVideo((prev) =>
      prev && prev.videoId === normalized.videoId
        ? { ...prev, title: normalized.title, channel: normalized.channel }
        : prev
    );
    return normalized;
  };

  const handleVideoAction = async (
    action: 'summary' | 'transcript' | 'quiz' | 'ask',
    forceQuizRefresh: boolean = false
  ) => {
    if (!selectedVideo || loadingAction) return;
    setLoadingAction(action);
    setActionError(null);

    try {
      if (action === 'transcript') {
        await fetchTranscriptForSelected(selectedVideo);
        setActivePanel('transcript');
        return;
      }

      if (action === 'summary') {
        if (summaryData && transcriptData?.videoId === selectedVideo.videoId) {
          setActivePanel('summary');
          return;
        }
        const res = await fetch('/api/youtube/analyze', {
          method: 'POST',
          headers: buildSettingsHeaders(),
          body: JSON.stringify({
            url_or_id: selectedVideo.watchUrl || selectedVideo.videoId,
            mode: 'summary',
          }),
        });
        const data = await res.json();
        if (!res.ok || data.status !== 'success' || !data.summary) {
          throw new Error(data.error || 'AI सारांश तैयार नहीं हो सका।');
        }
        setTranscriptData({
          videoId: data.videoId || selectedVideo.videoId,
          title: data.title || selectedVideo.title,
          channel: data.channel || selectedVideo.channel,
          watchUrl: data.watchUrl || selectedVideo.watchUrl,
          transcript: String(data.transcript || '').trim(),
          transcriptLanguage: data.transcriptLanguage,
          transcriptSegments: Array.isArray(data.transcriptSegments) ? data.transcriptSegments : [],
          description: String(data.description || '').trim(),
          hasTranscript: Boolean(data.hasTranscript && data.transcript),
        });
        setSelectedVideo((prev) =>
          prev ? { ...prev, title: data.title || prev.title, channel: data.channel || prev.channel } : prev
        );
        setSummaryData(data.summary);
        setActivePanel('summary');
        return;
      }

      if (action === 'quiz') {
        if (quizData && !forceQuizRefresh && transcriptData?.videoId === selectedVideo.videoId) {
          setActivePanel('quiz');
          return;
        }
        const res = await fetch('/api/youtube/analyze', {
          method: 'POST',
          headers: buildSettingsHeaders(),
          body: JSON.stringify({
            url_or_id: selectedVideo.watchUrl || selectedVideo.videoId,
            mode: 'quiz',
            difficulty: quizDifficulty,
            questionCount: 5,
          }),
        });
        const data = await res.json();
        if (!res.ok || data.status !== 'success' || !Array.isArray(data.questions) || data.questions.length === 0) {
          throw new Error(data.error || 'स्टडी क्विज़ तैयार नहीं हो सका।');
        }
        if (!transcriptData || transcriptData.videoId !== (data.videoId || selectedVideo.videoId)) {
          setTranscriptData({
            videoId: data.videoId || selectedVideo.videoId,
            title: data.title || selectedVideo.title,
            channel: data.channel || selectedVideo.channel,
            watchUrl: data.watchUrl || selectedVideo.watchUrl,
            transcript: String(data.transcript || '').trim(),
            transcriptLanguage: data.transcriptLanguage,
            transcriptSegments: [],
            description: '',
            hasTranscript: Boolean(data.hasTranscript && data.transcript),
          });
        }
        setSelectedVideo((prev) =>
          prev ? { ...prev, title: data.title || prev.title, channel: data.channel || prev.channel } : prev
        );
        setQuizData({
          quizTitle: data.quizTitle || `${data.title || selectedVideo.title} — Study Quiz`,
          difficulty: data.difficulty || quizDifficulty,
          hasTranscript: Boolean(data.hasTranscript),
          questions: data.questions,
        });
        setSelectedAnswers({});
        setActivePanel('quiz');
        return;
      }

      // Ask AI in Chat
      const info = await fetchTranscriptForSelected(selectedVideo);
      const contentBlock = info.transcript
        ? `Transcript:\n${info.transcript.slice(0, 6000)}`
        : info.description
        ? `Video Description (Captions unavailable):\n${info.description.slice(0, 1500)}`
        : 'Base answers strictly on verified video metadata.';
      onClose();
      onSendToChat(
        `मैंने यह YouTube वीडियो देखा है — इसके मुख्य बिंदु समझें और मेरे अगले सवाल का जवाब देने के लिए तैयार रहें:\n\nTitle: ${info.title}\nChannel: ${info.channel}\nURL: ${info.watchUrl}\n\n${contentBlock}`
      );
    } catch (err: any) {
      setActionError(err?.message || 'डेटा लोड करने में समस्या हुई।');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleGenerateTopicQuiz = async (e?: React.FormEvent, overrideTopic?: string) => {
    e?.preventDefault();
    const target = (overrideTopic ?? topicInput).trim();
    if (!target || topicLoading) return;
    setTopicLoading(true);
    setTopicError(null);
    try {
      const res = await fetch('/api/quiz/generate', {
        method: 'POST',
        headers: buildSettingsHeaders(),
        body: JSON.stringify({
          topic: target,
          difficulty: topicDifficulty,
          questionCount: topicCount,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.status !== 'success' || !Array.isArray(data.questions) || data.questions.length === 0) {
        throw new Error(data.error || 'स्टडी क्विज़ तैयार नहीं हो सका।');
      }
      setTopicQuiz({
        quizTitle: data.quizTitle || `${target} — Study Quiz`,
        difficulty: data.difficulty || topicDifficulty,
        questions: data.questions,
      });
      setTopicAnswers({});
    } catch (err: any) {
      setTopicError(err?.message || 'क्विज़ जनरेट करने में त्रुटि हुई।');
    } finally {
      setTopicLoading(false);
    }
  };

  const handleCopy = async (kind: 'transcript' | 'summary') => {
    const txt =
      kind === 'transcript'
        ? transcriptData?.transcript || transcriptData?.description || ''
        : summaryData
        ? `${summaryData.overview}\n\nKey Takeaways:\n${summaryData.keyTakeaways.map((k) => `- ${k}`).join('\n')}\n\nStudy Notes:\n${summaryData.studyNotes}`
        : '';
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      setCopiedKey(kind);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard failures
    }
  };

  const renderQuizPlayer = (
    quiz: QuizPayload,
    answers: Record<number, number>,
    onSelect: (qId: number, optIdx: number) => void,
    onRetry: () => void,
    onRegenerate: () => void,
    isRegenerating: boolean
  ) => {
    const total = quiz.questions.length;
    const answeredCount = Object.keys(answers).length;
    const correctCount = quiz.questions.reduce(
      (acc, q) => (answers[q.id] === q.correctIndex ? acc + 1 : acc),
      0
    );

    return (
      <div className="rounded-xl bg-[#090b10] border border-[#242836] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1d2230]">
          <div className="min-w-0">
            <h4 className="text-xs sm:text-sm font-bold text-amber-300 flex items-center gap-1.5">
              <GraduationCap className="w-4 h-4 shrink-0" />
              <span className="truncate">{quiz.quizTitle}</span>
            </h4>
            <p className="text-[11px] text-slate-400 mt-0.5">
              स्कोर: <span className="text-emerald-300 font-bold">{correctCount}/{total}</span> • हल किए गए: {answeredCount}/{total}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onRetry}
              className="px-2.5 py-1 rounded-lg bg-[#161a24] hover:bg-[#1f2433] border border-[#2c3142] text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>रीसेट</span>
            </button>
            <button
              type="button"
              disabled={isRegenerating}
              onClick={onRegenerate}
              className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[11px] text-amber-300 font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {isRegenerating ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
              <span>नया क्विज़</span>
            </button>
          </div>
        </div>

        <div className="space-y-3 max-h-80 overflow-y-auto pr-1 custom-scrollbar">
          {quiz.questions.map((q, qIdx) => {
            const chosen = answers[q.id];
            const isAnswered = chosen !== undefined;
            return (
              <div key={q.id} className="rounded-xl bg-[#10131b] border border-[#202534] p-3 space-y-2">
                <p className="text-xs sm:text-[13px] font-semibold text-white leading-snug">
                  {qIdx + 1}. {q.question}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {q.options.map((opt, optIdx) => {
                    const isSelected = chosen === optIdx;
                    const isRightOption = optIdx === q.correctIndex;
                    let optClass = 'bg-[#161a24] hover:bg-[#1d2230] border-[#292f42] text-slate-200';
                    if (isAnswered) {
                      if (isRightOption) {
                        optClass = 'bg-emerald-950/60 border-emerald-500/60 text-emerald-200';
                      } else if (isSelected && !isRightOption) {
                        optClass = 'bg-rose-950/60 border-rose-500/60 text-rose-200';
                      } else {
                        optClass = 'bg-[#12151e] border-[#202433] text-slate-500';
                      }
                    }
                    return (
                      <button
                        key={optIdx}
                        type="button"
                        disabled={isAnswered}
                        onClick={() => onSelect(q.id, optIdx)}
                        className={`text-left px-2.5 py-2 rounded-lg border text-xs transition-all flex items-center justify-between gap-2 cursor-pointer disabled:cursor-default ${optClass}`}
                      >
                        <span>
                          <strong className="mr-1.5 text-slate-400">{String.fromCharCode(65 + optIdx)}.</strong>
                          {opt}
                        </span>
                        {isAnswered && isRightOption && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                        {isAnswered && isSelected && !isRightOption && <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
                {isAnswered && q.explanation && (
                  <p className="text-[11px] text-cyan-200/90 bg-cyan-950/30 border border-cyan-500/20 rounded-lg px-2.5 py-1.5 leading-relaxed">
                    💡 {q.explanation}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-5 bg-black/80 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[92dvh] flex flex-col rounded-2xl bg-[#0c0e14] border border-[#262935] shadow-2xl overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 py-3 border-b border-[#222634] bg-[#111318] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
              {hubTab === 'youtube' ? (
                <Youtube className="w-5 h-5 text-rose-400" />
              ) : (
                <GraduationCap className="w-5 h-5 text-amber-400" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                {hubTab === 'youtube' ? 'YouTube Hub • Video, Transcript & Quiz' : 'Study Quiz Studio (पढ़ाई क्विज़)'}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                वीडियो देखें, असली ट्रांसक्रिप्ट पढ़े, अंदर ही AI सारांश और पढ़ाई क्विज़ हल करें
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex rounded-xl bg-[#181b24] p-0.5 border border-[#2a2f3d]">
              <button
                type="button"
                onClick={() => setHubTab('youtube')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer flex items-center gap-1 ${
                  hubTab === 'youtube' ? 'bg-rose-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Youtube className="w-3.5 h-3.5" />
                <span className="hidden xs:inline">YouTube</span>
              </button>
              <button
                type="button"
                onClick={() => setHubTab('study_quiz')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer flex items-center gap-1 ${
                  hubTab === 'study_quiz' ? 'bg-amber-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                <span>Study Quiz</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-[#181b24] hover:bg-[#222634] border border-[#2a2f3d] flex items-center justify-center text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
              title="बंद करें"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {hubTab === 'study_quiz' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar">
            <form onSubmit={(e) => handleGenerateTopicQuiz(e)} className="space-y-3 rounded-2xl bg-[#111318] border border-[#242836] p-4">
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <BookOpen className="w-4 h-4 text-amber-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={topicInput}
                    onChange={(e) => setTopicInput(e.target.value)}
                    placeholder="पढ़ाई का विषय लिखें (जैसे: Photosynthesis, Python Loops, Indian History, UPSC Polity)..."
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#151923] border border-[#2a2f3d] focus:border-amber-500/60 focus:outline-none text-sm text-white placeholder-slate-500"
                  />
                </div>
                <select
                  value={topicDifficulty}
                  onChange={(e) => setTopicDifficulty(e.target.value as any)}
                  className="px-3 py-2.5 rounded-xl bg-[#151923] border border-[#2a2f3d] text-xs font-semibold text-slate-200 focus:outline-none"
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
                <select
                  value={topicCount}
                  onChange={(e) => setTopicCount(Number(e.target.value))}
                  className="px-3 py-2.5 rounded-xl bg-[#151923] border border-[#2a2f3d] text-xs font-semibold text-slate-200 focus:outline-none"
                >
                  <option value={5}>5 सवाल</option>
                  <option value={8}>8 सवाल</option>
                  <option value={10}>10 सवाल</option>
                </select>
                <button
                  type="submit"
                  disabled={topicLoading || !topicInput.trim()}
                  className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
                >
                  {topicLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <GraduationCap className="w-4 h-4" />}
                  <span>क्विज़ बनाएं</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {['Class 10 Science Light & Reflection', 'Indian Constitution Fundamental Rights', 'JavaScript Async/Await', 'Solar System & Planets'].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => {
                      setTopicInput(sample);
                      handleGenerateTopicQuiz(undefined, sample);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#181c28] hover:bg-[#222838] border border-[#2c3347] text-[11px] text-slate-300 hover:text-white cursor-pointer"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </form>

            {topicError && (
              <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{topicError}</span>
              </div>
            )}

            {topicQuiz &&
              renderQuizPlayer(
                topicQuiz,
                topicAnswers,
                (qId, optIdx) => setTopicAnswers((prev) => ({ ...prev, [qId]: optIdx })),
                () => setTopicAnswers({}),
                () => handleGenerateTopicQuiz(undefined, topicInput),
                topicLoading
              )}
          </div>
        ) : (
          <>
            {/* YouTube Search Bar */}
            <form onSubmit={(e) => handleSearch(e)} className="px-4 py-3 border-b border-[#222634] bg-[#0e1118] flex items-center gap-2 shrink-0">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="YouTube पर वीडियो खोजें या लिंक/ID पेस्ट करें..."
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#151923] border border-[#2a2f3d] focus:border-rose-500/60 focus:outline-none text-sm text-white placeholder-slate-500"
                  autoFocus
                />
              </div>
              <button
                type="submit"
                disabled={isSearching || !query.trim()}
                className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                {isSearching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                <span>खोजें</span>
              </button>
            </form>

            {/* Scrollable Content */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar">
              {/* Active Player Section */}
              {selectedVideo && (
                <div className="rounded-2xl bg-[#111318] border border-[#262935] overflow-hidden">
                  <div className="relative w-full aspect-video bg-black">
                    <iframe
                      key={selectedVideo.videoId}
                      src={`https://www.youtube.com/embed/${selectedVideo.videoId}?rel=0`}
                      title={selectedVideo.title}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                      className="w-full h-full border-0"
                    />
                  </div>

                  <div className="p-3.5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm sm:text-base font-bold text-white line-clamp-2">
                          {selectedVideo.title}
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5">{selectedVideo.channel}</p>
                      </div>
                      <a
                        href={selectedVideo.watchUrl || `https://www.youtube.com/watch?v=${selectedVideo.videoId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-xl bg-[#181c28] hover:bg-[#222838] border border-[#2e3548] text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-colors shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-rose-400" />
                        <span>Open on YouTube</span>
                      </a>
                    </div>

                    {/* 4 In-App Actions below Player */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={loadingAction !== null}
                        onClick={() => handleVideoAction('summary')}
                        className={`px-3.5 py-2 rounded-xl text-white text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                          activePanel === 'summary'
                            ? 'bg-cyan-600 ring-2 ring-cyan-400/50'
                            : 'bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500'
                        }`}
                      >
                        {loadingAction === 'summary' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                        <span>📝 AI Summary</span>
                      </button>

                      <button
                        type="button"
                        disabled={loadingAction !== null}
                        onClick={() => handleVideoAction('transcript')}
                        className={`px-3.5 py-2 rounded-xl border text-slate-100 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                          activePanel === 'transcript'
                            ? 'bg-emerald-950/60 border-emerald-500/60'
                            : 'bg-[#1a1f2e] hover:bg-[#232a3e] border-[#2f374f]'
                        }`}
                      >
                        {loadingAction === 'transcript' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5 text-emerald-400" />}
                        <span>📄 Transcript</span>
                      </button>

                      <button
                        type="button"
                        disabled={loadingAction !== null}
                        onClick={() => handleVideoAction('quiz')}
                        className={`px-3.5 py-2 rounded-xl border text-slate-100 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                          activePanel === 'quiz'
                            ? 'bg-amber-950/60 border-amber-500/60'
                            : 'bg-[#1a1f2e] hover:bg-[#232a3e] border-[#2f374f]'
                        }`}
                      >
                        {loadingAction === 'quiz' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GraduationCap className="w-3.5 h-3.5 text-amber-400" />}
                        <span>🎯 Study Quiz</span>
                      </button>

                      <select
                        value={quizDifficulty}
                        onChange={(e) => setQuizDifficulty(e.target.value as any)}
                        title="Quiz difficulty"
                        className="px-2.5 py-2 rounded-xl bg-[#151923] border border-[#2a2f3d] text-[11px] font-semibold text-slate-300 focus:outline-none"
                      >
                        <option value="easy">Easy</option>
                        <option value="medium">Medium</option>
                        <option value="hard">Hard</option>
                      </select>

                      <button
                        type="button"
                        disabled={loadingAction !== null}
                        onClick={() => handleVideoAction('ask')}
                        className="px-3.5 py-2 rounded-xl bg-[#1a1f2e] hover:bg-[#232a3e] border border-[#2f374f] disabled:opacity-50 text-slate-100 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
                      >
                        {loadingAction === 'ask' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MessageSquare className="w-3.5 h-3.5 text-violet-400" />}
                        <span>💬 Ask AI</span>
                      </button>
                    </div>

                    {actionError && (
                      <div className="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{actionError}</span>
                      </div>
                    )}

                    {/* IN-APP AI SUMMARY PANEL */}
                    {activePanel === 'summary' && summaryData && (
                      <div className="rounded-xl bg-[#090b10] border border-cyan-500/30 p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5" />
                            AI सारांश ({transcriptData?.hasTranscript ? 'Real Captions Verified' : 'Video Metadata'})
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleCopy('summary')}
                              className="px-2.5 py-1 rounded-lg bg-[#161a24] hover:bg-[#1f2433] border border-[#2c3142] text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey === 'summary' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedKey === 'summary' ? 'कॉपी हो गया' : 'कॉपी करें'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onSendToChat(
                                  `इस YouTube वीडियो पर आधारित मेरे आगे के सवालों का जवाब दें:\nTitle: ${selectedVideo.title}\nURL: ${selectedVideo.watchUrl}\n\nSummary:\n${summaryData.overview}\n\nKey Points:\n${summaryData.keyTakeaways.map((p) => `- ${p}`).join('\n')}`
                                );
                              }}
                              className="px-2.5 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-[11px] text-cyan-300 font-semibold cursor-pointer"
                            >
                              चैट में भेजें
                            </button>
                          </div>
                        </div>

                        <p className="text-xs sm:text-[13px] text-slate-200 leading-relaxed">{summaryData.overview}</p>

                        {summaryData.keyTakeaways.length > 0 && (
                          <div className="space-y-1.5">
                            <h5 className="text-[11px] font-bold uppercase tracking-wider text-cyan-400">मुख्य बिंदु (Key Takeaways)</h5>
                            <ul className="space-y-1">
                              {summaryData.keyTakeaways.map((pt, idx) => (
                                <li key={idx} className="text-xs text-slate-300 flex items-start gap-2">
                                  <span className="text-cyan-400 mt-0.5">•</span>
                                  <span>{pt}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {summaryData.topicsCovered.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {summaryData.topicsCovered.map((tp, idx) => (
                              <span key={idx} className="px-2 py-0.5 rounded-lg bg-[#151924] border border-[#2a3145] text-[11px] text-slate-300">
                                {tp}
                              </span>
                            ))}
                          </div>
                        )}

                        {summaryData.studyNotes && (
                          <div className="p-2.5 rounded-lg bg-[#10141f] border border-[#22293c] text-xs text-slate-300 leading-relaxed">
                            <strong className="text-emerald-300">स्टडी नोट्स: </strong>
                            {summaryData.studyNotes}
                          </div>
                        )}
                      </div>
                    )}

                    {/* IN-APP VERIFIED TRANSCRIPT PANEL */}
                    {activePanel === 'transcript' && transcriptData && (
                      <div className="rounded-xl bg-[#090b10] border border-emerald-500/30 p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-emerald-300">
                              {transcriptData.hasTranscript
                                ? `असली ट्रांसक्रिप्ट (${transcriptData.transcriptLanguage || 'Verified Captions'})`
                                : 'वीडियो विवरण (इस वीडियो में कैप्शन उपलब्ध नहीं हैं)'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {transcriptData.hasTranscript && (transcriptData.transcriptSegments?.length || 0) > 1 && (
                              <button
                                type="button"
                                onClick={() => setShowTimestamps((v) => !v)}
                                className="px-2 py-1 rounded-lg bg-[#161a24] border border-[#2c3142] text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer"
                              >
                                <Clock className="w-3 h-3 text-emerald-400" />
                                <span>{showTimestamps ? 'टाइमस्टैम्प छुपाएं' : 'टाइमस्टैम्प दिखाएं'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleCopy('transcript')}
                              className="px-2.5 py-1 rounded-lg bg-[#161a24] hover:bg-[#1f2433] border border-[#2c3142] text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey === 'transcript' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedKey === 'transcript' ? 'कॉपी हो गया' : 'कॉपी करें'}</span>
                            </button>
                          </div>
                        </div>

                        {transcriptData.hasTranscript && (
                          <input
                            type="text"
                            value={transcriptFilter}
                            onChange={(e) => setTranscriptFilter(e.target.value)}
                            placeholder="ट्रांसक्रिप्ट में शब्द खोजें..."
                            className="w-full px-3 py-1.5 rounded-lg bg-[#121620] border border-[#252a3a] text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500/50"
                          />
                        )}

                        <div className="max-h-56 overflow-y-auto text-xs text-slate-300 leading-relaxed whitespace-pre-wrap custom-scrollbar space-y-1.5 pr-1">
                          {transcriptData.hasTranscript && showTimestamps && filteredSegments.length > 0 ? (
                            filteredSegments.map((seg, i) => (
                              <div key={i} className="flex items-start gap-2">
                                <span className="font-mono text-[10px] text-emerald-400/90 bg-emerald-950/40 px-1.5 py-0.5 rounded shrink-0 mt-0.5">
                                  {seg.timestamp}
                                </span>
                                <span>{seg.text}</span>
                              </div>
                            ))
                          ) : (
                            transcriptData.transcript || transcriptData.description || 'कोई ट्रांसक्रिप्ट उपलब्ध नहीं है।'
                          )}
                        </div>
                      </div>
                    )}

                    {/* IN-APP STUDY QUIZ PANEL */}
                    {activePanel === 'quiz' &&
                      quizData &&
                      renderQuizPlayer(
                        quizData,
                        selectedAnswers,
                        (qId, optIdx) => setSelectedAnswers((prev) => ({ ...prev, [qId]: optIdx })),
                        () => setSelectedAnswers({}),
                        () => handleVideoAction('quiz', true),
                        loadingAction === 'quiz'
                      )}
                  </div>
                </div>
              )}

              {/* Error / Empty Guidance */}
              {searchError && (
                <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{searchError}</span>
                </div>
              )}

              {videos.length === 0 && !selectedVideo && !isSearching && !searchError && (
                <div className="rounded-2xl bg-[#111318] border border-[#222634] p-6 text-center space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
                    <Youtube className="w-6 h-6 text-rose-400" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-white">सीधे यहीं से YouTube देखें, सारांश लें और क्विज़ हल करें</p>
                    <p className="text-xs text-slate-400">
                      कोई गाना, लेक्चर, ट्यूटोरियल या लिंक डालें — बिना किसी फालतू पेज के डायरेक्ट वीडियो और पढ़ाई टूल्स मिलेंगे।
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    {['Lofi study beats', 'Arijit Singh songs', 'Photosynthesis explained', 'Indian Space ISRO'].map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => {
                          setQuery(suggestion);
                          handleSearch(undefined, suggestion);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-[#181c28] hover:bg-[#222838] border border-[#2c3347] text-xs text-slate-300 hover:text-white transition-colors cursor-pointer"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Thumbnail Search Results Grid */}
              {videos.length > 0 && (
                <div className="space-y-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    खोज परिणाम ({videos.length})
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {videos.map((video) => {
                      const isActive = selectedVideo?.videoId === video.videoId;
                      return (
                        <button
                          key={video.videoId}
                          type="button"
                          onClick={() => {
                            setSelectedVideo(video);
                            resetVideoInsights();
                          }}
                          className={`group text-left rounded-xl overflow-hidden border transition-all cursor-pointer bg-[#111318] ${
                            isActive
                              ? 'border-rose-500 ring-1 ring-rose-500/40'
                              : 'border-[#242836] hover:border-[#3b4258]'
                          }`}
                        >
                          <div className="relative aspect-video bg-black overflow-hidden">
                            <img
                              src={video.thumbnail}
                              alt={video.title}
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            />
                            <div className="absolute inset-0 bg-black/25 group-hover:bg-black/10 transition-colors flex items-center justify-center">
                              <span className="w-9 h-9 rounded-full bg-black/70 border border-white/20 flex items-center justify-center text-white opacity-85 group-hover:opacity-100">
                                <Play className="w-4 h-4 fill-current ml-0.5" />
                              </span>
                            </div>
                            {video.duration && (
                              <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white">
                                {video.duration}
                              </span>
                            )}
                          </div>
                          <div className="p-2.5 space-y-1">
                            <p className="text-xs font-semibold text-slate-100 line-clamp-2 leading-snug">
                              {video.title}
                            </p>
                            <p className="text-[11px] text-slate-400 truncate">{video.channel}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
