/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  InChatArtifact,
  InChatSlide,
  InChatGmailDraft,
  ThemeAccent,
} from '../types';
import { authenticatedFetch, getFirebaseAuthHeaders } from '../lib/firebase';
import {
  buildArtifactContinuationDisplayLabel,
  buildArtifactContinuationInternalPrompt,
  type ArtifactContinuationPayload,
} from '../lib/continuationDisplay';
import {
  appendCapturedPreviewError,
  formatRuntimeErrorForRepair,
  isAllowedPreviewSource,
  parsePreviewPostMessage,
  pushRollbackSnapshot,
  type CapturedPreviewError,
} from '../lib/previewTelemetry';
import {
  Presentation,
  FileText,
  Mail,
  Code2,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Download,
  Copy,
  Check,
  Send,
  Eye,
  Code,
  Sparkles,
  ExternalLink,
  Printer,
  Edit3,
  RefreshCw,
  X,
  FileCode,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Calculator,
  BarChart3,
  Activity,
  Gamepad2,
  MapPin,
  Clock,
  Smartphone,
  Monitor,
  RotateCcw,
  RotateCw,
  Rocket,
  Wrench,
  Play,
  GraduationCap,
  XCircle,
  Loader2,
  BookOpen,
  Table,
  Layers,
  Timer,
  Search,
  Radio,
  Package,
  Globe,
  Undo2,
} from 'lucide-react';
import { getAccessToken } from '../lib/googleDocs';
import { sendGmailMessage } from '../lib/googleGmail';
import { toSafeIsoHeader } from '../lib/firebase';
import { prepareRunnableHtmlDocument } from '../utils/widgetRuntime';
import { buildSandpackConfigFromSnippet, ExecutionRuntimeMode } from '../utils/sandpackAdapter';
import { SandpackRunner } from './SandpackRunner';
import { ResilientYouTubeEmbed } from './ResilientYouTubeEmbed';
import {
  buildYouTubeWatchUrl,
  extractYouTubeVideoId,
  getYouTubeEmbedLabels,
} from '../utils/youtubeEmbed';
import { triggerBlobDownload } from '../utils/fileDownload';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { useI18n } from '../i18n';

import { apiUrl } from '../lib/apiBase';

import { TATTVA_QUIZ_FEEDBACK_EVENT, type QuizFeedbackEventDetail } from '../lib/quizEvents';
export { TATTVA_QUIZ_FEEDBACK_EVENT, type QuizFeedbackEventDetail };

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
    // ignore localStorage read errors
  }
  return headers;
}

interface InChatArtifactWidgetProps {
  artifact: InChatArtifact;
  themeAccent: ThemeAccent;
  appName?: string;
  isStreaming?: boolean;
  isLatestInHistory?: boolean;
  onRefinePrompt?: (refinePrompt: string) => void;
  onCompleteTruncatedArtifact?: (payload: ArtifactContinuationPayload) => void;
  onOpenInDevLab?: (artifact: InChatArtifact) => void;
  onPersistArtifactFix?: (
    fixedRawContent: string,
    previousRawContent: string,
    artifact: InChatArtifact
  ) => void;
}

export const InChatArtifactWidget: React.FC<InChatArtifactWidgetProps> = ({
  artifact,
  themeAccent,
  appName,
  isStreaming = false,
  isLatestInHistory = true,
  onRefinePrompt,
  onCompleteTruncatedArtifact,
  onOpenInDevLab,
  onPersistArtifactFix,
}) => {
  const brand = resolveActiveBrandIdentity(appName);
  const { t, uiLanguage } = useI18n();
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [deviceView, setDeviceView] = useState<'desktop' | 'mobile'>('desktop');
  const [widgetRuntimeError, setWidgetRuntimeError] = useState<string | null>(null);
  const [capturedErrors, setCapturedErrors] = useState<CapturedPreviewError[]>([]);
  const [rollbackSnapshots, setRollbackSnapshots] = useState<string[]>([]);
  const [autoFixNotice, setAutoFixNotice] = useState(false);
  const [fixedRawContent, setFixedRawContent] = useState<string | null>(null);
  const [isAutoFixing, setIsAutoFixing] = useState(false);
  const [userExpandedPreview, setUserExpandedPreview] = useState(false);
  const inlineIframeRef = useRef<HTMLIFrameElement>(null);
  const modalIframeRef = useRef<HTMLIFrameElement>(null);
  const capturedErrorsRef = useRef<CapturedPreviewError[]>([]);
  const autoFixedArtifactIdsRef = useRef<Set<string>>(new Set());

  const effectiveRawContent = fixedRawContent ?? artifact.rawContent ?? '';
  const effectiveRawContentRef = useRef(effectiveRawContent);
  effectiveRawContentRef.current = effectiveRawContent;
  capturedErrorsRef.current = capturedErrors;

  // Clear runtime error & local fixes when upstream artifact raw code changes
  useEffect(() => {
    setWidgetRuntimeError(null);
    setCapturedErrors([]);
    setRollbackSnapshots([]);
    setAutoFixNotice(false);
    setFixedRawContent(null);
  }, [artifact.rawContent]);

  const handleRestorePreviousVersion = () => {
    if (rollbackSnapshots.length === 0) return;
    const prevSnapshot = rollbackSnapshots[rollbackSnapshots.length - 1];
    const currentSnapshot = effectiveRawContent;
    setRollbackSnapshots((prev) => prev.slice(0, -1));
    setFixedRawContent(prevSnapshot);
    onPersistArtifactFix?.(prevSnapshot, currentSnapshot, artifact);
    setWidgetRuntimeError(null);
    setCapturedErrors([]);
    setAutoFixNotice(false);
    setIframeKey((k) => k + 1);
  };

  // Capture runtime errors strictly from this widget's own sandboxed iframes
  useEffect(() => {
    const handleWidgetMessage = (e: MessageEvent) => {
      const allowedSources = [
        inlineIframeRef.current?.contentWindow,
        modalIframeRef.current?.contentWindow,
      ];
      if (!isAllowedPreviewSource(e.source, allowedSources)) {
        return;
      }
      const parsed = parsePreviewPostMessage(e.data);
      if (!parsed) return;

      if (parsed.kind === 'error') {
        setCapturedErrors((prev) => appendCapturedPreviewError(prev, parsed.payload, 10));
        setWidgetRuntimeError(parsed.displayText);
        setAutoFixNotice(false);
      } else if (parsed.kind === 'ready') {
        if (parsed.payload.hasCanvas && parsed.payload.zeroSizeCanvases > 0 && parsed.payload.zeroSizeCanvases === parsed.payload.canvasCount) {
          const msg = 'Canvas initialized with zero bounding dimensions (0x0).';
          setWidgetRuntimeError((prev) => prev || msg);
        }
      }
    };
    window.addEventListener('message', handleWidgetMessage);
    return () => window.removeEventListener('message', handleWidgetMessage);
  }, []);

  // Slides State
  const slides = artifact.slides || [];
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [showNotes, setShowNotes] = useState(false);

  // Gmail State
  const [emailTo, setEmailTo] = useState(artifact.email?.to || '');
  const [emailSubject, setEmailSubject] = useState(artifact.email?.subject || '');
  const [emailBody, setEmailBody] = useState(artifact.email?.body || '');
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [emailSendStatus, setEmailSendStatus] = useState<{
    success?: boolean;
    message?: string;
  } | null>(null);

  // Code / Canvas / Widget State
  const isWidgetType =
    artifact.type === 'widget' ||
    (artifact.type === 'code' && (artifact.language === 'html' || artifact.language === 'svg'));

  const sandpackConfig = React.useMemo(
    () => buildSandpackConfigFromSnippet(effectiveRawContent, artifact.language),
    [effectiveRawContent, artifact.language]
  );

  const [runtimeMode, setRuntimeMode] = useState<ExecutionRuntimeMode>(
    sandpackConfig.recommendedMode
  );

  useEffect(() => {
    setRuntimeMode(sandpackConfig.recommendedMode);
  }, [sandpackConfig.recommendedMode]);

  const [canvasTab, setCanvasTab] = useState<'preview' | 'code'>(
    isWidgetType || artifact.language === 'html' || artifact.language === 'svg' || sandpackConfig.recommendedMode === 'sandpack'
      ? 'preview'
      : 'code'
  );

  // In-chat Study Quiz & YouTube inline insights state (must be declared unconditionally at top)
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [ytActivePanel, setYtActivePanel] = useState<'none' | 'transcript' | 'summary' | 'quiz'>('none');
  const [ytLoading, setYtLoading] = useState<'transcript' | 'summary' | 'quiz' | null>(null);
  const [ytError, setYtError] = useState<string | null>(null);
  const [ytTranscript, setYtTranscript] = useState<{
    transcript: string;
    transcriptLanguage?: string;
    transcriptSegments?: Array<{ startSec: number; timestamp: string; text: string }>;
    transcriptUnavailableReason?: 'server_fetch_blocked' | 'no_captions';
    description?: string;
    hasTranscript: boolean;
    title?: string;
    channel?: string;
  } | null>(null);
  const [ytSummary, setYtSummary] = useState<{
    overview: string;
    keyTakeaways: string[];
    topicsCovered: string[];
    studyNotes: string;
  } | null>(null);
  const [ytQuiz, setYtQuiz] = useState<{
    quizTitle: string;
    difficulty: 'easy' | 'medium' | 'hard';
    questions: NonNullable<InChatArtifact['quiz']>['questions'];
  } | null>(null);
  const [ytQuizAnswers, setYtQuizAnswers] = useState<Record<number, number>>({});
  const [ytReloadSignal, setYtReloadSignal] = useState(0);
  const [ytCaptionsEnabled, setYtCaptionsEnabled] = useState(false);
  const [ytSeekSeconds, setYtSeekSeconds] = useState<number | null>(null);

  // Study Quiz enhancements: Mode (MCQ vs Flashcards), Timer & Flashcard index
  const [quizMode, setQuizMode] = useState<'mcq' | 'cards'>('mcq');
  const [flashcardIdx, setFlashcardIdx] = useState(0);
  const [isCardFlipped, setIsCardFlipped] = useState(false);
  const [quizTimeLeft, setQuizTimeLeft] = useState<number | null>(
    artifact.quiz?.timeLimitSec ? artifact.quiz.timeLimitSec : null
  );

  // Extracted CSV / Table query state
  const [csvFilterQuery, setCsvFilterQuery] = useState('');

  // Study Quiz timer effect
  useEffect(() => {
    if (artifact.type !== 'quiz' || !artifact.quiz?.timeLimitSec) return;
    setQuizTimeLeft(artifact.quiz.timeLimitSec);
    const timer = setInterval(() => {
      setQuizTimeLeft((prev) => {
        if (prev === null || prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [artifact.id, artifact.type, artifact.quiz?.timeLimitSec]);

  const primaryColor =
    themeAccent === 'cyan'
      ? '#06b6d4'
      : themeAccent === 'amber'
      ? '#f59e0b'
      : themeAccent === 'emerald'
      ? '#10b981'
      : '#8b5cf6';

  const handleCopyText = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Keyboard navigation in Fullscreen presentation mode
  useEffect(() => {
    if (!isFullscreen || artifact.type !== 'slides') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'Space') {
        setCurrentSlideIndex((prev) => Math.min(slides.length - 1, prev + 1));
      } else if (e.key === 'ArrowLeft') {
        setCurrentSlideIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen, artifact.type, slides.length]);

  const escapeHtml = (val: string) =>
    String(val || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  // Export standalone interactive HTML presentation deck
  const handleExportSlidesHtml = () => {
    const slideItemsHtml = slides
      .map(
        (s, idx) => `
      <section class="slide ${idx === 0 ? 'active' : ''}" id="slide-${idx}">
        <div class="slide-badge">${escapeHtml(t('artifactWidget.slideCount', { current: idx + 1, total: slides.length }))}</div>
        <h2 class="slide-title">${escapeHtml(s.title)}</h2>
        <ul class="slide-bullets">
          ${s.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}
        </ul>
        ${s.notes ? `<div class="slide-notes"><strong>${escapeHtml(t('artifactWidget.notesLabel'))}</strong> ${escapeHtml(s.notes)}</div>` : ''}
      </section>
    `
      )
      .join('\n');

    const fullHtml = `<!DOCTYPE html>
<html lang="${escapeHtml(uiLanguage)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(artifact.title)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #08090C;
      color: #F8FAFC;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .deck-container {
      width: 90vw;
      max-width: 960px;
      aspect-ratio: 16 / 9;
      background: #111318;
      border: 1px solid #262935;
      border-radius: 24px;
      padding: 48px;
      box-shadow: 0 25px 50px -12px rgba(0,0,0,0.7);
      position: relative;
      display: flex;
      flex-direction: column;
      justify-content: center;
    }
    .slide { display: none; }
    .slide.active { display: flex; flex-direction: column; height: 100%; justify-content: center; }
    .slide-badge {
      position: absolute;
      top: 24px;
      left: 28px;
      font-size: 13px;
      font-weight: 700;
      color: ${primaryColor};
      text-transform: uppercase;
      letter-spacing: 1px;
    }
    .slide-title {
      font-size: 2.2rem;
      font-weight: 800;
      margin-bottom: 28px;
      color: #FFFFFF;
      line-height: 1.2;
    }
    .slide-bullets {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .slide-bullets li {
      font-size: 1.25rem;
      line-height: 1.5;
      color: #CBD5E1;
      display: flex;
      align-items: flex-start;
      gap: 12px;
    }
    .slide-bullets li::before {
      content: "✦";
      color: ${primaryColor};
      font-size: 1.2rem;
    }
    .slide-notes {
      margin-top: 24px;
      padding: 12px 16px;
      border-radius: 12px;
      background: rgba(255,255,255,0.05);
      border-left: 3px solid ${primaryColor};
      font-size: 0.95rem;
      color: #94A3B8;
    }
    .controls {
      margin-top: 24px;
      display: flex;
      gap: 12px;
      align-items: center;
    }
    button {
      background: #1A1D26;
      color: #FFF;
      border: 1px solid #2E3342;
      padding: 10px 20px;
      border-radius: 12px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s;
    }
    button:hover { background: #262B38; border-color: ${primaryColor}; }
    .indicator { font-size: 14px; color: #94A3B8; margin: 0 12px; font-weight: 600; }
  </style>
</head>
<body>
  <div class="deck-container">
    ${slideItemsHtml}
  </div>
  <div class="controls">
    <button onclick="prev()">❮ ${escapeHtml(t('artifactWidget.prev'))}</button>
    <span class="indicator" id="indicator">1 / ${slides.length}</span>
    <button onclick="next()">${escapeHtml(t('artifactWidget.next'))} ❯</button>
  </div>

  <script>
    let current = 0;
    const total = ${slides.length};
    function show(idx) {
      document.querySelectorAll('.slide').forEach((s, i) => {
        s.classList.toggle('active', i === idx);
      });
      document.getElementById('indicator').textContent = (idx + 1) + ' / ' + total;
      current = idx;
    }
    function next() { if (current < total - 1) show(current + 1); }
    function prev() { if (current > 0) show(current - 1); }
    window.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'Space') next();
      if (e.key === 'ArrowLeft') prev();
    });
  </script>
</body>
</html>`;

    triggerBlobDownload(
      fullHtml,
      `${artifact.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_slides.html`,
      'text/html;charset=utf-8'
    );
  };

  // 1-Click Export & Download PDF (zero-popup iframe-safe implementation)
  const handlePrintPdf = async () => {
    const safeFilenameBase = artifact.title.replace(/[^a-z0-9\u0900-\u097F_-]/gi, '_').toLowerCase() || 'tattva_document';
    try {
      const res = await authenticatedFetch(apiUrl('/api/export/pdf'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: artifact.title || t('artifactWidget.pdfDefaultTitle', { brand: brand.fullName }),
          content: artifact.rawContent,
        }),
      });
      if (res.ok) {
        const blob = await res.blob();
        triggerBlobDownload(blob, `${safeFilenameBase}.pdf`, 'application/pdf');
        return;
      }
    } catch {
      // Fall back cleanly to standalone HTML document download
    }

    const formattedContent = escapeHtml(artifact.rawContent)
      .replace(/^#\s+(.+)$/gm, '<h1 style="font-size:24px;border-bottom:2px solid #333;padding-bottom:8px;margin-bottom:16px;">$1</h1>')
      .replace(/^##\s+(.+)$/gm, '<h2 style="font-size:18px;margin-top:20px;margin-bottom:10px;">$1</h2>')
      .replace(/^###\s+(.+)$/gm, '<h3 style="font-size:15px;margin-top:16px;margin-bottom:8px;">$1</h3>')
      .replace(/^[-*•]\s+(.+)$/gm, '<li style="margin-bottom:6px;">$1</li>')
      .replace(/\n\n/g, '<br/><br/>');

    const htmlDoc = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(artifact.title)}</title>
  <style>
    body { font-family: Georgia, serif; color: #111; line-height: 1.6; max-width: 800px; margin: 0 auto; padding: 24px; }
    h1, h2, h3 { font-family: system-ui, sans-serif; color: #000; }
    .footer { margin-top: 40px; border-top: 1px solid #ccc; padding-top: 10px; font-size: 11px; color: #666; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div style="text-align:right;font-size:12px;color:#888;margin-bottom:20px;">${escapeHtml(t('artifactWidget.pdfDateLabel', { date: new Date().toLocaleDateString(uiLanguage) }))}</div>
  <div>${formattedContent}</div>
  <div class="footer"><span>${escapeHtml(t('artifactWidget.pdfFooter', { brand: brand.fullName, english: brand.englishName }))}</span><span>${escapeHtml(t('artifactWidget.pageNumber', { page: 1 }))}</span></div>
</body>
</html>`;
    triggerBlobDownload(htmlDoc, `${safeFilenameBase}.html`, 'text/html;charset=utf-8');
  };

  // Send Email via Google Gmail API or Mailto Fallback
  const handleSendGmail = async () => {
    setIsSendingEmail(true);
    setEmailSendStatus(null);

    try {
      const token = await getAccessToken();
      if (token) {
        // Authenticated with Google Workspace API
        const res = await sendGmailMessage(
          {
            to: emailTo,
            subject: emailSubject,
            body: emailBody,
          },
          token
        );
        setEmailSendStatus({
          success: true,
          message: t('artifactWidget.gmailSent', { id: res.id.slice(0, 8) }),
        });
      } else {
        // Direct mailto fallback via anchor element (iframe-safe)
        const mailtoUrl = `mailto:${encodeURIComponent(emailTo)}?subject=${encodeURIComponent(
          emailSubject
        )}&body=${encodeURIComponent(emailBody)}`;
        const a = document.createElement('a');
        a.href = mailtoUrl;
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setEmailSendStatus({
          success: true,
          message: t('artifactWidget.gmailClientOpened'),
        });
      }
    } catch (err: any) {
      setEmailSendStatus({
        success: false,
        message: err.message || t('artifactWidget.gmailSendError'),
      });
    } finally {
      setIsSendingEmail(false);
    }
  };

  const hasUnclosedWidgetMarkup = React.useMemo(() => {
    const raw = (effectiveRawContent || '').trim();
    if (!raw) return true;
    const openScripts = (raw.match(/<script\b[^>]*>/gi) || []).length;
    const closeScripts = (raw.match(/<\/script\s*>/gi) || []).length;
    if (openScripts > closeScripts) return true;
    const openStyles = (raw.match(/<style\b[^>]*>/gi) || []).length;
    const closeStyles = (raw.match(/<\/style\s*>/gi) || []).length;
    if (openStyles > closeStyles) return true;
    if (/<!doctype\s+html|<html\b/i.test(raw) && !/<\/html\s*>/i.test(raw)) return true;
    if (/<body\b[^>]*>/i.test(raw) && !/<\/body\s*>/i.test(raw)) return true;
    if (/<svg\b[^>]*>/i.test(raw) && !/<\/svg\s*>/i.test(raw)) return true;
    return false;
  }, [effectiveRawContent]);

  const isWaitingForStreamCompletion = Boolean(isStreaming) && isWidgetType && hasUnclosedWidgetMarkup;
  const isTruncatedWidgetHtml =
    !isStreaming &&
    isWidgetType &&
    hasUnclosedWidgetMarkup &&
    Boolean((effectiveRawContent || '').trim()) &&
    /(?:<!doctype\s+html|<html\b|<body\b|<script\b|<svg\b)/i.test(effectiveRawContent);

  // Prepare full runnable single-file HTML for widget execution & download
  const preparedWidgetHtml = React.useMemo(() => {
    if (isWaitingForStreamCompletion || isTruncatedWidgetHtml) return '';
    const code = effectiveRawContent || '';
    if (!code) return '';
    if (artifact.type === 'widget' || artifact.language === 'html' || artifact.language === 'svg') {
      return prepareRunnableHtmlDocument(code, {
        title: artifact.title,
        enableConsoleBridge: false,
        includeBlankWatchdog: true,
      });
    }
    return code;
  }, [effectiveRawContent, artifact.type, artifact.language, artifact.title, isWaitingForStreamCompletion, isTruncatedWidgetHtml]);

  const handleDirectAutoFixError = React.useCallback(async (errText: string, options?: { isAutomatic?: boolean }) => {
    if (isAutoFixing) return;
    setIsAutoFixing(true);
    const snapshotCode = effectiveRawContentRef.current;
    const diagnosticPayload =
      capturedErrorsRef.current.length > 0
        ? formatRuntimeErrorForRepair(capturedErrorsRef.current, snapshotCode) || errText
        : errText;
    try {
      const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({}));
      const res = await fetch(apiUrl('/api/devlab/build'), {
        method: 'POST',
        headers: { ...buildSettingsHeaders(), ...fbHeaders },
        body: JSON.stringify({
          prompt: `Fix this runtime error cleanly while preserving all interactive controls and design of "${artifact.title || 'Widget'}".`,
          buildTarget: artifact.widgetCategory === 'game' ? 'game_3d' : 'widget',
          projectName: artifact.title || 'Interactive Widget',
          action: 'fix',
          errorLogs: diagnosticPayload,
          existingFiles: [
            {
              path: runtimeMode === 'sandpack' && sandpackConfig.template === 'react-ts' ? 'src/App.tsx' : 'index.html',
              language: artifact.language || 'html',
              content: snapshotCode,
            },
          ],
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && data?.project) {
        const fixedCode =
          (runtimeMode === 'sandpack'
            ? data.project.files?.find((f: { path: string; content?: string }) => /\.(?:tsx|jsx|ts|js)$/i.test(f.path))?.content
            : data.project.previewHtml) ||
          data.project.previewHtml ||
          data.project.files?.[0]?.content;
        if (fixedCode && String(fixedCode).trim()) {
          const nextFixed = String(fixedCode);
          setRollbackSnapshots((prev) => pushRollbackSnapshot(prev, snapshotCode, 5));
          setFixedRawContent(nextFixed);
          onPersistArtifactFix?.(nextFixed, snapshotCode, artifact);
          setWidgetRuntimeError(null);
          setCapturedErrors([]);
          setAutoFixNotice(true);
          setIframeKey((k) => k + 1);
          return;
        }
      }
      if (!options?.isAutomatic && onRefinePrompt) {
        onRefinePrompt(
          t('artifactWidget.runtimeFixPrompt', { title: artifact.title, error: errText })
        );
      }
    } catch {
      if (!options?.isAutomatic && onRefinePrompt) {
        onRefinePrompt(
          t('artifactWidget.runtimeFixPrompt', { title: artifact.title, error: errText })
        );
      }
    } finally {
      setIsAutoFixing(false);
    }
  }, [isAutoFixing, artifact, runtimeMode, sandpackConfig.template, onPersistArtifactFix, onRefinePrompt, t]);

  // Bounded 1-pass auto-repair when a newly generated widget hits an immediate render crash
  useEffect(() => {
    if (
      isStreaming ||
      !isLatestInHistory ||
      isAutoFixing ||
      !widgetRuntimeError ||
      fixedRawContent !== null ||
      autoFixedArtifactIdsRef.current.has(artifact.id)
    ) {
      return;
    }
    const crashError = capturedErrors.find(
      (err) => err.type === 'onerror' || err.type === 'unhandledrejection' || err.type === 'zero_size_canvas'
    );
    if (!crashError) return;
    autoFixedArtifactIdsRef.current.add(artifact.id);
    void handleDirectAutoFixError(widgetRuntimeError, { isAutomatic: true });
  }, [artifact.id, capturedErrors, fixedRawContent, handleDirectAutoFixError, isAutoFixing, isLatestInHistory, isStreaming, widgetRuntimeError]);

  // Download Code Script or Runnable HTML Widget
  const handleDownloadCode = () => {
    const isWidget = artifact.type === 'widget';
    const ext =
      isWidget || artifact.language === 'html'
        ? 'html'
        : artifact.language === 'python'
        ? 'py'
        : artifact.language === 'typescript'
        ? 'ts'
        : artifact.language === 'javascript'
        ? 'js'
        : artifact.language === 'json'
        ? 'json'
        : 'txt';
    const filename = isWidget
      ? `tatva_interactive_widget_${Date.now()}.${ext}`
      : `tatva_script_${Date.now()}.${ext}`;
    triggerBlobDownload(
      preparedWidgetHtml || effectiveRawContent,
      filename,
      isWidget || ext === 'html' ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8'
    );
  };

  // =========================================================================
  // 1. MITRA / GOOGLE SLIDES DECK WIDGET
  // =========================================================================
  if (artifact.type === 'slides' && slides.length > 0) {
    const currentSlide = slides[currentSlideIndex] || slides[0];

    const slidePresentationStage = (isModal: boolean) => (
      <div className={`flex flex-col justify-between ${isModal ? 'h-full max-w-4xl mx-auto' : 'min-h-[260px]'}`}>
        {/* Slide Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[#262935] flex-shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="text-[10px] font-black px-2.5 py-1 rounded-full uppercase tracking-wider flex items-center gap-1.5"
              style={{
                backgroundColor: `${primaryColor}20`,
                color: primaryColor,
                border: `1px solid ${primaryColor}40`,
              }}
            >
              <Presentation className="w-3.5 h-3.5" />
              <span>{t('artifactWidget.slideCount', { current: currentSlideIndex + 1, total: slides.length })}</span>
            </span>
            <span className="text-xs font-semibold text-slate-300 truncate max-w-[180px] sm:max-w-xs">
              {artifact.title}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleCopyText(JSON.stringify(slides, null, 2))}
              aria-label={t('artifactWidget.copySlidesAria')}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              title="Copy Slides JSON/Text"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={handleExportSlidesHtml}
              aria-label={t('artifactWidget.downloadSlidesAria')}
              className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-slate-800 transition-colors cursor-pointer"
              title="Download HTML Slide Deck"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              onClick={() => setIsFullscreen(!isFullscreen)}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer flex items-center gap-1 text-xs font-bold ${
                isModal
                  ? 'bg-rose-950/80 hover:bg-rose-900 border border-rose-500/40 text-rose-300 px-2.5'
                  : 'bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-500/40 text-cyan-300 px-2'
              }`}
              title={isFullscreen ? 'Close Fullscreen' : 'Present Deck in Fullscreen'}
            >
              {isModal ? (
                <>
                  <X className="w-4 h-4" />
                  <span>{t('artifactWidget.close')}</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t('artifactWidget.present')}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Slide Main Presentation Stage */}
        <div className={`py-6 px-3 sm:px-8 my-auto flex flex-col justify-center animate-fadeIn ${isModal ? 'max-h-[65vh] overflow-y-auto' : ''}`}>
          <div className="mb-2 flex items-center gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 font-bold">
              Google Slides Stage · 16:9 HD
            </span>
          </div>
          <h2 className={`${isModal ? 'text-2xl sm:text-3xl' : 'text-base sm:text-lg'} font-black text-white mb-4 leading-snug tracking-tight`}>
            {currentSlide.title}
          </h2>

          <ul className="space-y-3">
            {currentSlide.bullets.map((bullet, bIdx) => (
              <li key={bIdx} className="flex items-start gap-3 text-xs sm:text-sm text-slate-200">
                <span
                  className="w-2 h-2 rounded-full mt-1.5 flex-shrink-0 shadow-sm"
                  style={{ backgroundColor: primaryColor }}
                />
                <span className="leading-relaxed">{bullet}</span>
              </li>
            ))}
          </ul>

          {/* Presenter Notes */}
          {currentSlide.notes && (
            <div className="mt-4 pt-3 border-t border-white/10">
              <button
                onClick={() => setShowNotes(!showNotes)}
                className="text-[11px] font-semibold text-slate-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
              >
                <span>📝 {t('artifactWidget.presenterNotes')}</span>
                <span>{showNotes ? '▲' : '▼'}</span>
              </button>
              {showNotes && (
                <p className="mt-1.5 text-xs text-slate-300 italic bg-black/60 p-3 rounded-xl border border-white/10">
                  {currentSlide.notes}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Slide Carousel Controls */}
        <div className="pt-3 border-t border-[#262935] flex items-center justify-between flex-shrink-0">
          <button
            onClick={() => setCurrentSlideIndex((prev) => Math.max(0, prev - 1))}
            disabled={currentSlideIndex === 0}
            className="px-3.5 py-1.5 rounded-xl bg-[#151821] hover:bg-[#1d222e] disabled:opacity-30 disabled:pointer-events-none text-slate-200 text-xs font-bold flex items-center gap-1.5 border border-[#262935] transition-all cursor-pointer active:scale-95"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{t('artifactWidget.prev')}</span>
          </button>

          {/* Thumbnail Dot Navigation */}
          <div className="flex items-center gap-2 max-w-[200px] overflow-x-auto no-scrollbar py-1 px-2">
            {slides.map((_, dotIdx) => (
              <button
                key={dotIdx}
                onClick={() => setCurrentSlideIndex(dotIdx)}
                className={`transition-all rounded-full cursor-pointer ${
                  currentSlideIndex === dotIdx
                    ? 'w-6 h-2.5 shadow-md'
                    : 'w-2.5 h-2.5 bg-slate-700 hover:bg-slate-500'
                }`}
                style={{
                  backgroundColor: currentSlideIndex === dotIdx ? primaryColor : undefined,
                }}
                title={t('artifactWidget.slideNumber', { num: dotIdx + 1 })}
              />
            ))}
          </div>

          <button
            onClick={() => setCurrentSlideIndex((prev) => Math.min(slides.length - 1, prev + 1))}
            disabled={currentSlideIndex === slides.length - 1}
            className="px-3.5 py-1.5 rounded-xl bg-[#151821] hover:bg-[#1d222e] disabled:opacity-30 disabled:pointer-events-none text-slate-200 text-xs font-bold flex items-center gap-1.5 border border-[#262935] transition-all cursor-pointer active:scale-95"
          >
            <span>{t('artifactWidget.next')}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );

    return (
      <div className="my-3.5 rounded-2xl bg-gradient-to-b from-[#111318] to-[#0d0f14] border border-[#262935] shadow-2xl p-4 overflow-hidden relative z-20 min-h-0 group">
        {/* Embedded View */}
        {slidePresentationStage(false)}

        {/* Portal-Mounted True Fullscreen Presentation Modal */}
        {isFullscreen &&
          typeof document !== 'undefined' &&
          createPortal(
            <div className="fixed inset-0 z-[9999] bg-black/95 backdrop-blur-2xl flex flex-col p-3 sm:p-8 animate-fadeIn font-sans safe-top safe-bottom">
              <div className="w-full max-w-5xl mx-auto flex-1 flex flex-col bg-[#0e1017] border border-[#2b3042] rounded-3xl p-4 sm:p-8 shadow-2xl overflow-hidden my-auto">
                {slidePresentationStage(true)}
              </div>
            </div>,
            document.body
          )}

        {/* Quick Context Refinement & Dev Labs Action */}
        {(onRefinePrompt || onOpenInDevLab) && (
          <div className="mt-3 pt-2.5 border-t border-[#262935]/60 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-400">💡 {t('artifactWidget.slideEditHint')}</span>
            <div className="flex items-center gap-1.5">
              {onOpenInDevLab && (
                <button
                  type="button"
                  onClick={() => onOpenInDevLab(artifact)}
                  className="px-2.5 py-1 rounded-lg bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-500/40 text-indigo-300 font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Rocket className="w-3 h-3 text-indigo-400" />
                  <span>{t('artifactWidget.openInDevLabs')}</span>
                </button>
              )}
              {onRefinePrompt && (
                <button
                  type="button"
                  onClick={() =>
                    onRefinePrompt(
                      t('artifactWidget.slideRefinePrompt', { num: currentSlideIndex + 1, title: currentSlide.title })
                    )
                  }
                  className="px-2.5 py-1 rounded-lg bg-violet-950/80 hover:bg-violet-900 border border-violet-500/40 text-violet-300 font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 text-violet-400" />
                  <span>{t('artifactWidget.refineSlide', { num: currentSlideIndex + 1 })}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 2. MITRA GMAIL DRAFT COMPOSER WIDGET
  // =========================================================================
  if (artifact.type === 'gmail') {
    return (
      <div className="my-3.5 rounded-2xl bg-gradient-to-b from-[#111318] to-[#0d0f14] border border-[#262935] shadow-2xl p-4 overflow-hidden relative z-20 min-h-0 text-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[#262935] mb-3">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-red-950/80 border border-red-500/40 text-red-400">
              <Mail className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                <span>{t('artifactWidget.gmailComposer', { brand: brand.shortName })}</span>
                <span className="text-[10px] px-1.5 py-0.2 rounded bg-red-950 text-red-300 font-mono">
                  Draft Ready
                </span>
              </h3>
              <p className="text-[10px] text-slate-400">{t('artifactWidget.gmailSub')}</p>
            </div>
          </div>

          <button
            onClick={() => handleCopyText(`To: ${emailTo}\nSubject: ${emailSubject}\n\n${emailBody}`)}
            className="p-1.5 rounded-lg bg-[#151821] hover:bg-[#1d222e] text-slate-300 hover:text-white border border-[#262935] text-xs flex items-center gap-1.5 transition-colors"
            title={t('artifactWidget.copyDraftTitle')}
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span className="text-[11px] font-medium hidden xs:inline">{t('artifactWidget.copy')}</span>
          </button>
        </div>

        {/* Email Fields */}
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center gap-2 bg-[#08090C] px-3 py-1.5 rounded-xl border border-[#262935]">
            <span className="text-slate-400 font-semibold w-12">To:</span>
            <input
              type="email"
              value={emailTo}
              onChange={(e) => setEmailTo(e.target.value)}
              placeholder={t('artifactWidget.emailToPlaceholder')}
              className="w-full bg-transparent text-slate-100 placeholder-slate-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 bg-[#08090C] px-3 py-1.5 rounded-xl border border-[#262935]">
            <span className="text-slate-400 font-semibold w-12">{t('artifactWidget.emailSubjectLabel')}</span>
            <input
              type="text"
              value={emailSubject}
              onChange={(e) => setEmailSubject(e.target.value)}
              placeholder={t('artifactWidget.emailSubjectPlaceholder')}
              className="w-full bg-transparent text-slate-100 font-semibold placeholder-slate-600 focus:outline-none"
            />
          </div>

          <div className="bg-[#08090C] p-3 rounded-xl border border-[#262935]">
            <textarea
              value={emailBody}
              onChange={(e) => setEmailBody(e.target.value)}
              rows={6}
              className="w-full bg-transparent text-slate-200 placeholder-slate-600 resize-y focus:outline-none leading-relaxed text-xs sm:text-sm font-sans"
              placeholder={t('artifactWidget.emailBodyPlaceholder')}
            />
          </div>
        </div>

        {/* Send Status Alert */}
        {emailSendStatus && (
          <div
            className={`mt-2.5 p-2.5 rounded-xl text-xs flex items-center gap-2 animate-fadeIn ${
              emailSendStatus.success
                ? 'bg-emerald-950/80 border border-emerald-500/50 text-emerald-300'
                : 'bg-rose-950/80 border border-rose-500/50 text-rose-300'
            }`}
          >
            {emailSendStatus.success ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
            )}
            <span>{emailSendStatus.message}</span>
          </div>
        )}

        {/* Footer Actions */}
        <div className="mt-3.5 pt-2.5 border-t border-[#262935] flex items-center justify-between gap-2">
          {onRefinePrompt ? (
            <div className="flex items-center gap-1">
              <button
                onClick={() =>
                  onRefinePrompt(
                    t('artifactWidget.emailFormalPrompt', { subject: emailSubject })
                  )
                }
                className="px-2 py-1 rounded-lg bg-[#151821] hover:bg-[#1d222e] text-[10px] text-slate-300 border border-[#262935] transition-colors"
              >
                👔 {t('artifactWidget.emailMoreFormal')}
              </button>
              <button
                onClick={() =>
                  onRefinePrompt(t('artifactWidget.emailConcisePrompt', { subject: emailSubject }))
                }
                className="px-2 py-1 rounded-lg bg-[#151821] hover:bg-[#1d222e] text-[10px] text-slate-300 border border-[#262935] transition-colors"
              >
                ⚡ {t('artifactWidget.emailConcise')}
              </button>
            </div>
          ) : (
            <div />
          )}

          <button
            onClick={handleSendGmail}
            disabled={isSendingEmail || !emailTo.trim() || !emailSubject.trim()}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white font-bold text-xs shadow-md shadow-red-600/30 transition-all flex items-center gap-1.5 disabled:opacity-40 cursor-pointer active:scale-95"
          >
            {isSendingEmail ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>{t('artifactWidget.sendViaGmail')}</span>
          </button>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 3. MITRA PDF DOCUMENT ENGINE WIDGET
  // =========================================================================
  if (artifact.type === 'pdf') {
    return (
      <div className="my-3.5 rounded-2xl bg-gradient-to-b from-[#111318] to-[#0d0f14] border border-[#262935] shadow-2xl p-4 overflow-hidden relative z-20 min-h-0 text-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-[#262935] mb-3">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-cyan-950/80 border border-cyan-500/40 text-cyan-400">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                <span>{t('artifactWidget.pdfEngine', { brand: brand.shortName })}</span>
                <span className="text-[10px] px-1.5 py-0.2 rounded bg-cyan-950 text-cyan-300 font-mono">
                  ~{t('artifactWidget.pdfPages', { count: artifact.pageCount || 1 })}
                </span>
              </h3>
              <p className="text-[10px] text-slate-400 truncate max-w-xs">{artifact.title}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => handleCopyText(artifact.rawContent)}
              className="p-1.5 rounded-lg bg-[#151821] hover:bg-[#1d222e] text-slate-300 hover:text-white border border-[#262935] text-xs flex items-center gap-1 transition-colors"
              title={t('artifactWidget.copyMarkdownTitle')}
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span className="text-[11px] font-medium hidden xs:inline">{t('artifactWidget.copy')}</span>
            </button>
            <button
              onClick={handlePrintPdf}
              className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-bold text-xs shadow-md shadow-cyan-600/30 flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{t('artifactWidget.downloadPdf')}</span>
            </button>
          </div>
        </div>

        {/* Formatted Document Paper Simulation Card */}
        <div className="bg-[#08090C] rounded-xl border border-[#262935] p-4 max-h-64 overflow-y-auto text-xs text-slate-300 leading-relaxed font-sans space-y-2">
          <div className="text-[10px] uppercase font-bold text-cyan-400 tracking-wider">
            {t('artifactWidget.docPreview')}
          </div>
          <div className="whitespace-pre-wrap font-serif text-[13px] text-slate-200">
            {artifact.rawContent.slice(0, 800)}
            {artifact.rawContent.length > 800 && `... [${t('artifactWidget.docFullInDownload')}]`}
          </div>
        </div>

        {/* Refine prompt action */}
        {onRefinePrompt && (
          <div className="mt-3 pt-2.5 border-t border-[#262935]/60 flex items-center justify-between text-[11px]">
            <span className="text-slate-400">{t('artifactWidget.docRefineHint')}</span>
            <button
              onClick={() =>
                onRefinePrompt(
                  t('artifactWidget.docExecSummaryPrompt', { title: artifact.title })
                )
              }
              className="px-2.5 py-1 rounded-lg bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-500/40 text-cyan-300 font-medium transition-colors flex items-center gap-1.5"
            >
              <Sparkles className="w-3 h-3 text-cyan-400" />
              <span>{t('artifactWidget.addExecSummary')}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 3b. YOUTUBE EMBED PLAYER WIDGET (Direct Player + In-App Transcript, Summary & Quiz)
  // =========================================================================
  if (artifact.type === 'youtube') {
    const safeVideoId = extractYouTubeVideoId(
      artifact.youtubeVideoId || artifact.youtubeUrl || ''
    );
    const watchUrl = buildYouTubeWatchUrl(artifact.youtubeUrl || safeVideoId);
    const ytEmbedLabels = getYouTubeEmbedLabels(uiLanguage);

    const handleYtInsight = async (action: 'transcript' | 'summary' | 'quiz', forceRefresh = false) => {
      if (!safeVideoId || ytLoading) return;
      if (!forceRefresh && ytActivePanel === action) {
        if (
          (action === 'transcript' && ytTranscript) ||
          (action === 'summary' && ytSummary) ||
          (action === 'quiz' && ytQuiz)
        ) {
          setYtActivePanel('none');
          return;
        }
      }
      setYtError(null);

      if (!forceRefresh) {
        if (action === 'transcript' && ytTranscript) {
          setYtActivePanel('transcript');
          return;
        }
        if (action === 'summary' && ytSummary) {
          setYtActivePanel('summary');
          return;
        }
        if (action === 'quiz' && ytQuiz) {
          setYtActivePanel('quiz');
          return;
        }
      }

      setYtLoading(action);
      try {
        if (action === 'transcript') {
          const res = await authenticatedFetch(apiUrl('/api/youtube/transcript'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url_or_id: watchUrl || safeVideoId, preferredLanguage: uiLanguage }),
          });
          const data = await res.json();
          if (!res.ok || data.status !== 'success') {
            throw new Error(data.error || t('artifactWidget.ytTranscriptErr'));
          }
          setYtTranscript({
            transcript: String(data.transcript || '').trim(),
            transcriptLanguage: data.transcriptLanguage,
            transcriptSegments: Array.isArray(data.transcriptSegments) ? data.transcriptSegments : [],
            transcriptUnavailableReason:
              data.transcriptUnavailableReason === 'server_fetch_blocked' || data.transcriptUnavailableReason === 'no_captions'
                ? data.transcriptUnavailableReason
                : undefined,
            description: String(data.description || '').trim(),
            hasTranscript: Boolean(data.hasTranscript && data.transcript),
            title: data.title,
            channel: data.channel || data.author,
          });
          setYtActivePanel('transcript');
        } else if (action === 'summary') {
          const res = await authenticatedFetch(apiUrl('/api/youtube/analyze'), {
            method: 'POST',
            headers: buildSettingsHeaders(),
            body: JSON.stringify({ url_or_id: watchUrl || safeVideoId, mode: 'summary' }),
          });
          const data = await res.json();
          if (!res.ok || data.status !== 'success' || !data.summary) {
            throw new Error(data.error || t('artifactWidget.ytSummaryErr'));
          }
          if (!ytTranscript) {
            setYtTranscript({
              transcript: String(data.transcript || '').trim(),
              transcriptLanguage: data.transcriptLanguage,
              transcriptSegments: Array.isArray(data.transcriptSegments) ? data.transcriptSegments : [],
              transcriptUnavailableReason:
                data.transcriptUnavailableReason === 'server_fetch_blocked' || data.transcriptUnavailableReason === 'no_captions'
                  ? data.transcriptUnavailableReason
                  : undefined,
              description: String(data.description || '').trim(),
              hasTranscript: Boolean(data.hasTranscript && data.transcript),
              title: data.title,
              channel: data.channel,
            });
          }
          setYtSummary(data.summary);
          setYtActivePanel('summary');
        } else {
          const res = await authenticatedFetch(apiUrl('/api/youtube/analyze'), {
            method: 'POST',
            headers: buildSettingsHeaders(),
            body: JSON.stringify({
              url_or_id: watchUrl || safeVideoId,
              mode: 'quiz',
              difficulty: 'medium',
              questionCount: 5,
            }),
          });
          const data = await res.json();
          if (!res.ok || data.status !== 'success' || !Array.isArray(data.questions) || data.questions.length === 0) {
            throw new Error(data.error || t('artifactWidget.ytQuizErr'));
          }
          setYtQuiz({
            quizTitle: data.quizTitle || `${data.title || artifact.title || 'YouTube'} — Study Quiz`,
            difficulty: data.difficulty || 'medium',
            questions: data.questions,
          });
          setYtQuizAnswers({});
          setYtActivePanel('quiz');
        }
      } catch (err: any) {
        setYtError(err?.message || t('artifactWidget.ytLoadErr'));
      } finally {
        setYtLoading(null);
      }
    };

    if (safeVideoId) {
      const ytQuizTotal = ytQuiz?.questions.length || 0;
      const ytQuizScore = ytQuiz
        ? ytQuiz.questions.reduce((acc, q) => (ytQuizAnswers[q.id] === q.correctIndex ? acc + 1 : acc), 0)
        : 0;

      return (
        <div className="my-3.5 rounded-2xl bg-gradient-to-b from-[#111318] to-[#0d0f14] border border-[#262935] shadow-2xl p-4 overflow-hidden relative z-20 min-h-0 text-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#262935] mb-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-1.5 rounded-lg bg-rose-950/80 border border-rose-500/40 text-rose-400 shrink-0">
                <Play className="w-4 h-4 fill-current" />
              </div>
              <div className="min-w-0">
                <h3 className="text-xs sm:text-sm font-bold text-white truncate">
                  {ytTranscript?.title || artifact.title || t('artifactWidget.ytPlayerTitle')}
                </h3>
                <p className="text-[10px] text-slate-400 font-mono truncate">{watchUrl}</p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-pressed={ytCaptionsEnabled}
                onClick={() => {
                  const nextEnabled = !ytCaptionsEnabled;
                  setYtCaptionsEnabled(nextEnabled);
                  if (nextEnabled) {
                    if (ytActivePanel !== 'transcript') {
                      void handleYtInsight('transcript');
                    }
                  } else if (ytActivePanel === 'transcript') {
                    setYtActivePanel('none');
                  }
                }}
                className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold tracking-wide flex items-center gap-1 transition-colors cursor-pointer ${
                  ytCaptionsEnabled
                    ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-200 hover:bg-cyan-500/30'
                    : 'bg-[#151821] hover:bg-[#1d222e] text-slate-300 hover:text-white border-[#262935]'
                }`}
                title={ytCaptionsEnabled ? t('yt.ccToggleOff') : t('yt.ccToggleOn')}
                aria-label={ytCaptionsEnabled ? t('yt.ccToggleOff') : t('yt.ccToggleOn')}
              >
                <span>{t('yt.ccLabel')}</span>
              </button>
              <button
                type="button"
                onClick={() => setYtReloadSignal((prev) => prev + 1)}
                className="p-1.5 rounded-lg bg-[#151821] hover:bg-[#1d222e] text-slate-300 hover:text-white border border-[#262935] text-xs flex items-center gap-1 transition-colors cursor-pointer"
                title={ytEmbedLabels.reloadTitle}
                aria-label={ytEmbedLabels.reloadTitle}
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px] font-medium">{ytEmbedLabels.reloadLabel}</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopyText(watchUrl)}
                className="p-1.5 rounded-lg bg-[#151821] hover:bg-[#1d222e] text-slate-300 hover:text-white border border-[#262935] text-xs flex items-center gap-1 transition-colors cursor-pointer"
                title={t('artifactWidget.ytCopyLinkTitle')}
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
              <a
                href={watchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold text-xs shadow-md shadow-rose-600/25 flex items-center gap-1.5 transition-all"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t('yt.openOnYouTube')}</span>
              </a>
            </div>
          </div>

          <div className="w-full rounded-xl overflow-hidden border border-[#262935] bg-black shadow-inner">
            <ResilientYouTubeEmbed
              videoId={safeVideoId}
              title={artifact.title || 'YouTube Video Player'}
              sourceUrl={artifact.youtubeUrl || artifact.rawContent}
              watchUrl={watchUrl}
              openOnYouTubeLabel={t('yt.openOnYouTube')}
              uiLanguage={uiLanguage}
              reloadSignal={ytReloadSignal}
              captionsEnabled={ytCaptionsEnabled}
              captionsLang={uiLanguage}
              seekToSeconds={ytSeekSeconds}
            />
          </div>

          {artifact.summary && (
            <p className="mt-2.5 text-xs text-slate-300 leading-relaxed">{artifact.summary}</p>
          )}

          {/* In-App Summary, Real Transcript & Study Quiz Controls */}
          <div className="mt-3 pt-2.5 border-t border-[#222634] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={ytLoading !== null}
                onClick={() => handleYtInsight('summary')}
                className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                  ytActivePanel === 'summary'
                    ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-200'
                    : 'bg-[#151822] hover:bg-[#1c2130] border-[#262b3b] text-emerald-300'
                }`}
              >
                {ytLoading === 'summary' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>AI Summary</span>
              </button>

              <button
                type="button"
                disabled={ytLoading !== null}
                onClick={() => handleYtInsight('transcript')}
                className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                  ytActivePanel === 'transcript'
                    ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-200'
                    : 'bg-[#151822] hover:bg-[#1c2130] border-[#262b3b] text-cyan-300'
                }`}
              >
                {ytLoading === 'transcript' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                <span>Transcript</span>
              </button>

              <button
                type="button"
                disabled={ytLoading !== null}
                onClick={() => handleYtInsight('quiz')}
                className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                  ytActivePanel === 'quiz'
                    ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                    : 'bg-[#151822] hover:bg-[#1c2130] border-[#262b3b] text-amber-300'
                }`}
              >
                {ytLoading === 'quiz' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GraduationCap className="w-3.5 h-3.5" />}
                <span>Study Quiz</span>
              </button>
            </div>
            <span className="text-[10px] text-slate-500">{t('artifactWidget.ytInlineHint')}</span>
          </div>

          {ytError && (
            <div className="mt-2.5 p-2.5 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{ytError}</span>
            </div>
          )}

          {/* Inline Real Transcript Drawer */}
          {ytActivePanel === 'transcript' && ytTranscript && (
            <div className="mt-3 rounded-xl bg-[#090b10] border border-[#222736] p-3 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pb-2 border-b border-[#1d2230]">
                <span className="text-xs font-bold text-cyan-300 flex items-start sm:items-center gap-1.5 min-w-0">
                  <FileText className="w-3.5 h-3.5 shrink-0 mt-0.5 sm:mt-0" />
                  <span className="leading-snug">
                    {ytTranscript.hasTranscript
                      ? t('artifactWidget.ytRealTranscript', { lang: ytTranscript.transcriptLanguage || 'Captions' })
                      : ytTranscript.transcriptUnavailableReason === 'server_fetch_blocked'
                        ? t('artifactWidget.ytServerBlockedDesc')
                        : t('artifactWidget.ytNoCaptionsDesc')}
                  </span>
                </span>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      const transcriptText = ytTranscript.transcript || ytTranscript.description || '';
                      window.dispatchEvent(
                        new CustomEvent('tattva:open_audio_notes', {
                          detail: {
                            content: transcriptText,
                            title: artifact.title || ytTranscript.title || 'Video Audio Notes',
                          },
                        })
                      );
                    }}
                    className="px-3.5 py-1.5 min-h-[38px] rounded-lg bg-cyan-950/60 hover:bg-cyan-900/80 border border-cyan-500/40 text-xs font-medium text-cyan-200 flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer"
                  >
                    <Radio className="w-3.5 h-3.5 shrink-0" />
                    <span>Audio Notes</span>
                  </button>
                  {(ytTranscript.transcript || ytTranscript.description) && (
                    <button
                      type="button"
                      onClick={() => handleCopyText(ytTranscript.transcript || ytTranscript.description || '')}
                      className="px-3 py-1.5 min-h-[38px] rounded-lg bg-[#151822] hover:bg-[#1e2331] border border-[#282e3f] text-xs text-slate-300 shrink-0 whitespace-nowrap cursor-pointer"
                    >
                      {t('artifactWidget.copyBtn')}
                    </button>
                  )}
                </div>
              </div>
              {!ytTranscript.hasTranscript && (
                <p className="text-[11px] text-amber-300/90 bg-amber-950/30 border border-amber-500/20 rounded-lg px-2.5 py-1.5 leading-relaxed">
                  {ytTranscript.transcriptUnavailableReason === 'server_fetch_blocked'
                    ? t('artifactWidget.ytServerBlockedNotice')
                    : t('artifactWidget.ytNoCaptionsNotice')}
                </p>
              )}
              <div className="max-h-56 overflow-y-auto pr-1 space-y-1 text-xs text-slate-200 leading-relaxed">
                {ytTranscript.hasTranscript && ytTranscript.transcriptSegments && ytTranscript.transcriptSegments.length > 0 ? (
                  ytTranscript.transcriptSegments.map((seg, idx) => (
                    <div key={idx} className="flex items-start gap-2 hover:bg-white/[0.03] p-1 rounded-lg transition-colors">
                      <button
                        type="button"
                        onClick={() => {
                          setYtSeekSeconds(seg.startSec);
                          window.dispatchEvent(
                            new CustomEvent('tattva:seek_youtube', {
                              detail: { videoId: safeVideoId, seconds: seg.startSec },
                            })
                          );
                        }}
                        className="text-[10px] font-mono text-cyan-400 hover:text-cyan-200 bg-cyan-950/60 hover:bg-cyan-900/80 border border-cyan-500/30 hover:border-cyan-400/60 px-1.5 py-0.5 rounded shrink-0 mt-0.5 transition-colors cursor-pointer inline-flex items-center gap-1 group"
                        title={`Seek video to ${seg.timestamp}`}
                      >
                        <Play className="w-2.5 h-2.5 fill-current opacity-70 group-hover:opacity-100" />
                        <span>{seg.timestamp}</span>
                      </button>
                      <span className="flex-1">{seg.text}</span>
                    </div>
                  ))
                ) : (
                  <p className="whitespace-pre-wrap">
                    {ytTranscript.transcript || ytTranscript.description || t('artifactWidget.ytNoDescription')}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Inline AI Summary Drawer */}
          {ytActivePanel === 'summary' && ytSummary && (
            <div className="mt-3 rounded-xl bg-[#090b10] border border-[#222736] p-3 space-y-2.5 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pb-2 border-b border-[#1d2230]">
                <span className="font-bold text-emerald-300 flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('artifactWidget.ytSummaryHeader')}</span>
                </span>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      const summaryText = `${ytSummary.overview}\n\nKey Takeaways:\n${ytSummary.keyTakeaways.join('\n')}\n\nStudy Notes:\n${ytSummary.studyNotes || ''}`;
                      window.dispatchEvent(
                        new CustomEvent('tattva:open_audio_notes', {
                          detail: {
                            content: summaryText,
                            title: artifact.title || 'Video Summary Audio Notes',
                          },
                        })
                      );
                    }}
                    className="px-3.5 py-1.5 min-h-[38px] rounded-lg bg-cyan-950/60 hover:bg-cyan-900/80 border border-cyan-500/40 text-xs font-medium text-cyan-200 flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer"
                  >
                    <Radio className="w-3.5 h-3.5 shrink-0" />
                    <span>Audio Notes</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyText(
                        `${ytSummary.overview}\n\n${t('artifactWidget.ytKeyTakeaways')}\n${ytSummary.keyTakeaways.map((k) => `- ${k}`).join('\n')}\n\n${t('artifactWidget.ytStudyNotesLabel')}\n${ytSummary.studyNotes}`
                      )
                    }
                    className="px-3 py-1.5 min-h-[38px] rounded-lg bg-[#151822] hover:bg-[#1e2331] border border-[#282e3f] text-xs text-slate-300 shrink-0 whitespace-nowrap cursor-pointer"
                  >
                    {t('artifactWidget.copyBtn')}
                  </button>
                </div>
              </div>
              <p className="text-slate-200 leading-relaxed">{ytSummary.overview}</p>
              {ytSummary.keyTakeaways.length > 0 && (
                <div>
                  <h5 className="text-[11px] font-bold text-emerald-300 mb-1">{t('artifactWidget.ytKeyTakeaways')}</h5>
                  <ul className="space-y-1 text-slate-300 list-disc pl-4">
                    {ytSummary.keyTakeaways.map((point, i) => (
                      <li key={i}>{point}</li>
                    ))}
                  </ul>
                </div>
              )}
              {ytSummary.topicsCovered.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {ytSummary.topicsCovered.map((topic, i) => (
                    <span
                      key={i}
                      className="px-2 py-0.5 rounded-md bg-[#141823] border border-[#262d40] text-[10px] text-cyan-200"
                    >
                      {topic}
                    </span>
                  ))}
                </div>
              )}
              {ytSummary.studyNotes && (
                <div className="p-2.5 rounded-lg bg-[#10131c] border border-[#212738] text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {ytSummary.studyNotes}
                </div>
              )}
            </div>
          )}

          {/* Inline Interactive Study Quiz Drawer */}
          {ytActivePanel === 'quiz' && ytQuiz && (
            <div className="mt-3 rounded-xl bg-[#090b10] border border-[#222736] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[#1d2230]">
                <div>
                  <h4 className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <GraduationCap className="w-3.5 h-3.5" />
                    <span>{ytQuiz.quizTitle}</span>
                  </h4>
                  <p className="text-[10px] text-slate-400">
                    {t('artifactWidget.scoreLabel')} <span className="text-emerald-300 font-bold">{ytQuizScore}/{ytQuizTotal}</span> • {t('artifactWidget.solvedLabel')}{' '}
                    {Object.keys(ytQuizAnswers).length}/{ytQuizTotal}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setYtQuizAnswers({});
                      window.dispatchEvent(
                        new CustomEvent<QuizFeedbackEventDetail>(TATTVA_QUIZ_FEEDBACK_EVENT, {
                          detail: {
                            type: 'reset',
                            quizId: artifact.id || `yt-quiz-${ytQuiz.quizTitle}`,
                            quizTitle: ytQuiz.quizTitle,
                            answeredCount: 0,
                            correctCount: 0,
                            totalQuestions: ytQuiz.questions.length,
                            accuracyPercent: 0,
                          },
                        })
                      );
                    }}
                    className="px-2 py-1 rounded-lg bg-[#151924] hover:bg-[#1e2434] border border-[#282e42] text-[10px] text-slate-300 flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{t('artifactWidget.reset')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={ytLoading !== null}
                    onClick={() => handleYtInsight('quiz', true)}
                    className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[10px] text-amber-300 font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {t('artifactWidget.ytNewQuiz')}
                  </button>
                </div>
              </div>

              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {ytQuiz.questions.map((q, qIdx) => {
                  const chosen = ytQuizAnswers[q.id];
                  const isAnswered = chosen !== undefined;
                  return (
                    <div key={q.id} className="rounded-xl bg-[#10131b] border border-[#202534] p-2.5 space-y-2">
                      <p className="text-xs font-semibold text-white">
                        {qIdx + 1}. {q.question}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {q.options.map((opt, optIdx) => {
                          const isSelected = chosen === optIdx;
                          const isRight = optIdx === q.correctIndex;
                          let cls = 'bg-[#161a24] hover:bg-[#1e2433] border-[#292f42] text-slate-200';
                          if (isAnswered) {
                            if (isRight) cls = 'bg-emerald-950/60 border-emerald-500/60 text-emerald-200';
                            else if (isSelected) cls = 'bg-rose-950/60 border-rose-500/60 text-rose-200';
                            else cls = 'bg-[#12151e] border-[#202433] text-slate-500';
                          }
                          return (
                            <button
                              key={optIdx}
                              type="button"
                              disabled={isAnswered}
                              onClick={() => {
                                const nextMap = { ...ytQuizAnswers, [q.id]: optIdx };
                                setYtQuizAnswers(nextMap);
                                const nextAnswered = Object.keys(nextMap).length;
                                const nextCorrect = ytQuiz.questions.reduce(
                                  (acc, item) => (nextMap[item.id] === item.correctIndex ? acc + 1 : acc),
                                  0
                                );
                                const nextAccuracy = nextAnswered > 0 ? Math.round((nextCorrect / nextAnswered) * 100) : 0;
                                const correctOptText = q.options[q.correctIndex] || '';
                                window.dispatchEvent(
                                  new CustomEvent<QuizFeedbackEventDetail>(TATTVA_QUIZ_FEEDBACK_EVENT, {
                                    detail: {
                                      type: 'answer',
                                      quizId: artifact.id || `yt-quiz-${ytQuiz.quizTitle}`,
                                      quizTitle: ytQuiz.quizTitle,
                                      questionText: q.question,
                                      isCorrect: isRight,
                                      selectedOption: opt,
                                      correctOption: correctOptText,
                                      explanation:
                                        q.explanation ||
                                        (!isRight && correctOptText
                                          ? t('artifactWidget.correctOptionMsg', { opt: correctOptText })
                                          : ''),
                                      answeredCount: nextAnswered,
                                      correctCount: nextCorrect,
                                      totalQuestions: ytQuiz.questions.length,
                                      accuracyPercent: nextAccuracy,
                                    },
                                  })
                                );
                              }}
                              className={`text-left px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:cursor-default ${cls}`}
                            >
                              <span>
                                <strong className="mr-1 text-slate-400">{String.fromCharCode(65 + optIdx)}.</strong>
                                {opt}
                              </span>
                              {isAnswered && isRight && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                              {isAnswered && isSelected && !isRight && <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                      {isAnswered && q.explanation && (
                        <p className="text-[11px] text-cyan-200/90 bg-cyan-950/30 border border-cyan-500/20 rounded-lg px-2 py-1">
                          💡 {q.explanation}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      );
    }
  }

  // =========================================================================
  // 3c. INTERACTIVE STUDY QUIZ WIDGET (MCQ Player + Instant Score & Explanations)
  // =========================================================================
  if (artifact.type === 'quiz' && artifact.quiz) {
    const quiz = artifact.quiz;
    const total = quiz.questions.length;
    const answeredCount = Object.keys(quizAnswers).length;
    const correctCount = quiz.questions.reduce(
      (acc, q) => (quizAnswers[q.id] === q.correctIndex ? acc + 1 : acc),
      0
    );

    return (
      <div className="my-3.5 rounded-2xl bg-gradient-to-b from-[#111318] to-[#0d0f14] border border-[#262935] shadow-2xl p-4 overflow-hidden relative z-20 min-h-0 text-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#262935] mb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-amber-950/80 border border-amber-500/40 text-amber-400 shrink-0">
              <GraduationCap className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-white truncate">{quiz.title}</h3>
              <p className="text-[11px] text-slate-400">
                {t('artifactWidget.scoreLabel')} <span className="text-emerald-300 font-bold">{correctCount}/{total}</span> • {t('artifactWidget.answeredLabel')}: {answeredCount}/{total}
                {quiz.difficulty ? ` • ${t('artifactWidget.difficultyLabel')}: ${quiz.difficulty}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Timer countdown if timeLimitSec set */}
            {quizTimeLeft !== null && (
              <div
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-mono tabular-nums ${
                  quizTimeLeft <= 30
                    ? 'bg-rose-950/60 border-rose-500/50 text-rose-300 animate-pulse'
                    : 'bg-[#151924] border-[#282e42] text-amber-300'
                }`}
                title="Mock Test Timer"
              >
                <Timer className="w-3.5 h-3.5" />
                <span>
                  {Math.floor(quizTimeLeft / 60)
                    .toString()
                    .padStart(2, '0')}
                  :{(quizTimeLeft % 60).toString().padStart(2, '0')}
                </span>
              </div>
            )}

            {/* MCQ vs Flashcards Mode Switch */}
            {quiz.cards && quiz.cards.length > 0 && (
              <div className="flex items-center p-0.5 rounded-lg bg-[#141722] border border-[#262c3e]">
                <button
                  type="button"
                  onClick={() => setQuizMode('mcq')}
                  className={`px-2 py-1 rounded text-xs font-medium transition-colors ${
                    quizMode === 'mcq'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  MCQ
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuizMode('cards');
                    setIsCardFlipped(false);
                  }}
                  className={`px-2 py-1 rounded text-xs font-medium transition-colors flex items-center gap-1 ${
                    quizMode === 'cards'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Layers className="w-3 h-3" />
                  <span>Cards ({quiz.cards.length})</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setQuizAnswers({});
                if (quiz.timeLimitSec) setQuizTimeLeft(quiz.timeLimitSec);
                window.dispatchEvent(
                  new CustomEvent<QuizFeedbackEventDetail>(TATTVA_QUIZ_FEEDBACK_EVENT, {
                    detail: {
                      type: 'reset',
                      quizId: artifact.id || `quiz-${quiz.title}`,
                      quizTitle: quiz.title,
                      answeredCount: 0,
                      correctCount: 0,
                      totalQuestions: total,
                      accuracyPercent: 0,
                    },
                  })
                );
              }}
              className="px-2.5 py-1.5 rounded-xl bg-[#151822] hover:bg-[#1e2332] border border-[#282d3f] text-xs font-semibold text-slate-300 flex items-center gap-1 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t('artifactWidget.reset')}</span>
            </button>
            {onRefinePrompt && (
              <button
                type="button"
                onClick={() =>
                  onRefinePrompt(
                    t('artifactWidget.quizNewQuestionsPrompt', { topic: quiz.topic || quiz.title })
                  )
                }
                className="px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs font-bold text-amber-300 flex items-center gap-1 transition-colors cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{t('artifactWidget.quizNewQuestions')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar (MCQ mode) */}
        {quizMode === 'mcq' && (
          <div className="w-full h-1.5 rounded-full bg-[#191d29] overflow-hidden mb-3">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-300"
              style={{ width: `${total > 0 ? Math.round((answeredCount / total) * 100) : 0}%` }}
            />
          </div>
        )}

        {/* Mode 1: Flashcards view */}
        {quizMode === 'cards' && quiz.cards && quiz.cards.length > 0 ? (
          <div className="space-y-3">
            <div
              onClick={() => setIsCardFlipped(!isCardFlipped)}
              className="min-h-[160px] p-5 rounded-xl bg-[#0a0c12] border border-[#262c3e] hover:border-amber-500/50 cursor-pointer flex flex-col justify-between transition-all select-none shadow-inner"
            >
              <div className="flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums mb-2">
                <span>
                  Card {flashcardIdx + 1} of {quiz.cards.length}
                </span>
                <span className="text-[11px] text-amber-400 bg-amber-950/40 px-2 py-0.5 rounded border border-amber-500/30">
                  {isCardFlipped ? t('artifactWidget.cardBack') : t('artifactWidget.cardFront')}
                </span>
              </div>

              <div className="py-4 text-center">
                <p className="text-sm sm:text-base font-medium text-slate-100 leading-relaxed">
                  {isCardFlipped
                    ? quiz.cards[flashcardIdx]?.back
                    : quiz.cards[flashcardIdx]?.front}
                </p>
              </div>

              <div className="text-center text-[11px] text-slate-500">
                {t('artifactWidget.cardFlipHint')}
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={flashcardIdx <= 0}
                onClick={() => {
                  setFlashcardIdx((prev) => Math.max(0, prev - 1));
                  setIsCardFlipped(false);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#151822] hover:bg-[#1e2332] disabled:opacity-40 border border-[#282d3f] text-xs text-slate-300 flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Previous Card
              </button>
              <button
                type="button"
                disabled={flashcardIdx >= quiz.cards.length - 1}
                onClick={() => {
                  setFlashcardIdx((prev) => Math.min(quiz.cards!.length - 1, prev + 1));
                  setIsCardFlipped(false);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#151822] hover:bg-[#1e2332] disabled:opacity-40 border border-[#282d3f] text-xs text-slate-300 flex items-center gap-1"
              >
                Next Card <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          /* Mode 2: Standard MCQ Questions view */
          <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
            {quiz.questions.map((q, qIdx) => {
              const chosen = quizAnswers[q.id];
              const isAnswered = chosen !== undefined;
              return (
                <div key={q.id} className="rounded-xl bg-[#0a0c12] border border-[#222736] p-3 space-y-2">
                  <p className="text-xs sm:text-[13px] font-semibold text-white leading-snug">
                    {qIdx + 1}. {q.question}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {q.options.map((opt, optIdx) => {
                      const isSelected = chosen === optIdx;
                      const isRightOption = optIdx === q.correctIndex;
                      let optClass = 'bg-[#151924] hover:bg-[#1d2231] border-[#282e42] text-slate-200';
                      if (isAnswered) {
                        if (isRightOption) {
                          optClass = 'bg-emerald-950/60 border-emerald-500/60 text-emerald-200';
                        } else if (isSelected && !isRightOption) {
                          optClass = 'bg-rose-950/60 border-rose-500/60 text-rose-200';
                        } else {
                          optClass = 'bg-[#11141d] border-[#1f2331] text-slate-500';
                        }
                      }
                      return (
                        <button
                          key={optIdx}
                          type="button"
                          disabled={isAnswered}
                          onClick={() => {
                            const nextMap = { ...quizAnswers, [q.id]: optIdx };
                            setQuizAnswers(nextMap);
                            const nextAnswered = Object.keys(nextMap).length;
                            const nextCorrect = quiz.questions.reduce(
                              (acc, item) => (nextMap[item.id] === item.correctIndex ? acc + 1 : acc),
                              0
                            );
                            const nextAccuracy = nextAnswered > 0 ? Math.round((nextCorrect / nextAnswered) * 100) : 0;
                            const correctOptText = q.options[q.correctIndex] || '';

                            // Persist missed question to ChromaDB weak topics memory (authenticated users)
                            if (!isRightOption) {
                              void (async () => {
                                try {
                                  const fbHeaders = await getFirebaseAuthHeaders();
                                  if (!fbHeaders['Authorization']) return;
                                  await fetch(apiUrl('/api/memory/weak-topic'), {
                                    method: 'POST',
                                    headers: {
                                      'Content-Type': 'application/json',
                                      ...fbHeaders,
                                    },
                                    body: JSON.stringify({
                                      topic: quiz.topic || quiz.title,
                                      question: q.question,
                                      missedCount: 1,
                                    }),
                                  });
                                } catch {
                                  // ignore background tracking failure
                                }
                              })();
                            }

                            window.dispatchEvent(
                              new CustomEvent<QuizFeedbackEventDetail>(TATTVA_QUIZ_FEEDBACK_EVENT, {
                                detail: {
                                  type: 'answer',
                                  quizId: artifact.id || `quiz-${quiz.title}`,
                                  quizTitle: quiz.title,
                                  questionText: q.question,
                                  isCorrect: isRightOption,
                                  selectedOption: opt,
                                  correctOption: correctOptText,
                                  explanation:
                                    q.explanation ||
                                    (!isRightOption && correctOptText
                                      ? t('artifactWidget.correctOptionMsg', { opt: correctOptText })
                                      : ''),
                                  answeredCount: nextAnswered,
                                  correctCount: nextCorrect,
                                  totalQuestions: total,
                                  accuracyPercent: nextAccuracy,
                                },
                              })
                            );
                          }}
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
        )}
      </div>
    );
  }

  // =========================================================================
  // 3d. EXTRACTED DATA / CSV / TABLE VIEWER & EXPORT WIDGET
  // =========================================================================
  if (artifact.type === 'csv') {
    const headers = artifact.csvHeaders || [];
    const rows = artifact.csvRows || [];
    const filteredRows = csvFilterQuery
      ? rows.filter((r) => r.some((c) => c.toLowerCase().includes(csvFilterQuery.toLowerCase())))
      : rows;

    const handleDownloadCsv = () => {
      // Prepend UTF-8 BOM so Excel opens Hindi, Devnagari & symbols cleanly
      const contentWithBom = '\uFEFF' + artifact.rawContent;
      const filename = `${(artifact.title || 'extracted_data').replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`;
      triggerBlobDownload(contentWithBom, filename, 'text/csv;charset=utf-8');
    };

    return (
      <div className="my-3.5 rounded-2xl bg-gradient-to-b from-[#111318] to-[#0d0f14] border border-[#262935] shadow-2xl p-4 overflow-hidden relative z-20 min-h-0 text-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#262935] mb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-cyan-950/80 border border-cyan-500/40 text-cyan-400 shrink-0">
              <Table className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-white truncate">
                {artifact.title || 'Extracted Table / CSV'}
              </h3>
              <p className="text-[11px] text-slate-400 flex items-center gap-1.5 font-mono tabular-nums">
                <span>{t('artifactWidget.csvRows', { count: rows.length })}</span>
                <span aria-hidden="true">·</span>
                <span>{t('artifactWidget.csvCols', { count: headers.length })}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                placeholder="Search rows..."
                value={csvFilterQuery}
                onChange={(e) => setCsvFilterQuery(e.target.value)}
                className="pl-8 pr-2.5 py-1 text-xs bg-[#151822] border border-[#282d3f] rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500/60 w-32 sm:w-44"
              />
            </div>
            <button
              type="button"
              onClick={() => handleCopyText(artifact.rawContent)}
              className="px-2.5 py-1 rounded-lg bg-[#151822] hover:bg-[#1e2332] border border-[#282d3f] text-xs text-slate-300 flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Copy CSV to clipboard"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="px-3 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-xs font-semibold text-cyan-300 flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Download .csv file (Excel compatible with UTF-8 BOM)"
            >
              <Download className="w-3.5 h-3.5" />
              <span>⬇️ Download .csv</span>
            </button>
          </div>
        </div>

        {/* Scrollable Dark Table */}
        <div className="max-h-96 overflow-x-auto overflow-y-auto rounded-lg border border-[#222736]">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#12151e] sticky top-0 border-b border-[#262935] text-slate-300 z-10">
              <tr>
                <th className="py-2 px-3 font-semibold text-[11px] text-slate-400 border-r border-[#222736] w-10 text-center">#</th>
                {headers.map((h, i) => (
                  <th key={i} className="py-2 px-3 font-semibold text-slate-200 border-r border-[#222736] last:border-r-0 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e2330] bg-[#090b10]">
              {filteredRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-[#141824] transition-colors">
                  <td className="py-1.5 px-3 text-slate-500 text-[11px] font-mono tabular-nums border-r border-[#1e2330] text-center">
                    {rIdx + 1}
                  </td>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="py-1.5 px-3 text-slate-300 border-r border-[#1e2330] last:border-r-0 whitespace-nowrap">
                      {row[cIdx] !== undefined ? row[cIdx] : ''}
                    </td>
                  ))}
                </tr>
              ))}
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={Math.max(1, headers.length + 1)} className="py-6 text-center text-slate-500">
                    {t('artifactWidget.csvNoRows')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 4. UNIVERSAL GENERATIVE UI & INTERACTIVE WIDGET ENGINE
  // =========================================================================
  const getCategoryDetails = () => {
    switch (artifact.widgetCategory) {
      case 'calculator':
        return {
          label: t('artifactWidget.catCalculator'),
          badgeColor: 'bg-emerald-950/80 text-emerald-300 border-emerald-500/40',
          icon: <Calculator className="w-4 h-4 text-emerald-400" />,
          accent: 'emerald',
          refineHints: [
            t('artifactWidget.hintCalc1'),
            t('artifactWidget.hintCalc2'),
            t('artifactWidget.hintCalc3'),
          ],
        };
      case 'chart':
        return {
          label: t('artifactWidget.catChart'),
          badgeColor: 'bg-cyan-950/80 text-cyan-300 border-cyan-500/40',
          icon: <BarChart3 className="w-4 h-4 text-cyan-400" />,
          accent: 'cyan',
          refineHints: [
            t('artifactWidget.hintChart1'),
            t('artifactWidget.hintChart2'),
            t('artifactWidget.hintChart3'),
          ],
        };
      case 'simulation':
        return {
          label: t('artifactWidget.catSimulation'),
          badgeColor: 'bg-violet-950/80 text-violet-300 border-violet-500/40',
          icon: <Activity className="w-4 h-4 text-violet-400" />,
          accent: 'violet',
          refineHints: [
            t('artifactWidget.hintSim1'),
            t('artifactWidget.hintSim2'),
            t('artifactWidget.hintSim3'),
          ],
        };
      case 'game':
        return {
          label: t('artifactWidget.catGame'),
          badgeColor: 'bg-pink-950/80 text-pink-300 border-pink-500/40',
          icon: <Gamepad2 className="w-4 h-4 text-pink-400" />,
          accent: 'pink',
          refineHints: [
            t('artifactWidget.hintGame1'),
            t('artifactWidget.hintGame2'),
            t('artifactWidget.hintGame3'),
          ],
        };
      case 'map':
        return {
          label: t('artifactWidget.catMap'),
          badgeColor: 'bg-amber-950/80 text-amber-300 border-amber-500/40',
          icon: <MapPin className="w-4 h-4 text-amber-400" />,
          accent: 'amber',
          refineHints: [
            t('artifactWidget.hintMap1'),
            t('artifactWidget.hintMap2'),
            t('artifactWidget.hintMap3'),
          ],
        };
      case 'productivity':
        return {
          label: t('artifactWidget.catProductivity'),
          badgeColor: 'bg-blue-950/80 text-blue-300 border-blue-500/40',
          icon: <Clock className="w-4 h-4 text-blue-400" />,
          accent: 'blue',
          refineHints: [
            t('artifactWidget.hintProd1'),
            t('artifactWidget.hintProd2'),
            t('artifactWidget.hintProd3'),
          ],
        };
      default:
        return {
          label: t('artifactWidget.catDefault'),
          badgeColor: 'bg-indigo-950/80 text-indigo-300 border-indigo-500/40',
          icon: <Sparkles className="w-4 h-4 text-indigo-400" />,
          accent: 'indigo',
          refineHints: [
            t('artifactWidget.hintDef1'),
            t('artifactWidget.hintDef2'),
            t('artifactWidget.hintDef3'),
          ],
        };
    }
  };

  const catDetails = getCategoryDetails();

  const renderWidgetStage = (isModal: boolean) => (
    <div className={`flex flex-col ${isModal ? 'h-full' : 'space-y-3'}`}>
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#262935]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className={`p-2 rounded-xl border ${catDetails.badgeColor} shrink-0`}>
            {catDetails.icon}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${catDetails.badgeColor} uppercase tracking-wider`}>
                {catDetails.label}
              </span>
              <span className={`text-[10px] font-mono flex items-center gap-1 ${isWaitingForStreamCompletion ? 'text-cyan-300' : 'text-emerald-400'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${isWaitingForStreamCompletion ? 'bg-cyan-400 animate-pulse' : 'bg-emerald-400'}`} />
                <span>{isWaitingForStreamCompletion ? t('artifactWidget.statusStreaming') : t('artifactWidget.statusActive')}</span>
              </span>
            </div>
            <h3 className="text-sm font-bold text-white truncate mt-0.5" title={artifact.title}>
              {artifact.title}
            </h3>
          </div>
        </div>

        {/* Viewport, Reload, and Mode Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Device Preview Switcher (Desktop vs Mobile) */}
          <div className="hidden sm:flex items-center bg-[#090b10] p-0.5 rounded-xl border border-[#262935]">
            <button
              type="button"
              onClick={() => setDeviceView('desktop')}
              className={`p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                deviceView === 'desktop' ? 'bg-[#1c2130] text-white shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
              title={t('artifactWidget.desktopViewTitle')}
            >
              <Monitor className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setDeviceView('mobile')}
              className={`p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                deviceView === 'mobile' ? 'bg-[#1c2130] text-white shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
              title={t('artifactWidget.mobileViewTitle')}
            >
              <Smartphone className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Live Preview vs Code Switcher */}
          <div className="flex items-center bg-[#090b10] p-0.5 rounded-xl border border-[#262935]">
            <button
              type="button"
              onClick={() => setCanvasTab('preview')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                canvasTab === 'preview'
                  ? 'bg-gradient-to-r from-cyan-600 to-blue-600 text-white shadow-sm shadow-cyan-600/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>
                {artifact.widgetCategory === 'calculator'
                  ? t('artifactWidget.tabCalculator')
                  : artifact.widgetCategory === 'chart'
                  ? t('artifactWidget.tabChart')
                  : artifact.widgetCategory === 'simulation'
                  ? t('artifactWidget.tabSimulation')
                  : artifact.widgetCategory === 'game'
                  ? t('artifactWidget.tabGame')
                  : artifact.widgetCategory === 'map'
                  ? t('artifactWidget.tabMap')
                  : artifact.widgetCategory === 'productivity'
                  ? t('artifactWidget.tabTool')
                  : t('artifactWidget.tabLiveWidget')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setCanvasTab('code')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                canvasTab === 'code'
                  ? 'bg-gradient-to-r from-cyan-600 to-blue-600 text-white shadow-sm shadow-cyan-600/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Code className="w-3.5 h-3.5" />
              <span>{t('artifactWidget.tabCode')}</span>
            </button>
          </div>

          {/* Sandpack vs HTML5 Mode Switcher (when npm/React detected) */}
          {sandpackConfig.canRunInSandpack && (
            <div className="hidden md:flex items-center bg-[#090b10] p-0.5 rounded-xl border border-[#262935]">
              <button
                type="button"
                onClick={() => {
                  setRuntimeMode('html5');
                  setWidgetRuntimeError(null);
                }}
                className={`px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center gap-1 cursor-pointer ${
                  runtimeMode === 'html5' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
                title="Fast Standalone HTML5 Sandbox"
              >
                <Globe className="w-3 h-3" />
                <span>HTML5</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRuntimeMode('sandpack');
                  setWidgetRuntimeError(null);
                }}
                className={`px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center gap-1 cursor-pointer ${
                  runtimeMode === 'sandpack' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
                title={`Sandpack Live Runtime (${sandpackConfig.template})`}
              >
                <Package className="w-3 h-3" />
                <span>Sandpack</span>
              </button>
            </div>
          )}

          {/* One-Click AI Auto-Fix Button */}
          {(widgetRuntimeError || onRefinePrompt) && (
            <button
              type="button"
              disabled={isAutoFixing}
              onClick={() => {
                if (widgetRuntimeError) {
                  handleDirectAutoFixError(widgetRuntimeError);
                } else if (onRefinePrompt) {
                  onRefinePrompt(
                    t('artifactWidget.generalFixPrompt', { title: artifact.title })
                  );
                }
              }}
              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                widgetRuntimeError
                  ? 'bg-rose-950/90 hover:bg-rose-900 border-rose-500/60 text-rose-200 animate-pulse shadow-md shadow-rose-950/50'
                  : 'bg-amber-950/70 hover:bg-amber-900/80 border-amber-500/40 text-amber-200 hover:text-white'
              }`}
              title={widgetRuntimeError ? t('artifactWidget.fixErrorTitle', { error: widgetRuntimeError }) : t('artifactWidget.autoFixTitle')}
            >
              <Wrench className={`w-3.5 h-3.5 ${isAutoFixing ? 'animate-spin' : ''} ${widgetRuntimeError ? 'text-rose-400' : 'text-amber-400'}`} />
              <span>{isAutoFixing ? t('artifactWidget.fixing') : widgetRuntimeError ? t('artifactWidget.autoFixError') : t('artifactWidget.aiFix')}</span>
            </button>
          )}

          {/* 1-Click Rollback Previous Version Button */}
          {rollbackSnapshots.length > 0 && (
            <button
              type="button"
              onClick={handleRestorePreviousVersion}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              title={t('artifactWidget.restorePrevious')}
            >
              <Undo2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>{t('artifactWidget.restorePrevious')}</span>
            </button>
          )}

          {/* Quick Refresh Iframe Button */}
          <button
            type="button"
            onClick={() => {
              setWidgetRuntimeError(null);
              setCapturedErrors([]);
              setIframeKey((k) => k + 1);
            }}
            className="p-1.5 rounded-xl bg-[#131722] hover:bg-[#1c2234] border border-[#262935] text-slate-300 hover:text-white transition-colors cursor-pointer"
            title={t('artifactWidget.resetWidgetTitle')}
          >
            <RotateCcw className="w-3.5 h-3.5 text-cyan-400" />
          </button>

          {/* Fullscreen Toggle Button */}
          <button
            type="button"
            onClick={() => setIsFullscreen(!isFullscreen)}
            className="p-1.5 rounded-xl bg-[#131722] hover:bg-[#1c2234] border border-[#262935] text-slate-300 hover:text-white transition-colors cursor-pointer"
            title={isFullscreen ? t('artifactWidget.exitFullscreen') : t('artifactWidget.enterFullscreen')}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5 text-amber-400" /> : <Maximize2 className="w-3.5 h-3.5 text-amber-400" />}
          </button>
        </div>
      </div>

      {/* Auto-Fixed Rollback Notice Banner */}
      {autoFixNotice && !widgetRuntimeError && rollbackSnapshots.length > 0 && (
        <div className="p-2.5 rounded-xl bg-emerald-950/75 border border-emerald-500/40 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-200 animate-fadeIn">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate">{t('artifactWidget.autoFixedBanner')}</span>
          </div>
          <button
            type="button"
            onClick={handleRestorePreviousVersion}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Undo2 className="w-3 h-3 text-emerald-400" />
            <span>{t('artifactWidget.restorePrevious')}</span>
          </button>
        </div>
      )}

      {/* Prominent Runtime Error Auto-Fix Banner */}
      {widgetRuntimeError && (
        <div className="p-3 rounded-xl bg-gradient-to-r from-rose-950/90 via-red-950/80 to-slate-900 border border-rose-500/50 flex flex-wrap items-center justify-between gap-2.5 text-xs text-rose-200 shadow-lg shadow-rose-950/40 animate-fadeIn">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <div className="min-w-0">
              <span className="font-bold text-rose-300">{t('artifactWidget.runtimeErrorLabel')}</span>{' '}
              <span className="font-mono text-[11px] text-rose-200/90 break-all">{widgetRuntimeError}</span>
              {capturedErrors.length > 1 && (
                <span className="ml-2 text-[10px] font-mono text-rose-300/80">
                  ({capturedErrors.length} captured)
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {rollbackSnapshots.length > 0 && (
              <button
                type="button"
                onClick={handleRestorePreviousVersion}
                className="px-2.5 py-1 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Undo2 className="w-3 h-3 text-emerald-400" />
                <span>{t('artifactWidget.restorePrevious')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setWidgetRuntimeError(null);
                setCapturedErrors([]);
                setIframeKey((k) => k + 1);
              }}
              className="px-2.5 py-1 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              title={t('artifactWidget.reloadTitle')}
            >
              <RotateCcw className="w-3 h-3" />
              <span>{t('artifactWidget.retry')}</span>
            </button>
            <button
              type="button"
              disabled={isAutoFixing}
              onClick={() => handleDirectAutoFixError(widgetRuntimeError)}
              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1.5 shadow-md shadow-rose-600/40 transition-all cursor-pointer active:scale-95"
            >
              <Wrench className={`w-3 h-3 ${isAutoFixing ? 'animate-spin' : ''}`} />
              <span>{isAutoFixing ? t('artifactWidget.fixing') : t('artifactWidget.autoFixError')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Execution Arena */}
      <div className={`relative flex-1 min-h-0 ${isModal ? 'p-2' : ''}`}>
        {canvasTab === 'preview' ? (
          <div
            className={`mx-auto transition-all duration-300 ${
              deviceView === 'mobile'
                ? 'max-w-[390px] border-2 border-slate-700/60 rounded-3xl shadow-2xl p-2 bg-[#050608]'
                : 'w-full'
            }`}
          >
            <div
              className={`rounded-2xl overflow-hidden border border-[#262935] bg-[#0c0e14] shadow-inner relative min-h-[360px] ${
                isModal ? 'h-[78vh]' : 'h-[430px] sm:h-[490px]'
              }`}
            >
              {isWaitingForStreamCompletion ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-4 p-6 bg-gradient-to-b from-[#0c0e14] to-[#080a0f] text-slate-200 select-none">
                  <div className="relative flex items-center justify-center">
                    <div className="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center shadow-lg shadow-cyan-500/10">
                      <Sparkles className="w-6 h-6 text-cyan-400 animate-pulse" />
                    </div>
                    <div className="absolute -inset-1.5 rounded-3xl border border-cyan-400/20 animate-ping" />
                  </div>
                  <div className="text-center space-y-1.5">
                    <p className="text-sm font-bold text-white tracking-wide">
                      Building Interactive Visualization...
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono">
                      {t('artifactWidget.previewLoadsWhenReady')}
                    </p>
                  </div>
                  <div className="w-48 h-1.5 rounded-full bg-slate-800/80 overflow-hidden">
                    <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-cyan-500 via-blue-500 to-violet-500 animate-pulse" />
                  </div>
                </div>
              ) : isTruncatedWidgetHtml ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-4 p-6 bg-gradient-to-b from-[#0c0e14] to-[#080a0f] text-slate-200 text-center">
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center">
                    <AlertCircle className="w-6 h-6 text-amber-400" />
                  </div>
                  <div className="space-y-1.5 max-w-md">
                    <p className="text-sm font-bold text-amber-300">
                      {t('artifactWidget.incompleteHtmlTitle')}
                    </p>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {t('artifactWidget.incompleteHtmlDesc')}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {(onCompleteTruncatedArtifact || onRefinePrompt) && (
                      <button
                        type="button"
                        onClick={() => {
                          const title = (artifact.title || 'this app').trim() || 'this app';
                          const previousRawContent = effectiveRawContent || '';
                          const displayLabel = buildArtifactContinuationDisplayLabel(title, uiLanguage);
                          if (onCompleteTruncatedArtifact) {
                            const internalPrompt = buildArtifactContinuationInternalPrompt(
                              title,
                              previousRawContent
                            );
                            onCompleteTruncatedArtifact({
                              artifact,
                              title,
                              previousRawContent,
                              displayLabel,
                              internalPrompt,
                            });
                          } else if (onRefinePrompt) {
                            onRefinePrompt(displayLabel);
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{t('artifactWidget.completeCodeBtn')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCanvasTab('code')}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Code className="w-3.5 h-3.5" />
                      <span>{t('artifactWidget.viewIncompleteCode')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadCode}
                      className="px-3.5 py-2 rounded-xl bg-cyan-950/80 hover:bg-cyan-900/90 text-cyan-200 border border-cyan-500/40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t('artifactWidget.downloadPartialHtml')}</span>
                    </button>
                  </div>
                </div>
              ) : !isModal && !isLatestInHistory && !userExpandedPreview ? (
                <div className="w-full h-full min-h-[168px] flex flex-col items-center justify-center gap-3 p-5 bg-[#0c0e14] text-slate-200 text-center">
                  <div className="w-11 h-11 rounded-2xl bg-slate-800/80 border border-slate-700/80 flex items-center justify-center">
                    <Play className="w-5 h-5 text-cyan-400" />
                  </div>
                  <div className="space-y-1 max-w-sm">
                    <p className="text-xs sm:text-sm font-semibold text-white truncate">
                      {artifact.title}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Preview paused to keep scrolling smooth on mobile.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUserExpandedPreview(true)}
                    className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Open Live Preview</span>
                  </button>
                </div>
              ) : runtimeMode === 'sandpack' && sandpackConfig.canRunInSandpack ? (
                <SandpackRunner
                  config={sandpackConfig}
                  height={isModal ? '76vh' : 460}
                  onRuntimeError={setWidgetRuntimeError}
                  onAutoFixError={handleDirectAutoFixError}
                  isFixing={isAutoFixing}
                />
              ) : (
                <iframe
                  ref={isModal ? modalIframeRef : inlineIframeRef}
                  key={`${artifact.id}:${isStreaming ? 'stream' : 'done'}:${(preparedWidgetHtml || effectiveRawContent).length}:${iframeKey}`}
                  srcDoc={preparedWidgetHtml || effectiveRawContent}
                  title={artifact.title}
                  sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock"
                  className="w-full h-full border-0 bg-[#0c0e14]"
                  loading="eager"
                />
              )}
            </div>
          </div>
        ) : (
          <div
            className={`rounded-2xl border border-[#262935] bg-[#07090e] p-3.5 overflow-y-auto font-mono text-xs text-cyan-200/90 whitespace-pre leading-relaxed select-text ${
              isModal ? 'h-[75vh]' : 'max-h-96'
            }`}
          >
            {preparedWidgetHtml || effectiveRawContent}
          </div>
        )}
      </div>

      {/* Action Footer */}
      <div className="pt-2.5 border-t border-[#262935] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleCopyText(preparedWidgetHtml || artifact.rawContent)}
            className="px-3 py-1.5 rounded-xl bg-[#141824] hover:bg-[#1d2334] text-slate-300 hover:text-white border border-[#262935] text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
            <span>{copied ? t('artifactWidget.codeCopied') : t('artifactWidget.copySingleFile')}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadCode}
            className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-cyan-600/30 transition-all cursor-pointer active:scale-95"
            title={t('artifactWidget.downloadHtmlTitle')}
          >
            <Download className="w-3.5 h-3.5" />
            <span>⬇️ Download HTML App</span>
          </button>

          {onOpenInDevLab && (
            <button
              type="button"
              onClick={() => onOpenInDevLab(artifact)}
              className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-violet-600/30 transition-all cursor-pointer active:scale-95"
              title={t('artifactWidget.openDevLabTitle')}
            >
              <Rocket className="w-3.5 h-3.5" />
              <span>{t('artifactWidget.devLabsApk')}</span>
            </button>
          )}
        </div>

        {/* Dynamic Context Refinement Chips */}
        {onRefinePrompt && catDetails.refineHints && catDetails.refineHints.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1">
            <span className="text-[10px] text-slate-500 hidden md:inline">{t('artifactWidget.refineLabel')}</span>
            {catDetails.refineHints.map((hint, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() =>
                  onRefinePrompt(
                    t('artifactWidget.applyRefinePrompt', { title: artifact.title, hint })
                  )
                }
                className="px-2.5 py-1 rounded-lg bg-[#141824] hover:bg-[#1f2638] text-[10px] font-medium text-slate-300 hover:text-white border border-[#252b3d] transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1"
              >
                <Sparkles className="w-3 h-3 text-cyan-400 shrink-0" />
                <span>{hint}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="my-3.5 rounded-2xl bg-gradient-to-b from-[#111318] to-[#0d0f14] border border-[#262935] shadow-2xl p-4 overflow-hidden relative z-20 min-h-0 text-slate-200">
      {/* Inline Embedded Widget */}
      {renderWidgetStage(false)}

      {/* True Fullscreen Modal Stage */}
      {isFullscreen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[9999] bg-black/95 backdrop-blur-2xl flex flex-col p-3 sm:p-6 animate-fadeIn font-sans safe-top safe-bottom">
            <div className="w-full max-w-6xl mx-auto flex-1 flex flex-col bg-[#0e1017] border border-[#2b3042] rounded-3xl p-4 sm:p-6 shadow-2xl overflow-hidden my-auto">
              <div className="flex justify-end pb-2">
                <button
                  type="button"
                  onClick={() => setIsFullscreen(false)}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                  <span>{t('artifactWidget.closeEsc')}</span>
                </button>
              </div>
              {renderWidgetStage(true)}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
