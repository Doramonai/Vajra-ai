import React, { useState, useRef, useEffect, useCallback, useMemo, Suspense, lazy } from 'react';
import { safeStorageSet } from '../lib/safeStorage.ts';
import { RobotAvatar } from './RobotAvatar';
import { FormattedMessage } from './FormattedMessage';
import { TATTVA_QUIZ_FEEDBACK_EVENT, type QuizFeedbackEventDetail } from '../lib/quizEvents';
import { detectInChatArtifacts } from '../utils/artifactDetector';
import { getConsumerEngineDisplayLabel } from '../lib/consumerEngineTiers';
import { getHeaderConnectionStatus, type ModelSelectorStatusContext } from '../lib/modelSelectorStatus';
import {
  STT_LANGUAGE_OPTIONS,
  getSttLanguageDisplayLabel,
  normalizeSttLanguageCode,
} from '../lib/sttLanguages';
import { UserProfileMenu } from './UserProfileMenu';
import { MobileChatMessage, ThemeAccent, ImageDebugInfo, PersonaMode, ALL_TTS_VOICE_PROFILES, InChatArtifact, ChatAttachmentItem } from '../types';
import { resolveActiveBrandIdentity, getLocalizedBrandNames } from '../lib/brandIdentity';
import { isRetryAllowedForMessageIndex } from '../lib/retryHelpers';
import {
  computeNextRevealIndex,
  resolveMonotonicEffectiveContent,
  shouldFlushRevealImmediately,
} from '../lib/streamingReveal';
import { useI18n } from '../i18n';
import { authenticatedFetch, getFirebaseAuthHeaders, toSafeCredentialHeader } from '../lib/firebase';
import {
  speakTextSequence,
  stopSpeech,
  startSpeechRecognition,
  transcribeAudioWithBackend,
  startAudioRecorder,
  isMediaRecorderSupported,
  AudioRecorderHandle,
  RecognitionController,
  getPreferredTtsVoice,
  normalizeSelectableTtsVoice,
  setPreferredVoice,
  VOICE_CHANGED_EVENT,
} from '../utils/voiceEngine';
import { SearchSources } from './SearchSources';
import { compressImageDataUrl, fileToCompressedAttachment } from '../utils/imageCompress';
import {
  Menu,
  ArrowLeft,
  Radio,
  Volume2,
  Settings,
  Sparkles,
  Paperclip,
  Mic,
  MicOff,
  Send,
  Plus,
  Smile,
  Copy,
  Check,
  X,
  FileText,
  FileDown,
  Film,
  Music,
  Layers,
  Download,
  Globe,
  Wand2,
  Square,
  Palette,
  Languages,
  Activity,
  Zap,
  Brain,
  Smartphone,
  Bell,
  CloudSun,
  MoreHorizontal,
  RotateCcw,
  Edit3,
  Rocket,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  XCircle,
  GraduationCap,
  AlertTriangle,
  ShieldCheck,
  Share2,
  Lightbulb,
  Loader2,
  Cpu,
} from 'lucide-react';
import { ProcessStepsIndicator } from './ProcessStepsIndicator';
import { AndroidIntent, executeAndroidBridgeIntent, normalizeAlarmTimeTo24H } from '../lib/androidBridge';
import { triggerBlobDownload } from '../utils/fileDownload';
import { QUICK_REACTION_EMOJIS } from '../data/emojis';
import { TurnstileWidget, getConfiguredTurnstileSiteKey } from './TurnstileWidget';
import { FloatingMitraWidget } from './FloatingMitraWidget';

import { apiUrl } from '../lib/apiBase';
import { loadComposerDraft, saveComposerDraft, clearComposerDraft } from '../lib/offlineCache';
import { loadPromptTemplates, type PromptTemplate } from '../lib/promptTemplates';

const InChatArtifactWidget = lazy(() => import('./InChatArtifactWidget').then((m) => ({ default: m.InChatArtifactWidget })));
const AudioNotesModal = lazy(() => import('./AudioNotesModal').then((m) => ({ default: m.AudioNotesModal })));
const EmojiPickerPopover = lazy(() => import('./EmojiPickerPopover').then((m) => ({ default: m.EmojiPickerPopover })));
const ChatModelPickerSheet = lazy(() => import('./ChatModelPickerSheet').then((m) => ({ default: m.ChatModelPickerSheet })));
const MemoryInsightsPanel = lazy(() => import('./MemoryInsightsPanel').then((m) => ({ default: m.MemoryInsightsPanel })));
const MitraLiveModal = lazy(() => import('./MitraLiveModal').then((m) => ({ default: m.MitraLiveModal })));
const AndroidAutomationBridge = lazy(() => import('./AndroidAutomationBridge').then((m) => ({ default: m.AndroidAutomationBridge })));
const PhoneNotificationDeviceControl = lazy(() => import('./PhoneNotificationDeviceControl').then((m) => ({ default: m.PhoneNotificationDeviceControl })));


interface AccentStyleTokens {
  text: string;
  userBubble: string;
  aiBorder: string;
  sendBtn: string;
  micActive: string;
  tag: string;
  pill: string;
  typingDot: string;
}

interface ChatMessageBubbleItemProps {
  msg: MobileChatMessage;
  msgIndex: number;
  prevMsg: MobileChatMessage | null;
  accentStyles: AccentStyleTokens;
  themeAccent: ThemeAccent;
  appName: string;
  isSpeaking: boolean;
  isCopied: boolean;
  isDownloadingPdf: boolean;
  reaction: string;
  onSpeak: (id: string, text: string) => void;
  onCopy: (id: string, text: string) => void;
  onExportPdf: (id: string, text: string) => void;
  onToggleReaction: (
    id: string,
    emoji: string,
    aiContent?: string,
    prevUserPrompt?: string,
    modelName?: string
  ) => void;
  onGenerateImage: (prompt: string, sourceImageDataUrl?: string, aspectRatio?: string) => void;
  onAttachImageForEdit: (imageUrl: string) => void;
  onPreviewImage: (imageUrl: string, modelName?: string) => void;
  onSetInputText: (text: string) => void;
  canRetry?: boolean;
  retryDisabled?: boolean;
  onRetryMessage?: (messageId: string) => void;
  onOpenInDevLab?: (artifact: InChatArtifact) => void;
  onPersistArtifactFix?: (
    messageId: string,
    artifact: InChatArtifact,
    fixedRawContent: string,
    previousRawContent: string
  ) => void;
  onSendQuickPrompt?: (prompt: string) => void;
}

function areBubblePropsEqual(prev: ChatMessageBubbleItemProps, next: ChatMessageBubbleItemProps): boolean {
  if (prev.msg !== next.msg) {
    if (
      prev.msg.id !== next.msg.id ||
      prev.msg.content !== next.msg.content ||
      prev.msg.isStreaming !== next.msg.isStreaming ||
      prev.msg.role !== next.msg.role ||
      prev.msg.timestamp !== next.msg.timestamp ||
      prev.msg.modelId !== next.msg.modelId ||
      prev.msg.modelName !== next.msg.modelName ||
      prev.msg.provider !== next.msg.provider ||
      prev.msg.error !== next.msg.error ||
      prev.msg.thought !== next.msg.thought ||
      prev.msg.processSteps?.length !== next.msg.processSteps?.length ||
      prev.msg.attachments?.length !== next.msg.attachments?.length ||
      prev.msg.artifacts?.length !== next.msg.artifacts?.length ||
      prev.msg.sources?.length !== next.msg.sources?.length ||
      prev.msg.urlPreviews?.length !== next.msg.urlPreviews?.length
    ) {
      return false;
    }
  }

  if (prev.prevMsg !== next.prevMsg) {
    if (prev.prevMsg?.id !== next.prevMsg?.id || prev.prevMsg?.role !== next.prevMsg?.role) {
      return false;
    }
  }

  return (
    prev.msgIndex === next.msgIndex &&
    prev.isSpeaking === next.isSpeaking &&
    prev.isCopied === next.isCopied &&
    prev.isDownloadingPdf === next.isDownloadingPdf &&
    prev.reaction === next.reaction &&
    prev.canRetry === next.canRetry &&
    prev.retryDisabled === next.retryDisabled &&
    prev.themeAccent === next.themeAccent &&
    prev.appName === next.appName &&
    prev.accentStyles === next.accentStyles
  );
}

const ChatMessageBubbleItem: React.FC<ChatMessageBubbleItemProps> = React.memo(({
  msg,
  msgIndex,
  prevMsg,
  accentStyles,
  themeAccent,
  appName,
  isSpeaking,
  isCopied,
  isDownloadingPdf,
  reaction,
  onSpeak,
  onCopy,
  onExportPdf,
  onToggleReaction,
  onGenerateImage,
  onAttachImageForEdit,
  onPreviewImage,
  onSetInputText,
  canRetry = false,
  retryDisabled = false,
  onRetryMessage,
  onOpenInDevLab,
  onPersistArtifactFix,
  onSendQuickPrompt,
}) => {
  const { t } = useI18n();
  const isUser = msg.role === 'user';
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showReactionPicker, setShowReactionPicker] = useState(false);
  const reactionPickerRef = useRef<HTMLDivElement>(null);
  const lastEffectiveRef = useRef<{ id: string; content: string } | null>(null);
  const deferredContent = React.useDeferredValue(msg.content);
  const effectiveContent = React.useMemo(() => {
    const resolved = resolveMonotonicEffectiveContent(lastEffectiveRef.current, {
      id: msg.id,
      content: msg.content,
      isStreaming: Boolean(msg.isStreaming),
      incomingDirectContent: msg.content,
      deferredContent,
    });
    return resolved;
  }, [msg.id, msg.content, msg.isStreaming, deferredContent]);

  useEffect(() => {
    lastEffectiveRef.current = { id: msg.id, content: effectiveContent };
  }, [msg.id, effectiveContent]);

  useEffect(() => {
    if (!showReactionPicker) return;
    const closeOnOutside = (e: MouseEvent) => {
      if (reactionPickerRef.current && !reactionPickerRef.current.contains(e.target as Node)) {
        setShowReactionPicker(false);
      }
    };
    document.addEventListener('mousedown', closeOnOutside);
    return () => document.removeEventListener('mousedown', closeOnOutside);
  }, [showReactionPicker]);

  const renderedImg = React.useMemo(() => {
    return msg.generatedImageUrl || (() => {
      const m = (effectiveContent || '').match(/!\[.*?\]\((data:image\/[^)]+|https?:\/\/[^)]+)\)/);
      return m ? m[1] : undefined;
    })();
  }, [msg.generatedImageUrl, effectiveContent]);

  const rawText = React.useMemo(() => {
    return (effectiveContent || '')
      .replace(/!\[.*?\]\((data:image\/[^)]+|https?:\/\/[^)]+)\)/g, '')
      .trim();
  }, [effectiveContent]);

  const { artifacts, cleanedText } = React.useMemo(() => {
    return detectInChatArtifacts(rawText, Boolean(msg.isStreaming));
  }, [rawText, msg.isStreaming]);

  const renderArtifactCallback = useCallback(
    (art: InChatArtifact) => (
      <Suspense fallback={<div className="my-2 h-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] skeleton-shimmer" />}>
        <InChatArtifactWidget
          artifact={art}
          themeAccent={themeAccent}
          appName={appName}
          isStreaming={Boolean(msg.isStreaming)}
          onRefinePrompt={(prompt) => {
            onSetInputText(prompt);
          }}
          onOpenInDevLab={onOpenInDevLab}
          onPersistArtifactFix={
            onPersistArtifactFix
              ? (fixedCode, prevCode, targetArtifact) =>
                  onPersistArtifactFix(msg.id, targetArtifact, fixedCode, prevCode)
              : undefined
          }
        />
      </Suspense>
    ),
    [themeAccent, appName, msg.id, msg.isStreaming, onSetInputText, onOpenInDevLab, onPersistArtifactFix]
  );



  return (
    <div
      className={`flex flex-col ${
        isUser ? 'items-end' : 'items-start'
      } space-y-1 relative z-10 min-w-0 w-full animate-msgEnter`}
    >
      {/* User Bubble with 3-Dots Menu & Actions */}
      {isUser ? (
        <div className="flex flex-col items-end gap-1 max-w-[88%] sm:max-w-[78%] min-w-0">
          <div className={`px-3.5 py-2.5 rounded-2xl rounded-tr-sm shadow-md text-[13.5px] sm:text-[15px] leading-relaxed font-medium break-words prose-wrap max-w-full ${accentStyles.userBubble}`}>
            {msg.content}
            {Array.isArray(msg.attachments) && msg.attachments.length > 0 ? (
              <div className="mt-2 space-y-2 pt-1.5 border-t border-white/20">
                {msg.attachments.some((att) => att.previewUrl) && (
                  <div className="flex flex-wrap gap-1.5">
                    {msg.attachments
                      .filter((att) => att.previewUrl)
                      .map((att, idx) => (
                        <div key={`${att.name}-${idx}`} className="rounded-xl overflow-hidden border border-white/20 max-w-[180px]">
                          <img src={att.previewUrl} alt={att.name} className="w-full max-h-40 object-cover" />
                        </div>
                      ))}
                  </div>
                )}
                {msg.attachments.some((att) => !att.previewUrl) && (
                  <div className="flex flex-wrap gap-1.5">
                    {msg.attachments
                      .filter((att) => !att.previewUrl)
                      .map((att, idx) => {
                        const isVid = att.mimeType.startsWith('video/');
                        const isAud = att.mimeType.startsWith('audio/');
                        return (
                          <div key={`${att.name}-${idx}`} className="text-[10px] opacity-90 flex items-center gap-1 px-2 py-0.5 rounded-lg bg-black/25 border border-white/15">
                            {isVid ? <Film className="w-3 h-3 shrink-0" /> : isAud ? <Music className="w-3 h-3 shrink-0" /> : <Paperclip className="w-3 h-3 shrink-0" />}
                            <span className="truncate max-w-[160px]">{att.name}</span>
                            {typeof att.size === 'number' && att.size > 0 && (
                              <span className="opacity-70 font-mono tabular-nums">
                                ({att.size >= 1024 * 1024 * 1024
                                  ? `${(att.size / (1024 * 1024 * 1024)).toFixed(1)}GB`
                                  : att.size >= 1024 * 1024
                                  ? `${(att.size / (1024 * 1024)).toFixed(1)}MB`
                                  : `${Math.max(1, Math.round(att.size / 1024))}KB`})
                              </span>
                            )}
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            ) : (
              <>
                {msg.documentName && (
                  <div className="mt-2 text-[10px] opacity-80 flex items-center gap-1 pt-1 border-t border-white/20">
                    <Paperclip className="w-3 h-3" />
                    <span className="truncate">{msg.documentName}</span>
                  </div>
                )}
                {msg.imageUri && (
                  <div className="mt-2 rounded-xl overflow-hidden border border-white/20 max-w-[220px]">
                    <img src={msg.imageUri} alt={t('chat.userUploadAlt')} className="w-full h-auto object-cover" />
                  </div>
                )}
              </>
            )}
          </div>

          {/* Action Row: Timestamp, Quick Copy, Quick Retry, and 3-Dots Menu */}
          <div className="flex items-center gap-1 px-1 text-[10px] text-slate-500 dark:text-slate-400 font-mono relative">
            <span className="tabular-nums whitespace-nowrap mr-0.5">{msg.timestamp}</span>

            <button
              type="button"
              onClick={() => onCopy(msg.id, msg.content)}
              className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
              title={t('chat.copyMessageTitle')}
              aria-label={t('chat.copyMessageTitle')}
            >
              {isCopied ? (
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>

            {canRetry && (onRetryMessage || retryDisabled) && (
              <button
                type="button"
                disabled={retryDisabled}
                onClick={() => {
                  if (!retryDisabled && onRetryMessage) onRetryMessage(msg.id);
                }}
                className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-slate-800/60 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-slate-400 disabled:hover:bg-transparent"
                title={t('chat.retryRegenerateTitle')}
                aria-label={t('chat.retryRegenerateTitle')}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Three Dots Menu Button */}
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowUserMenu((prev) => !prev);
                }}
                className={`min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  showUserMenu
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
                title={t('chat.moreActionsTitle')}
                aria-label={t('chat.moreActionsTitle')}
                aria-expanded={showUserMenu}
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>

              {/* Popover Dropdown Menu (glass-popover) */}
              {showUserMenu && (
                <div
                  className="absolute right-0 bottom-full mb-1.5 z-40 min-w-[170px] glass-popover rounded-xl shadow-2xl py-1 animate-fadeIn"
                  onClick={(e) => e.stopPropagation()}
                >
                  {canRetry && (onRetryMessage || retryDisabled) && (
                    <button
                      type="button"
                      disabled={retryDisabled}
                      onClick={() => {
                        if (retryDisabled || !onRetryMessage) return;
                        setShowUserMenu(false);
                        onRetryMessage(msg.id);
                      }}
                      className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-indigo-50 dark:hover:bg-teal-950/50 flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
                      <span>{t('chat.retry')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      onCopy(msg.id, msg.content);
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60 flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                        <span className="text-emerald-600 dark:text-emerald-400">{t('chat.copiedExclaim')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                        <span>{t('chat.copy')}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      onSetInputText(msg.content);
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60 flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                    <span>{t('chat.editText')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* AI Response — Clean Wide Mobile-Friendly Surface (AA Light/Dark) */
        <div className="px-3.5 py-3.5 sm:px-5 sm:py-4 rounded-[16px] w-full max-w-full bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#222634] shadow-sm dark:shadow-lg relative z-10 text-slate-900 dark:text-slate-100 min-w-0">
          {renderedImg && (
            <div className="mb-3 rounded-2xl overflow-hidden border border-[#262935] shadow-2xl relative group bg-black/50">
              <img
                src={renderedImg}
                alt={t('chat.generatedArtAlt')}
                onClick={() => onPreviewImage(renderedImg, msg.modelName)}
                className="w-full max-h-96 object-contain rounded-2xl transition-transform duration-300 group-hover:scale-[1.01] cursor-zoom-in mx-auto"
                loading="lazy"
                title={t('chat.zoomImageTitle')}
              />
              <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur-md text-[10px] font-semibold text-cyan-300 border border-cyan-500/30 flex items-center gap-1.5">
                <Sparkles className="w-3 h-3 text-cyan-400" />
                <span>{msg.modelName || t('chat.imageStudioEditLabel')}</span>
              </div>
              <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                {prevMsg?.role === 'user' && prevMsg.content.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => onGenerateImage(prevMsg.content.trim())}
                    className="px-3 py-1.5 rounded-xl bg-emerald-950/90 hover:bg-emerald-900 text-emerald-100 text-xs font-semibold flex items-center gap-1.5 shadow-lg backdrop-blur-md transition-all active:scale-95 border border-emerald-400/40 cursor-pointer"
                    title={t('chat.variationTitle')}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
                    <span>{t('chat.variationBtn')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onAttachImageForEdit(renderedImg)}
                  className="px-3 py-1.5 rounded-xl bg-violet-950/90 hover:bg-violet-900 text-violet-100 text-xs font-semibold flex items-center gap-1.5 shadow-lg backdrop-blur-md transition-all active:scale-95 border border-violet-400/40 cursor-pointer"
                  title={t('chat.editImageTitle')}
                >
                  <Wand2 className="w-3.5 h-3.5 text-violet-300" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const filename = `tatva_ai_art_${Date.now()}.png`;
                    try {
                      const res = await fetch(renderedImg);
                      const blob = await res.blob();
                      triggerBlobDownload(blob, filename);
                    } catch {
                      const a = document.createElement('a');
                      a.href = renderedImg;
                      a.download = filename;
                      a.rel = 'noopener';
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-black/85 hover:bg-black text-white text-xs font-semibold flex items-center gap-1.5 shadow-lg backdrop-blur-md transition-all active:scale-95 border border-white/20 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Download</span>
                </button>
              </div>
            </div>
          )}

          {/* Real-time Backend Execution & Deep Search / Thinking Steps */}
          <ProcessStepsIndicator
            steps={msg.processSteps}
            isStreaming={msg.isStreaming}
            hasFinalText={Boolean(cleanedText || renderedImg || artifacts.length > 0)}
            thinkingLevel={msg.thinkingLevel}
            thought={msg.thought}
            runId={msg.id}
          />

          {/* Message Content with PrismJS Syntax Highlighting & Position-Preserved Inline Widgets/YouTube/Artifacts */}
          {(cleanedText || renderedImg || artifacts.length > 0 || !msg.isStreaming) && (
            <FormattedMessage
              content={cleanedText || (renderedImg ? t('chat.imageReadyShort') : artifacts.length > 0 ? '' : msg.content)}
              isStreaming={msg.isStreaming}
              artifacts={artifacts}
              renderArtifact={renderArtifactCallback}
            />
          )}



          {/* Search Grounding Sources / Citations */}
          <SearchSources sources={msg.sources || []} urlPreviews={msg.urlPreviews} />

          {/* Thinking Level & Transparent Fallback Indicator */}
          {((msg.thinkingLevel && (cleanedText || renderedImg || (!msg.isStreaming && msg.content.trim().length > 0))) || msg.isFallback) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {msg.thinkingLevel && (cleanedText || renderedImg || (!msg.isStreaming && msg.content.trim().length > 0)) && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-violet-950/80 text-violet-300 border border-violet-500/40 flex items-center gap-1 shadow-sm">
                  <Brain className="w-3 h-3 text-violet-400" />
                  <span>Thinking: {msg.thinkingLevel}</span>
                </span>
              )}
              {msg.isFallback && (
                <span
                  className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-950/80 text-amber-300 border border-amber-500/40 flex items-center gap-1 shadow-sm"
                  title={msg.fallbackReason || 'Automatic health-aware cascade reroute'}
                >
                  <AlertTriangle className="w-3 h-3 text-amber-400" />
                  <span>
                    Fallback: {msg.fallbackFrom || 'Primary'} → {msg.friendlyName || msg.modelName}
                  </span>
                </span>
              )}
            </div>
          )}

          {/* 2-Model Parallel Cross-Verify Consensus Panel */}
          {!msg.isStreaming && msg.crossVerify && (
            <div className="mt-3 p-3 rounded-xl bg-[#0b0f17] border border-emerald-500/30 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-emerald-300">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{t('sidebar.crossVerifyLabel')}</span>
                </span>
                <span className="text-[11px] font-mono font-bold tabular-nums text-emerald-200">
                  {msg.crossVerify.agreementPercent !== null
                    ? t('chat.agreementPercent', { percent: msg.crossVerify.agreementPercent })
                    : ''}
                  {msg.crossVerify.status}
                </span>
              </div>
              {msg.crossVerify.keyDifferences && (
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  {msg.crossVerify.keyDifferences}
                </p>
              )}
              {msg.crossVerify.providers && msg.crossVerify.providers.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-white/5">
                  {msg.crossVerify.providers.map((p, idx) => (
                    <div key={`${p.provider}-${idx}`} className="text-[11px] text-slate-300 space-y-0.5">
                      <div className="font-semibold text-cyan-300">{p.provider}</div>
                      <p className="text-slate-400 line-clamp-3 leading-relaxed">{p.summary}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 1-Tap Quick-Action Chips Below Completed AI Replies */}
          {!msg.isStreaming && !msg.id.startsWith('welcome-') && msg.content.trim().length > 20 && (
            <div className="mt-3 pt-2 border-t border-white/5 flex flex-wrap items-center gap-1.5">
              {(() => {
                const cleanPlain = msg.content
                  .replace(/```[\s\S]*?```/g, '')
                  .replace(/[*_`#>]/g, '')
                  .replace(/\s+/g, ' ')
                  .trim()
                  .slice(0, 320);
                const brandName = resolveActiveBrandIdentity(appName).shortName;
                const waText = `${cleanPlain}${cleanPlain.length >= 320 ? '...' : ''}\n\n— ${brandName}`;
                const waHref = `https://api.whatsapp.com/send?text=${encodeURIComponent(waText)}`;
                return (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => onCopy(msg.id, waText)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141923] hover:bg-[#1a2230] border border-[#262d3d] text-[11px] font-medium text-emerald-300 whitespace-nowrap shrink-0 transition-colors"
                    title={t('chat.shareWhatsAppTitle')}
                  >
                    <Share2 className="w-3 h-3 shrink-0" />
                    <span>{t('chat.shareWhatsApp')}</span>
                  </a>
                );
              })()}
              {onSendQuickPrompt && (
                <button
                  type="button"
                  onClick={() =>
                    onSendQuickPrompt(
                      t('chat.mnemonicPrompt', { content: msg.content.slice(0, 700) })
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141923] hover:bg-[#1a2230] border border-[#262d3d] text-[11px] font-medium text-amber-300 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  title={t('chat.mnemonicTitle')}
                >
                  <Lightbulb className="w-3 h-3 shrink-0" />
                  <span>{t('chat.mnemonicBtn')}</span>
                </button>
              )}
              <button
                type="button"
                disabled={isDownloadingPdf}
                onClick={() => onExportPdf(msg.id, msg.content)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141923] hover:bg-[#1a2230] border border-[#262d3d] text-[11px] font-medium text-cyan-300 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                title={t('chat.downloadPdfTitle')}
              >
                <FileDown className="w-3 h-3 shrink-0" />
                <span>{t('chat.downloadPdfBtn')}</span>
              </button>
            </div>
          )}

          {/* AI Response Footer Actions — only once real text or image exists */}
          {(cleanedText || renderedImg) && (
          <div className="mt-3 pt-2 border-t border-slate-200 dark:border-[#222634] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
              <button
                type="button"
                onClick={() => onSpeak(msg.id, msg.content)}
                className={`min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg transition-all cursor-pointer ${
                  isSpeaking
                    ? 'text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/90 border border-teal-400 dark:border-teal-500/60 shadow-sm'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
                title={isSpeaking ? t('chat.stopSpeaking') : t('chat.listenTitle')}
                aria-label={isSpeaking ? t('chat.stopSpeaking') : t('chat.listenTitle')}
              >
                {isSpeaking ? (
                  <>
                    <div className="flex items-end gap-0.5 h-3 px-0.5">
                      <span className="w-0.5 bg-teal-500 rounded-full animate-[bounce_0.6s_infinite_100ms] h-2" />
                      <span className="w-0.5 bg-indigo-500 rounded-full animate-[bounce_0.6s_infinite_300ms] h-3" />
                      <span className="w-0.5 bg-teal-500 rounded-full animate-[bounce_0.6s_infinite_200ms] h-2.5" />
                    </div>
                    <span className="hidden sm:inline text-xs font-bold text-teal-700 dark:text-teal-300">{t('chat.listening')}</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
                    <span className="hidden sm:inline text-xs font-medium">{t('chat.listen')}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => onCopy(msg.id, msg.content)}
                className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                title={t('chat.copyMessageTitle')}
                aria-label={`${t('chat.copyMessageTitle')} ${msg.id.slice(-4)}`}
              >
                {isCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span className="hidden sm:inline text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">{t('formattedMsg.copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline text-[10px] font-medium">{t('chat.copy')}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => onExportPdf(msg.id, msg.content)}
                disabled={isDownloadingPdf}
                className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-slate-700 dark:text-slate-300 hover:text-cyan-700 dark:hover:text-cyan-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                title={t('chat.downloadPdfTitle')}
                aria-label={`${t('chat.downloadPdfTitle')} ${msg.id.slice(-4)}`}
              >
                <FileDown className={`w-3.5 h-3.5 shrink-0 ${isDownloadingPdf ? 'animate-bounce text-cyan-600 dark:text-cyan-400' : ''}`} />
                <span className="hidden sm:inline text-[10px] font-medium">{t('chat.pdfShort')}</span>
              </button>

              {canRetry && (onRetryMessage || retryDisabled) && (
                <button
                  type="button"
                  disabled={retryDisabled}
                  onClick={() => {
                    if (!retryDisabled && onRetryMessage) onRetryMessage(msg.id);
                  }}
                  className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-slate-700 dark:text-slate-300 hover:text-cyan-700 dark:hover:text-cyan-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-slate-700 dark:disabled:hover:text-slate-300 disabled:hover:bg-transparent"
                  title={t('chat.regenerateTitle')}
                  aria-label={t('chat.regenerateTitle')}
                >
                  <RotateCcw className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span className="hidden sm:inline text-[10px] font-medium">{t('chat.regenerateShort')}</span>
                </button>
              )}

              <div ref={reactionPickerRef} className="relative flex flex-wrap items-center gap-0.5 sm:ml-0.5 sm:pl-1.5 sm:border-l sm:border-slate-200 dark:sm:border-slate-800/80">
                {(() => {
                  const quickSet = QUICK_REACTION_EMOJIS.slice(0, 5);
                  const visibleEmojis =
                    reaction && !quickSet.includes(reaction) ? [...quickSet, reaction] : quickSet;
                  return visibleEmojis.map((em) => {
                    const isActive = reaction === em;
                    return (
                      <button
                        key={em}
                        type="button"
                        onClick={() =>
                          onToggleReaction(
                            msg.id,
                            em,
                            msg.content,
                            prevMsg?.role === 'user' ? prevMsg.content : '',
                            msg.friendlyName || msg.modelName
                          )
                        }
                        className={`min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-lg text-[14px] leading-none transition-transform active:scale-115 cursor-pointer ${
                          isActive
                            ? 'bg-cyan-500/20 ring-1 ring-cyan-500/60 dark:ring-cyan-400/50 scale-105'
                            : 'opacity-80 hover:opacity-100 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                        }`}
                        title={t('chat.reactTitle', { emoji: em })}
                        aria-label={t('chat.reactTitle', { emoji: em })}
                      >
                        {em}
                      </button>
                    );
                  });
                })()}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowReactionPicker((prev) => !prev);
                  }}
                  className={`min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    showReactionPicker
                      ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 ring-1 ring-cyan-500/40'
                      : 'text-slate-600 dark:text-slate-400 hover:text-cyan-700 dark:hover:text-cyan-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                  title={t('chat.fullEmojiPickerTitle')}
                  aria-label={t('chat.fullEmojiPickerTitle')}
                  aria-expanded={showReactionPicker}
                >
                  <Smile className="w-3.5 h-3.5" />
                </button>

                {showReactionPicker && (
                  <Suspense fallback={null}>
                    <EmojiPickerPopover
                      isOpen={showReactionPicker}
                      onClose={() => setShowReactionPicker(false)}
                      onSelectEmoji={(chosen) =>
                        onToggleReaction(
                          msg.id,
                          chosen,
                          msg.content,
                          prevMsg?.role === 'user' ? prevMsg.content : '',
                          msg.friendlyName || msg.modelName
                        )
                      }
                      mode="reaction"
                      activeEmoji={reaction}
                      align="right"
                    />
                  </Suspense>
                )}
              </div>
            </div>

            {msg.isStreaming ? (
              <div className="flex items-center gap-1.5 font-mono text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/70 px-2 py-0.5 rounded-full border border-emerald-300 dark:border-emerald-500/40 shrink-0 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400 animate-pulse" aria-hidden="true" />
                <span className="font-bold">Live</span>
              </div>
            ) : (
              <div className="flex flex-nowrap items-center gap-1.5 font-mono text-xs text-slate-600 dark:text-slate-400 max-w-full shrink-0 whitespace-nowrap">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${msg.isFallback ? 'bg-amber-500 dark:bg-amber-400' : 'bg-emerald-500 dark:bg-emerald-400'}`} aria-hidden="true" />
                <span className="truncate max-w-[140px] sm:max-w-[260px]">{msg.provider ? `${msg.provider} · ` : ''}{msg.friendlyName || msg.modelName || resolveActiveBrandIdentity(appName).fullName}</span>
                <span className="opacity-50 shrink-0" aria-hidden="true">·</span>
                <span className="tabular-nums whitespace-nowrap shrink-0">{msg.timestamp}</span>
              </div>
            )}
          </div>
          )}
        </div>
      )}

      {msg.isStreaming && (
        <span className="text-caption px-1 tabular-nums whitespace-nowrap">{msg.timestamp}</span>
      )}
    </div>
  );
}, areBubblePropsEqual);

ChatMessageBubbleItem.displayName = 'ChatMessageBubbleItem';

interface ChatViewProps {
  appName: string;
  themeAccent: ThemeAccent;
  colorMode?: 'dark' | 'light';
  onToggleColorMode?: () => void;
  messages: MobileChatMessage[];
  streamingMessage?: MobileChatMessage | null;
  onSendMessage: (
    text: string,
    attachment?: ChatAttachmentItem | ChatAttachmentItem[],
    options?: { councilMode?: boolean; crossVerify?: boolean; turnstileToken?: string }
  ) => void;
  onGenerateImage: (prompt: string, sourceImageDataUrl?: string, aspectRatio?: string) => void;
  isLoading: boolean;
  onBackToLanding: () => void;
  onOpenSettings: () => void;
  onOpenStudio: () => void;
  onOpenSidebar: () => void;
  autoSpeak: boolean;
  onToggleAutoSpeak: () => void;
  onCycleTheme?: () => void;
  onSetTheme?: (theme: ThemeAccent) => void;
  lastImageDebug?: ImageDebugInfo | null;
  onOpenAuthModal?: () => void;
  onStopStreaming?: () => void;
  primaryModel?: string;
  thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';
  onModelChange: (model: string) => void;
  onSelectEngineTier?: (tier: { primaryModel: string; thinkingLevel: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH' }) => void;
  personaMode?: PersonaMode;
  onChangePersona?: (persona: PersonaMode) => void;
  sessionId?: string;
  userId?: string;
  customGeminiKey?: string;
  preferredVoice?: string;
  preferredLanguage?: string;
  speechRate?: number;
  onVoiceChange?: (voice: string) => void;
  onOpenGeoWeather?: () => void;
  onRetryMessage?: (messageId: string) => void;
  onOpenDevLab?: () => void;
  onOpenInDevLab?: (artifact: InChatArtifact) => void;
  onPersistArtifactFix?: (
    messageId: string,
    artifact: InChatArtifact,
    fixedRawContent: string,
    previousRawContent: string
  ) => void;
  pendingDraft?: { text?: string; imageUrl?: string; nonce: number } | null;
  onConsumePendingDraft?: () => void;
  autoOpenMitraLive?: boolean;
  onConsumedAutoOpenLive?: () => void;
  sessionTitle?: string;
  isCrossVerifyEnabled?: boolean;
  onToggleCrossVerify?: () => void;
  providerStatusContext?: ModelSelectorStatusContext;
}

export const ChatView: React.FC<ChatViewProps> = ({
  appName,
  themeAccent,
  colorMode = 'dark',
  onToggleColorMode,
  messages,
  streamingMessage = null,
  onSendMessage,
  onGenerateImage,
  isLoading,
  onBackToLanding,
  onOpenSettings,
  onOpenStudio,
  onOpenSidebar,
  autoSpeak,
  onToggleAutoSpeak,
  onCycleTheme,
  onSetTheme,
  lastImageDebug,
  onOpenAuthModal,
  onStopStreaming,
  primaryModel,
  thinkingLevel = 'MEDIUM',
  onModelChange,
  onSelectEngineTier,
  personaMode = 'mitra',
  onChangePersona,
  sessionId,
  userId = 'anonymous',
  customGeminiKey,
  preferredVoice,
  preferredLanguage = 'auto',
  speechRate = 1.0,
  onVoiceChange,
  onOpenGeoWeather,
  onRetryMessage,
  onOpenDevLab,
  onOpenInDevLab,
  onPersistArtifactFix,
  pendingDraft,
  onConsumePendingDraft,
  autoOpenMitraLive = false,
  onConsumedAutoOpenLive,
  sessionTitle = 'OmniAgent Chat',
  isCrossVerifyEnabled: isCrossVerifyEnabledProp,
  onToggleCrossVerify,
  providerStatusContext,
}) => {
  const brand = resolveActiveBrandIdentity(appName);
  const { t, uiLanguage } = useI18n();
  const localizedBrand = getLocalizedBrandNames(brand, uiLanguage);
  const quickPromptsScrollRef = useRef<HTMLDivElement>(null);
  const [inputText, setInputText] = useState('');
  const [customTemplates, setCustomTemplates] = useState<PromptTemplate[]>(() => loadPromptTemplates());
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [localCrossVerifyEnabled, setLocalCrossVerifyEnabled] = useState(false);
  const isCrossVerifyEnabled = isCrossVerifyEnabledProp ?? localCrossVerifyEnabled;
  const rawEngineLabel = getConsumerEngineDisplayLabel(primaryModel, thinkingLevel);
  const activeEngineLabel = rawEngineLabel === 'Auto Smart' ? t('chat.engineAutoSmart') : rawEngineLabel;
  const headerConnStatus = getHeaderConnectionStatus(providerStatusContext);
  const headerConnLabel = headerConnStatus.isOnline ? t('chat.statusOnline') : t('chat.statusConfigPending');
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false);
  // Keep local setter reference unused-free when prop controls state
  void onToggleCrossVerify;
  void setLocalCrossVerifyEnabled;

  // Desi Audio Notes Modal State
  const [isAudioNotesOpen, setIsAudioNotesOpen] = useState<boolean>(false);
  const [audioNotesContent, setAudioNotesContent] = useState<string>('');
  const [audioNotesTitle, setAudioNotesTitle] = useState<string>('Desi Audio Notes');

  // Custom event listeners for Audio Notes and Quiz Me triggers
  useEffect(() => {
    const audioNotesHandler = (e: any) => {
      if (e.detail?.content) {
        setAudioNotesContent(e.detail.content);
        setAudioNotesTitle(e.detail.title || 'Desi Audio Notes');
        setIsAudioNotesOpen(true);
      }
    };
    const quizMeHandler = (e: any) => {
      if (e.detail?.content) {
        const prompt = t('chat.studyQuizPrompt', { content: e.detail.content.slice(0, 1000) });
        onSendMessage(prompt);
      }
    };
    window.addEventListener('tattva:open_audio_notes', audioNotesHandler);
    window.addEventListener('tattva:quiz_me_requested', quizMeHandler);
    return () => {
      window.removeEventListener('tattva:open_audio_notes', audioNotesHandler);
      window.removeEventListener('tattva:quiz_me_requested', quizMeHandler);
    };
  }, [onSendMessage, t]);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    const handleResize = () => {
      const rawOffset = window.innerHeight - vv.height - vv.offsetTop;
      // Ignore small mobile browser chrome/URL bar deltas (<110px) and avoid jitter
      // when interactive-widget=resizes-content already shrinks the layout viewport.
      const nextOffset = rawOffset > 110 ? Math.round(rawOffset) : 0;
      setKeyboardOffset((prev) => (prev === nextOffset ? prev : nextOffset));
      if (nextOffset > 0 && isUserNearBottomRef.current) {
        requestAnimationFrame(() => {
          const el = scrollContainerRef.current;
          if (el) el.scrollTop = el.scrollHeight;
        });
      }
    };

    vv.addEventListener('resize', handleResize);
    vv.addEventListener('scroll', handleResize);
    handleResize();

    return () => {
      vv.removeEventListener('resize', handleResize);
      vv.removeEventListener('scroll', handleResize);
    };
  }, []);
  const [attachedFiles, setAttachedFiles] = useState<ChatAttachmentItem[]>([]);
  const [isListening, setIsListening] = useState(false);
  const [voicePhase, setVoicePhase] = useState<'idle' | 'recording' | 'processing' | 'success' | 'error'>('idle');
  const [voiceStatusInfo, setVoiceStatusInfo] = useState<{
    provider: string;
    languageCode?: string | null;
    lowConfidence?: boolean;
    fallbackUsed?: boolean;
    confidence?: number | null;
  } | null>(null);
  const [detectedVoiceLang, setDetectedVoiceLang] = useState<string>(() => {
    try {
      const saved = normalizeSttLanguageCode(localStorage.getItem('tattva_stt_mode'));
      return saved === 'auto' ? 'auto' : saved;
    } catch {
      return 'auto';
    }
  });
  const [sttMode, setSttMode] = useState<string>(() => {
    try {
      return normalizeSttLanguageCode(localStorage.getItem('tattva_stt_mode'));
    } catch {
      return 'auto';
    }
  });
  const [isNormalizingVoice, setIsNormalizingVoice] = useState(false);
  const [handsFreeMode, setHandsFreeMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tattva_hands_free_voice') === 'true';
    } catch {
      return false;
    }
  });
  const [interimVoiceText, setInterimVoiceText] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const audioRecorderRef = useRef<AudioRecorderHandle | null>(null);
  const sttAbortRef = useRef<AbortController | null>(null);
  const voiceSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [currentlySpeakingId, setCurrentlySpeakingId] = useState<string | null>(null);
  const [isImageMode, setIsImageMode] = useState(false);
  const [imageAspectRatio, setImageAspectRatio] = useState<'1:1' | '16:9' | '9:16' | '4:3' | '3:4'>('1:1');
  const [imageStylePreset, setImageStylePreset] = useState<string>('default');
  const [lightboxImage, setLightboxImage] = useState<{ url: string; modelName?: string } | null>(null);
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const pendingUploadFilesRef = useRef<Map<string, File>>(new Map());
  const abortedUploadIdsRef = useRef<Set<string>>(new Set());
  const dragCounterRef = useRef<number>(0);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Auto-restore unsent chat draft on session load (IndexedDB first, sessionStorage fallback)
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    (async () => {
      const idbDraft = await loadComposerDraft(sessionId);
      if (cancelled) return;
      if (idbDraft) {
        setInputText((prev) => (prev ? prev : idbDraft));
        return;
      }
      try {
        const savedDraft = sessionStorage.getItem(`tattva_draft_${sessionId}`);
        if (savedDraft) {
          setInputText((prev) => (prev ? prev : savedDraft));
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Debounced auto-save unsent chat draft to IndexedDB + sessionStorage
  useEffect(() => {
    if (!sessionId) return;
    const timer = setTimeout(() => {
      if (inputText.trim()) {
        void saveComposerDraft(sessionId, inputText);
      } else {
        void clearComposerDraft(sessionId);
      }
      try {
        if (inputText.trim()) {
          sessionStorage.setItem(`tattva_draft_${sessionId}`, inputText);
        } else {
          sessionStorage.removeItem(`tattva_draft_${sessionId}`);
        }
      } catch {
        // ignore
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [inputText, sessionId]);

  // Keep editable prompt templates in sync when changed in Quick Switcher
  useEffect(() => {
    const sync = () => setCustomTemplates(loadPromptTemplates());
    window.addEventListener('omniagent:templates_updated', sync);
    return () => window.removeEventListener('omniagent:templates_updated', sync);
  }, []);

  // Release any active audio recorder or pending transcription request on unmount
  useEffect(() => {
    return () => {
      if (voiceSuccessTimerRef.current) clearTimeout(voiceSuccessTimerRef.current);
      if (sttAbortRef.current) {
        try {
          sttAbortRef.current.abort();
        } catch {
          // ignore
        }
      }
      if (audioRecorderRef.current) {
        try {
          audioRecorderRef.current.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, []);




  // Assistant Response Emoji Reactions State (persisted per session + silent background RAG sync)
  const reactionStorageKey = `tattva_reactions_${sessionId || 'default'}`;
  const [reactionsMap, setReactionsMap] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(`tattva_reactions_${sessionId || 'default'}`);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [showMemoryInsight, setShowMemoryInsight] = useState(false);

  // Reload saved reactions when switching sessions
  useEffect(() => {
    try {
      const raw = localStorage.getItem(reactionStorageKey);
      const parsed = raw ? JSON.parse(raw) : null;
      setReactionsMap(parsed && typeof parsed === 'object' ? parsed : {});
    } catch {
      setReactionsMap({});
    }
  }, [reactionStorageKey]);

  // Android Bridge & Phone Notification Device Controller State
  const [activeIntents, setActiveIntents] = useState<AndroidIntent[]>([]);
  const [showBridgePanel, setShowBridgePanel] = useState(false);
  const [showPhoneDrawer, setShowPhoneDrawer] = useState(false);
  const [isMitraLiveOpen, setIsMitraLiveOpen] = useState(false);
  const [quizFeedback, setQuizFeedback] = useState<QuizFeedbackEventDetail | null>(null);
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [isComposerEmojiOpen, setIsComposerEmojiOpen] = useState(false);
  const [showVoicePicker, setShowVoicePicker] = useState(false);
  const [voiceFilter, setVoiceFilter] = useState<'all' | 'female' | 'male'>('all');
  const [voiceProviderFilter, setVoiceProviderFilter] = useState<'all' | 'gemini' | 'sarvam'>('all');
  const [activeVoice, setActiveVoice] = useState<string>(() =>
    normalizeSelectableTtsVoice(preferredVoice || getPreferredTtsVoice())
  );
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);
  const isGuestUser = !userId || userId === 'anonymous' || userId.startsWith('guest-');
  const requiresGuestTurnstile = Boolean(getConfiguredTurnstileSiteKey()) && isGuestUser;

  useEffect(() => {
    if (preferredVoice) {
      setActiveVoice(normalizeSelectableTtsVoice(preferredVoice));
    }
  }, [preferredVoice]);

  useEffect(() => {
    const syncVoice = (e: Event) => {
      const detail = (e as CustomEvent<{ voice?: string }>).detail;
      setActiveVoice(normalizeSelectableTtsVoice(detail?.voice || getPreferredTtsVoice()));
    };
    window.addEventListener(VOICE_CHANGED_EVENT, syncVoice);
    return () => {
      window.removeEventListener(VOICE_CHANGED_EVENT, syncVoice);
      stopSpeech();
    };
  }, []);

  const handleSelectChatVoice = (voiceId: string) => {
    const normalized = setPreferredVoice(voiceId);
    setActiveVoice(normalized);
    onVoiceChange?.(normalized);
  };

  const reactionsMapRef = useRef(reactionsMap);
  useEffect(() => {
    reactionsMapRef.current = reactionsMap;
  }, [reactionsMap]);

  const toggleReaction = useCallback(
    (
      msgId: string,
      emojiChoice: string,
      aiContent?: string,
      prevUserPrompt?: string,
      modelName?: string
    ) => {
      const currentMap = reactionsMapRef.current;
      const isUnset = currentMap[msgId] === emojiChoice;
      const nextEmoji = isUnset ? '' : emojiChoice;

      setReactionsMap((prev) => {
        const updated = { ...prev, [msgId]: nextEmoji };
        if (!nextEmoji) {
          delete updated[msgId];
        }
        try {
          safeStorageSet(reactionStorageKey, updated);
        } catch {}
        return updated;
      });

      // Silent background RAG adaptive learning (requires authenticated Firebase user)
      if (userId && userId !== 'anonymous' && !userId.startsWith('guest-')) {
        void (async () => {
          try {
            const authHeaders = await getFirebaseAuthHeaders();
            if (!authHeaders['Authorization']) return;
            await fetch(apiUrl('/api/memory/reaction'), {
              method: 'POST',
              keepalive: true,
              headers: {
                'Content-Type': 'application/json',
                ...authHeaders,
              },
              body: JSON.stringify({
                sessionId: sessionId || 'session-default',
                messageId: msgId,
                emoji: emojiChoice,
                action: isUnset ? 'remove' : 'set',
                aiResponseExcerpt: (aiContent || '').slice(0, 900),
                userPromptExcerpt: (prevUserPrompt || '').slice(0, 500),
                modelName: modelName || undefined,
              }),
            });
          } catch {
            // ignore silent background sync errors
          }
        })();
      }
    },
    [reactionStorageKey, sessionId, userId]
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isUserNearBottomRef = useRef(true);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const composerEmojiRef = useRef<HTMLDivElement>(null);
  const recognitionControllerRef = useRef<RecognitionController | null>(null);
  const lastSpokenMessageIdRef = useRef<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceErrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pdfErrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!isPlusMenuOpen && !isComposerEmojiOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (isPlusMenuOpen && plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setIsPlusMenuOpen(false);
      }
      if (isComposerEmojiOpen && composerEmojiRef.current && !composerEmojiRef.current.contains(e.target as Node)) {
        setIsComposerEmojiOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isPlusMenuOpen, isComposerEmojiOpen]);

  const handleInsertComposerEmoji = useCallback((emoji: string) => {
    const el = textareaRef.current;
    if (el && typeof el.selectionStart === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd ?? start;
      setInputText((prev) => {
        const next = prev.slice(0, start) + emoji + prev.slice(end);
        requestAnimationFrame(() => {
          if (textareaRef.current) {
            const caret = start + emoji.length;
            textareaRef.current.focus();
            textareaRef.current.setSelectionRange(caret, caret);
            textareaRef.current.style.height = 'auto';
            textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 160) + 'px';
          }
        });
        return next;
      });
    } else {
      setInputText((prev) => `${prev}${emoji}`);
    }
  }, []);

  // Live state refs so asynchronous Web Speech recognition & memoized callbacks NEVER capture stale values
  const handsFreeModeRef = useRef(handsFreeMode);
  const attachedFilesRef = useRef(attachedFiles);
  const isImageModeRef = useRef(isImageMode);
  const imageAspectRatioRef = useRef(imageAspectRatio);
  const inputTextRef = useRef(inputText);
  const onSendMessageRef = useRef(onSendMessage);
  const onGenerateImageRef = useRef(onGenerateImage);
  const currentlySpeakingIdRef = useRef(currentlySpeakingId);
  const activeVoiceRef = useRef(activeVoice);
  const preferredLanguageRef = useRef(preferredLanguage);
  const speechRateRef = useRef(speechRate);
  const customGeminiKeyRef = useRef(customGeminiKey);
  const appNameRef = useRef(appName);
  const sttModeRef = useRef(sttMode);

  handsFreeModeRef.current = handsFreeMode;
  attachedFilesRef.current = attachedFiles;
  isImageModeRef.current = isImageMode;
  imageAspectRatioRef.current = imageAspectRatio;
  inputTextRef.current = inputText;
  onSendMessageRef.current = onSendMessage;
  onGenerateImageRef.current = onGenerateImage;
  currentlySpeakingIdRef.current = currentlySpeakingId;
  activeVoiceRef.current = activeVoice;
  preferredLanguageRef.current = preferredLanguage;
  speechRateRef.current = speechRate;
  customGeminiKeyRef.current = customGeminiKey;
  appNameRef.current = appName;
  sttModeRef.current = sttMode;

  useEffect(() => {
    if (!pendingDraft) return;
    if (pendingDraft.imageUrl) {
      setAttachedFiles([
        {
          data: pendingDraft.imageUrl,
          mimeType: 'image/png',
          name: 'library-image.png',
          previewUrl: pendingDraft.imageUrl,
        },
      ]);
      setIsImageMode(true);
    }
    if (pendingDraft.text) {
      setInputText(pendingDraft.text);
    }
    onConsumePendingDraft?.();
  }, [pendingDraft, onConsumePendingDraft]);

  const accentStyles = useMemo(() => ({
    violet: {
      text: 'text-indigo-600 dark:text-indigo-400',
      userBubble: 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white',
      aiBorder: 'border-indigo-500/35',
      sendBtn: 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white shadow-indigo-600/25',
      micActive: 'bg-gradient-to-r from-rose-600 to-indigo-600 text-white shadow-rose-500/35',
      tag: 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border-indigo-300 dark:border-indigo-500/30',
      pill: 'bg-indigo-600',
      typingDot: 'bg-teal-500',
    },
    amber: {
      text: 'text-teal-600 dark:text-teal-400',
      userBubble: 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white',
      aiBorder: 'border-teal-500/35',
      sendBtn: 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white shadow-teal-600/25',
      micActive: 'bg-gradient-to-r from-rose-600 to-indigo-600 text-white shadow-rose-500/35',
      tag: 'text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 border-teal-300 dark:border-teal-500/30',
      pill: 'bg-teal-600',
      typingDot: 'bg-teal-500',
    },
    cyan: {
      text: 'text-teal-600 dark:text-teal-400',
      userBubble: 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white',
      aiBorder: 'border-teal-500/35',
      sendBtn: 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white shadow-teal-600/25',
      micActive: 'bg-gradient-to-r from-rose-600 to-teal-600 text-white shadow-rose-500/35',
      tag: 'text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 border-teal-300 dark:border-teal-500/30',
      pill: 'bg-teal-600',
      typingDot: 'bg-teal-500',
    },
    emerald: {
      text: 'text-emerald-600 dark:text-emerald-400',
      userBubble: 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white',
      aiBorder: 'border-emerald-500/35',
      sendBtn: 'bg-gradient-to-r from-indigo-600 to-teal-600 text-white shadow-emerald-600/25',
      micActive: 'bg-gradient-to-r from-rose-600 to-emerald-600 text-white shadow-rose-500/35',
      tag: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-500/30',
      pill: 'bg-emerald-600',
      typingDot: 'bg-emerald-500',
    },
  }[themeAccent]), [themeAccent]);

  // Smooth 60fps grapheme-safe streaming reveal buffer refs
  const targetTextRef = useRef<string>('');
  const displayedTextRef = useRef<string>('');
  const pendingStreamBufferRef = useRef<string>('');
  const streamRafIdRef = useRef<number | null>(null);
  const scrollRafIdRef = useRef<number | null>(null);
  const activeStreamIdRef = useRef<string | null>(null);
  const revealLastFrameAtRef = useRef<number>(0);
  const catchupDeadlineRef = useRef<number>(0);
  const userAbortedRevealRef = useRef<boolean>(false);
  const wasLoadingRef = useRef<boolean>(false);
  const prevLastMsgIdRef = useRef<string | null>(null);
  const prevMessagesLengthRef = useRef<number>(messages.length);
  const lastRevealCommitAtRef = useRef<number>(0);
  const [revealState, setRevealState] = useState<{ id: string | null; content: string; isDraining: boolean }>({
    id: null,
    content: '',
    isDraining: false,
  });

  const cancelStreamAnimations = useCallback(() => {
    if (streamRafIdRef.current !== null) {
      cancelAnimationFrame(streamRafIdRef.current);
      streamRafIdRef.current = null;
    }
    if (scrollRafIdRef.current !== null) {
      cancelAnimationFrame(scrollRafIdRef.current);
      scrollRafIdRef.current = null;
    }
  }, []);

  const scheduleStreamAutoScroll = useCallback(() => {
    if (scrollRafIdRef.current !== null) return;
    scrollRafIdRef.current = requestAnimationFrame(() => {
      scrollRafIdRef.current = null;
      const el = scrollContainerRef.current;
      if (!el || !isUserNearBottomRef.current) return;
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceFromBottom < 140) {
        el.scrollTop = el.scrollHeight;
      }
    });
  }, []);

  const handleViewportScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 120;
    isUserNearBottomRef.current = nearBottom;
    setShowScrollBottomBtn((prev) => (prev === !nearBottom ? prev : !nearBottom));
  }, []);

  const scrollToBottom = useCallback((smooth: boolean = true) => {
    const el = scrollContainerRef.current;
    isUserNearBottomRef.current = true;
    setShowScrollBottomBtn(false);
    if (smooth) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    } else if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  // Flush reveal immediately if user switches away / hides the tab
  useEffect(() => {
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && activeStreamIdRef.current) {
        if (streamRafIdRef.current !== null) {
          cancelAnimationFrame(streamRafIdRef.current);
          streamRafIdRef.current = null;
        }
        const target = targetTextRef.current;
        displayedTextRef.current = target;
        pendingStreamBufferRef.current = '';
        catchupDeadlineRef.current = 0;
        setRevealState({ id: activeStreamIdRef.current, content: target, isDraining: false });
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
      return () => document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    return undefined;
  }, []);

  // Adaptive 60fps grapheme-safe requestAnimationFrame token reveal loop
  // Covers active streaming, burst/single-chunk non-streaming responses, and smooth end-of-stream drain.
  // Flushes immediately ONLY on user Abort/Stop, error/divergence replacement, or hidden tab.
  useEffect(() => {
    const lastCommitted = messages.length > 0 ? messages.at(messages.length - 1) : undefined;
    const isHiddenTab = typeof document !== 'undefined' && document.visibilityState === 'hidden';

    // Pick the active message driving reveal:
    // 1. Live streamingMessage while active.
    // 2. Finalized matching message draining its final tail smoothly over ~160ms.
    // 3. Brand-new single-chunk non-streaming assistant message arriving when a turn completes.
    let activeId: string | null = null;
    let incomingText = '';
    let isLiveStream = false;
    let isFinalDrain = false;
    let isErrorMsg = false;

    if (streamingMessage) {
      activeId = streamingMessage.id;
      incomingText = streamingMessage.content || '';
      isLiveStream = Boolean(streamingMessage.isStreaming);
      isFinalDrain = !isLiveStream;
      userAbortedRevealRef.current = false;
    } else if (
      lastCommitted &&
      lastCommitted.role === 'model' &&
      !lastCommitted.id.startsWith('welcome-') &&
      lastCommitted.content
    ) {
      const matchesActiveStream =
        activeStreamIdRef.current === lastCommitted.id &&
        (wasLoadingRef.current || catchupDeadlineRef.current > 0 || streamRafIdRef.current !== null);
      const justArrivedNonStreaming =
        wasLoadingRef.current &&
        prevLastMsgIdRef.current !== lastCommitted.id &&
        !lastCommitted.isStreaming;

      if (matchesActiveStream && displayedTextRef.current.length < lastCommitted.content.length) {
        activeId = lastCommitted.id;
        incomingText = lastCommitted.content;
        isFinalDrain = true;
      } else if (justArrivedNonStreaming) {
        activeId = lastCommitted.id;
        incomingText = lastCommitted.content;
        isFinalDrain = true;
        activeStreamIdRef.current = lastCommitted.id;
        displayedTextRef.current = '';
        userAbortedRevealRef.current = false;
      }
      isErrorMsg = Boolean(lastCommitted.content.startsWith('⚠️') && incomingText.length < 280);
    }

    wasLoadingRef.current = isLoading;
    prevLastMsgIdRef.current = lastCommitted?.id ?? null;

    if (!activeId) {
      // Only reset refs once nothing is streaming or draining
      if (streamRafIdRef.current !== null) {
        cancelAnimationFrame(streamRafIdRef.current);
        streamRafIdRef.current = null;
      }
      if (!lastCommitted || activeStreamIdRef.current !== lastCommitted.id) {
        activeStreamIdRef.current = null;
        targetTextRef.current = '';
        displayedTextRef.current = '';
        pendingStreamBufferRef.current = '';
        catchupDeadlineRef.current = 0;
        lastRevealCommitAtRef.current = 0;
        setRevealState((prev) =>
          prev.id === null && prev.content === '' && !prev.isDraining
            ? prev
            : { id: null, content: '', isDraining: false }
        );
      }
      return;
    }

    const isNewStream = activeStreamIdRef.current !== activeId;
    if (isNewStream) {
      if (streamRafIdRef.current !== null) {
        cancelAnimationFrame(streamRafIdRef.current);
        streamRafIdRef.current = null;
      }
      activeStreamIdRef.current = activeId;
      displayedTextRef.current = '';
      targetTextRef.current = incomingText;
      pendingStreamBufferRef.current = incomingText;
      catchupDeadlineRef.current = 0;
      revealLastFrameAtRef.current = 0;
      lastRevealCommitAtRef.current = 0;

      if (incomingText.length === 0) {
        setRevealState({ id: activeId, content: '', isDraining: false });
        return;
      }
    } else {
      targetTextRef.current = incomingText;
    }

    const contentShrunkOrDiverged =
      incomingText.length < displayedTextRef.current.length ||
      !incomingText.startsWith(displayedTextRef.current);

    if (
      shouldFlushRevealImmediately({
        aborted: userAbortedRevealRef.current,
        isHiddenTab,
        contentShrunkOrDiverged,
        isErrorReplacement: isErrorMsg && !isLiveStream,
      })
    ) {
      if (streamRafIdRef.current !== null) {
        cancelAnimationFrame(streamRafIdRef.current);
        streamRafIdRef.current = null;
      }
      displayedTextRef.current = incomingText;
      pendingStreamBufferRef.current = '';
      catchupDeadlineRef.current = 0;
      lastRevealCommitAtRef.current = performance.now();
      setRevealState({ id: activeId, content: incomingText, isDraining: false });
      scheduleStreamAutoScroll();
      return;
    }

    pendingStreamBufferRef.current = incomingText.slice(displayedTextRef.current.length);
    if (pendingStreamBufferRef.current.length === 0) {
      setRevealState((prev) =>
        prev.id === activeId && prev.content === incomingText && !prev.isDraining
          ? prev
          : { id: activeId, content: incomingText, isDraining: false }
      );
      return;
    }

    // Set a crisp 160–200ms drain deadline when finishing or handling a single-chunk burst
    if (isFinalDrain && catchupDeadlineRef.current === 0) {
      const now = performance.now();
      const windowMs = incomingText.length - displayedTextRef.current.length > 600 ? 220 : 165;
      catchupDeadlineRef.current = now + windowMs;
    }

    if (streamRafIdRef.current !== null) {
      return;
    }

    revealLastFrameAtRef.current = performance.now();

    const tick = (frameNow: number) => {
      const target = targetTextRef.current;
      const currentId = activeStreamIdRef.current;
      const currentLen = displayedTextRef.current.length;
      const backlog = target.length - currentLen;

      if (!currentId || backlog <= 0) {
        pendingStreamBufferRef.current = '';
        catchupDeadlineRef.current = 0;
        streamRafIdRef.current = null;
        if (currentId) {
          lastRevealCommitAtRef.current = frameNow;
          setRevealState({ id: currentId, content: target, isDraining: false });
        }
        return;
      }

      const elapsedFrameMs = Math.max(
        8,
        Math.min(50, frameNow - (revealLastFrameAtRef.current || frameNow))
      );
      revealLastFrameAtRef.current = frameNow;

      const deadline = catchupDeadlineRef.current;
      const draining = deadline > 0;
      const catchupRemainingMs = draining ? Math.max(elapsedFrameMs, deadline - frameNow) : undefined;

      const nextLen =
        draining && deadline <= frameNow
          ? target.length
          : computeNextRevealIndex(target, currentLen, {
              elapsedFrameMs,
              catchupRemainingMs,
              isFinalDrain: draining,
            });

      const nextDisplayed = target.slice(0, nextLen);
      displayedTextRef.current = nextDisplayed;
      pendingStreamBufferRef.current = target.slice(nextLen);
      const stillPending = nextLen < target.length;

      // Throttle React state commits to at most once every 40ms during active streaming/drain,
      // but commit immediately on final frame when !stillPending (or on abort / hidden tab).
      const shouldCommit = !stillPending || (frameNow - lastRevealCommitAtRef.current >= 40);
      if (shouldCommit) {
        lastRevealCommitAtRef.current = frameNow;
        setRevealState({
          id: currentId,
          content: nextDisplayed,
          isDraining: stillPending,
        });
        scheduleStreamAutoScroll();
      }

      if (stillPending) {
        streamRafIdRef.current = requestAnimationFrame(tick);
      } else {
        catchupDeadlineRef.current = 0;
        streamRafIdRef.current = null;
      }
    };

    streamRafIdRef.current = requestAnimationFrame(tick);
  }, [streamingMessage, messages, isLoading, scheduleStreamAutoScroll]);

  const smoothedStreamingMessage = useMemo<MobileChatMessage | null>(() => {
    if (!streamingMessage) return null;
    if (revealState.id !== streamingMessage.id) {
      return streamingMessage.isStreaming
        ? { ...streamingMessage, content: '' }
        : streamingMessage;
    }
    return {
      ...streamingMessage,
      content: revealState.content,
      isStreaming: Boolean(streamingMessage.isStreaming || revealState.isDraining),
    };
  }, [streamingMessage, revealState]);

  // Unified ordered message list so streaming -> committed transitions reconcile
  // the exact same ChatMessageBubbleItem instance (zero unmount/remount blink).
  const displayMessages = useMemo<MobileChatMessage[]>(() => {
    const out: MobileChatMessage[] = messages.map((msg) => {
      if (
        !streamingMessage &&
        revealState.id === msg.id &&
        revealState.isDraining &&
        revealState.content.length <= msg.content.length
      ) {
        return {
          ...msg,
          content: revealState.content,
          isStreaming: true,
        };
      }
      return msg;
    });

    if (smoothedStreamingMessage) {
      const existingIdx = out.findIndex((m) => m.id === smoothedStreamingMessage.id);
      if (existingIdx >= 0) {
        out.splice(existingIdx, 1, smoothedStreamingMessage);
      } else {
        out.push(smoothedStreamingMessage);
      }
    }

    return out;
  }, [messages, streamingMessage, smoothedStreamingMessage, revealState]);

  const handleStopStreamingWithFlush = useCallback(() => {
    userAbortedRevealRef.current = true;
    cancelStreamAnimations();
    const target = targetTextRef.current;
    displayedTextRef.current = target;
    pendingStreamBufferRef.current = '';
    catchupDeadlineRef.current = 0;
    setRevealState((prev) => ({ id: activeStreamIdRef.current ?? prev.id, content: target, isDraining: false }));
    onStopStreaming?.();
  }, [cancelStreamAnimations, onStopStreaming]);

  // Smart auto-scroll: smooth ONLY for discrete new user prompt sends;
  // direct RAF-coalesced scroll during/after streaming so there is zero bounce/jitter.
  useEffect(() => {
    const prevLen = prevMessagesLengthRef.current;
    prevMessagesLengthRef.current = messages.length;
    if (!isUserNearBottomRef.current) return;

    const lastMsg = messages.length > 0 ? messages.at(messages.length - 1) : undefined;
    const isDiscreteUserSend = messages.length > prevLen && lastMsg?.role === 'user';

    if (isDiscreteUserSend) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    } else if (messages.length > prevLen || isLoading) {
      scheduleStreamAutoScroll();
    }
  }, [messages, isLoading, scheduleStreamAutoScroll]);

  // Clean up voice synthesis, recognition, rAF loops, and timers on unmount
  useEffect(() => {
    const copyTimer = copyTimerRef;
    const voiceErrTimer = voiceErrTimerRef;
    const pdfErrTimer = pdfErrTimerRef;
    const recognitionCtrl = recognitionControllerRef;
    return () => {
      cancelStreamAnimations();
      stopSpeech();
      if (recognitionCtrl.current) {
        recognitionCtrl.current.stop();
      }
      if (copyTimer.current) clearTimeout(copyTimer.current);
      if (voiceErrTimer.current) clearTimeout(voiceErrTimer.current);
      if (pdfErrTimer.current) clearTimeout(pdfErrTimer.current);
    };
  }, [cancelStreamAnimations]);

  // Listen for navigation & tool triggers from SidebarDrawer & FloatingMitraWidget
  useEffect(() => {
    const handleOpenPhone = () => setShowPhoneDrawer(true);
    const handleOpenBridge = () => setShowBridgePanel(true);
    const handleOpenMemory = () => setShowMemoryInsight(true);
    const handleOpenMitraLive = () => setIsMitraLiveOpen(true);
    const handleQuizFeedback = (e: Event) => {
      const customEvt = e as CustomEvent<QuizFeedbackEventDetail>;
      const detail = customEvt?.detail;
      if (!detail) return;
      if (detail.type === 'reset') {
        setQuizFeedback((prev) => (prev && prev.quizId === detail.quizId ? null : prev));
        return;
      }
      setQuizFeedback(detail);
    };

    window.addEventListener('tattva:open_phone_controls', handleOpenPhone);
    window.addEventListener('tattva:open_bridge_panel', handleOpenBridge);
    window.addEventListener('tattva:open_memory_insight', handleOpenMemory);
    window.addEventListener('tattva:open_mitra_live', handleOpenMitraLive);
    window.addEventListener(TATTVA_QUIZ_FEEDBACK_EVENT, handleQuizFeedback);

    return () => {
      window.removeEventListener('tattva:open_phone_controls', handleOpenPhone);
      window.removeEventListener('tattva:open_bridge_panel', handleOpenBridge);
      window.removeEventListener('tattva:open_memory_insight', handleOpenMemory);
      window.removeEventListener('tattva:open_mitra_live', handleOpenMitraLive);
      window.removeEventListener(TATTVA_QUIZ_FEEDBACK_EVENT, handleQuizFeedback);
    };
  }, []);

  useEffect(() => {
    if (autoOpenMitraLive) {
      setIsMitraLiveOpen(true);
      onConsumedAutoOpenLive?.();
    }
  }, [autoOpenMitraLive, onConsumedAutoOpenLive]);

  // Voice speech synthesis helper (stable callback so memoized messages never re-render)
  const handleSpeak = useCallback((id: string, text: string) => {
    if (currentlySpeakingIdRef.current === id) {
      stopSpeech();
      setCurrentlySpeakingId(null);
      return;
    }

    stopSpeech();
    setCurrentlySpeakingId(id);

    const lang = preferredLanguageRef.current;
    speakTextSequence(text, {
      lang: lang && lang !== 'auto' ? lang : 'hi-IN',
      rate: speechRateRef.current,
      voice: activeVoiceRef.current,
      customGeminiKey: customGeminiKeyRef.current,
      onStart: () => setCurrentlySpeakingId(id),
      onEnd: () => setCurrentlySpeakingId(null),
      onError: () => setCurrentlySpeakingId(null),
    });
  }, []);

  // Auto-speak new AI response if autoSpeak is enabled
  useEffect(() => {
    if (!autoSpeak || messages.length === 0 || isLoading) return;
    const lastMsg = messages[messages.length - 1];
    if (
      (lastMsg.role === 'model' || (lastMsg.role as string) === 'agent') &&
      !lastMsg.isStreaming &&
      lastMsg.id !== lastSpokenMessageIdRef.current
    ) {
      lastSpokenMessageIdRef.current = lastMsg.id;
      handleSpeak(lastMsg.id, lastMsg.content);
    }
  }, [messages, autoSpeak, isLoading, handleSpeak]);

  const toggleHandsFreeMode = () => {
    setHandsFreeMode((prev) => {
      const next = !prev;
      safeStorageSet('tattva_hands_free_voice', String(next));
      return next;
    });
  };

  const handleChangeSttMode = (nextRawMode: string) => {
    const nextMode = normalizeSttLanguageCode(nextRawMode);
    setSttMode(nextMode);
    sttModeRef.current = nextMode;
    safeStorageSet('tattva_stt_mode', nextMode);
    setDetectedVoiceLang(nextMode);
    if (isListening && recognitionControllerRef.current) {
      recognitionControllerRef.current.setLanguage(nextMode);
    }
  };

  const applyRecognizedTranscript = useCallback((rawSpoken: string) => {
    const spokenText = rawSpoken.trim();
    if (!spokenText) return;

    if (handsFreeModeRef.current) {
      const existingTyped = (inputTextRef.current || '').trim();
      const combinedPrompt = existingTyped ? `${existingTyped} ${spokenText}`.trim() : spokenText;
      const currentAttachments = attachedFilesRef.current;

      setInputText('');
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }

      if (isImageModeRef.current) {
        const editSourceUrl =
          currentAttachments.find((att) => att.mimeType.startsWith('image/'))?.data || undefined;
        setAttachedFiles([]);
        onGenerateImageRef.current(combinedPrompt, editSourceUrl, imageAspectRatioRef.current);
      } else {
        const readyPayloadAttachments = currentAttachments.filter(
          (att) => att.status !== 'uploading' && att.status !== 'error' && (Boolean(att.fileUri) || Boolean(att.data))
        );
        const payloadAttachments =
          readyPayloadAttachments.length > 0
            ? readyPayloadAttachments.map(({ data, fileUri, mimeType, name, size, previewUrl }) => ({
                data: data || '',
                ...(fileUri ? { fileUri } : {}),
                mimeType,
                name,
                ...(size ? { size } : {}),
                ...(previewUrl ? { previewUrl } : {}),
              }))
            : undefined;
        setAttachedFiles((prev) => prev.filter((att) => att.status === 'uploading' || att.status === 'error'));
        onSendMessageRef.current(combinedPrompt, payloadAttachments);
      }
    } else {
      // Preserve original spoken text in composer so user can inspect & edit before sending
      setInputText((prev) => (prev ? `${prev} ${spokenText}` : spokenText));
    }
  }, []);

  const handleSendQuickPrompt = useCallback(
    (qPrompt: string) => {
      onSendMessageRef.current(qPrompt, undefined, { crossVerify: isCrossVerifyEnabled });
    },
    [isCrossVerifyEnabled]
  );

  const showVoiceSuccessBadge = (info: {
    provider: string;
    languageCode?: string | null;
    lowConfidence?: boolean;
    fallbackUsed?: boolean;
    confidence?: number | null;
  }) => {
    setVoiceStatusInfo(info);
    setVoicePhase('success');
    if (voiceSuccessTimerRef.current) clearTimeout(voiceSuccessTimerRef.current);
    voiceSuccessTimerRef.current = setTimeout(() => {
      setVoicePhase((prev) => (prev === 'success' ? 'idle' : prev));
    }, info.lowConfidence ? 8000 : 5000);
  };

  const startBrowserWebSpeechFallback = () => {
    const activeMode = sttModeRef.current;
    const controller = startSpeechRecognition({
      lang: activeMode,
      autoDetect: activeMode === 'auto',
      onStart: () => {
        setIsListening(true);
        setVoicePhase('recording');
        setInterimVoiceText('');
      },
      onLanguageChange: (lang) => {
        setDetectedVoiceLang(lang);
      },
      onResult: (transcript, isFinal, detectedLang, confidence) => {
        if (detectedLang && sttModeRef.current === 'auto') {
          setDetectedVoiceLang(detectedLang);
        }
        if (isFinal) {
          const rawSpoken = transcript.trim();
          setInterimVoiceText('');
          if (rawSpoken) {
            applyRecognizedTranscript(rawSpoken);
            const lowConfidence = typeof confidence === 'number' && confidence > 0 && confidence < 0.72;
            showVoiceSuccessBadge({
              provider: 'Browser Speech (Fallback)',
              languageCode: detectedLang || (activeMode === 'auto' ? null : activeMode),
              lowConfidence,
              fallbackUsed: true,
              confidence: confidence ?? null,
            });
          } else {
            setVoicePhase('error');
            setVoiceError(t('chat.voiceNoClearSpeech'));
          }
        } else {
          setInterimVoiceText(transcript);
        }
      },
      onError: (err) => {
        console.warn('Voice input error:', err);
        setIsListening(false);
        setInterimVoiceText('');
        if (err !== 'no-speech' && err !== 'aborted') {
          setVoicePhase('error');
          setVoiceError(t('chat.micStatusError', { error: err || t('chat.speechInputFailed') }));
          setTimeout(() => setVoiceError(null), 4500);
        } else {
          setVoicePhase('idle');
        }
      },
      onEnd: () => {
        setIsListening(false);
        setInterimVoiceText('');
      },
    });

    if (controller) {
      recognitionControllerRef.current = controller;
    } else {
      setIsListening(false);
      setVoicePhase('error');
      setVoiceError(t('chat.micUnsupported'));
      setTimeout(() => setVoiceError(null), 5000);
    }
  };

  // Stop active MediaRecorder capture and transcribe via backend Google Cloud STT V2 (Chirp 3) cascade
  const finishRecordedVoiceAndTranscribe = async () => {
    const recorder = audioRecorderRef.current;
    audioRecorderRef.current = null;
    setIsListening(false);
    setInterimVoiceText('');
    if (!recorder) {
      setVoicePhase('idle');
      return;
    }

    setVoicePhase('processing');
    setIsNormalizingVoice(true);
    const abortController = new AbortController();
    sttAbortRef.current = abortController;

    try {
      const { blob, durationSec } = await recorder.stop();
      if (!blob || blob.size < 256) {
        throw new Error(t('chat.recordingTooShort'));
      }
      const result = await transcribeAudioWithBackend({
        audioBlob: blob,
        language: sttModeRef.current,
        durationSec,
        signal: abortController.signal,
      });

      const resolvedLang = result.detectedLanguageCode || (sttModeRef.current === 'auto' ? null : sttModeRef.current);
      if (resolvedLang) {
        setDetectedVoiceLang(resolvedLang);
      }

      applyRecognizedTranscript(result.text);
      showVoiceSuccessBadge({
        provider: result.engine || result.provider,
        languageCode: resolvedLang,
        lowConfidence: result.lowConfidence,
        fallbackUsed: result.fallbackUsed,
        confidence: result.confidence,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setVoicePhase('idle');
        return;
      }
      const msg = String(err?.message || t('chat.voiceTranscriptionFailed'));
      setVoicePhase('error');
      setVoiceError(msg);
      setTimeout(() => setVoiceError(null), 5500);
    } finally {
      sttAbortRef.current = null;
      setIsNormalizingVoice(false);
    }
  };

  // Multilingual Voice Input: Backend Google Cloud STT V2 (Chirp 3) cascade -> Browser Web Speech API fallback
  const handleToggleVoiceInput = () => {
    setVoiceError(null);
    if (voiceSuccessTimerRef.current) clearTimeout(voiceSuccessTimerRef.current);

    if (voicePhase === 'processing') {
      if (sttAbortRef.current) {
        sttAbortRef.current.abort();
        sttAbortRef.current = null;
      }
      setIsNormalizingVoice(false);
      setVoicePhase('idle');
      return;
    }

    if (isListening) {
      if (audioRecorderRef.current) {
        void finishRecordedVoiceAndTranscribe();
        return;
      }
      if (recognitionControllerRef.current) {
        recognitionControllerRef.current.stop();
        recognitionControllerRef.current = null;
      }
      setIsListening(false);
      setInterimVoiceText('');
      setVoicePhase('idle');
      return;
    }

    if (isMediaRecorderSupported()) {
      void startAudioRecorder({
        maxDurationSec: 55,
        onAutoStop: () => {
          void finishRecordedVoiceAndTranscribe();
        },
      })
        .then((handle) => {
          audioRecorderRef.current = handle;
          setIsListening(true);
          setVoicePhase('recording');
          setInterimVoiceText('');
        })
        .catch(() => {
          // Graceful fallback to Browser Web Speech API when MediaRecorder fails/unsupported
          startBrowserWebSpeechFallback();
        });
      return;
    }

    startBrowserWebSpeechFallback();
  };

  const handleToggleVoiceInputRef = useRef(handleToggleVoiceInput);
  handleToggleVoiceInputRef.current = handleToggleVoiceInput;

  // Keyboard shortcut: Ctrl+M or Alt+M toggles voice-to-text
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.altKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleToggleVoiceInputRef.current();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);


  // PDF Document Export Handler (memoized)
  const handleExportPdf = useCallback(async (id: string, content: string) => {
    try {
      setDownloadingPdfId(id);
      const activeBrand = resolveActiveBrandIdentity(appNameRef.current);
      const res = await authenticatedFetch(apiUrl('/api/export/pdf'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appName: activeBrand.fullName,
          title: t('chat.officialPdfDocTitle', { brand: activeBrand.fullName }),
          content: content,
        }),
      });

      if (!res.ok) throw new Error('PDF export failed');
      const blob = await res.blob();
      triggerBlobDownload(blob, `tattva_ai_document_${Date.now()}.pdf`);
    } catch (err: any) {
      console.error('PDF export error:', err);
      setPdfError(t('chat.pdfDownloadError'));
      if (pdfErrTimerRef.current) clearTimeout(pdfErrTimerRef.current);
      pdfErrTimerRef.current = setTimeout(() => setPdfError(null), 4000);
    } finally {
      setDownloadingPdfId(null);
    }
  }, [t]);

  // Multi-file selection (up to 10 files, hybrid <=20MB inline / >20MB or video chunked upload up to 2GB)
  const MAX_ATTACHED_FILES = 10;
  const CHUNK_THRESHOLD_BYTES = 20 * 1024 * 1024; // 20MB
  const CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8MB sequential chunks
  const MAX_IMAGE_BYTES = 30 * 1024 * 1024; // 30MB
  const MAX_MEDIA_PDF_BYTES = 2 * 1024 * 1024 * 1024; // 2GB
  const MAX_TEXT_DOC_BYTES = 20 * 1024 * 1024; // 20MB

  const formatAttachmentBytes = (bytes?: number): string => {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  };

  const resolveAttachmentMime = (file: File): string => {
    const lowerName = (file.name || '').toLowerCase();
    const rawType = (file.type || '').toLowerCase().trim();
    if (rawType && rawType !== 'application/octet-stream') {
      if (rawType === 'audio/mp3') return 'audio/mpeg';
      if (rawType === 'audio/x-m4a' || rawType === 'audio/m4a') return 'audio/mp4';
      if (rawType === 'audio/x-wav') return 'audio/wav';
      return rawType;
    }
    if (lowerName.endsWith('.mp3')) return 'audio/mpeg';
    if (lowerName.endsWith('.wav')) return 'audio/wav';
    if (lowerName.endsWith('.m4a')) return 'audio/mp4';
    if (lowerName.endsWith('.ogg')) return 'audio/ogg';
    if (lowerName.endsWith('.aac')) return 'audio/aac';
    if (lowerName.endsWith('.flac')) return 'audio/flac';
    if (lowerName.endsWith('.mp4')) return 'video/mp4';
    if (lowerName.endsWith('.mov')) return 'video/quicktime';
    if (lowerName.endsWith('.mkv')) return 'video/x-matroska';
    if (lowerName.endsWith('.webm')) return 'video/webm';
    if (lowerName.endsWith('.pdf')) return 'application/pdf';
    if (lowerName.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (lowerName.endsWith('.csv')) return 'text/csv';
    if (lowerName.endsWith('.tsv')) return 'text/tab-separated-values';
    if (lowerName.endsWith('.md')) return 'text/markdown';
    if (lowerName.endsWith('.json')) return 'application/json';
    if (lowerName.endsWith('.txt')) return 'text/plain';
    return rawType || 'application/octet-stream';
  };

  const appendAttachedItems = useCallback((items: ChatAttachmentItem[]) => {
    if (items.length === 0) return;
    setAttachedFiles((prev) => {
      const remaining = Math.max(0, MAX_ATTACHED_FILES - prev.length);
      if (remaining <= 0) {
        setAttachmentError(t('chat.maxFilesLimit', { max: MAX_ATTACHED_FILES }));
        setTimeout(() => setAttachmentError(null), 5000);
        return prev;
      }
      if (items.length > remaining) {
        setAttachmentError(t('chat.maxFilesPartialAdded', { max: MAX_ATTACHED_FILES, count: remaining }));
        setTimeout(() => setAttachmentError(null), 5000);
      }
      return [...prev, ...items.slice(0, remaining)];
    });
  }, [t]);

  const readFilePayload = (file: File, asBinary: boolean): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('File read error'));
      reader.onload = (event) => {
        const result = event.target?.result;
        if (!result || typeof result !== 'string') {
          reject(new Error('Empty or invalid file'));
          return;
        }
        resolve(result);
      };
      if (asBinary) {
        reader.readAsDataURL(file);
      } else {
        reader.readAsText(file);
      }
    });

  const uploadLargeMediaFile = useCallback(
    async (chipId: string, file: File, resolvedMime: string) => {
      abortedUploadIdsRef.current.delete(chipId);
      const rawUuid =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
          : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
      const uploadId = `up_${rawUuid}`.slice(0, 48);

      const updateChip = (patch: Partial<ChatAttachmentItem>) => {
        if (abortedUploadIdsRef.current.has(chipId)) return;
        setAttachedFiles((prev) =>
          prev.map((item) => (item.id === chipId ? { ...item, ...patch } : item))
        );
      };

      try {
        const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));
        for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
          if (abortedUploadIdsRef.current.has(chipId)) return;
          const start = chunkIndex * CHUNK_SIZE_BYTES;
          const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
          const slice = file.slice(start, end);
          const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({} as Record<string, string>));
          const chunkHeaders: Record<string, string> = {
            ...fbHeaders,
            'Content-Type': 'application/octet-stream',
            'x-upload-id': uploadId,
            'x-chunk-index': String(chunkIndex),
          };

          const chunkRes = await fetch(apiUrl('/api/media/upload-chunk'), {
            method: 'POST',
            headers: chunkHeaders,
            body: slice,
          });
          if (!chunkRes.ok) {
            const errJson = (await chunkRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(
              chunkRes.status === 401
                ? t('chat.signInForLargeMedia')
                : errJson?.error || `Chunk ${chunkIndex + 1} upload failed (HTTP ${chunkRes.status})`
            );
          }

          const pct = Math.min(94, Math.round(((chunkIndex + 1) / totalChunks) * 90));
          updateChip({ status: 'uploading', progress: pct, errorMessage: undefined });
        }

        if (abortedUploadIdsRef.current.has(chipId)) return;
        updateChip({ status: 'uploading', progress: 96 });

        const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({} as Record<string, string>));
        const completeHeaders: Record<string, string> = {
          ...fbHeaders,
          'Content-Type': 'application/json',
        };
        const safeUploadGemKey = toSafeCredentialHeader(customGeminiKey);
        if (safeUploadGemKey) {
          completeHeaders['x-gemini-api-key'] = safeUploadGemKey;
        }

        const completeRes = await fetch(apiUrl('/api/media/upload-complete'), {
          method: 'POST',
          headers: completeHeaders,
          body: JSON.stringify({
            uploadId,
            fileName: file.name,
            mimeType: resolvedMime,
          }),
        });
        const completeData = (await completeRes.json().catch(() => ({}))) as {
          fileUri?: string;
          mimeType?: string;
          name?: string;
          sizeBytes?: number;
          error?: string;
        };
        if (!completeRes.ok || !completeData?.fileUri) {
          throw new Error(completeData?.error || `Media activation failed (HTTP ${completeRes.status})`);
        }

        pendingUploadFilesRef.current.delete(chipId);
        updateChip({
          status: 'ready',
          progress: 100,
          fileUri: String(completeData.fileUri),
          mimeType: String(completeData.mimeType || resolvedMime),
          name: String(completeData.name || file.name),
          size: Number(completeData.sizeBytes || file.size),
          errorMessage: undefined,
        });
      } catch (err: unknown) {
        updateChip({
          status: 'error',
          progress: 0,
          errorMessage: err instanceof Error ? err.message : t('chat.uploadFailed'),
        });
      }
    },
    [CHUNK_SIZE_BYTES, customGeminiKey, t]
  );

  const processIncomingFiles = useCallback(
    async (selectedFiles: File[]) => {
      if (selectedFiles.length === 0) return;
      const availableSlots = Math.max(0, MAX_ATTACHED_FILES - attachedFilesRef.current.length);
      if (availableSlots <= 0) {
        setAttachmentError(t('chat.maxFilesLimit', { max: MAX_ATTACHED_FILES }));
        setTimeout(() => setAttachmentError(null), 5000);
        return;
      }

      const filesToProcess = selectedFiles.slice(0, availableSlots);
      if (selectedFiles.length > availableSlots) {
        setAttachmentError(t('chat.maxFilesPartialAdding', { max: MAX_ATTACHED_FILES, count: availableSlots }));
        setTimeout(() => setAttachmentError(null), 5000);
      }

      const inlineItems: ChatAttachmentItem[] = [];
      const chunkedJobs: Array<{ chip: ChatAttachmentItem; file: File; mime: string }> = [];

      for (const file of filesToProcess) {
        const lowerName = (file.name || '').toLowerCase();
        const resolvedMime = resolveAttachmentMime(file);
        const isImage = resolvedMime.startsWith('image/');
        const isVideo =
          resolvedMime.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(lowerName);
        const isAudio =
          resolvedMime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(lowerName);
        const isPdf = resolvedMime === 'application/pdf' || lowerName.endsWith('.pdf');

        const maxAllowedBytes = isImage
          ? MAX_IMAGE_BYTES
          : isVideo || isAudio || isPdf
          ? MAX_MEDIA_PDF_BYTES
          : MAX_TEXT_DOC_BYTES;

        if (file.size > maxAllowedBytes) {
          const limitLabel = isImage ? '30MB' : isVideo || isAudio || isPdf ? '2GB' : '20MB';
          setAttachmentError(t('chat.fileTooLarge', { name: file.name, limit: limitLabel }));
          setTimeout(() => setAttachmentError(null), 5000);
          continue;
        }

        const shouldChunkUpload = file.size > CHUNK_THRESHOLD_BYTES || isVideo;
        if (shouldChunkUpload) {
          const chipId = `att_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
          pendingUploadFilesRef.current.set(chipId, file);
          chunkedJobs.push({
            chip: {
              id: chipId,
              data: '',
              mimeType: resolvedMime,
              name: file.name,
              size: file.size,
              status: 'uploading',
              progress: 0,
            },
            file,
            mime: resolvedMime,
          });
          continue;
        }

        if (isImage) {
          try {
            const compressedAtt = await fileToCompressedAttachment(file);
            inlineItems.push({
              ...compressedAtt,
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
              size: file.size,
              status: 'ready',
              progress: 100,
            });
            continue;
          } catch {
            // fall through to FileReader
          }
        }

        const isBinary =
          isImage ||
          isVideo ||
          isAudio ||
          isPdf ||
          resolvedMime.includes('wordprocessingml') ||
          lowerName.endsWith('.docx');

        try {
          const result = await readFilePayload(file, isBinary);
          if (isImage) {
            const compressed = await compressImageDataUrl(result);
            inlineItems.push({
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
              data: compressed.dataUrl,
              mimeType: compressed.mimeType,
              name: file.name,
              size: file.size,
              previewUrl: compressed.dataUrl,
              status: 'ready',
              progress: 100,
            });
          } else {
            inlineItems.push({
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
              data: result,
              mimeType: resolvedMime,
              name: file.name,
              size: file.size,
              previewUrl: undefined,
              status: 'ready',
              progress: 100,
            });
          }
        } catch {
          setAttachmentError(t('chat.fileReadError', { name: file.name }));
          setTimeout(() => setAttachmentError(null), 5000);
        }
      }

      const toAppend = [...inlineItems, ...chunkedJobs.map((j) => j.chip)];
      if (toAppend.length > 0) {
        appendAttachedItems(toAppend);
      }
      for (const job of chunkedJobs) {
        void uploadLargeMediaFile(job.chip.id!, job.file, job.mime);
      }
    },
    [
      CHUNK_THRESHOLD_BYTES,
      MAX_IMAGE_BYTES,
      MAX_MEDIA_PDF_BYTES,
      MAX_TEXT_DOC_BYTES,
      appendAttachedItems,
      t,
      uploadLargeMediaFile,
    ]
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    await processIncomingFiles(selectedFiles);
  };

  // Clipboard multi-file & image paste support directly into textarea
  const handleTextareaPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedFiles: File[] = [];
    const dtFiles = Array.from(e.clipboardData?.files || []);
    if (dtFiles.length > 0) {
      pastedFiles.push(...dtFiles);
    } else {
      const items = Array.from(e.clipboardData?.items || []);
      for (const item of items) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
    }
    if (pastedFiles.length === 0) return;
    e.preventDefault();
    await processIncomingFiles(pastedFiles);
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragOver(false);
    }
  };

  const handleDropFiles = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragOver(false);
    const dropped = Array.from(e.dataTransfer?.files || []);
    if (dropped.length > 0) {
      await processIncomingFiles(dropped);
    }
  };

  const handleRemoveAttachment = (idx: number) => {
    setAttachedFiles((prev) => {
      const target = prev[idx];
      if (target?.id) {
        abortedUploadIdsRef.current.add(target.id);
        pendingUploadFilesRef.current.delete(target.id);
      }
      return prev.filter((_, i) => i !== idx);
    });
  };

  const handleRetryAttachmentUpload = (item: ChatAttachmentItem) => {
    if (!item.id) return;
    const file = pendingUploadFilesRef.current.get(item.id);
    if (!file) {
      setAttachmentError(t('chat.reselectFileRetry'));
      setTimeout(() => setAttachmentError(null), 4000);
      return;
    }
    setAttachedFiles((prev) =>
      prev.map((a) =>
        a.id === item.id ? { ...a, status: 'uploading', progress: 0, errorMessage: undefined } : a
      )
    );
    void uploadLargeMediaFile(item.id, file, item.mimeType || resolveAttachmentMime(file));
  };

  const handleSend = () => {
    if (isLoading) return;
    const isAnyUploading = attachedFiles.some((f) => f.status === 'uploading');
    if (isAnyUploading) return;

    if (isListening) {
      if (recognitionControllerRef.current) {
        recognitionControllerRef.current.stop();
        recognitionControllerRef.current = null;
      }
      setIsListening(false);
    }

    const readyFiles = attachedFiles.filter(
      (f) => f.status !== 'uploading' && f.status !== 'error' && (Boolean(f.fileUri) || Boolean(f.data))
    );
    const listeningLabel = t('chat.listening').trim();
    const listeningSuffix = listeningLabel ? `(${listeningLabel})` : '';
    const legacyHiListeningSuffix = '(\u0938\u0941\u0928 \u0930\u0939\u093e \u0939\u0942\u0901...)';
    let cleanedInput = inputText.trimEnd();
    if (listeningSuffix && cleanedInput.endsWith(listeningSuffix)) {
      cleanedInput = cleanedInput.slice(0, -listeningSuffix.length);
    } else if (cleanedInput.endsWith(legacyHiListeningSuffix)) {
      cleanedInput = cleanedInput.slice(0, -legacyHiListeningSuffix.length);
    }
    const trimmed = cleanedInput.trim();
    if (!trimmed && readyFiles.length === 0) return;

    // Direct Image Generation & Pixel-Preserving Image Edit Mode
    if (isImageMode && trimmed) {
      const editSourceUrl =
        attachedFiles.find((f) => f.mimeType.startsWith('image/'))?.data || undefined;
      const presetModifiers: Record<string, string> = {
        photoreal: ', ultra-detailed photorealistic 8K DSLR photography, natural volumetric lighting',
        cinematic: ', cinematic wide-frame film still, dramatic lighting, rich color grading',
        anime: ', vibrant studio anime illustration, crisp clean linework, rich cel shading',
        '3d-studio': ', sleek Octane 3D studio render, softbox rim lighting, subsurface detail',
        watercolor: ', expressive fine-art watercolor painting, textured cold-press paper, luminous wash',
      };
      const finalImgPrompt = !editSourceUrl && presetModifiers[imageStylePreset]
        ? `${trimmed}${presetModifiers[imageStylePreset]}`
        : trimmed;
      onGenerateImage(finalImgPrompt, editSourceUrl, imageAspectRatio);
      setInputText('');
      setAttachedFiles([]);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
      return;
    }

    // OS Intent Parsing (Simulated Bridge Execution with Robust Hindi & English Triggers)
    const lower = trimmed.toLowerCase();
    const isOffVerb = /(?:^|\s)(?:off|disable|band|बंद|बुझाओ|रोको|हटाओ)(?:\s|$)/i.test(lower);
    const isOnVerb = !isOffVerb;
    const intentPatterns: Array<{
      regex: RegExp;
      type: string;
      action: string;
      target?: string;
      targetIdx?: number;
      value?: any;
      valueIdx?: number;
      valueTransform?: (raw: string, fullMatch: string) => any;
    }> = [
      {
        regex: /\b(?:open|launch|start|खोलो|चलाओ)\s+(whatsapp|youtube|instagram|facebook|chrome|gmail|google\s*maps|maps|spotify|camera|settings|phone|dialer|messages|sms|gallery|play\s*store|telegram|snapchat|paytm|phonepe|gpay|व्हाट्सएप|यूट्यूब|सेटिंग्स|कैमरा|गैलरी|प्ले\s*स्टोर)\b/i,
        type: 'OPEN_APP',
        action: 'LAUNCH',
        targetIdx: 1,
      },
      {
        regex: /(?:turn (?:on|off)|switch (?:on|off)|enable|disable) (?:the |my )?(?:flashlight|torch)|(?:flashlight|torch|टॉर्च|फ्लैशलाइट|लाइट)\s*(?:on|off|toggle|enable|disable|चालू|ऑन|बंद|जलाओ|जला दो|बुझाओ|बुझा दो)/i,
        type: 'TOGGLE_HARDWARE',
        action: isOffVerb ? 'DISABLE' : 'ENABLE',
        target: 'Flashlight',
        value: isOnVerb,
      },
      {
        regex: /(?:turn\s+(?:on|off)|enable|disable)\s+(?:bluetooth)|(?:bluetooth|ब्लूटूथ)\s*(?:on|off|toggle|चालू|ऑन|बंद)/i,
        type: 'TOGGLE_HARDWARE',
        action: isOffVerb ? 'DISABLE' : 'ENABLE',
        target: 'Bluetooth',
        value: isOnVerb,
      },
      {
        regex: /(?:turn\s+(?:on|off)|enable|disable)\s+(?:wifi|wi-fi)|(?:wifi|wi-fi|वाई-फाई|वाईफाई)\s*(?:on|off|toggle|चालू|ऑन|बंद)/i,
        type: 'TOGGLE_HARDWARE',
        action: isOffVerb ? 'DISABLE' : 'ENABLE',
        target: 'Wi-Fi',
        value: isOnVerb,
      },
      {
        regex: /(?:turn\s+(?:on|off)|enable|disable)\s+(?:dnd|do\s*not\s*disturb)|(?:dnd|do\s*not\s*disturb|डू\s*नॉट\s*डिस्टर्ब)\s*(?:on|off|चालू|बंद)?/i,
        type: 'TOGGLE_HARDWARE',
        action: isOffVerb ? 'DISABLE' : 'ENABLE',
        target: 'Do Not Disturb',
        value: isOnVerb,
      },
      {
        regex: /(?:power\s*saver|battery\s*saver|पावर\s*सेवर)\s*(?:on|off|toggle|चालू|ऑन|बंद|सक्रिय)/i,
        type: 'TOGGLE_POWER_SAVER',
        action: isOffVerb ? 'DISABLE' : 'ENABLE',
        target: 'Low Battery Power Saver',
        value: isOnVerb,
      },
      {
        regex: /(?:battery|बैटरी)\s*(?:status|level|check|kitni|कितनी|प्रतिशत|परसेंटेज|दिखाओ|बताओ)/i,
        type: 'GET_BATTERY_STATUS',
        action: 'QUERY',
        target: 'Battery Manager',
      },
      {
        // Supports BOTH "alarm lagao 6:30" AND "subah 6:30 ka alarm lagao" / "7 baje alarm set karo"
        regex: /\b(?:alarm|wake me up)\b|\bअलार्म\b/i,
        type: 'SET_ALARM',
        action: 'CREATE',
        target: 'Clock',
        valueTransform: (_raw, fullMatch) => normalizeAlarmTimeTo24H(fullMatch, '07:00'),
      },
      {
        regex: /(?:timer|टाइमर)\s*(?:for|set|लगाओ|शुरू)?\s*(\d+)\s*(min|sec|minutes|seconds|second|minute|मिनट|सेकंड)/i,
        type: 'SET_TIMER',
        action: 'START',
        target: 'Clock',
        valueIdx: 1,
        valueTransform: (raw, fullMatch) => {
          const num = Number(raw) || 5;
          const isSeconds = /\bsec|सेकंड/i.test(fullMatch);
          return isSeconds ? num : num * 60;
        },
      },
      {
        regex: /(?:notification|notifications|सूचनाएं|नोटिफिकेशन)\s*(?:read|show|check|sunao|dikhao|दिखाओ|सुनाओ|खोलो)/i,
        type: 'SYSTEM_NOTIFICATION',
        action: 'READ_ALL',
        target: 'Notifications',
      },
      {
        regex: /(?:brightness|ब्राइटनेस|रोशनी)\s*(?:to|up|down|set|करो|बढ़ाओ|घटाओ)?\s*(\d{1,3}%?|max|min|full|low)/i,
        type: 'BRIGHTNESS_CONTROL',
        action: 'SET',
        target: 'Display',
        valueIdx: 1,
      },
      {
        regex: /(?:volume|sound|वॉल्यूम|आवाज़)\s*(?:to|up|down|increase|decrease|set|बढ़ाओ|घटाओ|करो)?\s*(\d{1,3}%?|max|min|mute|full|low)/i,
        type: 'VOLUME_CONTROL',
        action: 'SET',
        target: 'Audio',
        valueIdx: 1,
      },
    ];

    let detectedIntent: any = null;
    for (const pattern of intentPatterns) {
      const match = lower.match(pattern.regex);
      if (match) {
        detectedIntent = {
          type: pattern.type,
          action: pattern.action,
          target: pattern.target || (pattern.targetIdx && match[pattern.targetIdx] ? match[pattern.targetIdx].trim() : 'System'),
        };
        if (pattern.value !== undefined) {
          detectedIntent.value = pattern.value;
        }
        const capturedVal = pattern.valueIdx ? (match[pattern.valueIdx] || match[2] || '') : (match[1] || match[2] || '');
        if (pattern.valueTransform) {
          detectedIntent.value = pattern.valueTransform(capturedVal.trim(), match[0]);
        } else if (pattern.valueIdx && capturedVal) {
          detectedIntent.value = capturedVal.trim();
        }
        break;
      }
    }

    if (detectedIntent) {
      if (detectedIntent.type === 'SYSTEM_NOTIFICATION') {
        setShowPhoneDrawer(true);
      } else {
        setShowBridgePanel(true);
      }
      executeAndroidBridgeIntent(detectedIntent).then(res => {
        setActiveIntents(prev => [res, ...prev].slice(0, 10));
      });
    }

    onSendMessage(
      trimmed,
      readyFiles.length > 0
        ? readyFiles.map(({ data, fileUri, mimeType, name, size, previewUrl }) => ({
            data: data || '',
            ...(fileUri ? { fileUri } : {}),
            mimeType,
            name,
            ...(size ? { size } : {}),
            ...(previewUrl ? { previewUrl } : {}),
          }))
        : undefined,
      {
        crossVerify: isCrossVerifyEnabled,
        ...(turnstileToken ? { turnstileToken } : {}),
      }
    );

    if (requiresGuestTurnstile) {
      setTurnstileResetNonce((n) => n + 1);
    }

    setInputText('');
    setAttachedFiles((prev) => prev.filter((f) => f.status === 'error'));
    pendingUploadFilesRef.current.clear();
    try {
      if (sessionId) {
        sessionStorage.removeItem(`tattva_draft_${sessionId}`);
        void clearComposerDraft(sessionId);
      }
    } catch {}
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleCopy = useCallback((id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedId(null), 2000);
  }, []);

  const handleAttachImageForEdit = useCallback((imageUrl: string) => {
    appendAttachedItems([
      {
        data: imageUrl,
        mimeType: imageUrl.startsWith('data:image/webp')
          ? 'image/webp'
          : imageUrl.startsWith('data:image/jpeg')
          ? 'image/jpeg'
          : 'image/png',
        name: 'edit-source-image',
        previewUrl: imageUrl,
      },
    ]);
    textareaRef.current?.focus();
  }, [appendAttachedItems]);

  const handlePreviewImage = useCallback((url: string, modelName?: string) => {
    setLightboxImage({ url, modelName });
  }, []);

  const handleSetInputText = useCallback((text: string) => {
    setInputText(text);
    textareaRef.current?.focus();
  }, []);

  // Quick prompt suggestions with instant image test
  const QUICK_PROMPTS = [
    { label: t('chat.qpTigerLabel'), prompt: 'A majestic Royal Bengal Tiger with glowing amber eyes and fierce stripes in a dense moonlit Indian forest', isImage: true },
    { label: t('chat.qpRobotLabel'), prompt: 'Generate an image of a futuristic cyber robot in neon city at night', isImage: true },
    { label: t('chat.qpSunsetLabel'), prompt: t('chat.qpSunsetPrompt'), isImage: true },
    { label: t('chat.qpCbseLabel'), prompt: t('chat.qpCbsePrompt') },
    { label: t('chat.qpWeatherLabel'), prompt: t('chat.qpWeatherPrompt') },
    { label: t('chat.qpGeoWeatherLabel'), prompt: '', isGeoWeather: true },
  ];

  const isAnyAttachmentUploading = attachedFiles.some((f) => f.status === 'uploading');
  const hasReadyAttachments = attachedFiles.some(
    (f) => f.status !== 'uploading' && f.status !== 'error' && (Boolean(f.fileUri) || Boolean(f.data))
  );

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDropFiles}
      className="relative flex flex-col h-app w-full max-w-full bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden font-sans"
    >
      {isDragOver && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-6 pointer-events-none">
          <div className="max-w-md w-full rounded-[20px] border-2 border-dashed border-teal-400 bg-white dark:bg-[#0d121d] p-8 text-center shadow-2xl space-y-2">
            <Paperclip className="w-10 h-10 text-teal-600 dark:text-teal-300 mx-auto" aria-hidden="true" />
            <p className="text-base font-bold text-slate-900 dark:text-white">{t('chat.dropTitle')}</p>
            <p className="text-xs text-slate-600 dark:text-slate-300">{t('chat.dropSubtitle')}</p>
          </div>
        </div>
      )}
      {/* Compact Touch-Friendly Header (calm surface, no backdrop-blur) */}
      <header className="w-full px-2 py-2 sm:px-4 sm:py-2.5 flex items-center justify-between gap-1.5 border-b border-slate-200 dark:border-[#222634] bg-white dark:bg-[#08090C] safe-top safe-left safe-right z-20 shrink-0">
        <div className="flex items-center gap-1 sm:gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpenSidebar}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors flex-shrink-0 cursor-pointer"
            title={t('chat.openMenuTitle')}
            aria-label={t('chat.openMenuTitle')}
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onBackToLanding}
            className="flex min-w-[44px] min-h-[44px] items-center justify-center rounded-xl text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors flex-shrink-0 cursor-pointer"
            title={t('chat.backToLandingTitle')}
            aria-label={t('chat.backToLandingTitle')}
          >
            <ArrowLeft className="w-5 h-5 rtl:rotate-180" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={t('chat.brandSettingsAria', { brand: localizedBrand.fullName })}
            className="flex items-center gap-2 cursor-pointer select-none rounded-xl px-1 sm:px-1.5 py-1 hover:bg-slate-100 dark:hover:bg-slate-800/40 transition-all min-w-0 text-left"
            title={`${localizedBrand.fullName} - ${localizedBrand.tagline}`}
          >
            <RobotAvatar size="sm" accent={themeAccent} pulse />
            <div className="min-w-0">
              <h1 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-white tracking-tight truncate leading-tight">
                {localizedBrand.fullName}
              </h1>
              <div className="hidden xs:flex items-center gap-1.5">
                <span className="text-xs text-slate-600 dark:text-slate-300 font-medium truncate">
                  {headerConnLabel} · {activeEngineLabel}
                </span>
              </div>
            </div>
          </button>
        </div>

        {/* Action Controls: Account, Light/Dark, Live Call & Settings */}
        <div className="flex items-center gap-1 sm:gap-1.5 flex-shrink-0">

          {onOpenAuthModal && (
            <UserProfileMenu
              onOpenAuthModal={onOpenAuthModal}
              themeAccent={themeAccent}
            />
          )}

          <button
            type="button"
            data-testid="chat-live-call-btn"
            onClick={() => setIsMitraLiveOpen(true)}
            className="min-h-[42px] sm:min-h-[44px] min-w-[42px] flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full accent-gradient-bg shadow-md text-white font-bold text-xs transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
            title={t('chat.liveCallTitle', { liveName: localizedBrand.liveName })}
            aria-label={t('chat.liveCallAria', { liveName: localizedBrand.liveName })}
          >
            <Radio className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden xs:inline">{localizedBrand.liveName}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="min-w-[42px] min-h-[42px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-[#141720] border border-slate-200 dark:border-[#262935] text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors flex-shrink-0 active:scale-95 cursor-pointer"
            title={t('chat.settingsTitle')}
            aria-label={t('chat.settingsTitle')}
          >
            <Settings className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Main Messages Stage + Stage-Docked Quick Widget strictly above footer */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <main
          ref={scrollContainerRef}
          onScroll={handleViewportScroll}
          aria-live="polite"
          aria-atomic="false"
          className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 sm:px-5 py-3 sm:py-5 space-y-4 max-w-3xl lg:max-w-4xl w-full mx-auto safe-left safe-right relative z-10 custom-scrollbar min-h-0"
        >
        {/* Android Automation Bridge Status Overlay */}
        {showBridgePanel && (
          <div className="sticky top-3 z-20 mb-4 animate-slideDown">
             <div className="p-4 rounded-[16px] glass-popover shadow-2xl">
                <div className="flex items-center justify-between mb-3 px-1">
                   <div className="flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-indigo-500 dark:text-indigo-400" aria-hidden="true" />
                      <span className="text-xs font-bold text-slate-900 dark:text-white uppercase">{t('chat.systemIntentMonitor')}</span>
                   </div>
                   <button
                     type="button"
                     onClick={() => setShowBridgePanel(false)}
                     aria-label={t('chat.closeSystemIntentMonitor')}
                     className="text-slate-500 hover:text-slate-900 dark:hover:text-white p-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center cursor-pointer"
                   >
                      <X className="w-4 h-4" aria-hidden="true" />
                   </button>
                </div>
                <Suspense fallback={null}>
                  <AndroidAutomationBridge
                    themeAccent={themeAccent}
                    appName={brand.fullName}
                    activeIntents={activeIntents}
                    onOpenPhoneControls={() => setShowPhoneDrawer(true)}
                  />
                </Suspense>
             </div>
          </div>
        )}

        {/* Real-Time Quiz Feedback Overlay (Live Accuracy & Instant Wrong-Answer Explanations) */}
        {quizFeedback && (
          <div
            data-testid="quiz-feedback-overlay"
            className={`sticky top-2 z-30 mb-3 rounded-2xl border backdrop-blur-xl shadow-2xl p-3.5 transition-all animate-slideDown ${
              quizFeedback.isCorrect
                ? 'bg-[#0B1412]/95 border-emerald-500/45 text-emerald-100'
                : 'bg-[#170C12]/95 border-rose-500/55 text-rose-100'
            }`}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <div
                  className={`p-2 rounded-xl border shrink-0 ${
                    quizFeedback.isCorrect
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                  }`}
                >
                  {quizFeedback.isCorrect ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <XCircle className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-white">
                      <GraduationCap className="w-3.5 h-3.5 text-amber-300" />
                      <span>Quiz Feedback</span>
                    </span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-black/40 border border-white/10 text-amber-300">
                      {t('chat.quizAccuracy', { percent: quizFeedback.accuracyPercent, correct: quizFeedback.correctCount, total: quizFeedback.answeredCount })}
                    </span>
                    <span className="text-[11px] text-slate-300 truncate max-w-[200px]">
                      {quizFeedback.quizTitle}
                    </span>
                  </div>

                  {/* Mini Accuracy Bar */}
                  <div className="w-full h-1.5 rounded-full bg-black/40 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        quizFeedback.accuracyPercent >= 70
                          ? 'bg-emerald-400'
                          : quizFeedback.accuracyPercent >= 40
                            ? 'bg-amber-400'
                            : 'bg-rose-400'
                      }`}
                      style={{ width: `${quizFeedback.accuracyPercent}%` }}
                    />
                  </div>

                  {quizFeedback.isCorrect ? (
                    <p className="text-xs text-emerald-200 leading-relaxed">
                      <strong>{t('chat.quizCorrect')}</strong>{' '}
                      {quizFeedback.correctOption ? `("${quizFeedback.correctOption}")` : ''}
                      {quizFeedback.explanation ? ` — ${quizFeedback.explanation}` : ''}
                    </p>
                  ) : (
                    <div className="space-y-1">
                      <p className="text-xs text-rose-200">
                        <strong>{t('chat.quizWrong')}</strong>{' '}
                        <span className="line-through opacity-80">{quizFeedback.selectedOption}</span>
                        {quizFeedback.correctOption && (
                          <span className="ml-2 text-emerald-300 font-semibold">
                            → {t('chat.quizRightAnswer', { answer: quizFeedback.correctOption })}
                          </span>
                        )}
                      </p>
                      {quizFeedback.explanation && (
                        <p className="text-xs text-cyan-100 bg-black/35 border border-cyan-500/25 rounded-lg px-2.5 py-1.5 leading-relaxed">
                          💡 <strong>{t('chat.quizExplanation')}</strong> {quizFeedback.explanation}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setQuizFeedback(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                title={t('chat.closeQuizFeedbackTitle')}
                aria-label={t('chat.closeQuizFeedbackTitle')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Unified Message List (stable keys across streaming -> finalized handoff, zero remount blink) */}
        {displayMessages.map((msg, msgIndex) => {
          const isTurnStreaming = isLoading || Boolean(smoothedStreamingMessage);
          const isActiveBubble = Boolean(
            (smoothedStreamingMessage && msg.id === smoothedStreamingMessage.id) || msg.isStreaming
          );
          const isInLatestTurn = isActiveBubble
            ? msgIndex === displayMessages.length - 1 && msg.role === 'user'
            : isRetryAllowedForMessageIndex(displayMessages, msgIndex);
          const canRetryBubble = Boolean(onRetryMessage) && (isActiveBubble || isInLatestTurn);
          const retryDisabledBubble = canRetryBubble && (isActiveBubble || isTurnStreaming);
          return (
            <ChatMessageBubbleItem
              key={msg.id}
              msg={msg}
              msgIndex={msgIndex}
              prevMsg={msgIndex > 0 ? displayMessages.at(msgIndex - 1) ?? null : null}
              accentStyles={accentStyles}
              themeAccent={themeAccent}
              appName={brand.fullName}
              isSpeaking={currentlySpeakingId === msg.id}
              isCopied={copiedId === msg.id}
              isDownloadingPdf={downloadingPdfId === msg.id}
              reaction={reactionsMap[msg.id] || ''}
              onSpeak={handleSpeak}
              onCopy={handleCopy}
              onExportPdf={handleExportPdf}
              onToggleReaction={toggleReaction}
              onGenerateImage={onGenerateImage}
              onAttachImageForEdit={handleAttachImageForEdit}
              onPreviewImage={handlePreviewImage}
              onSetInputText={handleSetInputText}
              canRetry={canRetryBubble}
              retryDisabled={retryDisabledBubble}
              onRetryMessage={canRetryBubble && !retryDisabledBubble ? onRetryMessage : undefined}
              onOpenInDevLab={onOpenInDevLab}
              onPersistArtifactFix={isActiveBubble ? undefined : onPersistArtifactFix}
              onSendQuickPrompt={handleSendQuickPrompt}
            />
          );
        })}

        {/* Thinking Indicator when awaiting first chunk */}
        {isLoading &&
          (!streamingMessage ||
            (!streamingMessage.content &&
              (!streamingMessage.processSteps || streamingMessage.processSteps.length === 0))) && (
          <div className="flex items-start gap-2 max-w-md animate-msgEnter">
            <RobotAvatar size="xs" accent={themeAccent} pulse />
            <div className={`p-3 rounded-2xl bg-[#111318] border border-[#262935] ${accentStyles.aiBorder} shadow-lg text-xs text-slate-400 flex items-center gap-2`}>
              <Sparkles className={`w-3.5 h-3.5 ${accentStyles.text} animate-spin`} />
              <span>{t('chat.brandThinking', { brand: localizedBrand.fullName })}</span>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </main>

      {/* Subtle Jump-to-Bottom Button placed left of FloatingMitra trigger to prevent overlap */}
      {showScrollBottomBtn && (
        <div className="relative max-w-3xl w-full mx-auto pointer-events-none z-20">
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="pointer-events-auto absolute right-16 sm:right-20 bottom-3 min-w-[40px] min-h-[40px] rounded-full bg-white dark:bg-[#151824] border border-slate-300 dark:border-[#2d3347] text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white shadow-xl flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
            title={t('chat.scrollToBottomTitle')}
            aria-label={t('chat.scrollToBottomTitle')}
          >
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Floating Quick Assistant Trigger docked cleanly inside stage above footer (zero mobile composer/Turnstile overlap) */}
      <FloatingMitraWidget
        appName={appName}
        themeAccent={themeAccent}
        messages={messages}
        dockMode="stage"
        onOpenMitraLive={() => setIsMitraLiveOpen(true)}
        onSendMessage={async (prompt) => {
          onSendMessage(prompt, undefined, { crossVerify: isCrossVerifyEnabled });
        }}
      />
      </div>

      {/* Docked Mobile-First Composer with safe-bottom */}
      <footer
        className="bg-[var(--bg-canvas)] border-t border-slate-200/70 dark:border-[#222634]/70 px-2.5 sm:px-4 pt-2 pb-2.5 safe-bottom transition-[padding-bottom] duration-150 shrink-0 z-20"
        style={{ paddingBottom: keyboardOffset > 0 ? keyboardOffset : undefined }}
      >
        <div className="max-w-3xl lg:max-w-4xl mx-auto flex flex-col gap-2 w-full">
          {/* Inline Gemini HD 30-Voice Selector Popover (accessible from '+' menu or Sidebar) */}
          {showVoicePicker && (
            <div
              data-testid="chat-voice-picker-popover"
              className="rounded-2xl bg-[#12151f] border border-[#262935] p-2.5 space-y-2 shadow-2xl max-h-[50dvh] flex flex-col overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
                <span className="text-[11px] font-bold text-slate-200 flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-amber-400" />
                  {t('chat.chooseHdVoice', { count: ALL_TTS_VOICE_PROFILES.length })}
                </span>
                <div className="flex items-center gap-1 flex-wrap">
                  {(
                    [
                      { key: 'all', label: t('sidebar.catAll') },
                      { key: 'gemini', label: 'Gemini' },
                      { key: 'sarvam', label: 'Sarvam v3' },
                    ] as const
                  ).map((pTab) => (
                    <button
                      key={pTab.key}
                      type="button"
                      onClick={() => setVoiceProviderFilter(pTab.key)}
                      className={`px-2 py-1 min-h-[30px] rounded-lg text-[10px] font-semibold border cursor-pointer ${
                        voiceProviderFilter === pTab.key
                          ? pTab.key === 'sarvam'
                            ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                            : 'bg-cyan-500 text-slate-950 border-cyan-400'
                          : 'bg-[#08090C] border-[#262935] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {pTab.label}
                    </button>
                  ))}
                  {(
                    [
                      { key: 'all', label: t('sidebar.catAll') },
                      { key: 'female', label: t('sidebar.voiceFemale') },
                      { key: 'male', label: t('sidebar.voiceMale') },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setVoiceFilter(tab.key)}
                      className={`px-2 py-1 min-h-[30px] rounded-lg text-[10px] font-semibold border cursor-pointer ${
                        voiceFilter === tab.key
                          ? 'bg-amber-500 text-slate-950 border-amber-400'
                          : 'bg-[#08090C] border-[#262935] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowVoicePicker(false)}
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 cursor-pointer"
                    title={t('common.close')}
                    aria-label={t('chat.closeVoicePickerAria')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 flex-1 min-h-0 max-h-40 overflow-y-auto custom-scrollbar pr-0.5">
                {ALL_TTS_VOICE_PROFILES.filter(
                  (vp) =>
                    (voiceProviderFilter === 'all' || (vp.provider || 'gemini') === voiceProviderFilter) &&
                    (voiceFilter === 'all' || vp.gender === voiceFilter)
                ).map((vp) => {
                  const vId = vp.id;
                  const isSelected = activeVoice === vId;
                  const isSarvam = vp.provider === 'sarvam';
                  return (
                    <button
                      key={vp.id}
                      type="button"
                      onClick={() => {
                        handleSelectChatVoice(vId);
                        setShowVoicePicker(false);
                      }}
                      className={`px-2 py-1.5 rounded-xl border text-left transition-all cursor-pointer ${
                        isSelected
                          ? isSarvam
                            ? 'bg-emerald-500/20 border-emerald-400 text-white'
                            : 'bg-amber-500/20 border-amber-400 text-white'
                          : 'bg-[#08090C] border-[#262935] text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold truncate">{isSarvam ? vp.name : vp.id}</span>
                        {isSelected && <Check className={`w-3 h-3 shrink-0 ${isSarvam ? 'text-emerald-400' : 'text-amber-400'}`} />}
                      </div>
                      <div className={`text-[9px] truncate ${isSarvam ? 'text-emerald-300/80' : 'text-slate-400'}`}>
                        {isSarvam ? 'Sarvam Bulbul v3' : vp.tone}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quick Starter Chips & Editable Prompt Templates (ONLY shown before first user message) */}
          {messages.length <= 1 && (
            <div className="relative group/chips">
              <button
                type="button"
                aria-label={t('chat.scrollPromptsLeftAria')}
                onClick={() => quickPromptsScrollRef.current?.scrollBy({ left: -220, behavior: 'smooth' })}
                className="flex opacity-70 sm:opacity-0 sm:group-hover/chips:opacity-100 focus:opacity-100 transition-opacity absolute left-0 top-1/2 -translate-y-1/2 z-10 w-10 h-10 sm:w-7 sm:h-7 items-center justify-center rounded-full bg-white/95 dark:bg-[#111318]/95 border border-slate-300 dark:border-[#2d3345] text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white shadow-md cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div
                ref={quickPromptsScrollRef}
                className="flex items-center gap-1.5 overflow-x-auto pb-0.5 pl-11 pr-11 sm:pl-7 sm:pr-9 no-scrollbar scroll-smooth text-[11px] [mask-image:linear-gradient(to_right,black_0%,black_88%,transparent_100%)] [-webkit-mask-image:linear-gradient(to_right,black_0%,black_88%,transparent_100%)]"
              >
                {customTemplates.map((tpl) => {
                  const localizedTplLabel =
                    tpl.id === 'tpl-2d-game'
                      ? t('chat.tpl2dGame')
                      : tpl.id === 'tpl-debug-code'
                      ? t('chat.tplDebugCode')
                      : tpl.id === 'tpl-exam-notes'
                      ? t('chat.tplExamNotes')
                      : tpl.id === 'tpl-deep-compare'
                      ? t('chat.tplDeepCompare')
                      : tpl.label;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      aria-label={t('chat.usePromptTemplateAria', { label: localizedTplLabel })}
                      onClick={() => onSendMessage(tpl.prompt)}
                      title={tpl.prompt}
                      className="min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-500/35 hover:border-teal-500 text-indigo-900 dark:text-indigo-100 hover:text-indigo-950 dark:hover:text-white whitespace-nowrap transition-colors cursor-pointer shrink-0 flex items-center"
                    >
                      ⚡ {localizedTplLabel}
                    </button>
                  );
                })}
                {QUICK_PROMPTS.map((qp, idx) => (
                  <button
                    key={idx}
                    type="button"
                    aria-label={t('chat.quickPromptAria', { label: qp.label })}
                    onClick={() => {
                      if ('isGeoWeather' in qp && qp.isGeoWeather) {
                        onOpenGeoWeather?.();
                      } else if ('isImage' in qp && qp.isImage) {
                        onGenerateImage(qp.prompt);
                      } else {
                        onSendMessage(qp.prompt);
                      }
                    }}
                    className="min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-full bg-white dark:bg-[#131620] border border-slate-200 dark:border-[#252938] hover:border-teal-500 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap transition-colors cursor-pointer shrink-0 flex items-center"
                  >
                    {qp.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                aria-label={t('chat.scrollPromptsRightAria')}
                onClick={() => quickPromptsScrollRef.current?.scrollBy({ left: 220, behavior: 'smooth' })}
                className="flex opacity-70 sm:opacity-0 sm:group-hover/chips:opacity-100 focus:opacity-100 transition-opacity absolute right-0 top-1/2 -translate-y-1/2 z-10 w-10 h-10 sm:w-7 sm:h-7 items-center justify-center rounded-full bg-white/95 dark:bg-[#111318]/95 border border-slate-300 dark:border-[#2d3345] text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white shadow-md cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Voice / Export / Attachment Error Toast */}
          {(voiceError || pdfError || attachmentError) && (
            <div className="flex items-center justify-between px-3.5 py-2 rounded-2xl bg-rose-950/90 border border-rose-500/50 text-xs text-rose-200 shadow-xl animate-fadeIn">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0" />
                <span className="truncate">{voiceError || pdfError || attachmentError}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setVoiceError(null);
                  setPdfError(null);
                  setAttachmentError(null);
                }}
                className="text-slate-400 hover:text-white min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full cursor-pointer shrink-0"
                aria-label={t('chat.dismissErrorAria')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Active Speech Recording / Processing Status Bar */}
          {(isListening || isNormalizingVoice) && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-gradient-to-r from-emerald-950/90 via-teal-950/90 to-[#10141f] border border-emerald-500/50 text-xs text-emerald-200 shadow-xl animate-fadeIn">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {isNormalizingVoice ? (
                  <Loader2 className="w-4 h-4 text-cyan-300 animate-spin flex-shrink-0" />
                ) : (
                  <div className="flex items-end gap-1 h-4 flex-shrink-0">
                    <span className="w-1 bg-emerald-400 rounded-full animate-[bounce_0.5s_infinite_100ms] h-2.5" />
                    <span className="w-1 bg-cyan-400 rounded-full animate-[bounce_0.5s_infinite_200ms] h-4" />
                    <span className="w-1 bg-emerald-300 rounded-full animate-[bounce_0.5s_infinite_300ms] h-3" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-white text-[11px] flex items-center gap-1.5 flex-wrap">
                    <span>
                      {isNormalizingVoice
                        ? t('chat.convertingVoice')
                        : t('chat.listeningLang', {
                            lang:
                              sttMode === 'auto'
                                ? detectedVoiceLang === 'auto'
                                  ? t('chat.autoDetectOption')
                                  : `${t('chat.autoDetectOption')}: ${getSttLanguageDisplayLabel(detectedVoiceLang)}`
                                : getSttLanguageDisplayLabel(sttMode),
                          })}
                    </span>
                    {handsFreeMode && (
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                        {t('chat.handsFreeOn')}
                      </span>
                    )}
                  </div>
                  {interimVoiceText && (
                    <p className="text-[11px] text-cyan-300 font-medium truncate italic">"{interimVoiceText}"</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={handleToggleVoiceInput}
                  className="text-white px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-[10px] font-bold cursor-pointer"
                >
                  {isNormalizingVoice ? t('common.cancel') : t('common.done')}
                </button>
              </div>
            </div>
          )}

          {/* Voice Transcription Success / Provider / Confidence Status Banner */}
          {voicePhase === 'success' && voiceStatusInfo && !isListening && !isNormalizingVoice && (
            <div
              className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border text-[10px] animate-fadeIn ${
                voiceStatusInfo.lowConfidence
                  ? 'bg-amber-950/75 border-amber-500/50 text-amber-200'
                  : 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0 truncate">
                {voiceStatusInfo.lowConfidence ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                )}
                <span className="truncate">
                  {voiceStatusInfo.provider}
                  {voiceStatusInfo.languageCode ? ` · ${getSttLanguageDisplayLabel(voiceStatusInfo.languageCode)}` : ''}
                  {typeof voiceStatusInfo.confidence === 'number'
                    ? ` · ${Math.round(voiceStatusInfo.confidence * 100)}%`
                    : ''}
                  {voiceStatusInfo.lowConfidence ? ` — ${t('chat.checkTranscriptBeforeSend')}` : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setVoicePhase('idle')}
                className="text-slate-300 hover:text-white min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full cursor-pointer shrink-0"
                aria-label={t('chat.dismissVoiceStatusAria')}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Compact Composer Utility Bar: Mic Language + Radix Model Picker Trigger */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 min-w-0 max-w-full">
              <Languages className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
              <label htmlFor="stt-language-select" className="hidden sm:inline shrink-0">
                {t('chat.micLanguageLabel')}
              </label>
              <select
                id="stt-language-select"
                aria-label={t('chat.micLanguageTitle')}
                value={sttMode}
                onChange={(e) => handleChangeSttMode(e.target.value)}
                className="bg-white dark:bg-[#111318] border border-slate-300 dark:border-[#262935] focus:border-teal-500 rounded-[12px] px-2 py-1 min-h-[40px] text-xs font-medium text-slate-900 dark:text-slate-100 outline-none cursor-pointer min-w-0 max-w-[165px] sm:max-w-[220px]"
                title={t('chat.micLanguageTitle')}
              >
                <option value="auto">{t('chat.autoDetectOption')}</option>
                <optgroup label={t('chat.indianLanguagesGroup')}>
                  {STT_LANGUAGE_OPTIONS.filter((opt) => opt.group === 'indian').map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.nativeLabel}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={t('chat.internationalLanguagesGroup')}>
                  {STT_LANGUAGE_OPTIONS.filter((opt) => opt.group === 'international').map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.nativeLabel}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="chat-model-picker-btn"
                onClick={() => setIsModelPickerOpen(true)}
                aria-label={t('chat.selectModelAria', { model: activeEngineLabel })}
                className="min-h-[40px] sm:min-h-[36px] px-2.5 py-1 rounded-[12px] bg-white dark:bg-[#111318] border border-slate-300 dark:border-[#262935] hover:border-teal-500 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer max-w-[165px] sm:max-w-[220px]"
              >
                <Cpu className="w-3.5 h-3.5 text-indigo-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
                <span className="truncate">{activeEngineLabel}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              </button>

              {String(primaryModel || '').toLowerCase() === 'gemini-helium' && onSelectEngineTier && (
                <select
                  aria-label={t('chat.thinkingLevelAria')}
                  value={(thinkingLevel || 'HIGH').toUpperCase()}
                  onChange={(e) => {
                    const nextLevel = e.target.value as 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';
                    onSelectEngineTier({
                      primaryModel: 'gemini-helium',
                      thinkingLevel: nextLevel,
                    });
                  }}
                  className="min-h-[40px] sm:min-h-[36px] px-2 py-1 rounded-[12px] bg-white dark:bg-[#111318] border border-indigo-400 dark:border-indigo-500/40 text-xs font-mono font-bold text-indigo-700 dark:text-indigo-200 outline-none cursor-pointer"
                  title={t('chat.thinkingLevelAria')}
                >
                  <option value="MINIMAL">{t('chat.thinkOptionMinimal')}</option>
                  <option value="LOW">{t('chat.thinkOptionLow')}</option>
                  <option value="MEDIUM">{t('chat.thinkOptionMedium')}</option>
                  <option value="HIGH">{t('chat.thinkOptionHigh')}</option>
                  <option value="XHIGH">{t('chat.thinkOptionXHigh')}</option>
                </select>
              )}
            </div>
          </div>

          {/* Offline Draft Protection Banner */}
          {!isOnline && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-950/80 border border-amber-500/40 text-xs text-amber-200 animate-fadeIn">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping shrink-0" />
              <span className="font-medium text-[11px]">
                {t('chat.offlineDraftNotice')}
              </span>
            </div>
          )}

          {/* Multi-File Attachment Preview Chips (Photos, Videos, Audio, Documents) */}
          {attachedFiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 max-w-full">
              {attachedFiles.map((item, idx) => {
                const isVideo = item.mimeType.startsWith('video/');
                const isAudio = item.mimeType.startsWith('audio/');
                const isImage = item.mimeType.startsWith('image/');
                const isUploading = item.status === 'uploading';
                const isError = item.status === 'error';
                const sizeText = formatAttachmentBytes(item.size);
                return (
                  <div
                    key={item.id || `${item.name}-${idx}`}
                    className={`flex flex-col gap-1 px-2.5 py-1.5 rounded-xl border text-xs w-fit max-w-full sm:max-w-[260px] transition-colors ${
                      isError
                        ? 'bg-rose-950/60 border-rose-500/60 text-rose-200'
                        : isUploading
                        ? 'bg-[#121826] border-cyan-500/45 text-slate-200'
                        : 'bg-[#141720] border-[#262935] text-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {item.previewUrl ? (
                        <img
                          src={item.previewUrl}
                          alt={item.name}
                          className="w-7 h-7 rounded-lg object-cover border border-white/10 shrink-0"
                        />
                      ) : isVideo ? (
                        <Film className="w-4 h-4 text-violet-400 shrink-0" />
                      ) : isAudio ? (
                        <Music className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <FileText className="w-4 h-4 text-cyan-400 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate max-w-[130px] text-[11px] font-medium">
                          {item.name}
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-400 tabular-nums">
                          {sizeText && <span>{sizeText}</span>}
                          {isUploading && (
                            <span className="text-cyan-300 font-semibold">
                              {item.progress ?? 0}%
                            </span>
                          )}
                          {isError && (
                            <span className="text-rose-300 truncate max-w-[110px]" title={item.errorMessage}>
                              {item.errorMessage || t('chat.failed')}
                            </span>
                          )}
                        </div>
                      </div>
                      {isVideo && !isUploading && !isError && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/30 font-semibold shrink-0">
                          Video
                        </span>
                      )}
                      {isAudio && !isUploading && !isError && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-semibold shrink-0">
                          Audio
                        </span>
                      )}
                      {isImage && idx === 0 && handsFreeMode && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold shrink-0">
                          {t('chat.micBadge')}
                        </span>
                      )}
                      {isError && item.id && (
                        <button
                          type="button"
                          onClick={() => handleRetryAttachmentUpload(item)}
                          className="text-amber-300 hover:text-white min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full cursor-pointer shrink-0"
                          title={t('chat.retry')}
                          aria-label={`${t('chat.retry')} ${item.name}`}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveAttachment(idx)}
                        className="text-slate-400 hover:text-white min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full cursor-pointer shrink-0"
                        title={t('common.remove')}
                        aria-label={`${t('common.remove')} ${item.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {isUploading && (
                      <div className="w-full h-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-cyan-400 transition-all duration-200"
                          style={{ width: `${Math.max(4, item.progress ?? 0)}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
              <span
                className={`px-2 py-1 rounded-lg border text-[10px] font-semibold tabular-nums shrink-0 ${
                  attachedFiles.length >= MAX_ATTACHED_FILES
                    ? 'bg-amber-950/70 border-amber-500/45 text-amber-200'
                    : 'bg-[#141720] border-[#262935] text-slate-300'
                }`}
                title={
                  attachedFiles.length >= MAX_ATTACHED_FILES
                    ? t('chat.maxFilesReachedTitle', { max: MAX_ATTACHED_FILES })
                    : t('chat.maxFilesCanAddTitle', { max: MAX_ATTACHED_FILES })
                }
              >
                {t('chat.filesCountBadge', { count: attachedFiles.length, max: MAX_ATTACHED_FILES })}
              </span>
            </div>
          )}

          {/* Active Image Studio Mode Bar (only when Image Mode toggled ON via '+') */}
          {isImageMode && (
            <div className="flex flex-col gap-1.5 px-3 py-2 rounded-2xl bg-gradient-to-r from-violet-950/90 to-indigo-950/80 border border-violet-500/50 text-violet-200 text-xs shadow-md animate-fadeIn">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-medium min-w-0">
                  <Palette className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                  <span className="truncate text-[11px]">
                    {attachedFiles.some((f) => f.mimeType.startsWith('image/'))
                      ? t('chat.imageEditModeLabel')
                      : 'AI Image Studio'}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {(['1:1', '16:9', '9:16', '4:3', '3:4'] as const).map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => setImageAspectRatio(ratio)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold border transition-all cursor-pointer ${
                        imageAspectRatio === ratio
                          ? 'bg-violet-500 text-white border-violet-300'
                          : 'bg-black/40 text-violet-300 border-violet-500/30 hover:text-white'
                      }`}
                    >
                      {ratio}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setIsImageMode(false)}
                    aria-label={t('chat.closeImageModeTitle')}
                    className="p-1.5 ml-0.5 rounded-lg hover:bg-white/10 text-violet-300 hover:text-white cursor-pointer"
                    title={t('chat.closeImageModeTitle')}
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
              {!attachedFiles.some((f) => f.mimeType.startsWith('image/')) && (
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pt-0.5">
                  <span className="text-[10px] text-violet-300/80 font-semibold shrink-0 mr-1">{t('chat.imageStyleLabel')}</span>
                  {[
                    { id: 'default', label: 'Default' },
                    { id: 'photoreal', label: 'Photoreal 8K' },
                    { id: 'cinematic', label: 'Cinematic' },
                    { id: 'anime', label: 'Anime' },
                    { id: '3d-studio', label: '3D Studio' },
                    { id: 'watercolor', label: 'Watercolor' },
                  ].map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setImageStylePreset(preset.id)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border transition-all whitespace-nowrap cursor-pointer ${
                        imageStylePreset === preset.id
                          ? 'bg-cyan-500/90 text-slate-950 border-cyan-300'
                          : 'bg-black/35 text-violet-200/80 border-violet-500/25 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Hidden File Input */}
          <input
            type="file"
            multiple
            ref={fileInputRef}
            onChange={handleFileChange}
            accept="image/*,video/*,audio/*,.mp4,.webm,.mov,.mkv,.mp3,.wav,.m4a,.ogg,.aac,.flac,.pdf,.docx,.txt,.csv,.tsv,.md,.json"
            className="hidden"
          />

          {/* Guest-only Cloudflare Turnstile widget (renders only when VITE_TURNSTILE_SITE_KEY is configured) */}
          <TurnstileWidget
            isGuestUser={isGuestUser}
            resetNonce={turnstileResetNonce}
            onTokenChange={setTurnstileToken}
          />

          {/* Calm Docked Input Bar */}
          <div
            ref={plusMenuRef}
            className={`w-full relative bg-white dark:bg-[#141720] border ${
              isListening
                ? 'border-emerald-500 ring-2 ring-emerald-500/25'
                : 'border-slate-300 dark:border-[#292e3d] focus-within:border-teal-500'
            } rounded-[20px] px-1.5 sm:px-2 py-1.5 flex items-end gap-0.5 sm:gap-1.5 shadow-lg transition-colors`}
          >
            {/* '+' Popover Menu for Tools & Attachments (glass-popover only) */}
            {isPlusMenuOpen && (
              <div className="absolute left-0 bottom-full mb-2.5 w-64 max-w-[88vw] max-h-[65dvh] overflow-y-auto custom-scrollbar rounded-[16px] glass-popover shadow-2xl p-1.5 space-y-0.5 z-40 animate-fadeIn">
                <button
                  type="button"
                  disabled={attachedFiles.length >= MAX_ATTACHED_FILES}
                  onClick={() => {
                    if (attachedFiles.length >= MAX_ATTACHED_FILES) return;
                    setIsPlusMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  title={
                    attachedFiles.length >= MAX_ATTACHED_FILES
                      ? t('chat.maxFilesReachedTitle', { max: MAX_ATTACHED_FILES })
                      : t('chat.addMediaTitle')
                  }
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-200 hover:bg-slate-800/80 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  <Paperclip className="w-4 h-4 text-cyan-400 shrink-0" />
                  <span>{t('chat.addMediaTitle')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsPlusMenuOpen(false);
                    setIsComposerEmojiOpen(true);
                  }}
                  className="xs:hidden w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-200 hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  <Smile className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>{t('chat.emojiPickerLabel')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsImageMode((prev) => !prev);
                    setIsPlusMenuOpen(false);
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-xs font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    isImageMode
                      ? 'bg-violet-950/70 text-violet-200'
                      : 'text-slate-200 hover:bg-slate-800/80'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Palette className="w-4 h-4 text-violet-400 shrink-0" />
                    <span>{t('chat.imageStudioEditLabel')}</span>
                  </span>
                  {isImageMode && <Check className="w-3.5 h-3.5 text-violet-400" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    toggleHandsFreeMode();
                    setIsPlusMenuOpen(false);
                  }}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-xs font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    handsFreeMode
                      ? 'bg-amber-950/60 text-amber-200'
                      : 'text-slate-200 hover:bg-slate-800/80'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Zap className={`w-4 h-4 shrink-0 ${handsFreeMode ? 'text-amber-400 fill-amber-400' : 'text-amber-400'}`} />
                    <span>{t('chat.handsFreeAutoSend')}</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">{handsFreeMode ? 'ON' : 'OFF'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowVoicePicker(true);
                    setIsPlusMenuOpen(false);
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-200 hover:bg-slate-800/80 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <Volume2 className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>{t('chat.changeVoiceLabel')}</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">{activeVoice}</span>
                </button>

                {onOpenGeoWeather && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlusMenuOpen(false);
                      onOpenGeoWeather();
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-200 hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer transition-colors"
                  >
                    <CloudSun className="w-4 h-4 text-cyan-400 shrink-0" />
                    <span>{t('sidebar.geoWeather')}</span>
                  </button>
                )}

                {onOpenDevLab && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlusMenuOpen(false);
                      onOpenDevLab();
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-200 hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer transition-colors"
                  >
                    <Rocket className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{t('sidebar.devLabs')}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setIsPlusMenuOpen(false);
                    const lastAgentMsg = [...messages].reverse().find((m) => m.role === 'model' && m.content);
                    if (lastAgentMsg) {
                      setAudioNotesContent(lastAgentMsg.content);
                      setAudioNotesTitle(lastAgentMsg.content.slice(0, 40) + '...');
                    }
                    setIsAudioNotesOpen(true);
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-200 hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  <Radio className="w-4 h-4 text-cyan-400 shrink-0" />
                  <span>{t('chat.audioNotesLabel')}</span>
                </button>
              </div>
            )}

            {/* Left '+' Button (Attachment + Quick Tools) */}
            <button
              type="button"
              disabled={attachedFiles.length >= MAX_ATTACHED_FILES}
              onClick={() => {
                if (attachedFiles.length >= MAX_ATTACHED_FILES) return;
                setIsComposerEmojiOpen(false);
                setIsPlusMenuOpen((prev) => !prev);
              }}
              className={`relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-all flex-shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isPlusMenuOpen
                  ? 'bg-slate-700 text-white rotate-45'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/90'
              }`}
              title={
                attachedFiles.length >= MAX_ATTACHED_FILES
                  ? t('chat.maxFilesReachedTitle', { max: MAX_ATTACHED_FILES })
                  : t('chat.toolsButtonTitle')
              }
              aria-label={
                attachedFiles.length >= MAX_ATTACHED_FILES
                  ? t('chat.maxFilesReachedTitle', { max: MAX_ATTACHED_FILES })
                  : t('chat.toolsButtonTitle')
              }
              aria-expanded={isPlusMenuOpen}
            >
              <Plus className="w-5 h-5" />
              {(isImageMode || handsFreeMode) && !isPlusMenuOpen && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-400" />
              )}
            </button>

            {/* Full Categorized Emoji Section Button (trigger hidden on <420px; accessible via '+' menu) */}
            <div ref={composerEmojiRef} className="relative flex-shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  setIsComposerEmojiOpen((prev) => !prev);
                }}
                className={`hidden xs:flex min-w-[44px] min-h-[44px] items-center justify-center rounded-full transition-colors cursor-pointer ${
                  isComposerEmojiOpen
                    ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                    : 'text-slate-300 hover:text-amber-300 hover:bg-slate-800/90'
                }`}
                title={t('chat.emojiPickerLabel')}
                aria-label={t('chat.emojiPickerLabel')}
                aria-expanded={isComposerEmojiOpen}
              >
                <Smile className="w-5 h-5" />
              </button>

              {isComposerEmojiOpen && (
                <Suspense fallback={null}>
                  <EmojiPickerPopover
                    isOpen={isComposerEmojiOpen}
                    onClose={() => setIsComposerEmojiOpen(false)}
                    onSelectEmoji={handleInsertComposerEmoji}
                    mode="composer"
                    align="left"
                  />
                </Suspense>
              )}
            </div>

            {/* Clean Auto-Expanding Textarea */}
            <textarea
              ref={textareaRef}
              aria-label={t('chat.messageInputAria')}
              value={isListening && interimVoiceText ? (inputText ? `${inputText} ${interimVoiceText}` : interimVoiceText) : inputText}
              onChange={(e) => {
                setInputText(e.target.value);
                const el = e.target;
                el.style.height = 'auto';
                el.style.height = Math.min(el.scrollHeight, 160) + 'px';
              }}
              onPaste={handleTextareaPaste}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder={
                isListening
                  ? t('chat.listeningPlaceholder')
                  : attachedFiles.length > 0
                  ? t('chat.askAboutFilePlaceholder')
                  : t('chat.placeholder')
              }
              className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-[15px] text-slate-900 dark:text-slate-100 placeholder-slate-500 dark:placeholder-slate-400 resize-none focus:outline-none min-h-[44px] max-h-40 py-2.5 px-1 leading-normal"
            />

            {/* Right Controls: Mic + Circular Send/Stop */}
            <div className="flex items-center gap-0.5 sm:gap-1 flex-shrink-0">
              <button
                type="button"
                onClick={handleToggleVoiceInput}
                aria-busy={voicePhase === 'processing'}
                className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-all cursor-pointer ${
                  voicePhase === 'processing'
                    ? 'bg-teal-600 text-white ring-2 ring-teal-400/50'
                    : isListening
                    ? 'bg-rose-600 text-white shadow-md shadow-rose-600/40 ring-2 ring-rose-400/50'
                    : voicePhase === 'error'
                    ? 'text-rose-600 dark:text-rose-300 bg-rose-100 dark:bg-rose-950/60 hover:bg-rose-200 dark:hover:bg-rose-900/70'
                    : handsFreeMode
                    ? 'text-amber-600 dark:text-amber-300 bg-amber-100 dark:bg-amber-500/15 hover:bg-amber-200 dark:hover:bg-amber-500/25'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/90'
                }`}
                title={
                  voicePhase === 'processing'
                    ? t('chat.micProcessingTitle')
                    : isListening
                    ? t('chat.micStopTitle')
                    : handsFreeMode
                    ? t('chat.micHandsFreeTitle')
                    : t('chat.micVoiceInputTitle')
                }
                aria-label={
                  voicePhase === 'processing'
                    ? t('chat.micProcessingTitle')
                    : isListening
                    ? t('chat.micStopTitle')
                    : handsFreeMode
                    ? t('chat.micHandsFreeTitle')
                    : t('chat.micVoiceInputTitle')
                }
              >
                {voicePhase === 'processing' ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : isListening ? (
                  <MicOff className="w-5 h-5" />
                ) : (
                  <Mic className="w-5 h-5" />
                )}
              </button>

              {isLoading && onStopStreaming ? (
                <button
                  type="button"
                  onClick={handleStopStreamingWithFlush}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-white text-slate-950 hover:bg-slate-200 shadow-lg transition-all active:scale-95 cursor-pointer"
                  title={t('chat.stopGenerating')}
                  aria-label={t('chat.stopGenerating')}
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={
                    isAnyAttachmentUploading ||
                    (!inputText.trim() && !hasReadyAttachments) ||
                    isLoading ||
                    (requiresGuestTurnstile && !turnstileToken)
                  }
                  className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full shadow-lg transition-all active:scale-95 disabled:opacity-30 disabled:pointer-events-none cursor-pointer ${accentStyles.sendBtn}`}
                  title={
                    requiresGuestTurnstile && !turnstileToken
                      ? t('chat.completeVerificationTitle')
                      : isAnyAttachmentUploading
                      ? t('chat.mediaUploadingTitle')
                      : t('chat.sendTitle')
                  }
                  aria-label={t('chat.sendTitle')}
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </footer>



      {/* Visual Memory Insights Side Panel (Lazy Loaded) */}
      {showMemoryInsight && (
        <Suspense fallback={null}>
          <MemoryInsightsPanel
            isOpen={showMemoryInsight}
            onClose={() => setShowMemoryInsight(false)}
            themeAccent={themeAccent}
            appName={brand.fullName}
            messages={messages}
          />
        </Suspense>
      )}

      {/* Phone Notification & Device Controller Shade Drawer (Lazy Loaded) */}
      {showPhoneDrawer && (
        <Suspense fallback={null}>
          <PhoneNotificationDeviceControl
            isOpen={showPhoneDrawer}
            onClose={() => setShowPhoneDrawer(false)}
            themeAccent={themeAccent}
          />
        </Suspense>
      )}

      {/* Fullscreen High-Res Image Lightbox Modal */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('chat.imagePreviewAria')}
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setLightboxImage(null);
          }}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-3 sm:p-4 safe-top safe-bottom"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-w-4xl max-h-[85dvh] w-full flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between gap-2 mb-3 px-1 sm:px-2">
              <span className="text-xs font-mono text-cyan-300 min-w-0 truncate">
                {lightboxImage.modelName || `${brand.englishName} Image Studio`}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const url = lightboxImage.url;
                    setLightboxImage(null);
                    appendAttachedItems([
                      {
                        data: url,
                        mimeType: url.startsWith('data:image/webp') ? 'image/webp' : url.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/png',
                        name: 'edit-source-image',
                        previewUrl: url,
                      },
                    ]);
                    textareaRef.current?.focus();
                  }}
                  className="min-h-[44px] px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden xs:inline">{t('chat.editThisImage')}</span>
                  <span className="xs:hidden">{t('chat.editShort')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
                  title={t('common.close')}
                  aria-label={t('common.close')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              src={lightboxImage.url}
              alt={t('chat.fullResolutionPreviewAlt')}
              className="max-h-[75dvh] w-auto max-w-full object-contain rounded-2xl border border-white/15 shadow-2xl"
            />
          </div>
        </div>
      )}

      {/* Direct Gemini Live WebSocket Multimodal Assistant (Lazy Loaded) */}
      {isMitraLiveOpen && (
        <Suspense fallback={null}>
          <MitraLiveModal
            isOpen={isMitraLiveOpen}
            onClose={() => setIsMitraLiveOpen(false)}
            themeAccent={themeAccent}
            sessionId={sessionId}
            customGeminiKey={customGeminiKey}
            preferredVoice={activeVoice}
            preferredLanguage={preferredLanguage}
            appName={appName}
            isGuestMode={isGuestUser}
            onRequestSignIn={onOpenAuthModal}
          />
        </Suspense>
      )}

      {/* Desi Audio Notes / 2-Speaker AI Podcast Modal */}
      {isAudioNotesOpen && (
        <Suspense fallback={null}>
          <AudioNotesModal
            isOpen={isAudioNotesOpen}
            onClose={() => setIsAudioNotesOpen(false)}
            initialContent={audioNotesContent}
            initialTitle={audioNotesTitle}
            themeAccent={themeAccent}
          />
        </Suspense>
      )}

      {/* Radix Bottom Sheet Model Picker */}
      {isModelPickerOpen && (
        <Suspense fallback={null}>
          <ChatModelPickerSheet
            open={isModelPickerOpen}
            onOpenChange={setIsModelPickerOpen}
            primaryModel={primaryModel}
            thinkingLevel={thinkingLevel}
            activeEngineLabel={activeEngineLabel}
            onModelChange={onModelChange}
            onSelectEngineTier={onSelectEngineTier}
          />
        </Suspense>
      )}
    </div>
  );
};
