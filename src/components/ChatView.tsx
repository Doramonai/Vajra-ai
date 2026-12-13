import React, { useState, useRef, useEffect, useCallback, useMemo, Suspense, lazy } from 'react';
import { safeStorageSet } from '../lib/safeStorage.ts';
import { RobotAvatar } from './RobotAvatar';
import { FormattedMessage } from './FormattedMessage';
import { InChatArtifactWidget, TATTVA_QUIZ_FEEDBACK_EVENT, QuizFeedbackEventDetail } from './InChatArtifactWidget';
import { detectInChatArtifacts } from '../utils/artifactDetector';
import { AVAILABLE_MODELS } from '../lib/models';
import {
  CONSUMER_ENGINE_TIERS,
  resolveConsumerEngineTier,
  getConsumerEngineDisplayLabel,
} from '../lib/consumerEngineTiers';
import { UserProfileMenu } from './UserProfileMenu';
import { MobileChatMessage, ThemeAccent, ImageDebugInfo, PersonaMode, MITRA_VOICE_PROFILES, InChatArtifact } from '../types';
import { AllowedLiveVoice, normalizeLiveVoice } from '../lib/liveWsProtocol';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { getFirebaseAuthHeaders } from '../lib/firebase';
import {
  speakTextSequence,
  stopSpeech,
  startSpeechRecognition,
  RecognitionController,
  detectSpokenLanguage,
  getPreferredVoice,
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
  Cpu,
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
  CheckCircle2,
  XCircle,
  GraduationCap,
  AlertTriangle,
  ShieldCheck,
  Share2,
  Lightbulb,
} from 'lucide-react';
import { ProcessStepsIndicator } from './ProcessStepsIndicator';
import { AndroidIntent, executeAndroidBridgeIntent, normalizeAlarmTimeTo24H } from '../lib/androidBridge';
import { triggerBlobDownload } from '../utils/fileDownload';
import { AudioNotesModal } from './AudioNotesModal';
import { EmojiPickerPopover } from './EmojiPickerPopover';
import { QUICK_REACTION_EMOJIS } from '../data/emojis';

const MemoryInsightsPanel = lazy(() => import('./MemoryInsightsPanel').then((m) => ({ default: m.MemoryInsightsPanel })));
const MitraLiveModal = lazy(() => import('./MitraLiveModal').then((m) => ({ default: m.MitraLiveModal })));
const AndroidAutomationBridge = lazy(() => import('./AndroidAutomationBridge').then((m) => ({ default: m.AndroidAutomationBridge })));
const PhoneNotificationDeviceControl = lazy(() => import('./PhoneNotificationDeviceControl').then((m) => ({ default: m.PhoneNotificationDeviceControl })));


interface ChatMessageBubbleItemProps {
  msg: MobileChatMessage;
  msgIndex: number;
  prevMsg: MobileChatMessage | null;
  accentStyles: any;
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
  onRetryMessage?: (messageId: string) => void;
  onOpenInDevLab?: (artifact: InChatArtifact) => void;
  onSendQuickPrompt?: (prompt: string) => void;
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
  onRetryMessage,
  onOpenInDevLab,
  onSendQuickPrompt,
}) => {
  const isUser = msg.role === 'user';
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showReactionPicker, setShowReactionPicker] = useState(false);
  const reactionPickerRef = useRef<HTMLDivElement>(null);
  const deferredContent = React.useDeferredValue(msg.content);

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
      const m = (deferredContent || '').match(/!\[.*?\]\((data:image\/[^)]+|https?:\/\/[^)]+)\)/);
      return m ? m[1] : undefined;
    })();
  }, [msg.generatedImageUrl, deferredContent]);

  const rawText = React.useMemo(() => {
    return (deferredContent || '')
      .replace(/!\[.*?\]\((data:image\/[^)]+|https?:\/\/[^)]+)\)/g, '')
      .trim();
  }, [deferredContent]);

  const { artifacts, cleanedText } = React.useMemo(() => {
    return detectInChatArtifacts(rawText, Boolean(msg.isStreaming));
  }, [rawText, msg.isStreaming]);

  const suggestedPrompt = React.useMemo(() => {
    if (renderedImg || isUser) return null;
    const rawContent = deferredContent || '';
    const quoteMatch = rawContent.match(/>\s*[*"“]([^"”*]{15,})[*"”]/);
    if (quoteMatch) {
      return quoteMatch[1].trim();
    }
    const labelMatch = rawContent.match(
      /(?:Cinematic AI Prompt|AI Image Generation Prompt|AI Prompt|इमेज प्रॉम्प्ट|Prompt)[*:\s\n>]+["*“]([^"”*]{15,})["*”]/i
    );
    if (labelMatch) {
      return labelMatch[1].trim();
    }
    if (prevMsg && prevMsg.role === 'user' && !prevMsg.documentName) {
      const prevText = prevMsg.content || '';
      const isRefusal = /text-based communication|चूँकि मैं अभी|Midjourney|DALL-E|Stable Diffusion/i.test(rawContent);
      const hasVisualIntent = /tiger|lion|sunset|sunrise|robot|portrait|scenery|art|drawing|painting|चित्र|तस्वीर|फोटो|इमेज/i.test(prevText);
      if (isRefusal || hasVisualIntent) {
        return prevText.replace(/^["'“](.*)["'”]$/, '$1').trim();
      }
    }
    return null;
  }, [renderedImg, isUser, deferredContent, prevMsg]);

  return (
    <div
      className={`flex flex-col ${
        isUser ? 'items-end' : 'items-start'
      } space-y-1 relative z-10 min-w-0 w-full animate-msgEnter`}
    >
      {/* User Bubble with 3-Dots Menu & Actions */}
      {isUser ? (
        <div className="flex flex-col items-end gap-1 max-w-[88%] sm:max-w-[78%] min-w-0">
          <div className={`px-3.5 py-2.5 rounded-2xl rounded-tr-sm shadow-md text-[13.5px] sm:text-[15px] leading-relaxed font-medium break-words max-w-full ${accentStyles.userBubble}`}>
            {msg.content}
            {msg.documentName && (
              <div className="mt-2 text-[10px] opacity-80 flex items-center gap-1 pt-1 border-t border-white/20">
                <Paperclip className="w-3 h-3" />
                <span className="truncate">{msg.documentName}</span>
              </div>
            )}
            {msg.imageUri && (
              <div className="mt-2 rounded-xl overflow-hidden border border-white/20 max-w-[220px]">
                <img src={msg.imageUri} alt="User Upload" className="w-full h-auto object-cover" />
              </div>
            )}
          </div>

          {/* Action Row: Timestamp, Quick Copy, Quick Retry, and 3-Dots Menu */}
          <div className="flex items-center gap-1 px-1 text-[10px] text-slate-500 font-mono relative">
            <span className="tabular-nums mr-0.5">{msg.timestamp}</span>

            <button
              type="button"
              onClick={() => onCopy(msg.id, msg.content)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60 transition-colors cursor-pointer"
              title="मैसेज कॉपी करें (Copy)"
            >
              {isCopied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>

            {onRetryMessage && (
              <button
                type="button"
                onClick={() => onRetryMessage(msg.id)}
                className="p-1 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-slate-800/60 transition-colors cursor-pointer"
                title="पुनः प्रयास करें (Retry & Regenerate)"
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
                className={`p-1 rounded-lg transition-colors cursor-pointer ${
                  showUserMenu
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
                title="अन्य विकल्प (More actions)"
                aria-expanded={showUserMenu}
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>

              {/* Popover Dropdown Menu */}
              {showUserMenu && (
                <div
                  className="absolute right-0 bottom-full mb-1.5 z-40 min-w-[170px] bg-[#12151e] border border-[#2b3042] rounded-xl shadow-2xl py-1 backdrop-blur-md animate-fadeIn"
                  onClick={(e) => e.stopPropagation()}
                >
                  {onRetryMessage && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowUserMenu(false);
                        onRetryMessage(msg.id);
                      }}
                      className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-200 hover:text-white hover:bg-cyan-950/50 flex items-center gap-2 cursor-pointer transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      <span>पुनः प्रयास (Retry)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      onCopy(msg.id, msg.content);
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/60 flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="text-emerald-400">कॉपी हुआ!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>कॉपी करें (Copy)</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      onSetInputText(msg.content);
                    }}
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-800/60 flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>एडिट करें (Edit text)</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* AI Response — Clean Wide Mobile-Friendly Surface */
        <div className={`px-3.5 py-3.5 sm:px-5 sm:py-4 rounded-2xl w-full max-w-full bg-[#10121a]/90 border border-[#222634] shadow-lg relative z-10 text-slate-100 min-w-0`}>
          {renderedImg && (
            <div className="mb-3 rounded-2xl overflow-hidden border border-[#262935] shadow-2xl relative group bg-black/50">
              <img
                src={renderedImg}
                alt="Generated AI Art"
                onClick={() => onPreviewImage(renderedImg, msg.modelName)}
                className="w-full max-h-96 object-contain rounded-2xl transition-transform duration-300 group-hover:scale-[1.01] cursor-zoom-in mx-auto"
                loading="lazy"
                title="बड़ा करके देखें (Click to Zoom)"
              />
              <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur-md text-[10px] font-semibold text-cyan-300 border border-cyan-500/30 flex items-center gap-1.5">
                <Sparkles className="w-3 h-3 text-cyan-400" />
                <span>{msg.modelName || 'AI Image Studio'}</span>
              </div>
              <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                {prevMsg?.role === 'user' && prevMsg.content.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => onGenerateImage(prevMsg.content.trim())}
                    className="px-3 py-1.5 rounded-xl bg-emerald-950/90 hover:bg-emerald-900 text-emerald-100 text-xs font-semibold flex items-center gap-1.5 shadow-lg backdrop-blur-md transition-all active:scale-95 border border-emerald-400/40 cursor-pointer"
                    title="इसी प्रॉम्प्ट से नया वेरिएशन बनाएं (Regenerate Variation)"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
                    <span>पुनः (Variation)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onAttachImageForEdit(renderedImg)}
                  className="px-3 py-1.5 rounded-xl bg-violet-950/90 hover:bg-violet-900 text-violet-100 text-xs font-semibold flex items-center gap-1.5 shadow-lg backdrop-blur-md transition-all active:scale-95 border border-violet-400/40 cursor-pointer"
                  title="इस इमेज को एडिट करें (Edit this image)"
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

          {/* Interactive In-Chat Dynamic Artifacts & Workstation Widgets */}
          {artifacts.length > 0 && (
            <div className="space-y-3 mb-3 relative z-20 min-w-0 w-full">
              {artifacts.map((art) => (
                <InChatArtifactWidget
                  key={art.id}
                  artifact={art}
                  themeAccent={themeAccent}
                  appName={appName}
                  isStreaming={Boolean(msg.isStreaming)}
                  onRefinePrompt={(prompt) => {
                    onSetInputText(prompt);
                  }}
                  onOpenInDevLab={onOpenInDevLab}
                />
              ))}
            </div>
          )}

          {/* Real-time Backend Execution & Deep Search / Thinking Steps */}
          <ProcessStepsIndicator
            steps={msg.processSteps}
            thoughtSummary={msg.thoughtSummary}
            isStreaming={msg.isStreaming}
            hasFinalText={Boolean(cleanedText || renderedImg)}
            thinkingLevel={msg.thinkingLevel}
          />

          {/* Message Content with PrismJS Syntax Highlighting */}
          {(cleanedText || renderedImg || !msg.isStreaming) && (
            <FormattedMessage
              content={cleanedText || (renderedImg ? '🎨 यहाँ आपका AI चित्र तैयार है!' : msg.content)}
              isStreaming={msg.isStreaming}
            />
          )}

          {/* Suggested Image Prompt Generator */}
          {suggestedPrompt && (
            <div className="mt-3.5 p-3 rounded-2xl bg-gradient-to-r from-violet-950/70 via-indigo-950/60 to-[#0e111a] border border-violet-500/40 shadow-xl animate-fadeIn">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-violet-300 mb-1.5">
                <Sparkles className="w-3.5 h-3.5 text-violet-400" />
                <span>सुझाया गया AI चित्र प्रॉम्प्ट तैयार है:</span>
              </div>
              <p className="text-[11px] text-slate-300 italic line-clamp-3 mb-2.5 font-mono bg-black/40 p-2 rounded-xl border border-white/5">
                "{suggestedPrompt}"
              </p>
              <button
                type="button"
                onClick={() => onGenerateImage(suggestedPrompt)}
                className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-bold text-xs shadow-md shadow-violet-600/30 transition-all flex items-center justify-center gap-2 active:scale-95 cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>🎨 अभी यह चित्र जनरेट करें (Render Image Now)</span>
              </button>
            </div>
          )}

          {/* Search Grounding Sources / Citations */}
          <SearchSources sources={msg.sources || []} />

          {/* Thinking Level & Transparent Fallback Indicator */}
          {(msg.thinkingLevel || msg.isFallback) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {msg.thinkingLevel && (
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

          {/* 2-Model Parallel Cross-Verify Consensus Panel ("सत्य चेक") */}
          {!msg.isStreaming && msg.crossVerify && (
            <div className="mt-3 p-3 rounded-xl bg-[#0b0f17] border border-emerald-500/30 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-emerald-300">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>सत्य चेक (2-Model Cross-Verify)</span>
                </span>
                <span className="text-[11px] font-mono font-bold tabular-nums text-emerald-200">
                  {msg.crossVerify.agreementPercent !== null
                    ? `${msg.crossVerify.agreementPercent}% सहमति · `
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
                    title="छोटा सारांश WhatsApp पर भेजें व कॉपी करें"
                  >
                    <Share2 className="w-3 h-3 shrink-0" />
                    <span>WhatsApp पर छोटा भेजें</span>
                  </a>
                );
              })()}
              {onSendQuickPrompt && (
                <button
                  type="button"
                  onClick={() =>
                    onSendQuickPrompt(
                      `ऊपर दिए गए उत्तर को याद रखने के लिए एक बहुत आसान देसी ट्रिक / शॉर्टकट (Mnemonic) और 3 मुख्य बिंदु बनाओ:\n\n${msg.content.slice(0, 700)}`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141923] hover:bg-[#1a2230] border border-[#262d3d] text-[11px] font-medium text-amber-300 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  title="इस उत्तर को याद रखने की आसान ट्रिक बनाएं"
                >
                  <Lightbulb className="w-3 h-3 shrink-0" />
                  <span>आसान ट्रिक बनाओ</span>
                </button>
              )}
              <button
                type="button"
                disabled={isDownloadingPdf}
                onClick={() => onExportPdf(msg.id, msg.content)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141923] hover:bg-[#1a2230] border border-[#262d3d] text-[11px] font-medium text-cyan-300 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                title="PDF दस्तावेज़ डाउनलोड करें"
              >
                <FileDown className="w-3 h-3 shrink-0" />
                <span>PDF डाउनलोड</span>
              </button>
            </div>
          )}

          {/* AI Response Footer Actions */}
          <div className="mt-3 pt-2 border-t border-[#222634] flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
            <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
              <button
                onClick={() => onSpeak(msg.id, msg.content)}
                className={`min-h-[34px] flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                  isSpeaking
                    ? 'text-cyan-300 bg-cyan-950/90 border border-cyan-500/60 shadow-md shadow-cyan-500/20'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
                title={isSpeaking ? 'आवाज़ बंद करें' : 'आवाज़ में सुनें'}
              >
                {isSpeaking ? (
                  <>
                    <div className="flex items-end gap-0.5 h-3 px-0.5">
                      <span className="w-0.5 bg-cyan-400 rounded-full animate-[bounce_0.6s_infinite_100ms] h-2" />
                      <span className="w-0.5 bg-violet-400 rounded-full animate-[bounce_0.6s_infinite_300ms] h-3" />
                      <span className="w-0.5 bg-cyan-400 rounded-full animate-[bounce_0.6s_infinite_200ms] h-2.5" />
                    </div>
                    <span className="text-[10px] font-bold text-cyan-300">सुन रहे हैं...</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-cyan-400" />
                    <span className="text-[10px] font-medium">सुने</span>
                  </>
                )}
              </button>

              <button
                onClick={() => onCopy(msg.id, msg.content)}
                className="min-w-[34px] min-h-[34px] flex items-center justify-center p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60 transition-colors cursor-pointer"
                title="Copy message"
              >
                {isCopied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                onClick={() => onExportPdf(msg.id, msg.content)}
                disabled={isDownloadingPdf}
                className="min-h-[34px] flex items-center gap-1 px-2 py-1.5 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-slate-800/60 transition-colors cursor-pointer"
                title="PDF दस्तावेज़ डाउनलोड करें (Download as PDF)"
              >
                <FileDown className={`w-3.5 h-3.5 ${isDownloadingPdf ? 'animate-bounce text-cyan-400' : ''}`} />
                <span className="text-[10px] font-medium hidden xs:inline">PDF</span>
              </button>

              {onRetryMessage && (
                <button
                  type="button"
                  onClick={() => onRetryMessage(msg.id)}
                  className="min-h-[34px] flex items-center gap-1 px-2 py-1.5 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-slate-800/60 transition-colors cursor-pointer"
                  title="उत्तर पुनः जनरेट करें (Regenerate)"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-cyan-400" />
                  <span className="text-[10px] font-medium hidden xs:inline">पुनः</span>
                </button>
              )}

              <div ref={reactionPickerRef} className="relative flex items-center gap-0.5 ml-1 pl-1.5 border-l border-slate-800/80">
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
                        className={`min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg text-[14px] leading-none transition-transform active:scale-115 cursor-pointer ${
                          isActive
                            ? 'bg-cyan-500/20 ring-1 ring-cyan-400/50 scale-105'
                            : 'opacity-75 hover:opacity-100 hover:bg-slate-800/70'
                        }`}
                        title={`प्रतिक्रिया दें (${em})`}
                        aria-label={`React with ${em}`}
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
                  className={`min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    showReactionPicker
                      ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                      : 'text-slate-400 hover:text-cyan-300 hover:bg-slate-800/70'
                  }`}
                  title="सभी इमोजी चुनें (Full Emoji Section)"
                  aria-label="Open full emoji reaction picker"
                  aria-expanded={showReactionPicker}
                >
                  <Smile className="w-3.5 h-3.5" />
                </button>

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
              </div>
            </div>

            {msg.isStreaming ? (
              <div className="flex items-center gap-1.5 font-mono text-[9px] text-emerald-400 bg-emerald-950/70 px-2 py-0.5 rounded-full border border-emerald-500/40">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span className="font-bold">Live</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 font-mono text-[9px] text-slate-400 max-w-full">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${msg.isFallback ? 'bg-amber-400' : 'bg-emerald-400'}`} />
                <span className="truncate max-w-[170px] sm:max-w-[260px]">{msg.provider ? `${msg.provider} • ` : ''}{msg.friendlyName || msg.modelName || resolveActiveBrandIdentity(appName).fullName}</span>
              </div>
            )}
          </div>
        </div>
      )}

      <span className="text-[9px] text-slate-600 px-1 tabular-nums">{msg.timestamp}</span>
    </div>
  );
});

ChatMessageBubbleItem.displayName = 'ChatMessageBubbleItem';

interface ChatViewProps {
  appName: string;
  themeAccent: ThemeAccent;
  messages: MobileChatMessage[];
  streamingMessage?: MobileChatMessage | null;
  onSendMessage: (
    text: string,
    attachment?: { data: string; mimeType: string; name: string },
    options?: { councilMode?: boolean; crossVerify?: boolean }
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
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';
  onModelChange: (model: string) => void;
  onSelectEngineTier?: (tier: { primaryModel: string; thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH' }) => void;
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
  pendingDraft?: { text?: string; imageUrl?: string; nonce: number } | null;
  onConsumePendingDraft?: () => void;
  autoOpenMitraLive?: boolean;
  onConsumedAutoOpenLive?: () => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  appName,
  themeAccent,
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
  pendingDraft,
  onConsumePendingDraft,
  autoOpenMitraLive = false,
  onConsumedAutoOpenLive,
}) => {
  const brand = resolveActiveBrandIdentity(appName);
  const [inputText, setInputText] = useState('');
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [isCrossVerifyEnabled, setIsCrossVerifyEnabled] = useState(false);
  const activeEngineTierId = resolveConsumerEngineTier(primaryModel, thinkingLevel);
  const activeEngineLabel = getConsumerEngineDisplayLabel(primaryModel, thinkingLevel);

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
        const prompt = `इस उत्तर पर एक इंटरैक्टिव स्टडी क्विज़ (Study Quiz) 5 प्रश्नों और फ़्लैशकार्ड्स के साथ \`\`\`quiz JSON ब्लॉक में बनाएं:\n\n${e.detail.content.slice(0, 1000)}`;
        onSendMessage(prompt);
      }
    };
    window.addEventListener('tattva:open_audio_notes', audioNotesHandler);
    window.addEventListener('tattva:quiz_me_requested', quizMeHandler);
    return () => {
      window.removeEventListener('tattva:open_audio_notes', audioNotesHandler);
      window.removeEventListener('tattva:quiz_me_requested', quizMeHandler);
    };
  }, [onSendMessage]);

  useEffect(() => {
    if (!window.visualViewport) return;

    const handleResize = () => {
      const offset = window.innerHeight - window.visualViewport!.height;
      // Subtract a small buffer if needed, but usually offset is enough
      setKeyboardOffset(Math.max(0, offset));
    };

    window.visualViewport.addEventListener('resize', handleResize);
    window.visualViewport.addEventListener('scroll', handleResize);
    handleResize(); // Initial check

    return () => {
      window.visualViewport?.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('scroll', handleResize);
    };
  }, []);
  const [attachedFile, setAttachedFile] = useState<{
    data: string;
    mimeType: string;
    name: string;
    previewUrl?: string;
  } | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [detectedVoiceLang, setDetectedVoiceLang] = useState<'hi-IN' | 'en-IN'>(() => {
    try {
      return localStorage.getItem('tattva_stt_mode') === 'en-IN' ? 'en-IN' : 'hi-IN';
    } catch {
      return 'hi-IN';
    }
  });
  const [sttMode, setSttMode] = useState<'auto' | 'hi-IN' | 'en-IN'>(() => {
    try {
      const saved = localStorage.getItem('tattva_stt_mode');
      if (saved === 'hi-IN' || saved === 'en-IN' || saved === 'auto') return saved;
    } catch {
      // ignore
    }
    return 'auto';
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
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [currentlySpeakingId, setCurrentlySpeakingId] = useState<string | null>(null);
  const [isImageMode, setIsImageMode] = useState(false);
  const [imageAspectRatio, setImageAspectRatio] = useState<'1:1' | '16:9' | '9:16' | '4:3' | '3:4'>('1:1');
  const [imageStylePreset, setImageStylePreset] = useState<string>('default');
  const [lightboxImage, setLightboxImage] = useState<{ url: string; modelName?: string } | null>(null);
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);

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

  // Auto-restore unsent chat draft on session load
  useEffect(() => {
    if (!sessionId) return;
    try {
      const savedDraft = sessionStorage.getItem(`tattva_draft_${sessionId}`);
      if (savedDraft && !inputText) {
        setInputText(savedDraft);
      }
    } catch {
      // ignore
    }
  }, [sessionId]);

  // Debounced auto-save unsent chat draft to sessionStorage
  useEffect(() => {
    if (!sessionId) return;
    const timer = setTimeout(() => {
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
  const [activeVoice, setActiveVoice] = useState<AllowedLiveVoice>(() =>
    normalizeLiveVoice(preferredVoice || getPreferredVoice())
  );

  useEffect(() => {
    if (preferredVoice) {
      setActiveVoice(normalizeLiveVoice(preferredVoice));
    }
  }, [preferredVoice]);

  useEffect(() => {
    const syncVoice = (e: any) => {
      setActiveVoice(normalizeLiveVoice(e?.detail?.voice || getPreferredVoice()));
    };
    window.addEventListener(VOICE_CHANGED_EVENT, syncVoice);
    return () => {
      window.removeEventListener(VOICE_CHANGED_EVENT, syncVoice);
      stopSpeech();
    };
  }, []);

  const handleSelectChatVoice = (voiceId: AllowedLiveVoice) => {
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
            await fetch('/api/memory/reaction', {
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
  const attachedFileRef = useRef(attachedFile);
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
  attachedFileRef.current = attachedFile;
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
      setAttachedFile({
        data: pendingDraft.imageUrl,
        mimeType: 'image/png',
        name: 'library-image.png',
        previewUrl: pendingDraft.imageUrl,
      });
      setIsImageMode(true);
    }
    if (pendingDraft.text) {
      setInputText(pendingDraft.text);
    }
    onConsumePendingDraft?.();
  }, [pendingDraft?.nonce]);

  const accentStyles = useMemo(() => ({
    violet: {
      text: 'text-violet-400',
      userBubble: 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white',
      aiBorder: 'border-violet-500/35',
      sendBtn: 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-violet-600/25',
      micActive: 'bg-gradient-to-r from-rose-600 to-violet-600 text-white shadow-rose-500/35',
      tag: 'text-violet-300 bg-violet-950/60 border-violet-500/30',
      pill: 'bg-violet-600',
      typingDot: 'bg-violet-400',
    },
    amber: {
      text: 'text-orange-400',
      userBubble: 'bg-gradient-to-r from-orange-600 to-amber-600 text-white',
      aiBorder: 'border-orange-500/35',
      sendBtn: 'bg-gradient-to-r from-orange-600 to-amber-600 text-white shadow-orange-600/25',
      micActive: 'bg-gradient-to-r from-rose-600 to-orange-600 text-white shadow-rose-500/35',
      tag: 'text-orange-300 bg-orange-950/60 border-orange-500/30',
      pill: 'bg-orange-600',
      typingDot: 'bg-amber-400',
    },
    cyan: {
      text: 'text-cyan-400',
      userBubble: 'bg-gradient-to-r from-cyan-600 to-teal-600 text-white',
      aiBorder: 'border-cyan-500/35',
      sendBtn: 'bg-gradient-to-r from-cyan-600 to-teal-600 text-white shadow-cyan-600/25',
      micActive: 'bg-gradient-to-r from-rose-600 to-cyan-600 text-white shadow-rose-500/35',
      tag: 'text-cyan-300 bg-cyan-950/60 border-cyan-500/30',
      pill: 'bg-cyan-600',
      typingDot: 'bg-cyan-400',
    },
    emerald: {
      text: 'text-emerald-400',
      userBubble: 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white',
      aiBorder: 'border-emerald-500/35',
      sendBtn: 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-emerald-600/25',
      micActive: 'bg-gradient-to-r from-rose-600 to-emerald-600 text-white shadow-rose-500/35',
      tag: 'text-emerald-300 bg-emerald-950/60 border-emerald-500/30',
      pill: 'bg-emerald-600',
      typingDot: 'bg-emerald-400',
    },
  }[themeAccent]), [themeAccent]);

  const handleViewportScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 140;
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

  // Smart auto-scroll: smooth on new committed message; instant scrollTop during streaming only if near bottom
  useEffect(() => {
    if (isUserNearBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, isLoading]);

  useEffect(() => {
    if (!streamingMessage || !isUserNearBottomRef.current) return;
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [streamingMessage?.content, streamingMessage?.thoughtSummary, streamingMessage?.processSteps?.length]);

  // Clean up voice synthesis, recognition, and timers on unmount
  useEffect(() => {
    return () => {
      stopSpeech();
      if (recognitionControllerRef.current) {
        recognitionControllerRef.current.stop();
      }
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (voiceErrTimerRef.current) clearTimeout(voiceErrTimerRef.current);
      if (pdfErrTimerRef.current) clearTimeout(pdfErrTimerRef.current);
    };
  }, []);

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

  const handleChangeSttMode = (nextMode: 'auto' | 'hi-IN' | 'en-IN') => {
    setSttMode(nextMode);
    sttModeRef.current = nextMode;
    safeStorageSet('tattva_stt_mode', nextMode);
    const targetLang: 'hi-IN' | 'en-IN' = nextMode === 'en-IN' ? 'en-IN' : 'hi-IN';
    setDetectedVoiceLang(targetLang);
    if (isListening && recognitionControllerRef.current) {
      recognitionControllerRef.current.setLanguage(targetLang);
    }
  };

  const normalizeSpokenTranscript = async (
    rawText: string,
    activeMode: 'auto' | 'hi-IN' | 'en-IN'
  ): Promise<string> => {
    const clean = rawText.trim();
    if (!clean) return '';
    if (activeMode === 'auto') return clean;

    const hasDevanagari = /[\u0900-\u097F]/.test(clean);
    const hasLatin = /[A-Za-z]/.test(clean);
    const looksHinglish =
      hasLatin &&
      /\b(kya|hai|hain|kaise|kaisa|karo|karna|banao|batao|mujhe|mera|meri|hum|aap|tum|kyu|kyon|kab|kaha|kitna|nahi|haan|theek|accha|samjhao|likho|bhejo|padho|nikalo)\b/i.test(
        clean
      );

    // If user selected English and spoke pure clean ASCII English (not Hinglish), skip unnecessary roundtrip
    if (activeMode === 'en-IN' && !hasDevanagari && !looksHinglish) {
      return clean;
    }
    // If user selected Hindi and transcript is already pure Devanagari without Latin words, keep directly
    if (activeMode === 'hi-IN' && hasDevanagari && !hasLatin) {
      return clean;
    }

    try {
      setIsNormalizingVoice(true);
      const res = await fetch('/api/voice/normalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean,
          targetLang: activeMode,
        }),
      });
      if (!res.ok) return clean;
      const data = await res.json().catch(() => null);
      const translated = typeof data?.text === 'string'
        ? data.text.trim()
        : typeof data?.normalizedText === 'string'
          ? data.normalizedText.trim()
          : '';
      return translated || clean;
    } catch {
      return clean;
    } finally {
      setIsNormalizingVoice(false);
    }
  };

  // High precision Speech-to-Text Voice Input with Dynamic Language Switch + Auto Translation + Hands-Free Messaging
  const handleToggleVoiceInput = () => {
    setVoiceError(null);
    if (isListening) {
      if (recognitionControllerRef.current) {
        recognitionControllerRef.current.stop();
        recognitionControllerRef.current = null;
      }
      setIsListening(false);
      setInterimVoiceText('');
      return;
    }

    const activeMode = sttModeRef.current;
    const controller = startSpeechRecognition({
      lang: activeMode,
      autoDetect: activeMode === 'auto',
      onStart: () => {
        setIsListening(true);
        setInterimVoiceText('');
      },
      onLanguageChange: (lang) => {
        setDetectedVoiceLang(lang);
      },
      onResult: async (transcript, isFinal, detectedLang) => {
        if (detectedLang && sttModeRef.current === 'auto') {
          setDetectedVoiceLang(detectedLang);
        }

        if (isFinal) {
          const rawSpoken = transcript.trim();
          setInterimVoiceText('');
          if (rawSpoken) {
            const spokenText = await normalizeSpokenTranscript(rawSpoken, sttModeRef.current);
            if (!spokenText) return;

            if (handsFreeModeRef.current) {
              const existingTyped = (inputTextRef.current || '').trim();
              const combinedPrompt = existingTyped ? `${existingTyped} ${spokenText}`.trim() : spokenText;
              const currentAttachment = attachedFileRef.current;

              // Stop ongoing dictation cleanly before dispatching
              if (recognitionControllerRef.current) {
                recognitionControllerRef.current.stop();
                recognitionControllerRef.current = null;
              }
              setIsListening(false);
              setInputText('');
              if (textareaRef.current) {
                textareaRef.current.style.height = 'auto';
              }

              if (isImageModeRef.current) {
                const editSourceUrl =
                  currentAttachment && currentAttachment.mimeType.startsWith('image/')
                    ? currentAttachment.data
                    : undefined;
                setAttachedFile(null);
                onGenerateImageRef.current(combinedPrompt, editSourceUrl, imageAspectRatioRef.current);
              } else {
                const payloadAttachment = currentAttachment
                  ? {
                      data: currentAttachment.data,
                      mimeType: currentAttachment.mimeType,
                      name: currentAttachment.name,
                    }
                  : undefined;
                setAttachedFile(null);
                onSendMessageRef.current(combinedPrompt, payloadAttachment);
              }
            } else {
              setInputText((prev) => (prev ? `${prev} ${spokenText}` : spokenText));
            }
          }
        } else {
          // Realtime interim streaming preview
          setInterimVoiceText(transcript);
        }
      },
      onError: (err) => {
        console.warn('Voice input error:', err);
        setIsListening(false);
        setInterimVoiceText('');
        if (err !== 'no-speech' && err !== 'aborted') {
          setVoiceError(`माइक्रोफ़ोन स्थिति: ${err || 'स्पीच इनपुट विफल'}`);
          setTimeout(() => setVoiceError(null), 4000);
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
      setVoiceError('माइक एक्सेस या Web Speech API आपके ब्राउज़र में समर्थित नहीं है या अनुमति अस्वीकृत है।');
      setTimeout(() => setVoiceError(null), 5000);
    }
  };

  // Keyboard shortcut: Ctrl+M or Alt+M toggles hands-free voice-to-text
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.altKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleToggleVoiceInput();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isListening, sttMode, handsFreeMode]);


  // PDF Document Export Handler (memoized)
  const handleExportPdf = useCallback(async (id: string, content: string) => {
    try {
      setDownloadingPdfId(id);
      const activeBrand = resolveActiveBrandIdentity(appNameRef.current);
      const res = await fetch('/api/export/pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appName: activeBrand.fullName,
          title: `${activeBrand.fullName} - आधिकारिक दस्तावेज़`,
          content: content,
        }),
      });

      if (!res.ok) throw new Error('PDF export failed');
      const blob = await res.blob();
      triggerBlobDownload(blob, `tattva_ai_document_${Date.now()}.pdf`);
    } catch (err: any) {
      console.error('PDF export error:', err);
      setPdfError('PDF डाउनलोड करने में समस्या आई। कृपया पुनः प्रयास करें।');
      if (pdfErrTimerRef.current) clearTimeout(pdfErrTimerRef.current);
      pdfErrTimerRef.current = setTimeout(() => setPdfError(null), 4000);
    } finally {
      setDownloadingPdfId(null);
    }
  }, []);

  // File selection (with automatic image compression & input value reset so re-uploading the same photo works)
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const MAX_FILE_BYTES = 30 * 1024 * 1024; // 30MB
    if (file.size > MAX_FILE_BYTES) {
      setAttachmentError('फ़ाइल बहुत बड़ी है (अधिकतम 30MB)। कृपया छोटी फ़ाइल चुनें।');
      setTimeout(() => setAttachmentError(null), 5000);
      return;
    }

    const lowerName = file.name.toLowerCase();
    const isBinary =
      file.type.startsWith('image/') ||
      file.type.startsWith('video/') ||
      file.type.startsWith('audio/') ||
      file.type === 'application/pdf' ||
      file.type.includes('wordprocessingml') ||
      lowerName.endsWith('.pdf') ||
      lowerName.endsWith('.docx') ||
      lowerName.endsWith('.mp4') ||
      lowerName.endsWith('.webm');

    if (file.type.startsWith('image/')) {
      try {
        const compressedAtt = await fileToCompressedAttachment(file);
        setAttachedFile(compressedAtt);
        return;
      } catch {
        // fall through to standard FileReader
      }
    }

    const reader = new FileReader();
    reader.onerror = () => {
      setAttachmentError('फ़ाइल पढ़ने में समस्या आई। कृपया पुनः प्रयास करें।');
      setTimeout(() => setAttachmentError(null), 5000);
    };
    reader.onload = async (event) => {
      const result = event.target?.result as string;
      if (!result || typeof result !== 'string') {
        setAttachmentError('फ़ाइल खाली या अमान्य है।');
        setTimeout(() => setAttachmentError(null), 5000);
        return;
      }
      const resolvedMime =
        file.type ||
        (lowerName.endsWith('.pdf')
          ? 'application/pdf'
          : lowerName.endsWith('.docx')
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : lowerName.endsWith('.csv')
          ? 'text/csv'
          : lowerName.endsWith('.tsv')
          ? 'text/tab-separated-values'
          : lowerName.endsWith('.md')
          ? 'text/markdown'
          : lowerName.endsWith('.txt')
          ? 'text/plain'
          : 'application/octet-stream');
      if (resolvedMime.startsWith('image/')) {
        try {
          const compressed = await compressImageDataUrl(result);
          setAttachedFile({
            data: compressed.dataUrl,
            mimeType: compressed.mimeType,
            name: file.name,
            previewUrl: compressed.dataUrl,
          });
        } catch {
          setAttachmentError('इमेज प्रोसेस करने में त्रुटि हुई। कृपया दूसरी इमेज चुनें।');
          setTimeout(() => setAttachmentError(null), 5000);
        }
      } else {
        setAttachedFile({
          data: result,
          mimeType: resolvedMime,
          name: file.name,
          previewUrl: undefined,
        });
      }
    };

    if (isBinary) {
      reader.readAsDataURL(file);
    } else {
      reader.readAsText(file);
    }
  };

  // Clipboard image paste support directly into textarea
  const handleTextareaPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((item) => item.type.startsWith('image/'));
    if (!imgItem) return;
    const blobFile = imgItem.getAsFile();
    if (!blobFile) return;
    const MAX_FILE_BYTES = 30 * 1024 * 1024;
    if (blobFile.size > MAX_FILE_BYTES) {
      setAttachmentError('पेस्ट की गई फ़ोटो बहुत बड़ी है (अधिकतम 30MB)।');
      setTimeout(() => setAttachmentError(null), 5000);
      return;
    }
    e.preventDefault();
    try {
      const att = await fileToCompressedAttachment(blobFile, `clipboard-image-${Date.now()}.png`);
      setAttachedFile(att);
    } catch {
      // ignore failed clipboard paste decode
    }
  };

  const handleSend = () => {
    if (isLoading) return;
    if (isListening) {
      if (recognitionControllerRef.current) {
        recognitionControllerRef.current.stop();
        recognitionControllerRef.current = null;
      }
      setIsListening(false);
    }

    const trimmed = inputText.replace(/\s*\(सुन रहा हूँ...\)$/, '').trim();
    if (!trimmed && !attachedFile) return;

    // Direct Image Generation & Pixel-Preserving Image Edit Mode
    if (isImageMode && trimmed) {
      const editSourceUrl =
        attachedFile && attachedFile.mimeType.startsWith('image/') ? attachedFile.data : undefined;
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
      setAttachedFile(null);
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
        regex: /(?:turn\s+(?:on|off)|switch\s+(?:on|off)|enable|disable)\s+(?:the\s+|my\s+)?(?:flashlight|torch)|(?:flashlight|torch|टॉर्च|फ्लैशलाइट|लाइट)\s*(?:on|off|toggle|enable|disable|चालू|ऑन|बंद|जलाओ|जला\s*दो|बुझाओ|बुझा\s*दो)/i,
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
        regex: /(?:(?:alarm|wake\s*me\s*up|अलार्म)\s*(?:at|for|set|lagao|laga\s*do|karo|लगाओ|बजाओ|रखो|सेट\s*करो)?\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm|baje|बजे)?)|((?:subah|shaam|raat|dopahar|सुबह|शाम|रात|दोपहर)?\s*\d{1,2}(?::\d{2})?\s*(?:am|pm|baje|बजे)?)\s*(?:ka|ke|बजे\s*का)?\s*(?:alarm|अलार्म))/i,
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
      attachedFile
        ? {
            data: attachedFile.data,
            mimeType: attachedFile.mimeType,
            name: attachedFile.name,
          }
        : undefined,
      { crossVerify: isCrossVerifyEnabled }
    );

    setInputText('');
    setAttachedFile(null);
    try {
      if (sessionId) sessionStorage.removeItem(`tattva_draft_${sessionId}`);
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
    setAttachedFile({
      data: imageUrl,
      mimeType: imageUrl.startsWith('data:image/webp')
        ? 'image/webp'
        : imageUrl.startsWith('data:image/jpeg')
        ? 'image/jpeg'
        : 'image/png',
      name: 'edit-source-image',
      previewUrl: imageUrl,
    });
    textareaRef.current?.focus();
  }, []);

  const handlePreviewImage = useCallback((url: string, modelName?: string) => {
    setLightboxImage({ url, modelName });
  }, []);

  const handleSetInputText = useCallback((text: string) => {
    setInputText(text);
    textareaRef.current?.focus();
  }, []);

  // Quick prompt suggestions with instant image test
  const QUICK_PROMPTS = [
    { label: '🐅 रॉयल बंगाल टाइगर (Tiger Art)', prompt: 'A majestic Royal Bengal Tiger with glowing amber eyes and fierce stripes in a dense moonlit Indian forest', isImage: true },
    { label: '🎨 AI चित्र टेस्ट (Cyber Robot)', prompt: 'Generate an image of a futuristic cyber robot in neon city at night', isImage: true },
    { label: '🌅 सूर्यास्त चित्र (Sunset Art)', prompt: 'चित्र बनाओ हिमालय के पहाड़ों पर सुंदर सूर्यास्त का', isImage: true },
    { label: '📚 CBSE 10th/12th सिलेबस', prompt: 'CBSE 10th & 12th के नवीनतम सिलेबस और परीक्षा पैटर्न की मुख्य जानकारी दें।' },
    { label: '🌤️ मौसम (Weather Live)', prompt: 'दिल्ली का मौसम कैसा है आज?' },
    { label: '🌍 लाइव जियो-मैप मौसम (GeoMap)', prompt: '', isGeoWeather: true },
  ];

  return (
    <div className="flex flex-col h-[100dvh] w-full max-w-full bg-[#08090C] text-slate-100 overflow-hidden font-sans">
      {/* Compact Touch-Friendly Header */}
      <header className="w-full px-2.5 py-2 sm:px-4 sm:py-2.5 flex items-center justify-between border-b border-[#222634] bg-[#08090C]/95 backdrop-blur-md safe-top z-20 shrink-0">
        <div className="flex items-center gap-1 sm:gap-2 min-w-0">
          <button
            onClick={onOpenSidebar}
            className="min-w-[40px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-slate-800/80 transition-colors flex-shrink-0 cursor-pointer"
            title="Menu Drawer (साइडबार और सेटिंग्स)"
          >
            <Menu className="w-5 h-5" />
          </button>

          <button
            onClick={onBackToLanding}
            className="hidden sm:flex min-w-[40px] min-h-[40px] items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors flex-shrink-0 cursor-pointer"
            title="मुख्य पृष्ठ (Landing)"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <div
            onClick={onOpenSettings}
            className="flex items-center gap-2 cursor-pointer select-none rounded-xl px-1.5 py-1 hover:bg-slate-800/40 transition-all min-w-0"
            title={`${brand.fullName} - ${brand.taglineEn}`}
          >
            <RobotAvatar size="sm" accent={themeAccent} pulse />
            <div className="min-w-0">
              <h1 className="font-display font-bold text-sm sm:text-base text-white tracking-tight truncate leading-tight">
                {brand.fullName}
              </h1>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-400 font-medium truncate">
                  ऑनलाइन · {brand.fullName} · {activeEngineLabel}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Action Controls: Live Call, User Profile & Settings */}
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {onOpenAuthModal && (
            <UserProfileMenu
              onOpenAuthModal={onOpenAuthModal}
              themeAccent={themeAccent}
            />
          )}

          <button
            type="button"
            onClick={() => setIsMitraLiveOpen(true)}
            className={`min-h-[42px] flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r ${accentStyles.userBubble} shadow-md text-white font-bold text-xs transition-all active:scale-95 cursor-pointer`}
            title={`${brand.liveName} — Direct Multimodal Voice & Vision Call`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span className="hidden xs:inline">{brand.liveName}</span>
          </button>

          <button
            onClick={onOpenSettings}
            className="min-w-[42px] min-h-[42px] flex items-center justify-center rounded-xl bg-[#141720] border border-[#262935] text-slate-300 hover:text-white hover:bg-slate-800 transition-colors flex-shrink-0 active:scale-95 cursor-pointer"
            title="सेटिंग्स (Settings & Diagnostics)"
          >
            <Settings className="w-4 h-4 text-slate-200" />
          </button>
        </div>
      </header>

      {/* Main Messages Viewport - Clean Breathable Measure & Zero Horizontal Overflow */}
      <main
        ref={scrollContainerRef}
        onScroll={handleViewportScroll}
        className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 sm:px-5 py-3 sm:py-5 space-y-4 max-w-3xl w-full mx-auto safe-left safe-right relative z-10 custom-scrollbar min-h-0 contain-content"
      >
        {/* Android Automation Bridge Status Overlay */}
        {showBridgePanel && (
          <div className="sticky top-3 z-20 mb-4 animate-slideDown">
             <div className="p-4 rounded-3xl bg-[#08090C]/95 backdrop-blur-xl border border-indigo-500/40 shadow-2xl">
                <div className="flex items-center justify-between mb-3 px-1">
                   <div className="flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-indigo-400" />
                      <span className="text-xs font-bold text-white uppercase">System Intent Monitor</span>
                   </div>
                   <button onClick={() => setShowBridgePanel(false)} className="text-slate-500 hover:text-white p-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center cursor-pointer">
                      <X className="w-4 h-4" />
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
                      सटीकता (Accuracy): {quizFeedback.accuracyPercent}% ({quizFeedback.correctCount}/{quizFeedback.answeredCount})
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
                      <strong>सही उत्तर!</strong>{' '}
                      {quizFeedback.correctOption ? `("${quizFeedback.correctOption}")` : ''}
                      {quizFeedback.explanation ? ` — ${quizFeedback.explanation}` : ''}
                    </p>
                  ) : (
                    <div className="space-y-1">
                      <p className="text-xs text-rose-200">
                        <strong>गलत उत्तर:</strong>{' '}
                        <span className="line-through opacity-80">{quizFeedback.selectedOption}</span>
                        {quizFeedback.correctOption && (
                          <span className="ml-2 text-emerald-300 font-semibold">
                            → सही उत्तर: {quizFeedback.correctOption}
                          </span>
                        )}
                      </p>
                      {quizFeedback.explanation && (
                        <p className="text-xs text-cyan-100 bg-black/35 border border-cyan-500/25 rounded-lg px-2.5 py-1.5 leading-relaxed">
                          💡 <strong>व्याख्या:</strong> {quizFeedback.explanation}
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
                title="Quiz Feedback बंद करें"
                aria-label="Close Quiz Feedback"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Historical Committed Messages (Memoized: NEVER re-render during active token streaming) */}
        {messages.map((msg, msgIndex) => (
          <ChatMessageBubbleItem
            key={msg.id}
            msg={msg}
            msgIndex={msgIndex}
            prevMsg={msgIndex > 0 ? messages[msgIndex - 1] : null}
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
            onRetryMessage={onRetryMessage}
            onOpenInDevLab={onOpenInDevLab}
            onSendQuickPrompt={(qPrompt) => onSendMessage(qPrompt, undefined, { crossVerify: isCrossVerifyEnabled })}
          />
        ))}

        {/* Isolated Active Streaming Assistant Bubble (Updates at ~40ms/RAF without touching history) */}
        {streamingMessage && (
          <ChatMessageBubbleItem
            key={streamingMessage.id}
            msg={streamingMessage}
            msgIndex={messages.length}
            prevMsg={messages.length > 0 ? messages[messages.length - 1] : null}
            accentStyles={accentStyles}
            themeAccent={themeAccent}
            appName={brand.fullName}
            isSpeaking={currentlySpeakingId === streamingMessage.id}
            isCopied={copiedId === streamingMessage.id}
            isDownloadingPdf={downloadingPdfId === streamingMessage.id}
            reaction={reactionsMap[streamingMessage.id] || ''}
            onSpeak={handleSpeak}
            onCopy={handleCopy}
            onExportPdf={handleExportPdf}
            onToggleReaction={toggleReaction}
            onGenerateImage={onGenerateImage}
            onAttachImageForEdit={handleAttachImageForEdit}
            onPreviewImage={handlePreviewImage}
            onSetInputText={handleSetInputText}
            onRetryMessage={onRetryMessage}
            onOpenInDevLab={onOpenInDevLab}
            onSendQuickPrompt={(qPrompt) => onSendMessage(qPrompt, undefined, { crossVerify: isCrossVerifyEnabled })}
          />
        )}

        {/* Thinking Indicator when awaiting first chunk */}
        {isLoading &&
          (!streamingMessage ||
            (!streamingMessage.content &&
              !streamingMessage.thoughtSummary &&
              (!streamingMessage.processSteps || streamingMessage.processSteps.length === 0))) && (
          <div className="flex items-start gap-2 max-w-md animate-msgEnter">
            <RobotAvatar size="xs" accent={themeAccent} pulse />
            <div className={`p-3 rounded-2xl bg-[#111318] border border-[#262935] ${accentStyles.aiBorder} shadow-lg text-xs text-slate-400 flex items-center gap-2`}>
              <Sparkles className={`w-3.5 h-3.5 ${accentStyles.text} animate-spin`} />
              <span>{brand.fullName} सोच रहा है...</span>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </main>

      {/* Subtle Jump-to-Bottom Button when user scrolls up */}
      {showScrollBottomBtn && (
        <div className="relative max-w-3xl w-full mx-auto pointer-events-none z-20">
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="pointer-events-auto absolute right-4 bottom-2 min-w-[40px] min-h-[40px] rounded-full bg-[#151824]/95 border border-[#2d3347] text-slate-200 hover:text-white shadow-xl backdrop-blur-md flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
            title="नीचे जाएं (Scroll to latest)"
            aria-label="Scroll to latest message"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Clean ChatGPT / OpenAI-Style Floating Bottom Composer */}
      <footer
        className="bg-gradient-to-t from-[#08090C] via-[#08090C]/95 to-transparent px-2.5 sm:px-4 pt-1.5 pb-2.5 safe-bottom transition-[padding-bottom] duration-150 shrink-0 z-20"
        style={{ paddingBottom: keyboardOffset > 0 ? keyboardOffset : undefined }}
      >
        <div className="max-w-3xl mx-auto flex flex-col gap-2 w-full">
          {/* Inline Gemini HD 30-Voice Selector Popover (accessible from '+' menu or Sidebar) */}
          {showVoicePicker && (
            <div
              data-testid="chat-voice-picker-popover"
              className="rounded-2xl bg-[#12151f] border border-[#262935] p-2.5 space-y-2 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-slate-200 flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-amber-400" />
                  HD आवाज़ चुनें ({MITRA_VOICE_PROFILES.length})
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { key: 'all', label: 'सभी' },
                      { key: 'female', label: 'महिला' },
                      { key: 'male', label: 'पुरुष' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setVoiceFilter(tab.key)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border cursor-pointer ${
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
                    className="p-1 text-slate-400 hover:text-white cursor-pointer"
                    title="बंद करें"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 max-h-36 overflow-y-auto custom-scrollbar pr-0.5">
                {MITRA_VOICE_PROFILES.filter(
                  (vp) => voiceFilter === 'all' || vp.gender === voiceFilter
                ).map((vp) => {
                  const vId = vp.id as AllowedLiveVoice;
                  const isSelected = activeVoice === vId;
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
                          ? 'bg-amber-500/20 border-amber-400 text-white'
                          : 'bg-[#08090C] border-[#262935] text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold truncate">{vp.id}</span>
                        {isSelected && <Check className="w-3 h-3 text-amber-400 shrink-0" />}
                      </div>
                      <div className="text-[9px] text-slate-400 truncate">{vp.tone}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quick Starter Chips (ONLY shown before first user message) */}
          {messages.length <= 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar text-[11px]">
              {QUICK_PROMPTS.map((qp, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    if ((qp as any).isGeoWeather) {
                      onOpenGeoWeather?.();
                    } else if ((qp as any).isImage) {
                      onGenerateImage(qp.prompt);
                    } else {
                      onSendMessage(qp.prompt);
                    }
                  }}
                  className="px-3 py-1.5 rounded-full bg-[#131620] border border-[#252938] hover:border-slate-500 text-slate-300 hover:text-white whitespace-nowrap transition-colors cursor-pointer shrink-0"
                >
                  {qp.label}
                </button>
              ))}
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
                className="text-slate-400 hover:text-white p-1 rounded-full cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Active Speech Recording Waveform Chip */}
          {(isListening || isNormalizingVoice) && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-gradient-to-r from-emerald-950/90 via-teal-950/90 to-[#10141f] border border-emerald-500/50 text-xs text-emerald-200 shadow-xl animate-fadeIn">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <div className="flex items-end gap-1 h-4 flex-shrink-0">
                  <span className="w-1 bg-emerald-400 rounded-full animate-[bounce_0.5s_infinite_100ms] h-2.5" />
                  <span className="w-1 bg-cyan-400 rounded-full animate-[bounce_0.5s_infinite_200ms] h-4" />
                  <span className="w-1 bg-emerald-300 rounded-full animate-[bounce_0.5s_infinite_300ms] h-3" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-white text-[11px] flex items-center gap-1.5 flex-wrap">
                    <span>
                      {isNormalizingVoice
                        ? sttMode === 'en-IN'
                          ? 'अंग्रेज़ी में बदल रहा है...'
                          : 'हिन्दी में साफ कर रहा है...'
                        : `सुन रहा है (${sttMode === 'auto' ? `Auto: ${detectedVoiceLang === 'hi-IN' ? 'हिन्दी' : 'English'}` : sttMode === 'hi-IN' ? 'हिन्दी' : 'English'})`}
                    </span>
                    {handsFreeMode && (
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                        हैंड्स-फ्री ON
                      </span>
                    )}
                  </div>
                  {interimVoiceText && (
                    <p className="text-[11px] text-cyan-300 font-medium truncate italic">"{interimVoiceText}"</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 flex-shrink-0">
                <div className="flex items-center bg-[#090c12] border border-[#262935] rounded-xl p-0.5">
                  {([
                    { id: 'auto', label: 'Auto' },
                    { id: 'hi-IN', label: 'हिन्दी' },
                    { id: 'en-IN', label: 'English' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleChangeSttMode(opt.id)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                        sttMode === opt.id
                          ? 'bg-cyan-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {isListening && (
                  <button
                    type="button"
                    onClick={handleToggleVoiceInput}
                    className="text-white px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-[10px] font-bold cursor-pointer"
                  >
                    पूर्ण
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Voice Language Mode Strip + Engine Tier & 1-Click Cross-Verify Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Languages className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="hidden sm:inline">माइक लिखने की भाषा:</span>
              <span className="sm:hidden">माइक:</span>
              <div className="flex items-center bg-[#111318] border border-[#262935] rounded-xl p-0.5">
                {([
                  { id: 'auto', label: 'Auto' },
                  { id: 'hi-IN', label: 'हिन्दी' },
                  { id: 'en-IN', label: 'English' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleChangeSttMode(opt.id)}
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                      sttMode === opt.id
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const idx = CONSUMER_ENGINE_TIERS.findIndex((t) => t.id === activeEngineTierId);
                  const nextTier = CONSUMER_ENGINE_TIERS[(idx + 1) % CONSUMER_ENGINE_TIERS.length];
                  if (onSelectEngineTier) {
                    onSelectEngineTier({
                      primaryModel: nextTier.primaryModel,
                      thinkingLevel: nextTier.thinkingLevel,
                    });
                  } else {
                    onModelChange(nextTier.primaryModel);
                  }
                }}
                className="px-2.5 py-1 rounded-xl bg-[#111318] border border-[#262935] hover:border-slate-500 text-[10px] font-semibold text-slate-200 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                title="इंजन मोड बदलें (Auto Smart / Flash Engine / Deep Think Pro)"
              >
                <Cpu className="w-3 h-3 text-cyan-400 shrink-0" />
                <span>{activeEngineLabel}</span>
              </button>

              <button
                type="button"
                aria-pressed={isCrossVerifyEnabled}
                onClick={() => setIsCrossVerifyEnabled((prev) => !prev)}
                className={`px-2.5 py-1 rounded-xl border text-[10px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isCrossVerifyEnabled
                    ? 'bg-emerald-950/80 border-emerald-500/60 text-emerald-300'
                    : 'bg-[#111318] border-[#262935] text-slate-400 hover:text-slate-200'
                }`}
                title="सत्य चेक: 2 अलग AI मॉडल्स से एक साथ उत्तर सत्यापित करें"
              >
                <ShieldCheck className={`w-3 h-3 shrink-0 ${isCrossVerifyEnabled ? 'text-emerald-400' : 'text-slate-400'}`} />
                <span>सत्य चेक</span>
              </button>
            </div>
          </div>

          {/* Offline Draft Protection Banner */}
          {!isOnline && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-950/80 border border-amber-500/40 text-xs text-amber-200 animate-fadeIn">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping shrink-0" />
              <span className="font-medium text-[11px]">
                ऑफलाइन मोड सक्रिय — आपका ड्राफ्ट सुरक्षित है और इंटरनेट री-कनेक्ट होते ही तैयार रहेगा।
              </span>
            </div>
          )}

          {/* Attachment Preview Chip */}
          {attachedFile && (
            <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-[#141720] border border-[#262935] text-xs text-slate-300 w-fit max-w-full">
              {attachedFile.previewUrl ? (
                <img
                  src={attachedFile.previewUrl}
                  alt="Thumbnail"
                  className="w-7 h-7 rounded-lg object-cover border border-white/10 shrink-0"
                />
              ) : (
                <FileText className="w-4 h-4 text-cyan-400 shrink-0" />
              )}
              <span className="truncate max-w-[160px] text-[11px] font-medium">
                {attachedFile.name}
              </span>
              {attachedFile.mimeType.startsWith('image/') && handsFreeMode && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold">
                  ⚡ माइक के साथ जाएगी
                </span>
              )}
              <button
                type="button"
                onClick={() => setAttachedFile(null)}
                className="text-slate-400 hover:text-white p-0.5 rounded-full cursor-pointer"
                title="हटाएं"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Active Image Studio Mode Bar (only when Image Mode toggled ON via '+') */}
          {isImageMode && (
            <div className="flex flex-col gap-1.5 px-3 py-2 rounded-2xl bg-gradient-to-r from-violet-950/90 to-indigo-950/80 border border-violet-500/50 text-violet-200 text-xs shadow-md animate-fadeIn">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-medium min-w-0">
                  <Palette className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                  <span className="truncate text-[11px]">
                    {attachedFile && attachedFile.mimeType.startsWith('image/')
                      ? 'AI Image Edit मोड (Pixel-Preserving)'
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
                    className="p-1 ml-0.5 rounded-lg hover:bg-white/10 text-violet-300 hover:text-white cursor-pointer"
                    title="इमेज मोड बंद करें"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {!(attachedFile && attachedFile.mimeType.startsWith('image/')) && (
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pt-0.5">
                  <span className="text-[10px] text-violet-300/80 font-semibold shrink-0 mr-1">Style:</span>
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
            ref={fileInputRef}
            onChange={handleFileChange}
            accept="image/*,audio/*,.pdf,.docx,.txt,.csv,.tsv,.md,.json"
            className="hidden"
          />

          {/* Ultra-Clean ChatGPT / OpenAI-Style Input Bar */}
          <div
            ref={plusMenuRef}
            className={`w-full relative bg-[#141720] border ${
              isListening
                ? 'border-emerald-500/80 ring-2 ring-emerald-500/25'
                : 'border-[#292e3d] focus-within:border-white/25'
            } rounded-[26px] px-2 py-1.5 flex items-end gap-1.5 shadow-2xl transition-colors`}
          >
            {/* '+' Popover Menu for Tools & Attachments (keeps bar ultra-clean on mobile) */}
            {isPlusMenuOpen && (
              <div className="absolute left-0 bottom-full mb-2.5 w-64 max-w-[85vw] rounded-2xl bg-[#131620] border border-[#2a2f40] shadow-2xl p-1.5 space-y-0.5 z-40 animate-fadeIn">
                <button
                  type="button"
                  onClick={() => {
                    setIsPlusMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl text-left text-xs font-medium text-slate-200 hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  <Paperclip className="w-4 h-4 text-cyan-400 shrink-0" />
                  <span>फ़ोटो, PDF या फ़ाइल जोड़ें</span>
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
                    <span>AI Image Studio / एडिट</span>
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
                    <span>हैंड्स-फ्री ऑटो-सेंड</span>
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
                    <span>आवाज़ बदलें (HD Voice)</span>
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
                    <span>जियो-मैप मौसम (GeoMap Live)</span>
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
                    <span>डेवलपमेंट लैब्स (Dev Labs)</span>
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
                  <span>🎙️ देसी ऑडियो नोट्स / पॉडकास्ट</span>
                </button>
              </div>
            )}

            {/* Left '+' Button (Attachment + Quick Tools) */}
            <button
              type="button"
              onClick={() => {
                setIsComposerEmojiOpen(false);
                setIsPlusMenuOpen((prev) => !prev);
              }}
              className={`relative min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full transition-all flex-shrink-0 cursor-pointer ${
                isPlusMenuOpen
                  ? 'bg-slate-700 text-white rotate-45'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/90'
              }`}
              title="फ़ोटो, फ़ाइल या टूल्स जोड़ें (+ Tools)"
              aria-label="Tools and attachments"
              aria-expanded={isPlusMenuOpen}
            >
              <Plus className="w-5 h-5" />
              {(isImageMode || handsFreeMode) && !isPlusMenuOpen && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-400" />
              )}
            </button>

            {/* Full Categorized Emoji Section Button */}
            <div ref={composerEmojiRef} className="relative flex-shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsPlusMenuOpen(false);
                  setIsComposerEmojiOpen((prev) => !prev);
                }}
                className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                  isComposerEmojiOpen
                    ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                    : 'text-slate-300 hover:text-amber-300 hover:bg-slate-800/90'
                }`}
                title="इमोजी सेक्शन (Full Emoji Picker)"
                aria-label="Open Emoji Section"
                aria-expanded={isComposerEmojiOpen}
              >
                <Smile className="w-5 h-5" />
              </button>

              <EmojiPickerPopover
                isOpen={isComposerEmojiOpen}
                onClose={() => setIsComposerEmojiOpen(false)}
                onSelectEmoji={handleInsertComposerEmoji}
                mode="composer"
                align="left"
              />
            </div>

            {/* Clean Auto-Expanding Textarea */}
            <textarea
              ref={textareaRef}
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
                  ? 'बोलिए... मैं सुन रहा हूँ...'
                  : attachedFile
                  ? 'इस फ़ोटो/फ़ाइल के बारे में पूछें...'
                  : `${brand.fullName} से कुछ भी पूछें...`
              }
              className="flex-1 min-w-0 bg-transparent text-[15px] text-slate-100 placeholder-slate-500 resize-none focus:outline-none min-h-[40px] max-h-40 py-2 px-1 leading-relaxed"
            />

            {/* Right Controls: Mic + Circular Send/Stop */}
            <div className="flex items-center gap-1 flex-shrink-0">
              <button
                type="button"
                onClick={handleToggleVoiceInput}
                className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full transition-all cursor-pointer ${
                  isListening
                    ? 'bg-rose-600 text-white shadow-md shadow-rose-600/40 ring-2 ring-rose-400/50'
                    : handsFreeMode
                    ? 'text-amber-300 bg-amber-500/15 hover:bg-amber-500/25'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/90'
                }`}
                title={isListening ? 'माइक रोकें' : handsFreeMode ? 'बोलकर तुरंत भेजें (हैंड्स-फ्री ON)' : 'बोलकर लिखें (Voice Input)'}
                aria-label="Voice input"
              >
                {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>

              {isLoading && onStopStreaming ? (
                <button
                  type="button"
                  onClick={onStopStreaming}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full bg-white text-slate-950 hover:bg-slate-200 shadow-lg transition-all active:scale-95 cursor-pointer"
                  title="रोकें (Stop generation)"
                  aria-label="Stop generation"
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={(!inputText.trim() && !attachedFile) || isLoading}
                  className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full shadow-lg transition-all active:scale-95 disabled:opacity-30 disabled:pointer-events-none cursor-pointer ${accentStyles.sendBtn}`}
                  title="भेजें (Send)"
                  aria-label="Send message"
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
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-w-4xl max-h-[85vh] w-full flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between mb-3 px-2">
              <span className="text-xs font-mono text-cyan-300">
                {lightboxImage.modelName || `${brand.englishName} Image Studio`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const url = lightboxImage.url;
                    setLightboxImage(null);
                    setAttachedFile({
                      data: url,
                      mimeType: url.startsWith('data:image/webp') ? 'image/webp' : url.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/png',
                      name: 'edit-source-image',
                      previewUrl: url,
                    });
                    textareaRef.current?.focus();
                  }}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Edit This Image</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
                  title="बंद करें"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              src={lightboxImage.url}
              alt="Full Resolution Preview"
              className="max-h-[78vh] w-auto object-contain rounded-2xl border border-white/15 shadow-2xl"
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
          />
        </Suspense>
      )}

      {/* Desi Audio Notes / 2-Speaker AI Podcast Modal */}
      <AudioNotesModal
        isOpen={isAudioNotesOpen}
        onClose={() => setIsAudioNotesOpen(false)}
        initialContent={audioNotesContent}
        initialTitle={audioNotesTitle}
        themeAccent={themeAccent}
      />
    </div>
  );
};
