import React, { useState, useEffect, useMemo, useRef } from 'react';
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
  Clock,
  Send,
  RefreshCw,
  RotateCw,
} from 'lucide-react';
import { ThemeAccent } from '../types';
import { authenticatedFetch, toSafeIsoHeader } from '../lib/firebase';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { ResilientYouTubeEmbed } from './ResilientYouTubeEmbed';
import {
  buildYouTubeEmbedUrl,
  buildYouTubeThumbnailUrl,
  buildYouTubeWatchUrl,
  extractYouTubeVideoId,
  getYouTubeEmbedLabels,
} from '../utils/youtubeEmbed';

import { apiUrl } from '../lib/apiBase';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/types';

export interface YouTubeLabVideoItem {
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

interface AskAiTurn {
  id: string;
  role: 'user' | 'model';
  content: string;
}

interface YouTubeLabModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSendToChat?: (promptText: string) => void;
  themeAccent?: ThemeAccent;
  initialQuery?: string;
  appName?: string;
}

interface CategoryPreset {
  id: string;
  labelKey: TranslationKey;
  query: string;
}

const YOUTUBE_CATEGORIES: CategoryPreset[] = [
  { id: 'trending', labelKey: 'yt.cat.trending', query: 'trending videos today' },
  { id: 'music', labelKey: 'yt.cat.music', query: 'trending hindi english music songs' },
  { id: 'tech', labelKey: 'yt.cat.tech', query: 'latest AI technology explained' },
  { id: 'coding', labelKey: 'yt.cat.coding', query: 'programming tutorial project' },
  { id: 'education', labelKey: 'yt.cat.education', query: 'science UPSC study lecture' },
  { id: 'news', labelKey: 'yt.cat.news', query: 'India world latest news today' },
  { id: 'gaming', labelKey: 'yt.cat.gaming', query: 'trending gaming highlights' },
];

const FALLBACK_THUMBNAIL_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" fill="none"><rect width="320" height="180" fill="#131620"/><rect x="132" y="66" width="56" height="48" rx="12" fill="#e11d48" fill-opacity="0.2" stroke="#f43f5e" stroke-opacity="0.5"/><polygon points="154,80 154,100 172,90" fill="#fb7185"/></svg>'
  );

function extractDirectVideoId(input: string): string | null {
  const id = extractYouTubeVideoId(input);
  return id || null;
}

function readSettingsContext(): { headers: Record<string, string>; primaryModel: string; preferredLanguage: string; appName: string } {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  let primaryModel = 'auto';
  let preferredLanguage = 'auto';
  let appName = '';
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
      if (typeof s?.primaryModel === 'string' && s.primaryModel.trim()) primaryModel = s.primaryModel.trim();
      if (typeof s?.preferredLanguage === 'string' && s.preferredLanguage.trim()) preferredLanguage = s.preferredLanguage.trim();
      if (typeof s?.appName === 'string' && s.appName.trim()) appName = s.appName.trim();
    }
  } catch {
    // ignore localStorage read errors
  }
  return { headers, primaryModel, preferredLanguage, appName };
}

export const YouTubeLabModal: React.FC<YouTubeLabModalProps> = ({
  isOpen,
  onClose,
  onSendToChat,
  initialQuery,
  appName,
}) => {
  const { t, uiLanguage } = useI18n();
  const embedLabels = getYouTubeEmbedLabels(uiLanguage);
  const defaultBrandName = t('brand.defaultAppName');
  const brand = resolveActiveBrandIdentity(appName || readSettingsContext().appName || defaultBrandName);
  const [query, setQuery] = useState('');
  const [activeCategoryId, setActiveCategoryId] = useState<string>('trending');
  const [videos, setVideos] = useState<YouTubeLabVideoItem[]>([]);
  const [selectedVideo, setSelectedVideo] = useState<YouTubeLabVideoItem | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'summary' | 'transcript' | 'ask'>('summary');
  const [transcriptCache, setTranscriptCache] = useState<Record<string, TranscriptPayload>>({});
  const [summaryCache, setSummaryCache] = useState<Record<string, string>>({});
  const [askThreads, setAskThreads] = useState<Record<string, AskAiTurn[]>>({});
  const [askInput, setAskInput] = useState('');

  const [transcriptFilter, setTranscriptFilter] = useState('');
  const [showTimestamps, setShowTimestamps] = useState(true);

  const [loadingTab, setLoadingTab] = useState<'summary' | 'transcript' | 'ask' | null>(null);
  const [tabError, setTabError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'summary' | 'transcript' | null>(null);
  const [playerReloadSignal, setPlayerReloadSignal] = useState(0);

  const hasAutoLoadedRef = useRef(false);
  const askEndRef = useRef<HTMLDivElement | null>(null);

  const activeTranscript = selectedVideo ? transcriptCache[selectedVideo.videoId] || null : null;
  const activeSummary = selectedVideo ? summaryCache[selectedVideo.videoId] || '' : '';
  const activeAskMessages = selectedVideo ? askThreads[selectedVideo.videoId] || [] : [];

  const filteredSegments = useMemo(() => {
    const segs = activeTranscript?.transcriptSegments || [];
    const term = transcriptFilter.trim().toLowerCase();
    if (!term) return segs;
    return segs.filter((s) => s.text.toLowerCase().includes(term));
  }, [activeTranscript, transcriptFilter]);

  useEffect(() => {
    if (!isOpen) {
      setPlayerReloadSignal(0);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const runSearch = async (searchText: string, autoSelectFirst: boolean = true) => {
    const target = searchText.trim();
    if (!target) return;

    const directId = extractDirectVideoId(target);
    if (directId) {
      setSearchError(null);
      setTabError(null);
      const directItem: YouTubeLabVideoItem = {
        videoId: directId,
        title: `YouTube Video (${directId})`,
        channel: 'YouTube',
        duration: 'Video',
        thumbnail: buildYouTubeThumbnailUrl(directId),
        watchUrl: buildYouTubeWatchUrl(target),
        embedUrl: buildYouTubeEmbedUrl(target),
      };
      setSelectedVideo(directItem);
      setVideos((prev) => (prev.some((v) => v.videoId === directId) ? prev : [directItem, ...prev]));
      return;
    }

    setIsSearching(true);
    setSearchError(null);
    try {
      const res = await authenticatedFetch(apiUrl(`/api/youtube/search?q=${encodeURIComponent(target)}&limit=8`));
      const data = await res.json();
      if (!res.ok || data.status !== 'success' || !Array.isArray(data.videos) || data.videos.length === 0) {
        setVideos([]);
        setSearchError(data.error || t('yt.errNoVideos'));
      } else {
        setVideos(data.videos);
        if (autoSelectFirst || !selectedVideo) {
          setSelectedVideo(data.videos[0]);
          setTabError(null);
        }
      }
    } catch (err: any) {
      setSearchError(err?.message || t('yt.errSearchFailed'));
    } finally {
      setIsSearching(false);
    }
  };

  const runSearchRef = useRef(runSearch);
  runSearchRef.current = runSearch;
  const videosCountRef = useRef(videos.length);
  videosCountRef.current = videos.length;

  // Auto-load trending videos when modal opens
  useEffect(() => {
    if (!isOpen) return;
    if (initialQuery && initialQuery.trim()) {
      setQuery(initialQuery.trim());
      setActiveCategoryId('');
      runSearchRef.current(initialQuery.trim(), true);
      hasAutoLoadedRef.current = true;
      return;
    }
    if (!hasAutoLoadedRef.current && videosCountRef.current === 0) {
      hasAutoLoadedRef.current = true;
      const defaultCat = YOUTUBE_CATEGORIES[0];
      setActiveCategoryId(defaultCat.id);
      runSearchRef.current(defaultCat.query, true);
    }
  }, [isOpen, initialQuery]);

  useEffect(() => {
    askEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeAskMessages.length, loadingTab]);

  const fetchTranscriptForVideo = async (video: YouTubeLabVideoItem): Promise<TranscriptPayload> => {
    const cached = transcriptCache[video.videoId];
    if (cached) return cached;

    const res = await authenticatedFetch(apiUrl('/api/youtube/transcript'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url_or_id: video.watchUrl || video.videoId }),
    });
    const data = await res.json();
    if (!res.ok || data.status !== 'success') {
      throw new Error(data.error || t('yt.errTranscriptFetch'));
    }
    const payload: TranscriptPayload = {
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
    setTranscriptCache((prev) => ({ ...prev, [video.videoId]: payload }));
    setSelectedVideo((prev) =>
      prev && prev.videoId === payload.videoId
        ? { ...prev, title: payload.title, channel: payload.channel }
        : prev
    );
    return payload;
  };

  const buildVideoContextString = (info: TranscriptPayload): string => {
    const header = `Video Title: ${info.title}\nChannel: ${info.channel}\nYouTube URL: ${info.watchUrl}`;
    if (info.hasTranscript && info.transcript) {
      return `${header}\n\nVerified Video Transcript (${info.transcriptLanguage || 'Captions'}):\n${info.transcript.slice(0, 14000)}`;
    }
    if (info.description) {
      return `${header}\n\nNote: Captions are unavailable on YouTube for this video.\nVideo Description:\n${info.description.slice(0, 3000)}`;
    }
    return `${header}\n\nNote: Captions and description are unavailable for this video. Do not invent transcript lines; answer strictly from verified title/channel metadata.`;
  };

  const generateAiSummary = async (video: YouTubeLabVideoItem, forceRefresh: boolean = false) => {
    if (!forceRefresh && summaryCache[video.videoId]) return;
    setLoadingTab('summary');
    setTabError(null);
    try {
      const info = await fetchTranscriptForVideo(video);
      const { headers, primaryModel, preferredLanguage, appName } = readSettingsContext();
      const contextDoc = buildVideoContextString(info);

      const res = await fetch(apiUrl('/api/chat'), {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          prompt:
            'Summarize this YouTube video clearly in concise structured sections: 1) Quick Overview (2-3 lines), 2) Key Takeaways (bullet points), and 3) Practical Study Notes. Respond strictly based on the attached verified transcript/metadata without HTML or widget blocks.',
          documentText: contextDoc,
          primaryModel,
          preferredLanguage,
          appName,
          stream: false,
          skipYouTubeDirectFastPath: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      const replyText = String(data?.text || data?.reply || '').trim();
      if (!res.ok || !replyText) {
        throw new Error(data?.error || t('yt.errSummaryGenerate'));
      }
      setSummaryCache((prev) => ({ ...prev, [video.videoId]: replyText }));
    } catch (err: any) {
      const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      setTabError(isTimeout ? t('yt.errSummaryTimeout') : err?.message || t('yt.errSummaryLoad'));
    } finally {
      setLoadingTab(null);
    }
  };

  const loadTranscriptTab = async (video: YouTubeLabVideoItem) => {
    if (transcriptCache[video.videoId]) return;
    setLoadingTab('transcript');
    setTabError(null);
    try {
      await fetchTranscriptForVideo(video);
    } catch (err: any) {
      setTabError(err?.message || t('yt.errTranscriptLoad'));
    } finally {
      setLoadingTab(null);
    }
  };

  const handleSelectTab = (tab: 'summary' | 'transcript' | 'ask') => {
    setActiveTab(tab);
    setTabError(null);
    if (!selectedVideo) return;
    if (tab === 'transcript' && !transcriptCache[selectedVideo.videoId]) {
      loadTranscriptTab(selectedVideo);
    } else if (tab === 'summary' && !summaryCache[selectedVideo.videoId]) {
      generateAiSummary(selectedVideo);
    }
  };

  const handleAskSubmit = async (e?: React.FormEvent, presetQuestion?: string) => {
    e?.preventDefault();
    if (!selectedVideo || loadingTab === 'ask') return;
    const question = (presetQuestion ?? askInput).trim();
    if (!question) return;

    if (!presetQuestion) setAskInput('');
    setTabError(null);

    const videoId = selectedVideo.videoId;
    const priorTurns = askThreads[videoId] || [];
    const userTurn: AskAiTurn = { id: `u-${Date.now()}`, role: 'user', content: question };
    setAskThreads((prev) => ({ ...prev, [videoId]: [...priorTurns, userTurn] }));
    setLoadingTab('ask');

    try {
      const info = await fetchTranscriptForVideo(selectedVideo);
      const { headers, primaryModel, preferredLanguage, appName } = readSettingsContext();
      const contextDoc = buildVideoContextString(info);

      const res = await fetch(apiUrl('/api/chat'), {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          prompt: `Answer the user's question about the YouTube video "${info.title}" concisely and accurately without HTML/widget code blocks:\n\n${question}`,
          documentText: contextDoc,
          history: priorTurns.slice(-8).map((turn) => ({ role: turn.role, content: turn.content })),
          primaryModel,
          preferredLanguage,
          appName,
          stream: false,
          skipYouTubeDirectFastPath: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      const answer = String(data?.text || data?.reply || '').trim();
      if (!res.ok || !answer) {
        throw new Error(data?.error || t('yt.errAskEmpty'));
      }
      const modelTurn: AskAiTurn = { id: `m-${Date.now()}`, role: 'model', content: answer };
      setAskThreads((prev) => ({
        ...prev,
        [videoId]: [...(prev[videoId] || []), modelTurn],
      }));
    } catch (err: any) {
      setTabError(err?.message || t('yt.errAskFailed'));
    } finally {
      setLoadingTab(null);
    }
  };

  const handleCopy = async (kind: 'summary' | 'transcript') => {
    const text =
      kind === 'summary'
        ? activeSummary
        : activeTranscript?.transcript || activeTranscript?.description || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard failures
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-5 bg-black/80 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="YouTube Lab"
    >
      <div
        className="w-full max-w-6xl h-[92dvh] max-h-[92dvh] flex flex-col rounded-2xl bg-[#0c0e14] border border-[#222634] shadow-2xl overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="px-4 py-3 border-b border-[#222634] bg-[#111318] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
              <Youtube className="w-5 h-5 text-rose-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                {t('yt.headerTitle', { brand: brand.fullName })}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {t('yt.headerSubtitle', { brand: brand.shortName })}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-xl bg-[#181b24] hover:bg-[#222634] border border-[#2a2f3d] flex items-center justify-center text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* Search Bar + Category Filter Chips */}
        <div className="px-4 py-3 border-b border-[#222634] bg-[#0e1118] space-y-2.5 shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!query.trim()) return;
              setActiveCategoryId('');
              runSearch(query, true);
            }}
            className="flex items-center gap-2"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('yt.searchPlaceholder')}
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#141824] border border-[#262c3d] focus:border-rose-500/60 focus:outline-none text-xs sm:text-sm text-white placeholder-slate-500"
              />
            </div>
            <button
              type="submit"
              disabled={isSearching || !query.trim()}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {isSearching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              <span>{t('yt.searchBtn')}</span>
            </button>
          </form>

          {/* Interactive Category Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 custom-scrollbar">
            {YOUTUBE_CATEGORIES.map((cat) => {
              const isActive = activeCategoryId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  disabled={isSearching}
                  onClick={() => {
                    setActiveCategoryId(cat.id);
                    setQuery('');
                    runSearch(cat.query, true);
                  }}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-rose-600 border-rose-500 text-white'
                      : 'bg-[#141824] hover:bg-[#1c2233] border-[#262c3d] text-slate-300 hover:text-white'
                  }`}
                >
                  {t(cat.labelKey)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Main Workspace: 2-Column on Desktop (Player + Tabs | Trending/Search Feed), Stacked on Mobile */}
        <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden grid grid-cols-1 lg:grid-cols-[1.4fr_0.95fr]">
          {/* Left Column: 16:9 Player + Inside Tabs */}
          <div className="flex flex-col min-h-0 lg:overflow-y-auto p-4 space-y-4 custom-scrollbar border-b lg:border-b-0 lg:border-r border-[#222634]">
            {selectedVideo ? (
              <>
                <div className="rounded-2xl bg-[#111318] border border-[#222634] overflow-hidden">
                  <ResilientYouTubeEmbed
                    key={selectedVideo.videoId}
                    videoId={selectedVideo.videoId}
                    title={selectedVideo.title}
                    sourceUrl={selectedVideo.watchUrl || selectedVideo.embedUrl}
                    watchUrl={selectedVideo.watchUrl || buildYouTubeWatchUrl(selectedVideo.videoId)}
                    thumbnailUrl={selectedVideo.thumbnail}
                    openOnYouTubeLabel={t('yt.openOnYouTube')}
                    uiLanguage={uiLanguage}
                    reloadSignal={playerReloadSignal}
                  />

                  <div className="p-3.5 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm sm:text-base font-bold text-white line-clamp-2">
                        {selectedVideo.title}
                      </h3>
                      <div className="flex items-center gap-2 mt-1 text-xs text-slate-400">
                        <span className="truncate">{selectedVideo.channel}</span>
                        {selectedVideo.duration && (
                          <>
                            <span>•</span>
                            <span className="font-mono tabular-nums shrink-0">{selectedVideo.duration}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPlayerReloadSignal((prev) => prev + 1)}
                        title={embedLabels.reloadTitle}
                        aria-label={embedLabels.reloadTitle}
                        className="px-2.5 py-1.5 rounded-xl bg-[#181c28] hover:bg-[#222838] border border-[#2e3548] text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <RotateCw className="w-3.5 h-3.5 text-slate-300" />
                        <span>{embedLabels.reloadLabel}</span>
                      </button>
                      <a
                        href={selectedVideo.watchUrl || buildYouTubeWatchUrl(selectedVideo.videoId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-xl bg-[#181c28] hover:bg-[#222838] border border-[#2e3548] text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-rose-400" />
                        <span>{t('yt.openOnYouTube')}</span>
                      </a>
                    </div>
                  </div>
                </div>

                {/* Inside-Modal Tabs: AI Summary | Transcript | Ask AI */}
                <div className="rounded-2xl bg-[#111318] border border-[#222634] overflow-hidden flex flex-col">
                  <div className="px-3 py-2 border-b border-[#222634] bg-[#0e1017] flex items-center gap-2 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => handleSelectTab('summary')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        activeTab === 'summary'
                          ? 'bg-cyan-600 text-white'
                          : 'bg-[#171b26] hover:bg-[#202636] text-slate-300 hover:text-white'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{t('yt.tabSummary')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectTab('transcript')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        activeTab === 'transcript'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#171b26] hover:bg-[#202636] text-slate-300 hover:text-white'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{t('yt.tabTranscript')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectTab('ask')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        activeTab === 'ask'
                          ? 'bg-violet-600 text-white'
                          : 'bg-[#171b26] hover:bg-[#202636] text-slate-300 hover:text-white'
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>{t('yt.tabAsk')}</span>
                    </button>
                  </div>

                  <div className="p-3.5 space-y-3">
                    {tabError && (
                      <div className="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span className="truncate">{tabError}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (activeTab === 'summary') generateAiSummary(selectedVideo, true);
                            else if (activeTab === 'transcript') loadTranscriptTab(selectedVideo);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-[11px] font-semibold text-rose-200 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {t('yt.retryBtn')}
                        </button>
                      </div>
                    )}

                    {/* TAB 1: AI SUMMARY */}
                    {activeTab === 'summary' && (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-cyan-300">
                            {activeTranscript?.hasTranscript
                              ? t('yt.summaryCaptionLabel', {
                                  lang: activeTranscript.transcriptLanguage || t('yt.verified'),
                                })
                              : t('yt.summaryFallbackLabel')}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {activeSummary && (
                              <button
                                type="button"
                                onClick={() => handleCopy('summary')}
                                className="px-2.5 py-1 rounded-lg bg-[#171b26] hover:bg-[#222838] border border-[#2a3145] text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                {copiedKey === 'summary' ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>{copiedKey === 'summary' ? t('yt.copiedBtn') : t('yt.copyBtn')}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={loadingTab === 'summary'}
                              onClick={() => generateAiSummary(selectedVideo, true)}
                              className="px-2.5 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-[11px] text-cyan-200 font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              {loadingTab === 'summary' ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                              <span>{activeSummary ? t('yt.refreshBtn') : t('yt.createSummaryBtn')}</span>
                            </button>
                          </div>
                        </div>

                        {loadingTab === 'summary' ? (
                          <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                            <Loader2 className="w-5 h-5 animate-spin text-cyan-400" />
                            <span>{t('yt.loadingSummary')}</span>
                          </div>
                        ) : activeSummary ? (
                          <div className="rounded-xl bg-[#090b10] border border-[#222838] p-3.5 text-xs sm:text-[13px] text-slate-200 leading-relaxed whitespace-pre-wrap max-h-72 overflow-y-auto custom-scrollbar">
                            {activeSummary}
                          </div>
                        ) : (
                          <div className="rounded-xl bg-[#090b10] border border-[#222838] p-5 text-center space-y-2">
                            <p className="text-xs text-slate-400">
                              {t('yt.summaryEmptyDesc')}
                            </p>
                            <button
                              type="button"
                              onClick={() => generateAiSummary(selectedVideo, true)}
                              className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>{t('yt.generateSummaryBtn')}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* TAB 2: TRANSCRIPT */}
                    {activeTab === 'transcript' && (
                      <div className="space-y-2.5">
                        {loadingTab === 'transcript' ? (
                          <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                            <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
                            <span>{t('yt.loadingTranscript')}</span>
                          </div>
                        ) : activeTranscript ? (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-emerald-300">
                                {activeTranscript.hasTranscript
                                  ? t('yt.transcriptCaptionLabel', {
                                      lang: activeTranscript.transcriptLanguage || t('yt.verifiedCaptions'),
                                    })
                                  : t('yt.transcriptDescFallback')}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {activeTranscript.hasTranscript &&
                                  (activeTranscript.transcriptSegments?.length || 0) > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => setShowTimestamps((v) => !v)}
                                      className="px-2 py-1 rounded-lg bg-[#171b26] border border-[#2a3145] text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                                    >
                                      <Clock className="w-3 h-3 text-emerald-400" />
                                      <span>{showTimestamps ? t('yt.hideTimestamps') : t('yt.showTimestamps')}</span>
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => handleCopy('transcript')}
                                  className="px-2.5 py-1 rounded-lg bg-[#171b26] hover:bg-[#222838] border border-[#2a3145] text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  {copiedKey === 'transcript' ? (
                                    <Check className="w-3 h-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>{copiedKey === 'transcript' ? t('yt.copiedBtn') : t('yt.copyBtn')}</span>
                                </button>
                              </div>
                            </div>

                            {activeTranscript.hasTranscript && (
                              <input
                                type="text"
                                value={transcriptFilter}
                                onChange={(e) => setTranscriptFilter(e.target.value)}
                                placeholder={t('yt.transcriptSearchPlaceholder')}
                                className="w-full px-3 py-1.5 rounded-lg bg-[#090b10] border border-[#242a3a] text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500/50"
                              />
                            )}

                            <div className="rounded-xl bg-[#090b10] border border-[#222838] p-3 max-h-64 overflow-y-auto text-xs text-slate-300 leading-relaxed custom-scrollbar space-y-1.5">
                              {activeTranscript.hasTranscript && showTimestamps && filteredSegments.length > 0
                                ? filteredSegments.map((seg, i) => (
                                    <div
                                      key={i}
                                      role="button"
                                      tabIndex={0}
                                      onClick={() => {
                                        if (selectedVideo) {
                                          window.dispatchEvent(
                                            new CustomEvent('tattva:seek_youtube', {
                                              detail: { videoId: selectedVideo.videoId, seconds: seg.startSec },
                                            })
                                          );
                                        }
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                          if (selectedVideo) {
                                            window.dispatchEvent(
                                              new CustomEvent('tattva:seek_youtube', {
                                                detail: { videoId: selectedVideo.videoId, seconds: seg.startSec },
                                              })
                                            );
                                          }
                                        }
                                      }}
                                      className="flex items-start gap-2 p-1.5 rounded-lg hover:bg-emerald-950/40 cursor-pointer transition-colors group"
                                    >
                                      <span className="font-mono text-[10px] tabular-nums text-emerald-400 bg-emerald-950/60 px-1.5 py-0.5 rounded shrink-0 mt-0.5 group-hover:bg-emerald-900 group-hover:text-white">
                                        {seg.timestamp}
                                      </span>
                                      <span className="text-slate-300 group-hover:text-emerald-200">{seg.text}</span>
                                    </div>
                                  ))
                                : activeTranscript.transcript ||
                                  activeTranscript.description ||
                                  t('yt.transcriptUnavailable')}
                            </div>
                          </>
                        ) : null}
                      </div>
                    )}

                    {/* TAB 3: ASK AI */}
                    {activeTab === 'ask' && (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-violet-300">
                            {t('yt.askHeader')}
                          </span>
                          {onSendToChat && (
                            <button
                              type="button"
                              onClick={() => {
                                const info = activeTranscript;
                                const block = info?.transcript
                                  ? `\n\nTranscript excerpt:\n${info.transcript.slice(0, 4000)}`
                                  : '';
                                onClose();
                                onSendToChat(
                                  t('yt.sendToChatPrompt', {
                                    title: selectedVideo.title,
                                    url: selectedVideo.watchUrl,
                                    block,
                                  })
                                );
                              }}
                              className="px-2.5 py-1 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/40 text-[11px] text-violet-200 font-medium cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {t('yt.openInMainChat')}
                            </button>
                          )}
                        </div>

                        {activeAskMessages.length === 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              t('yt.suggestion1'),
                              t('yt.suggestion2'),
                              t('yt.suggestion3'),
                            ].map((suggestion) => (
                              <button
                                key={suggestion}
                                type="button"
                                disabled={loadingTab === 'ask'}
                                onClick={() => handleAskSubmit(undefined, suggestion)}
                                className="px-2.5 py-1 rounded-lg bg-[#161a26] hover:bg-[#202638] border border-[#2a3145] text-[11px] text-slate-300 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                              >
                                {suggestion}
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="rounded-xl bg-[#090b10] border border-[#222838] p-3 max-h-60 overflow-y-auto custom-scrollbar space-y-2.5">
                          {activeAskMessages.length === 0 ? (
                            <p className="text-xs text-slate-500 text-center py-4">
                              {t('yt.askEmptyDesc')}
                            </p>
                          ) : (
                            activeAskMessages.map((msg) => (
                              <div
                                key={msg.id}
                                className={`rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                                  msg.role === 'user'
                                    ? 'bg-violet-600/20 border border-violet-500/30 text-violet-100 ml-6'
                                    : 'bg-[#131722] border border-[#242a3b] text-slate-200 mr-4'
                                }`}
                              >
                                {msg.content}
                              </div>
                            ))
                          )}
                          {loadingTab === 'ask' && (
                            <div className="flex items-center gap-2 text-xs text-violet-300 px-2 py-1">
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>{t('yt.askTyping')}</span>
                            </div>
                          )}
                          <div ref={askEndRef} />
                        </div>

                        <form onSubmit={(e) => handleAskSubmit(e)} className="flex items-center gap-2">
                          <input
                            type="text"
                            value={askInput}
                            onChange={(e) => setAskInput(e.target.value)}
                            placeholder={t('yt.askPlaceholder')}
                            className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#090b10] border border-[#262c3d] focus:border-violet-500/60 focus:outline-none text-xs text-white placeholder-slate-500"
                          />
                          <button
                            type="submit"
                            disabled={loadingTab === 'ask' || !askInput.trim()}
                            className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>{t('yt.askSendBtn')}</span>
                          </button>
                        </form>
                      </div>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="rounded-2xl bg-[#111318] border border-[#222634] p-8 text-center space-y-3 my-auto">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
                  <Youtube className="w-6 h-6 text-rose-400" />
                </div>
                <h3 className="text-sm font-bold text-white">{t('yt.emptyTitle')}</h3>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  {t('yt.emptyDesc')}
                </p>
              </div>
            )}
          </div>

          {/* Right Column: Trending / Search Results Feed */}
          <aside className="flex flex-col min-h-0 lg:overflow-y-auto p-4 space-y-3 custom-scrollbar bg-[#0a0c12]">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                {activeCategoryId
                  ? t('yt.categoryVideosTitle', {
                      category: t(
                        YOUTUBE_CATEGORIES.find((c) => c.id === activeCategoryId)?.labelKey ||
                          'yt.cat.trending'
                      ),
                    })
                  : t('yt.searchResultsTitle')}
              </h3>
              {videos.length > 0 && (
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {t('yt.videoCount', { count: videos.length })}
                </span>
              )}
            </div>

            {searchError && (
              <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{searchError}</span>
              </div>
            )}

            {isSearching ? (
              <div className="space-y-2.5">
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="flex gap-3 p-2 rounded-xl bg-[#111318] border border-[#1d2130] animate-pulse"
                  >
                    <div className="w-32 aspect-video rounded-lg bg-[#1a1f2d] shrink-0" />
                    <div className="flex-1 space-y-2 py-1">
                      <div className="h-3.5 w-4/5 rounded bg-[#1a1f2d]" />
                      <div className="h-3 w-1/2 rounded bg-[#161a26]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : videos.length > 0 ? (
              <div className="space-y-2">
                {videos.map((v) => {
                  const isSelected = selectedVideo?.videoId === v.videoId;
                  return (
                    <button
                      key={v.videoId}
                      type="button"
                      onClick={() => {
                        setSelectedVideo(v);
                        setTabError(null);
                        if (activeTab === 'transcript' && !transcriptCache[v.videoId]) {
                          loadTranscriptTab(v);
                        } else if (activeTab === 'summary' && !summaryCache[v.videoId]) {
                          generateAiSummary(v);
                        }
                      }}
                      className={`w-full text-left flex gap-3 p-2 rounded-xl border transition-colors cursor-pointer group ${
                        isSelected
                          ? 'bg-rose-950/25 border-rose-500/50'
                          : 'bg-[#111318] hover:bg-[#171b24] border-[#202433]'
                      }`}
                    >
                      <div className="relative w-32 sm:w-36 aspect-video rounded-lg overflow-hidden bg-black shrink-0">
                        <img
                          src={v.thumbnail || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`}
                          alt={v.title}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (img.src !== FALLBACK_THUMBNAIL_SVG) img.src = FALLBACK_THUMBNAIL_SVG;
                          }}
                          className="w-full h-full object-cover"
                        />
                        {v.duration && (
                          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono tabular-nums text-white">
                            {v.duration}
                          </span>
                        )}
                        <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <Play className="w-6 h-6 text-white fill-white/80" />
                        </div>
                      </div>
                      <div className="min-w-0 flex-1 py-0.5 flex flex-col justify-between">
                        <p className="text-xs font-semibold text-slate-100 line-clamp-2 leading-snug">
                          {v.title}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate mt-1">{v.channel}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : !searchError ? (
              <div className="rounded-xl bg-[#111318] border border-[#202433] p-5 text-center text-xs text-slate-400">
                {t('yt.emptyList')}
              </div>
            ) : null}
          </aside>
        </div>
      </div>
    </div>
  );
};
