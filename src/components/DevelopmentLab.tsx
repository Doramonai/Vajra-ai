/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * OmniAgent Development Lab — AI Studio / Replit-style IDE Workspace
 */

import React, { Suspense, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { lazyWithRetry } from '../lib/lazyWithRetry';
import { Group, Panel, Separator } from 'react-resizable-panels';
import {
  ArrowLeft,
  Rocket,
  Smartphone,
  Monitor,
  Globe,
  Layers,
  Presentation,
  BarChart3,
  RefreshCw,
  Maximize2,
  Minimize2,
  Download,
  FileArchive,
  MessageSquarePlus,
  Copy,
  Check,
  Sparkles,
  FileCode2,
  Cpu,
  AlertCircle,
  Play,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Plus,
  Terminal,
  Bug,
  Wrench,
  X,
  Code2,
  Gamepad2,
  Send,
  Tablet,
  FolderTree,
  FolderOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Package,
  GitCompare,
  Undo2,
  Eye,
} from 'lucide-react';
import { AVAILABLE_MODELS } from '../lib/models';
import {
  DevLabBuildTarget,
  DevLabDraftPayload,
  DevLabFile,
  DevLabProject,
  InChatSlide,
  LibraryItem,
  ThemeAccent,
} from '../types';
import { triggerBlobDownload } from '../utils/fileDownload';
import { buildReactStandaloneHtml, prepareRunnableHtmlDocument } from '../utils/widgetRuntime';
import { buildSandpackConfigFromFiles, ExecutionRuntimeMode } from '../utils/sandpackAdapter';
import type { SandpackConsoleEntry } from './SandpackRunner';
import { IdeCodeEditor, IdeDiffEditor } from './IdeMonacoEditor';

const SandpackRunner = lazyWithRetry(
  () => import('./SandpackRunner').then((m) => ({ default: m.SandpackRunner })),
  'SandpackRunner'
);
import { validateDevLabProject } from '../utils/projectValidator';
import { loadLibraryItems, saveLibraryItem, TATTVA_LIBRARY_UPDATED_EVENT } from '../lib/libraryStore';
import { getFirebaseAuthHeaders } from '../lib/firebase';
import {
  appendCapturedPreviewError,
  formatRuntimeErrorForRepair,
  isAllowedPreviewSource,
  parsePreviewPostMessage,
  pushRollbackSnapshot,
  type CapturedPreviewError,
} from '../lib/previewTelemetry';
import { apiUrl } from '../lib/apiBase';
import { useI18n } from '../i18n';

interface DevelopmentLabProps {
  appName: string;
  themeAccent: ThemeAccent;
  primaryModel: string;
  customGeminiKey?: string;
  customGroqKey?: string;
  initialDraft?: DevLabDraftPayload | null;
  onModelChange: (model: string) => void;
  onBack: () => void;
  onSendToChat: (project: DevLabProject) => void;
}

export interface DevLabConsoleLog {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error';
  text: string;
  time: string;
}

interface PendingAutoFix {
  previousProject: DevLabProject;
  proposedProject: DevLabProject;
  prompt: string;
  target: DevLabBuildTarget;
  changedPaths: string[];
}

type MobilePaneTab = 'files' | 'code' | 'preview' | 'console';

const TARGET_OPTIONS: Array<{
  id: DevLabBuildTarget;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
}> = [
  { id: 'mobile_apk', label: 'Android APK Bundle', shortLabel: 'APK', icon: <Smartphone className="w-3.5 h-3.5 text-emerald-400" /> },
  { id: 'web_app', label: 'Interactive Web App', shortLabel: 'Web', icon: <Globe className="w-3.5 h-3.5 text-cyan-400" /> },
  { id: 'fullstack', label: 'Full-Stack App + API', shortLabel: 'Stack', icon: <Layers className="w-3.5 h-3.5 text-violet-400" /> },
  { id: 'game_3d', label: '4K 3D Scene / Game Engine', shortLabel: '3D/Game', icon: <Gamepad2 className="w-3.5 h-3.5 text-rose-400" /> },
  { id: 'slides', label: 'Presentation Slides', shortLabel: 'Slides', icon: <Presentation className="w-3.5 h-3.5 text-amber-400" /> },
  { id: 'widget', label: 'Widget & Live Graph', shortLabel: 'Widget', icon: <BarChart3 className="w-3.5 h-3.5 text-pink-400" /> },
];

/**
 * Top Supported Coding Models for Development Labs (Replit + Google AI Studio grade)
 */
export const SUPPORTED_CODING_MODELS: Array<{
  id: string;
  badge: string;
  label: string;
  provider: 'NVIDIA' | 'Groq' | 'Google' | 'Hybrid';
  desc: string;
}> = [
  {
    id: 'poolside/laguna-xs-2.1',
    badge: 'Frontier Code',
    label: 'Laguna XS 2.1 (NVIDIA)',
    provider: 'NVIDIA',
    desc: 'Poolside Frontier Coding & Software Architecture Model (128k context)',
  },
  {
    id: 'openai/gpt-oss-120b',
    badge: '120B Full-Stack',
    label: 'GPT-OSS 120B (Groq)',
    provider: 'Groq',
    desc: 'Heavyweight 120B Reasoning, Architecture & Full-Stack Engine',
  },
  {
    id: 'gemini-helium',
    badge: '1M • Smart',
    label: 'Gemini Helium (Fast & Smart)',
    provider: 'Google',
    desc: '1M Context Window — Balanced High-Thinking Coding & Fast Reasoning (Google Primary)',
  },
  {
    id: 'gemini-4-hydrogen',
    badge: 'Deep Thinking',
    label: 'Gemini 4 Hydrogen (Google)',
    provider: 'Google',
    desc: 'Frontier Deep-Thinking Reasoning & Complex Code Architect',
  },
  {
    id: 'openai/gpt-oss-20b',
    badge: 'Fast IDE',
    label: 'GPT-OSS 20B (Groq)',
    provider: 'Groq',
    desc: 'High-Speed Code Generation, Quick Fixes & Fast Chat',
  },
  {
    id: 'moonshotai/kimi-k3.1-pro',
    badge: '1M Context',
    label: 'Kimi K3.1 Pro (NVIDIA)',
    provider: 'NVIDIA',
    desc: '1 Million Context Window for Large Codebases & Multi-File Architecture',
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b',
    badge: '550B Frontier',
    label: 'Nemotron 3 Ultra 550B (NVIDIA)',
    provider: 'NVIDIA',
    desc: 'NVIDIA Frontier Super-Model for Complex Code Planning & Systems',
  },
  {
    id: 'qwen/qwen3.8-27b',
    badge: 'Math & Code',
    label: 'Qwen 3.8 27B (Groq)',
    provider: 'Groq',
    desc: 'High-accuracy multilingual, math and code generation',
  },
  {
    id: 'gemini-3.1-flash-lite',
    badge: 'Fast Multimodal',
    label: 'Gemini 3.1 Flash Lite (Google)',
    provider: 'Google',
    desc: 'Ultra-fast multimodal and code synthesis engine',
  },
  {
    id: 'auto',
    badge: 'Smart Cascade',
    label: 'Auto Hybrid Cascade',
    provider: 'Hybrid',
    desc: 'Groq 120B/20B → NVIDIA Laguna/Nemotron → Gemini Cascade',
  },
];

const QUICK_STARTERS: Array<{ label: string; target: DevLabBuildTarget; prompt: string }> = [
  {
    label: 'Expense Tracker APK',
    target: 'mobile_apk',
    prompt: 'Build a sleek dark-slate Android mobile Expense & Budget Tracker app with category totals, quick add expense, monthly bar chart using Chart.js, and localStorage persistence.',
  },
  {
    label: '3D Solar Orbit Simulation',
    target: 'widget',
    prompt: 'Create an interactive Three.js 3D solar system orbital simulation with glowing sun, planets revolving in 3D, smooth touch orbit drag, pinch zoom, speed slider, and telemetry.',
  },
  {
    label: 'Currency Compare + Graph',
    target: 'widget',
    prompt: 'Create an interactive USD vs INR vs EUR currency comparison calculator with a dynamic Chart.js bar graph showing 5-year benchmark rate trends.',
  },
  {
    label: 'Startup Pitch Slides',
    target: 'slides',
    prompt: 'Create a 6-slide modern startup pitch presentation for an AI Agritech & Rural Commerce platform in India with problem, solution, market size, traction, revenue model, and ask.',
  },
  {
    label: '4K 3D Mech / Orbital Stage',
    target: 'game_3d',
    prompt: 'Build a 4K Three.js (three@0.188.0) ES Module PBR 3D Sci-Fi Orbital Mech & Reactor Hangar using one importmap, .js addon extensions, WebGLRenderer with ACESFilmicToneMapping and PCFSoftShadowMap, HemisphereLight + key DirectionalLight, Box3 camera framing, ResizeObserver + setAnimationLoop, UnrealBloomPass, composite 10-part articulated 3D model, and OrbitControls.',
  },
  {
    label: 'Full-Stack Notes Workspace',
    target: 'fullstack',
    prompt: 'Build a clean Full-Stack Notes & Task Manager architecture with Express REST API endpoints (server.ts) plus a complete live interactive HTML preview UI.',
  },
  {
    label: 'Neon Space Shooter Game',
    target: 'web_app',
    prompt: 'Build a polished 60fps HTML5 Canvas 2D Neon Space Shooter arcade game with start screen, keyboard + mobile touch controls, waves of enemies, boss fight, power-ups, screen shake, particle explosions, Web Audio API SFX, pause/restart, combo multiplier, and localStorage high score.',
  },
];

function wrapHtmlDocumentSafe(html: string): string {
  return prepareRunnableHtmlDocument(html, {
    enableConsoleBridge: true,
    includeBlankWatchdog: true,
  });
}

function slidesToPreviewHtml(title: string, slides: InChatSlide[]): string {
  const safeSlides = JSON.stringify(slides || []);
  return `<!DOCTYPE html>
<html lang="hi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title.replace(/</g, '&lt;')}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background:#08090C;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px}
  .deck{width:100%;max-width:860px;background:#111318;border:1px solid #262935;border-radius:18px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.55)}
  .top{display:flex;justify-content:space-between;align-items:center;padding:12px 18px;background:#0d1017;border-bottom:1px solid #262935;font-size:12px;color:#94a3b8}
  .stage{min-height:360px;padding:28px 26px;background:radial-gradient(circle at top right,rgba(139,92,246,.16),transparent 55%)}
  .badge{display:inline-block;padding:4px 10px;border-radius:8px;background:rgba(139,92,246,.16);color:#c4b5fd;font-size:11px;font-weight:700;margin-bottom:12px}
  h1{margin:0 0 18px;font-size:24px;line-height:1.25;color:#fff}
  ul{margin:0;padding-left:20px;display:grid;gap:10px}
  li{font-size:15px;line-height:1.55;color:#cbd5e1}
  .nav{display:flex;justify-content:space-between;align-items:center;padding:12px 18px;border-top:1px solid #262935;background:#0d1017}
  button{background:#1e293b;color:#f8fafc;border:1px solid #334155;padding:8px 14px;border-radius:10px;font-weight:600;cursor:pointer}
  button:hover:not(:disabled){background:#4f46e5;border-color:#6366f1}
  button:disabled{opacity:.4;cursor:not-allowed}
</style>
</head>
<body>
<div class="deck">
  <div class="top"><span>${title.replace(/</g, '&lt;')}</span><span id="counter">1 / 1</span></div>
  <div class="stage">
    <div class="badge" id="snum">SLIDE 1</div>
    <h1 id="stitle"></h1>
    <ul id="sbullets"></ul>
  </div>
  <div class="nav">
    <button id="prev">← Previous</button>
    <button id="next">Next →</button>
  </div>
</div>
<script>
  const slides=${safeSlides};
  let idx=0;
  function render(){
    if(!slides.length)return;
    const s=slides[idx];
    document.getElementById('counter').textContent=(idx+1)+' / '+slides.length;
    document.getElementById('snum').textContent='SLIDE '+(idx+1);
    document.getElementById('stitle').textContent=s.title||'Slide '+(idx+1);
    const ul=document.getElementById('sbullets');
    ul.innerHTML='';
    (s.bullets||[]).forEach(b=>{const li=document.createElement('li');li.textContent=b;ul.appendChild(li);});
    document.getElementById('prev').disabled=idx===0;
    document.getElementById('next').disabled=idx===slides.length-1;
  }
  document.getElementById('prev').onclick=()=>{if(idx>0){idx--;render();}};
  document.getElementById('next').onclick=()=>{if(idx<slides.length-1){idx++;render();}};
  render();
</script>
</body>
</html>`;
}

function findChangedFilePaths(prev: DevLabProject, next: DevLabProject): string[] {
  const prevMap = new Map<string, string>();
  for (const f of prev.files || []) prevMap.set(f.path, f.content);
  const changed: string[] = [];
  for (const f of next.files || []) {
    if (!prevMap.has(f.path) || prevMap.get(f.path) !== f.content) {
      changed.push(f.path);
    }
  }
  return changed;
}

export const DevelopmentLab: React.FC<DevelopmentLabProps> = ({
  appName,
  primaryModel,
  customGeminiKey,
  customGroqKey,
  initialDraft,
  onModelChange,
  onBack,
  onSendToChat,
}) => {
  const { t } = useI18n();
  const [buildTarget, setBuildTarget] = useState<DevLabBuildTarget>(initialDraft?.target || 'mobile_apk');
  const [promptInput, setPromptInput] = useState<string>(initialDraft?.prompt || '');
  const [isBuilding, setIsBuilding] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [buildStatusLabel, setBuildStatusLabel] = useState<string>('');
  const [buildEngine, setBuildEngine] = useState<'local' | null>(null);
  const [buildElapsedSec, setBuildElapsedSec] = useState<number>(0);
  const [agentSteps, setAgentSteps] = useState<Array<{ type: string; label: string }>>([]);
  const [previewMode, setPreviewMode] = useState<'mobile' | 'tablet' | 'desktop'>(
    initialDraft?.target === 'slides' ||
      initialDraft?.target === 'web_app' ||
      initialDraft?.target === 'fullstack' ||
      initialDraft?.target === 'game_3d'
      ? 'desktop'
      : 'mobile'
  );
  const [previewKey, setPreviewKey] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [stageView, setStageView] = useState<'preview' | 'slides'>('preview');

  // IDE Layout & Mobile Tabs
  const [mobileTab, setMobileTab] = useState<MobilePaneTab>(initialDraft ? 'preview' : 'files');
  const [showExplorerPane, setShowExplorerPane] = useState(true);
  const [showConsoleDrawer, setShowConsoleDrawer] = useState(false);
  const [consoleLogs, setConsoleLogs] = useState<DevLabConsoleLog[]>([]);
  const [terminalCmd, setTerminalCmd] = useState('');

  // File Creation & Saved Apps
  const [isCreatingFile, setIsCreatingFile] = useState(false);
  const [newFileNameInput, setNewFileNameInput] = useState('');
  const [savedApps, setSavedApps] = useState<LibraryItem[]>([]);
  const [showSavedApps, setShowSavedApps] = useState(false);

  // Refine & AI Auto-Fix Diff State
  const [isRefining, setIsRefining] = useState(false);
  const [refinePromptInput, setRefinePromptInput] = useState('');
  const [pendingAutoFix, setPendingAutoFix] = useState<PendingAutoFix | null>(null);
  const [projectRollbackHistory, setProjectRollbackHistory] = useState<DevLabProject[]>([]);
  const [showDiffSideBySide, setShowDiffSideBySide] = useState(true);

  const initialProject: DevLabProject | null = useMemo(() => {
    if (!initialDraft) return null;
    if (initialDraft.slides && initialDraft.slides.length > 0) {
      const html = slidesToPreviewHtml(initialDraft.title, initialDraft.slides);
      return {
        projectTitle: initialDraft.title,
        summary: `${initialDraft.slides.length}-slide interactive presentation imported into ${appName} Development Labs.`,
        target: 'slides',
        files: [
          { path: 'slides.json', language: 'json', content: JSON.stringify(initialDraft.slides, null, 2) },
          { path: 'index.html', language: 'html', content: html },
        ],
        previewHtml: html,
        slides: initialDraft.slides,
      };
    }
    const htmlContent = initialDraft.rawContent || '';
    const isHtml = initialDraft.language === 'html' || /<!doctype|<html|<script|<div|<canvas/i.test(htmlContent);
    const isReactComp =
      !isHtml &&
      (initialDraft.language === 'tsx' ||
        initialDraft.language === 'jsx' ||
        initialDraft.language === 'react' ||
        /(?:export\s+default\s+function|import\s+React\b|return\s*\(\s*<[A-Za-z])/i.test(htmlContent));
    const defaultPath = isHtml
      ? 'index.html'
      : initialDraft.language === 'tsx' || initialDraft.language === 'typescript' || isReactComp
      ? 'src/App.tsx'
      : `src/main.${initialDraft.language || 'txt'}`;
    const targetFiles =
      initialDraft.files && initialDraft.files.length > 0
        ? initialDraft.files
        : [{ path: defaultPath, language: initialDraft.language || 'html', content: htmlContent }];
    return {
      projectTitle: initialDraft.title || 'Development Labs Project',
      summary: `Imported "${initialDraft.title}" into ${appName} Development Labs for live multi-file editing, APK packaging & deployment.`,
      target: initialDraft.target || 'web_app',
      files: targetFiles,
      previewHtml: initialDraft.previewHtml
        ? initialDraft.previewHtml
        : isHtml
        ? htmlContent
        : isReactComp
        ? buildReactStandaloneHtml(htmlContent, initialDraft.title || 'React App')
        : `<!DOCTYPE html><html><body style="background:#0c0e14;color:#e2e8f0;font-family:monospace;padding:18px;white-space:pre-wrap;">${htmlContent.replace(/</g, '&lt;')}</body></html>`,
    };
  }, [initialDraft, appName]);

  const [project, setProject] = useState<DevLabProject | null>(initialProject);
  const [activeFilePath, setActiveFilePath] = useState<string>(initialProject?.files[0]?.path || '');
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [capturedErrors, setCapturedErrors] = useState<CapturedPreviewError[]>([]);
  const [showSandpackConsole, setShowSandpackConsole] = useState(false);

  const sandpackConfig = useMemo(() => {
    if (!project) {
      return buildSandpackConfigFromFiles([], { target: buildTarget });
    }
    return buildSandpackConfigFromFiles(project.files || [], { target: project.target || buildTarget });
  }, [project, buildTarget]);

  const [executionMode, setExecutionMode] = useState<ExecutionRuntimeMode>(sandpackConfig.recommendedMode);

  const previewIframeRef = useRef<HTMLIFrameElement>(null);
  const buildAbortRef = useRef<AbortController | null>(null);
  const buildCanceledRef = useRef<boolean>(false);
  const capturedErrorsRef = useRef<CapturedPreviewError[]>([]);
  capturedErrorsRef.current = capturedErrors;

  useEffect(() => {
    if (!isBuilding) {
      setBuildElapsedSec(0);
      return;
    }
    const started = Date.now();
    setBuildElapsedSec(0);
    const id = window.setInterval(() => {
      setBuildElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [isBuilding]);

  useEffect(() => {
    const syncSavedApps = async () => {
      const items = await loadLibraryItems();
      setSavedApps(items.filter((it) => it.type === 'code_app'));
    };
    syncSavedApps();
    window.addEventListener(TATTVA_LIBRARY_UPDATED_EVENT, syncSavedApps);
    return () => {
      window.removeEventListener(TATTVA_LIBRARY_UPDATED_EVENT, syncSavedApps);
      buildAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      if (!isAllowedPreviewSource(e.source, [previewIframeRef.current?.contentWindow])) {
        return;
      }
      const parsed = parsePreviewPostMessage(e.data);
      if (!parsed) return;

      if (parsed.kind === 'console') {
        const newLog: DevLabConsoleLog = {
          id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          level: parsed.level,
          text: parsed.text,
          time: parsed.time,
        };
        setConsoleLogs((prev) => [...prev.slice(-120), newLog]);
        if (parsed.level === 'error' && parsed.text.trim()) {
          setCapturedErrors((prev) =>
            appendCapturedPreviewError(
              prev,
              { type: 'console.error', message: parsed.text, timestamp: Date.now() },
              10
            )
          );
          setRuntimeError(parsed.text);
        }
      } else if (parsed.kind === 'error') {
        setCapturedErrors((prev) => appendCapturedPreviewError(prev, parsed.payload, 10));
        setRuntimeError(parsed.displayText);
        setConsoleLogs((prev) => [
          ...prev.slice(-120),
          {
            id: `err-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            level: 'error',
            text: parsed.displayText,
            time: new Date().toLocaleTimeString(),
          },
        ]);
      } else if (parsed.kind === 'ready') {
        if (
          parsed.payload.hasCanvas &&
          parsed.payload.zeroSizeCanvases > 0 &&
          parsed.payload.zeroSizeCanvases === parsed.payload.canvasCount
        ) {
          const msg = 'Canvas initialized with zero bounding dimensions (0x0).';
          setCapturedErrors((prev) =>
            appendCapturedPreviewError(
              prev,
              {
                type: 'zero_size_canvas',
                message: msg,
                timestamp: parsed.payload.timestamp,
              },
              10
            )
          );
          setRuntimeError((prev) => prev || msg);
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  useEffect(() => {
    if (initialProject) {
      setProject(initialProject);
      setActiveFilePath(initialProject.files[0]?.path || '');
      setBuildTarget(initialProject.target);
      setRuntimeError(null);
      setCapturedErrors([]);
      setPendingAutoFix(null);
      setProjectRollbackHistory([]);
      const nextCfg = buildSandpackConfigFromFiles(initialProject.files || [], {
        target: initialProject.target,
      });
      setExecutionMode(nextCfg.recommendedMode);
      setStageView(initialProject.slides && initialProject.slides.length > 0 ? 'slides' : 'preview');
    }
  }, [initialProject]);

  const activeFile: DevLabFile | undefined = useMemo(() => {
    const sourceFiles = pendingAutoFix ? pendingAutoFix.proposedProject.files : project?.files;
    if (!sourceFiles || sourceFiles.length === 0) return undefined;
    return sourceFiles.find((f) => f.path === activeFilePath) || sourceFiles[0];
  }, [project, pendingAutoFix, activeFilePath]);

  const activeDiffOriginal = useMemo(() => {
    if (!pendingAutoFix || !activeFile) return '';
    return pendingAutoFix.previousProject.files.find((f) => f.path === activeFile.path)?.content || '';
  }, [pendingAutoFix, activeFile]);

  const projectValidation = useMemo(() => {
    if (!project) return null;
    return validateDevLabProject(project.files || [], project.previewHtml);
  }, [project]);

  const livePreviewHtml = useMemo(() => {
    if (!project) return '';
    const htmlFile = project.files.find((f) => f.path.endsWith('.html'));
    const previewCandidate = (project.previewHtml || '').trim();
    const htmlCandidate = (htmlFile?.content || '').trim();
    const previewIsSelfContained =
      previewCandidate.length > 180 &&
      /<script\b/i.test(previewCandidate) &&
      !/<script[^>]*src=["'][^"']*\/src\/main\.tsx?["']/i.test(previewCandidate);
    const usePreviewHtml =
      Boolean(previewCandidate) &&
      (previewIsSelfContained || !htmlCandidate || previewCandidate.length > htmlCandidate.length * 1.15);
    let raw = usePreviewHtml ? previewCandidate : htmlCandidate || previewCandidate;

    const reactAppFile = project.files.find(
      (f) =>
        /(?:^|\/)(?:App|main|index)\.(?:tsx|jsx)$/i.test(f.path) ||
        ((f.path.endsWith('.tsx') || f.path.endsWith('.jsx')) && /return\s*\(\s*<[A-Za-z]/.test(f.content))
    );
    const looksLikeEmptyViteShell =
      (!raw || /<div[^>]*id=["']root["'][^>]*>\s*<\/div>/i.test(raw)) &&
      /<script[^>]*src=["'][^"']*\/src\/main\.tsx?["']/i.test(raw);
    if ((looksLikeEmptyViteShell || (!htmlFile && !project.previewHtml)) && reactAppFile) {
      raw = buildReactStandaloneHtml(reactAppFile.content, project.projectTitle || 'React App');
    }

    const cssFiles = project.files.filter((f) => f.path.endsWith('.css') && f.content.trim());
    const jsFiles = project.files.filter((f) => {
      const p = f.path.toLowerCase();
      if (!p.endsWith('.js') || p.endsWith('vite.config.js') || p.endsWith('server.js')) return false;
      if (/\b(?:require\s*\(\s*['"]express['"]|from\s+['"](?:express|node:|fs|path|http)['"]|app\.listen\s*\()/i.test(f.content)) {
        return false;
      }
      return Boolean(f.content.trim());
    });

    let strippedCssRef = false;
    if (cssFiles.length > 0) {
      const cssNames = new Set(cssFiles.map((f) => f.path.split('/').pop()?.toLowerCase()));
      raw = raw.replace(/<link[^>]*href=["'](?!https?:\/\/|\/\/)([^"']+)["'][^>]*>/gi, (tag, href) => {
        const base = String(href).split('?')[0].split('/').pop()?.toLowerCase();
        if (base && cssNames.has(base)) {
          strippedCssRef = true;
          return '';
        }
        return tag;
      });
    }
    let strippedJsRef = false;
    if (jsFiles.length > 0) {
      const jsNames = new Set(jsFiles.map((f) => f.path.split('/').pop()?.toLowerCase()));
      raw = raw.replace(/<script[^>]*src=["'](?!https?:\/\/|\/\/)([^"']+)["'][^>]*>\s*<\/script>/gi, (tag, src) => {
        const base = String(src).split('?')[0].split('/').pop()?.toLowerCase();
        if (base && jsNames.has(base)) {
          strippedJsRef = true;
          return '';
        }
        return tag;
      });
    }

    const shouldInlineCss = cssFiles.length > 0 && (strippedCssRef || (!usePreviewHtml && !/<style\b/i.test(raw)));
    if (shouldInlineCss) {
      const combinedCss = cssFiles.map((c) => `/* ${c.path} */\n${c.content}`).join('\n\n');
      const cssTag = `<style id="__devlab_bundled_css">\n${combinedCss}\n</style>`;
      if (raw.includes('</head>')) {
        raw = raw.replace('</head>', `${cssTag}\n</head>`);
      } else {
        raw = `${cssTag}\n${raw}`;
      }
    }

    const shouldInlineJs =
      jsFiles.length > 0 && (strippedJsRef || (!usePreviewHtml && !/<script\b(?![^>]*\bsrc=)/i.test(raw)));
    if (shouldInlineJs) {
      const combinedJs = jsFiles.map((j) => `// ${j.path}\n${j.content}`).join('\n\n');
      const hasModuleSyntax = /\bimport\s+[\w{*\s,]+\s+from\s+['"]/.test(combinedJs);
      const jsTag = `<script id="__devlab_bundled_js"${hasModuleSyntax ? ' type="module"' : ''}>\n${combinedJs}\n</script>`;
      if (raw.includes('</body>')) {
        raw = raw.replace('</body>', `${jsTag}\n</body>`);
      } else {
        raw = `${raw}\n${jsTag}`;
      }
    }

    return wrapHtmlDocumentSafe(raw);
  }, [project]);

  const formatElapsed = (sec: number): string => {
    const s = Math.max(0, Math.floor(sec));
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return `${mins}:${String(rem).padStart(2, '0')}`;
  };

  const appendConsoleLog = useCallback((level: DevLabConsoleLog['level'], text: string) => {
    setConsoleLogs((prev) => [
      ...prev.slice(-120),
      {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        level,
        text,
        time: new Date().toLocaleTimeString(),
      },
    ]);
  }, []);

  const collectDevLabHeaders = async (): Promise<Record<string, string>> => {
    const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({}));
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...fbHeaders,
    };
    const cleanHdr = (v: unknown) => {
      if (typeof v !== 'string') return '';
      const trimmed = v.trim();
      if (!trimmed || trimmed.includes('•') || /\*{3,}/.test(trimmed) || trimmed.startsWith('[REDACTED')) return '';
      return trimmed;
    };
    if (cleanHdr(customGeminiKey)) headers['x-gemini-api-key'] = cleanHdr(customGeminiKey);
    if (cleanHdr(customGroqKey)) headers['x-groq-api-key'] = cleanHdr(customGroqKey);
    try {
      const raw = localStorage.getItem('tatva_ai_settings');
      if (raw) {
        const s = JSON.parse(raw) as Record<string, unknown>;
        if (!headers['x-gemini-api-key'] && cleanHdr(s.geminiApiKey)) headers['x-gemini-api-key'] = cleanHdr(s.geminiApiKey);
        if (!headers['x-groq-api-key'] && cleanHdr(s.groqApiKey)) headers['x-groq-api-key'] = cleanHdr(s.groqApiKey);
        if (cleanHdr(s.nvidiaApiKey)) headers['x-nvidia-api-key'] = cleanHdr(s.nvidiaApiKey);
        if (cleanHdr(s.openrouterApiKey)) headers['x-openrouter-api-key'] = cleanHdr(s.openrouterApiKey);
        if (cleanHdr(s.sarvamApiKey)) headers['x-sarvam-api-key'] = cleanHdr(s.sarvamApiKey);
        if (cleanHdr(s.cloudflareAccountId)) headers['x-cloudflare-account-id'] = cleanHdr(s.cloudflareAccountId);
        if (cleanHdr(s.cloudflareApiToken)) headers['x-cloudflare-api-token'] = cleanHdr(s.cloudflareApiToken);
      }
    } catch {
      // ignore localStorage read errors
    }
    return headers;
  };

  const applyBuiltProject = (
    built: DevLabProject,
    finalPrompt: string,
    targetToUse: DevLabBuildTarget,
    options?: { skipRollbackPush?: boolean }
  ) => {
    if (!options?.skipRollbackPush && project) {
      setProjectRollbackHistory((prev) =>
        pushRollbackSnapshot(
          prev,
          project,
          5,
          (a, b) => a === b || (a.previewHtml === b.previewHtml && a.files.length === b.files.length)
        )
      );
    }
    setProject(built);
    setPendingAutoFix(null);
    setActiveFilePath(built.files?.[0]?.path || 'index.html');
    setActiveSlideIdx(0);
    setConsoleLogs([]);
    setRuntimeError(null);
    setCapturedErrors([]);
    const nextCfg = buildSandpackConfigFromFiles(built.files || [], { target: built.target || targetToUse });
    setExecutionMode(nextCfg.recommendedMode);
    setPreviewKey((k) => k + 1);
    setStageView(built.slides && built.slides.length > 0 && targetToUse === 'slides' ? 'slides' : 'preview');
    if (targetToUse === 'mobile_apk') setPreviewMode('mobile');
    else if (
      targetToUse === 'slides' ||
      targetToUse === 'fullstack' ||
      targetToUse === 'web_app' ||
      targetToUse === 'game_3d'
    ) {
      setPreviewMode('desktop');
    }
    setIsRefining(false);
    setRefinePromptInput('');

    saveLibraryItem({
      type: 'code_app',
      title: built.projectTitle || 'Dev Lab Project',
      prompt: finalPrompt,
      inputSummary: `Target: ${targetToUse}`,
      outputText: built.summary,
      previewHtml: built.previewHtml,
      rawCode: built.files?.[0]?.content || built.previewHtml,
      language: built.files?.[0]?.language || 'html',
      target: built.target || targetToUse,
      files: built.files,
      slides: built.slides,
      modelName: built.modelUsed,
      provider: built.providerUsed,
    }).catch(() => {});
  };

  const handleRestorePreviousProject = () => {
    if (projectRollbackHistory.length === 0) return;
    const prevSnapshot = projectRollbackHistory[projectRollbackHistory.length - 1];
    setProjectRollbackHistory((prev) => prev.slice(0, -1));
    applyBuiltProject(prevSnapshot, promptInput || prevSnapshot.summary || '', prevSnapshot.target, {
      skipRollbackPush: true,
    });
    appendConsoleLog('info', 'Restored previous working project snapshot.');
  };

  const handleAcceptAutoFix = () => {
    if (!pendingAutoFix) return;
    applyBuiltProject(pendingAutoFix.proposedProject, pendingAutoFix.prompt, pendingAutoFix.target);
    appendConsoleLog('info', 'Accepted AI Auto-Fix diff and reloaded live preview.');
  };

  const handleRevertAutoFix = () => {
    if (!pendingAutoFix) return;
    const prevFirst = pendingAutoFix.previousProject.files[0]?.path || '';
    if (prevFirst && !pendingAutoFix.previousProject.files.some((f) => f.path === activeFilePath)) {
      setActiveFilePath(prevFirst);
    }
    setPendingAutoFix(null);
    appendConsoleLog('info', 'Reverted proposed AI Auto-Fix. Original code preserved.');
  };

  const handleCancelBuild = () => {
    buildCanceledRef.current = true;
    buildAbortRef.current?.abort();
  };

  const handleBuildProject = async (
    overridePrompt?: string,
    overrideTarget?: DevLabBuildTarget,
    action: 'build' | 'refine' | 'fix' = 'build',
    explicitErrorLogs?: string,
    options?: { bypassBusyGuard?: boolean }
  ) => {
    const finalPrompt = (overridePrompt ?? promptInput).trim();
    const targetToUse = overrideTarget ?? buildTarget;
    if (!finalPrompt || (isBuilding && !options?.bypassBusyGuard)) return;

    buildAbortRef.current?.abort();
    buildCanceledRef.current = false;
    setIsBuilding(true);
    setBuildEngine('local');
    setBuildStatusLabel(
      action === 'fix'
        ? t('devlab.statusFixing')
        : action === 'refine'
        ? t('devlab.statusRefining')
        : t('devlab.statusBuilding', { model: primaryModel === 'auto' ? 'Smart Cascade' : primaryModel })
    );
    setAgentSteps([]);
    setBuildError(null);
    const controller = new AbortController();
    buildAbortRef.current = controller;
    const timer = setTimeout(() => controller.abort(), 240_000);
    try {
      const headers = await collectDevLabHeaders();

      const diagLogs = consoleLogs
        .filter((l) => l.level === 'error' || l.level === 'warn')
        .slice(-10)
        .map((l) => `[${l.time}] (${l.level}) ${l.text}`)
        .join('\n');

      const structuredCaptured =
        capturedErrorsRef.current.length > 0
          ? formatRuntimeErrorForRepair(
              capturedErrorsRef.current,
              activeFile?.content || project?.previewHtml
            )
          : '';

      const combinedErrs = [structuredCaptured || explicitErrorLogs || runtimeError, diagLogs]
        .filter(Boolean)
        .join('\n');
      const fixLogsPayload =
        action === 'fix'
          ? combinedErrs ||
            'Manual debug/audit requested: check for blank canvas/screen, broken DOM IDs, missing ES module importmap, or runtime JS syntax errors.'
          : undefined;

      const res = await fetch(apiUrl('/api/devlab/build'), {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          prompt: finalPrompt,
          buildTarget: targetToUse,
          model: primaryModel || 'auto',
          existingFiles: project?.files?.slice(0, 8) || [],
          projectName: project?.projectTitle || undefined,
          action,
          errorLogs: fixLogsPayload,
        }),
      });

      const rawText = await res.text();
      let data: { ok?: boolean; project?: DevLabProject; error?: string; diagnostics?: string[] } | null = null;
      try {
        data = rawText && !rawText.trim().startsWith('<') ? (JSON.parse(rawText) as { ok?: boolean; project?: DevLabProject; error?: string; diagnostics?: string[] }) : null;
      } catch {
        data = null;
      }

      if (!res.ok || !data?.ok || !data?.project) {
        const diagNote =
          Array.isArray(data?.diagnostics) && data.diagnostics.length > 0
            ? ` (${data.diagnostics.slice(0, 3).join(' | ')})`
            : '';
        throw new Error((data?.error || `Development Labs build failed (HTTP ${res.status})`) + diagNote);
      }

      const built = data.project;
      if (action === 'fix' && project) {
        const changedPaths = findChangedFilePaths(project, built);
        setPendingAutoFix({
          previousProject: project,
          proposedProject: built,
          prompt: finalPrompt,
          target: targetToUse,
          changedPaths,
        });
        setActiveFilePath(changedPaths[0] || built.files?.[0]?.path || activeFilePath);
        setMobileTab('code');
        appendConsoleLog(
          'info',
          `AI Auto-Fix ready (${changedPaths.length || built.files.length} file(s)). Review diff and click Accept Fix or Revert.`
        );
      } else {
        applyBuiltProject(built, finalPrompt, targetToUse);
        if (action === 'build') setMobileTab('preview');
      }
    } catch (err: unknown) {
      const errorObj = err instanceof Error ? err : null;
      if (errorObj?.name === 'AbortError') {
        setBuildError(buildCanceledRef.current ? t('devlab.buildCancelled') : t('devlab.buildTimedOut'));
      } else {
        setBuildError(errorObj?.message || t('devlab.buildFailed'));
      }
    } finally {
      clearTimeout(timer);
      setIsBuilding(false);
      setBuildEngine(null);
      setBuildStatusLabel('');
    }
  };

  const handleEditActiveFile = (newContent: string) => {
    if (!project || !activeFile || pendingAutoFix) return;
    const updatedFiles = project.files.map((f) =>
      f.path === activeFile.path ? { ...f, content: newContent } : f
    );
    setProject({
      ...project,
      files: updatedFiles,
      previewHtml: activeFile.path.endsWith('.html') ? newContent : project.previewHtml,
    });
  };

  const handleCreateNewFile = () => {
    const rawName = newFileNameInput.trim();
    if (!rawName || !project) return;
    const cleanName = rawName.replace(/^\/+/, '');
    if (project.files.some((f) => f.path === cleanName)) {
      setBuildError(t('devlab.fileAlreadyExists', { name: cleanName }));
      return;
    }
    setBuildError(null);
    const ext = cleanName.split('.').pop()?.toLowerCase() || 'txt';
    let defaultContent = '';
    if (ext === 'css') defaultContent = '/* New Stylesheet */\n';
    else if (ext === 'js') defaultContent = `// New JavaScript module\nconsole.log("${cleanName} loaded");\n`;
    else if (ext === 'json') defaultContent = `{\n  "name": "${cleanName}"\n}\n`;
    else if (ext === 'html') defaultContent = '<!DOCTYPE html>\n<html>\n<body>\n  \n</body>\n</html>\n';
    else if (ext === 'ts' || ext === 'tsx') defaultContent = '// TypeScript Module\n';

    const newFile: DevLabFile = {
      path: cleanName,
      language: ext === 'js' ? 'javascript' : ext === 'ts' ? 'typescript' : ext,
      content: defaultContent,
    };

    setProject({
      ...project,
      files: [...project.files, newFile],
    });
    setActiveFilePath(cleanName);
    setNewFileNameInput('');
    setIsCreatingFile(false);
    setMobileTab('code');
  };

  const handleDeleteFile = (filePath: string) => {
    if (!project || project.files.length <= 1) {
      setBuildError(t('devlab.minOneFileError'));
      return;
    }
    setBuildError(null);
    const filtered = project.files.filter((f) => f.path !== filePath);
    setProject({
      ...project,
      files: filtered,
    });
    if (activeFilePath === filePath) {
      setActiveFilePath(filtered[0].path);
    }
  };

  const handleCopyFile = async () => {
    if (!activeFile) return;
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedPath(activeFile.path);
      setTimeout(() => setCopiedPath(null), 2000);
    } catch {
      // ignore clipboard error
    }
  };

  const handleDownloadHtml = () => {
    if (!project) return;
    const slug = project.projectTitle.toLowerCase().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'tattva_app';
    const blob = new Blob([livePreviewHtml], { type: 'text/html;charset=utf-8' });
    triggerBlobDownload(blob, `${slug}.html`);
  };

  const handleDownloadApkOrSourceZip = async () => {
    if (!project || isExportingZip) return;
    setIsExportingZip(true);
    try {
      const slug =
        project.projectTitle.toLowerCase().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'tattva_project';
      const { buildAndroidApkBundleEntries, buildProjectZipWithJsZip } = await import('../utils/projectPackager');
      if (project.target === 'mobile_apk' || buildTarget === 'mobile_apk') {
        const entries = buildAndroidApkBundleEntries({
          appTitle: project.projectTitle,
          htmlContent: livePreviewHtml,
          files: project.files,
        });
        const zipBlob = await buildProjectZipWithJsZip(entries);
        triggerBlobDownload(zipBlob, `${slug}_android_apk_bundle.zip`);
      } else {
        const entries = project.files.map((f) => ({ path: f.path, name: f.path, content: f.content }));
        if (!entries.some((e) => e.path.endsWith('index.html'))) {
          entries.unshift({ path: 'index.html', name: 'index.html', content: livePreviewHtml });
        }
        if (!entries.some((e) => e.path.toLowerCase() === 'readme.md')) {
          const hasPkgJson = entries.some((e) => e.path.endsWith('package.json'));
          const runSteps = hasPkgJson
            ? '1. Extract this archive.\n2. Run `npm install`\n3. Start locally with `npm run dev` (or open `index.html` for standalone preview).'
            : '1. Extract this archive.\n2. Serve locally with `npx serve .` or open `index.html` in a modern browser.';
          entries.push({
            path: 'README.md',
            name: 'README.md',
            content: `# ${project.projectTitle || 'OmniAgent Project'}\n\n${project.summary || ''}\n\n## Run Locally\n\n${runSteps}\n`,
          });
        }
        const zipBlob = await buildProjectZipWithJsZip(entries);
        triggerBlobDownload(zipBlob, `${slug}_source.zip`);
      }
      appendConsoleLog('info', 'Exported project archive (.zip) via JSZip.');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'ZIP export failed';
      setBuildError(message);
    } finally {
      setIsExportingZip(false);
    }
  };

  const handlePushBackToChat = () => {
    if (!project) return;
    onSendToChat({
      ...project,
      previewHtml: livePreviewHtml,
    });
  };

  const handleTerminalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const rawCmd = terminalCmd.trim();
    if (!rawCmd) return;
    appendConsoleLog('info', `$ ${rawCmd}`);
    setTerminalCmd('');
    const lower = rawCmd.toLowerCase();
    if (lower === 'clear') {
      setConsoleLogs([]);
    } else if (lower === 'help') {
      appendConsoleLog(
        'log',
        'Commands: ls (list files) | cat <path> (inspect file) | fix (AI auto-fix diff) | ai <instruction> (modify project) | clear'
      );
    } else if (lower === 'ls') {
      appendConsoleLog(
        'log',
        (project?.files || []).map((f) => `${f.path} (${f.content.length} chars)`).join('\n') || '(no project loaded)'
      );
    } else if (lower.startsWith('cat ')) {
      const targetPath = rawCmd.slice(4).trim();
      const match = project?.files.find((f) => f.path === targetPath || f.path.endsWith(targetPath));
      appendConsoleLog(match ? 'log' : 'warn', match ? match.content.slice(0, 1200) : `File not found: ${targetPath}`);
    } else if (lower === 'fix') {
      if (project) handleBuildProject('Fix runtime errors and polish project.', buildTarget, 'fix');
      else appendConsoleLog('warn', 'Build or open a project first before running fix.');
    } else if (lower.startsWith('ai ')) {
      const inst = rawCmd.slice(3).trim();
      if (inst) handleBuildProject(inst, buildTarget, project ? 'refine' : 'build');
    } else {
      appendConsoleLog('warn', `Unknown command "${rawCmd}". Type "help" for available commands.`);
    }
  };

  const errorCount = consoleLogs.filter((l) => l.level === 'error').length;
  const displayedFiles = pendingAutoFix ? pendingAutoFix.proposedProject.files : project?.files || [];
  const changedSet = useMemo(
    () => new Set(pendingAutoFix?.changedPaths || []),
    [pendingAutoFix]
  );

  // Shared Pane Renderers (reused cleanly by both Desktop 3-pane Resizable IDE and Mobile Tabbed View)
  const renderExplorerPane = () => (
    <div className="flex flex-col h-full min-h-0 min-w-0 bg-[#0D1017] text-slate-100 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800/90 bg-[#0B0E14] shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <FolderTree className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="text-[11px] font-semibold tracking-wide text-slate-200 uppercase truncate">
            Explorer
          </span>
          {project && (
            <span className="text-[10px] font-mono text-slate-500 tabular-nums shrink-0">
              {displayedFiles.length}
            </span>
          )}
        </div>
        {project && (
          <button
            type="button"
            onClick={() => setIsCreatingFile((v) => !v)}
            className="h-7 px-2 rounded-md border border-slate-700/80 hover:border-emerald-500/60 bg-[#11151E] text-emerald-300 text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-400"
            title={t('devlab.newFileTitle')}
            aria-label={t('devlab.newFileTitle')}
          >
            <Plus className="w-3 h-3" />
            <span>{t('devlab.newFileBtn')}</span>
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        {/* File Tree */}
        <div className="p-2 space-y-1 border-b border-slate-800/80 shrink-0">
          {isCreatingFile && (
            <div className="mb-2 p-2 rounded-lg bg-[#11151E] border border-slate-700 space-y-1.5">
              <input
                type="text"
                value={newFileNameInput}
                onChange={(e) => setNewFileNameInput(e.target.value)}
                placeholder="src/utils.ts"
                className="w-full px-2 py-1.5 rounded bg-[#090B10] border border-slate-700 text-[11px] text-white font-mono focus:outline-none focus:border-emerald-400"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateNewFile();
                  else if (e.key === 'Escape') setIsCreatingFile(false);
                }}
                autoFocus
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsCreatingFile(false)}
                  className="px-2 py-1 rounded text-[10px] text-slate-400 hover:text-white cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={handleCreateNewFile}
                  className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-semibold cursor-pointer"
                >
                  {t('devlab.createBtn')}
                </button>
              </div>
            </div>
          )}

          {displayedFiles.length === 0 ? (
            <p className="px-2 py-3 text-[11px] text-slate-500">{t('devlab.filesAfterBuild')}</p>
          ) : (
            displayedFiles.map((f) => {
              const isSel = activeFile?.path === f.path;
              const isChanged = changedSet.has(f.path);
              return (
                <div
                  key={`tree-${f.path}`}
                  className={`group flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-[11px] font-mono transition-colors ${
                    isSel
                      ? 'bg-emerald-500/15 text-emerald-200 font-semibold'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-[#141923]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFilePath(f.path);
                      setMobileTab('code');
                    }}
                    className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                    title={f.path}
                  >
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-80" />
                    <span className="truncate">{f.path}</span>
                    {isChanged && (
                      <span className="ml-auto text-[9px] font-bold uppercase text-amber-300 shrink-0">M</span>
                    )}
                  </button>
                  {!pendingAutoFix && displayedFiles.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteFile(f.path)}
                      className="p-0.5 text-slate-500 hover:text-rose-400 opacity-70 group-hover:opacity-100 cursor-pointer shrink-0"
                      title={t('devlab.deleteFileTitle', { path: f.path })}
                      aria-label={t('devlab.deleteFileTitle', { path: f.path })}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* AI Builder & Prompt Controls */}
        <div className="p-3 space-y-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Build Prompt
          </div>
          <div className="grid grid-cols-3 gap-1">
            {TARGET_OPTIONS.map((opt) => {
              const active = buildTarget === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setBuildTarget(opt.id);
                    if (opt.id === 'mobile_apk') setPreviewMode('mobile');
                    else if (opt.id === 'slides' || opt.id === 'web_app' || opt.id === 'fullstack' || opt.id === 'game_3d') {
                      setPreviewMode('desktop');
                    }
                  }}
                  title={opt.label}
                  className={`h-8 px-1.5 rounded-md border text-[10px] font-medium flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-emerald-500/15 border-emerald-500/60 text-white'
                      : 'bg-[#090B10] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.icon}
                  <span className="truncate">{opt.shortLabel}</span>
                </button>
              );
            })}
          </div>

          <textarea
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            rows={4}
            placeholder={t('devlab.promptPlaceholder')}
            className="w-full px-2.5 py-2 rounded-lg bg-[#090B10] border border-slate-800 focus:border-emerald-500 focus:outline-none text-xs text-slate-100 placeholder-slate-500 resize-y"
          />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isBuilding || !promptInput.trim()}
              onClick={() => handleBuildProject(undefined, undefined, 'build')}
              className="flex-1 h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              {isBuilding && buildEngine === 'local' ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="tabular-nums truncate">{formatElapsed(buildElapsedSec)}</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                  <span>{project ? t('devlab.rebuildProject') : t('devlab.buildApp')}</span>
                </>
              )}
            </button>
            {project && (
              <>
                <button
                  type="button"
                  onClick={() => setIsRefining((v) => !v)}
                  className="h-9 px-2.5 rounded-lg bg-[#141923] border border-slate-700 hover:border-indigo-400 text-indigo-300 text-xs font-medium flex items-center justify-center shrink-0 cursor-pointer"
                  title={t('devlab.refineTitle')}
                  aria-label={t('devlab.refineTitle')}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={isBuilding}
                  onClick={() => handleBuildProject(t('devlab.defaultFixPrompt'), buildTarget, 'fix')}
                  className="h-9 px-2.5 rounded-lg bg-[#141923] border border-slate-700 hover:border-rose-400 text-rose-300 text-xs font-medium flex items-center justify-center shrink-0 disabled:opacity-50 cursor-pointer"
                  title={t('devlab.bugFixTitle')}
                  aria-label={t('devlab.bugFixTitle')}
                >
                  <Bug className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          {isRefining && (
            <div className="p-2.5 rounded-lg bg-[#11151E] border border-indigo-500/40 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-semibold text-indigo-300">
                <span>{t('devlab.refineHeading')}</span>
                <button
                  type="button"
                  onClick={() => setIsRefining(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                  aria-label={t('common.close')}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <input
                type="text"
                value={refinePromptInput}
                onChange={(e) => setRefinePromptInput(e.target.value)}
                placeholder={t('devlab.refinePlaceholder')}
                className="w-full px-2 py-1.5 rounded bg-[#090B10] border border-slate-700 text-xs text-white focus:outline-none focus:border-indigo-400"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && refinePromptInput.trim()) {
                    handleBuildProject(refinePromptInput, buildTarget, 'refine');
                  }
                }}
              />
              <button
                type="button"
                disabled={!refinePromptInput.trim() || isBuilding}
                onClick={() => handleBuildProject(refinePromptInput, buildTarget, 'refine')}
                className="w-full h-8 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-[11px] font-semibold cursor-pointer"
              >
                {t('devlab.applyUpdateBtn')}
              </button>
            </div>
          )}

          {isBuilding && (
            <div className="p-2.5 rounded-lg bg-[#11151E] border border-emerald-500/35 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-emerald-200 truncate">{buildStatusLabel || t('devlab.buildingShort')}</span>
                <button
                  type="button"
                  onClick={handleCancelBuild}
                  className="px-2 py-0.5 rounded bg-rose-950/70 border border-rose-500/40 text-rose-200 text-[10px] font-semibold cursor-pointer shrink-0"
                >
                  {t('common.cancel')}
                </button>
              </div>
              {agentSteps.length > 0 && (
                <div className="text-[10px] text-slate-400 truncate">
                  {agentSteps[agentSteps.length - 1]?.label}
                </div>
              )}
            </div>
          )}

          {buildError && (
            <div className="p-2.5 rounded-lg bg-rose-950/55 border border-rose-500/40 text-rose-200 text-[11px] flex items-start gap-2">
              <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{buildError}</span>
            </div>
          )}

          {project && (
            <div className="pt-1 border-t border-slate-800/80 space-y-1">
              <div className="text-xs font-semibold text-slate-100 truncate">{project.projectTitle}</div>
              {project.modelUsed && (
                <div className="text-[10px] font-mono text-slate-400 truncate tabular-nums">
                  {project.providerUsed} · {project.modelUsed}
                  {project.latencyMs ? ` · ${(Math.round(project.latencyMs / 100) / 10).toFixed(1)}s` : ''}
                </div>
              )}
              <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-3">{project.summary}</p>
            </div>
          )}

          <div className="pt-1 border-t border-slate-800/80 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Quick Starters
            </div>
            <div className="flex flex-col gap-1">
              {QUICK_STARTERS.map((starter) => (
                <button
                  key={starter.label}
                  type="button"
                  onClick={() => {
                    setPromptInput(starter.prompt);
                    setBuildTarget(starter.target);
                  }}
                  className="w-full px-2 py-1.5 rounded-md bg-[#090B10] border border-slate-800/90 hover:border-cyan-500/50 text-left text-[11px] text-slate-300 hover:text-cyan-200 truncate cursor-pointer transition-colors"
                >
                  {starter.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  const renderEditorPane = () => (
    <div className="flex flex-col h-full min-h-0 min-w-0 bg-[#090B10] overflow-hidden">
      {/* Editor Tab Strip */}
      <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-b border-slate-800/90 bg-[#0D1017] shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 flex-1">
          {displayedFiles.length === 0 ? (
            <span className="px-2 py-1 text-[11px] text-slate-500 flex items-center gap-1.5">
              <Code2 className="w-3.5 h-3.5" />
              <span>{t('devlab.sourceFilesHint')}</span>
            </span>
          ) : (
            displayedFiles.map((f) => {
              const isSel = activeFile?.path === f.path;
              const isChanged = changedSet.has(f.path);
              return (
                <button
                  key={`tab-${f.path}`}
                  type="button"
                  onClick={() => setActiveFilePath(f.path)}
                  className={`h-7 px-2.5 rounded-md text-[11px] font-mono flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isSel
                      ? 'bg-[#171C28] text-emerald-200 border border-slate-700 font-semibold'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-[#131722] border border-transparent'
                  }`}
                >
                  <FileCode2 className="w-3 h-3 shrink-0" />
                  <span>{f.path}</span>
                  {isChanged && <span className="text-[9px] text-amber-300 font-bold">●</span>}
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {pendingAutoFix && (
            <button
              type="button"
              onClick={() => setShowDiffSideBySide((s) => !s)}
              className="hidden sm:flex h-7 px-2 rounded-md border border-slate-700 bg-[#11151E] text-slate-300 hover:text-white text-[10px] font-semibold items-center gap-1 whitespace-nowrap cursor-pointer"
              title="Toggle split or inline diff view"
            >
              <GitCompare className="w-3 h-3 text-amber-300" />
              <span>{showDiffSideBySide ? 'Split' : 'Inline'}</span>
            </button>
          )}
          {activeFile && (
            <button
              type="button"
              onClick={handleCopyFile}
              className="h-7 px-2 rounded-md border border-slate-700/80 bg-[#11151E] hover:bg-[#19202E] text-slate-300 text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
              aria-label="Copy active file"
            >
              {copiedPath === activeFile.path ? (
                <>
                  <Check className="w-3 h-3 text-emerald-400" />
                  <span className="text-emerald-400 hidden sm:inline">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span className="hidden sm:inline">Copy</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* AI Auto-Fix Diff Accept / Revert Banner */}
      {pendingAutoFix && (
        <div className="px-3 py-2 bg-amber-950/35 border-b border-amber-500/35 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <GitCompare className="w-4 h-4 text-amber-300 shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-amber-100 truncate">
                AI Auto-Fix Diff Review · {pendingAutoFix.changedPaths.length || displayedFiles.length} file(s)
              </div>
              <div className="text-[10px] text-amber-200/75 truncate">
                Compare before and after before applying changes.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRevertAutoFix}
              className="h-8 px-2.5 rounded-md border border-slate-600 bg-[#11151E] hover:bg-slate-800 text-slate-200 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Revert</span>
            </button>
            <button
              type="button"
              onClick={handleAcceptAutoFix}
              className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Accept Fix</span>
            </button>
          </div>
        </div>
      )}

      {/* Monaco Editor / Diff View */}
      <div className="flex-1 min-h-[260px] min-w-0 overflow-hidden">
        {pendingAutoFix && activeFile ? (
          <IdeDiffEditor
            original={activeDiffOriginal}
            modified={activeFile.content}
            filePath={activeFile.path}
            language={activeFile.language}
            renderSideBySide={showDiffSideBySide}
          />
        ) : (
          <IdeCodeEditor
            value={activeFile?.content || ''}
            onChange={handleEditActiveFile}
            filePath={activeFile?.path || 'index.html'}
            language={activeFile?.language}
            ariaLabel={activeFile ? `Edit ${activeFile.path}` : t('devlab.editorPlaceholder')}
          />
        )}
      </div>
    </div>
  );

  const renderPreviewPane = () => (
    <div className="flex flex-col h-full min-h-0 min-w-0 bg-[#0B0E14] overflow-hidden">
      {/* Preview Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800/90 bg-[#0D1017] shrink-0 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <Eye className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="text-[11px] font-semibold text-slate-200 whitespace-nowrap">
            {t('devlab.livePreviewTitle')}
          </span>
          {project?.slides && project.slides.length > 0 && (
            <div className="flex items-center bg-[#090B10] border border-slate-800 rounded-md p-0.5">
              <button
                type="button"
                onClick={() => setStageView('preview')}
                className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                  stageView === 'preview' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                HTML
              </button>
              <button
                type="button"
                onClick={() => setStageView('slides')}
                className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                  stageView === 'slides' ? 'bg-amber-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Slides ({project.slides.length})
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {project && stageView === 'preview' && sandpackConfig.canRunInSandpack && (
            <div className="flex items-center bg-[#090B10] border border-slate-800 rounded-md p-0.5">
              <button
                type="button"
                onClick={() => {
                  setExecutionMode('html5');
                  setRuntimeError(null);
                }}
                className={`px-2 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                  executionMode === 'html5' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
                title={t('devlab.html5SandboxTitle')}
              >
                <Globe className="w-3 h-3" />
                <span>HTML5</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExecutionMode('sandpack');
                  setRuntimeError(null);
                }}
                className={`px-2 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                  executionMode === 'sandpack' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
                title={`Sandpack (${sandpackConfig.template})`}
              >
                <Package className="w-3 h-3" />
                <span className="hidden sm:inline">Sandpack</span>
              </button>
            </div>
          )}

          <div className="flex items-center bg-[#090B10] border border-slate-800 rounded-md p-0.5">
            <button
              type="button"
              onClick={() => setPreviewMode('desktop')}
              className={`p-1.5 rounded transition-colors cursor-pointer ${
                previewMode === 'desktop' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
              title="Desktop preview"
              aria-label="Desktop preview"
            >
              <Monitor className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPreviewMode('tablet')}
              className={`p-1.5 rounded transition-colors cursor-pointer ${
                previewMode === 'tablet' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
              title="Tablet preview (768px)"
              aria-label="Tablet preview"
            >
              <Tablet className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPreviewMode('mobile')}
              className={`p-1.5 rounded transition-colors cursor-pointer ${
                previewMode === 'mobile' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
              title="Mobile preview (360px)"
              aria-label="Mobile preview"
            >
              <Smartphone className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setRuntimeError(null);
              setCapturedErrors([]);
              setPreviewKey((k) => k + 1);
            }}
            className="h-7 w-7 rounded-md bg-[#090B10] border border-slate-800 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
            title={t('devlab.refreshPreviewTitle')}
            aria-label={t('devlab.refreshPreviewTitle')}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((f) => !f)}
            className="h-7 w-7 rounded-md bg-[#090B10] border border-slate-800 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
            title={isFullscreen ? t('devlab.exitFullscreen') : t('devlab.fullscreenPreview')}
            aria-label={isFullscreen ? t('devlab.exitFullscreen') : t('devlab.fullscreenPreview')}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Runtime Error Auto-Fix Banner */}
      {runtimeError && project && (
        <div className="mx-3 mt-2 p-2.5 rounded-lg bg-rose-950/75 border border-rose-500/45 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-100 shrink-0">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <span className="font-semibold text-rose-200">{t('devlab.runtimeErrorLabel')}: </span>
              <span className="font-mono text-[11px] break-all">{runtimeError}</span>
            </div>
          </div>
          <button
            type="button"
            disabled={isBuilding}
            onClick={() =>
              handleBuildProject(
                'Inspect runtime error stack and repair the project so it runs with zero console/runtime errors.',
                buildTarget,
                'fix',
                runtimeError
              )
            }
            className="h-8 px-2.5 rounded-md bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
          >
            <Wrench className={`w-3.5 h-3.5 ${isBuilding ? 'animate-spin' : ''}`} />
            <span>{isBuilding ? t('devlab.fixingShort') : t('devlab.autoFixErrorBtn')}</span>
          </button>
        </div>
      )}

      {/* Validation Banner */}
      {project && projectValidation && (projectValidation.errors.length > 0 || projectValidation.warnings.length > 0) && (
        <div
          className={`mx-3 mt-2 px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0 ${
            projectValidation.errors.length > 0
              ? 'bg-rose-950/45 border-rose-500/35 text-rose-100'
              : 'bg-amber-950/35 border-amber-500/30 text-amber-100'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0 truncate">
            <Bug className={`w-3.5 h-3.5 shrink-0 ${projectValidation.errors.length > 0 ? 'text-rose-400' : 'text-amber-400'}`} />
            <span className="truncate">
              {t('devlab.validationCounts', {
                errors: String(projectValidation.errors.length),
                warnings: String(projectValidation.warnings.length),
              })}
            </span>
          </span>
          <button
            type="button"
            disabled={isBuilding}
            onClick={() => {
              const details = [...projectValidation.errors, ...projectValidation.warnings]
                .slice(0, 8)
                .map((issue) => `[${issue.severity}] ${issue.file}${issue.line ? `:${issue.line}` : ''}: ${issue.message}`)
                .join('\n');
              handleBuildProject(t('devlab.validationFixPrompt'), buildTarget, 'fix', details);
            }}
            className="h-7 px-2 rounded bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
          >
            <Wrench className="w-3 h-3" />
            <span>{t('devlab.autoRepairBtn')}</span>
          </button>
        </div>
      )}

      {/* Preview Stage */}
      <div
        className={`flex-1 min-h-[280px] bg-[#08090C] flex items-center justify-center p-2 sm:p-3 overflow-auto ${
          isFullscreen ? 'fixed inset-0 z-50 bg-[#08090C] p-4' : ''
        }`}
      >
        {isFullscreen && (
          <button
            type="button"
            onClick={() => setIsFullscreen(false)}
            className="fixed top-4 right-4 z-50 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5" />
            <span>{t('common.close')}</span>
          </button>
        )}

        {!project ? (
          <div className="text-center max-w-sm space-y-3 p-6">
            <div className="w-12 h-12 mx-auto rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
              <Rocket className="w-6 h-6 text-emerald-400" />
            </div>
            <h2 className="text-sm font-semibold text-white">{t('devlab.emptyTitle')}</h2>
            <p className="text-xs text-slate-400 leading-relaxed">{t('devlab.emptyDesc')}</p>
          </div>
        ) : stageView === 'slides' && project.slides && project.slides.length > 0 ? (
          <div className="w-full max-w-2xl bg-[#11151E] border border-slate-800 rounded-xl overflow-hidden shadow-2xl">
            <div className="p-6 sm:p-8 min-h-[300px] space-y-4">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-300 tabular-nums">
                Slide {activeSlideIdx + 1} / {project.slides.length}
              </span>
              <h3 className="text-lg font-bold text-white">{project.slides[activeSlideIdx]?.title}</h3>
              <ul className="space-y-2 text-sm text-slate-300 list-disc pl-5">
                {(project.slides[activeSlideIdx]?.bullets || []).map((b, idx) => (
                  <li key={idx}>{b}</li>
                ))}
              </ul>
            </div>
            <div className="px-4 py-3 border-t border-slate-800 flex items-center justify-between bg-[#0D1017]">
              <button
                type="button"
                disabled={activeSlideIdx === 0}
                onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
                className="px-3 py-1.5 rounded-lg bg-[#161B26] border border-slate-700 disabled:opacity-40 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>
              <button
                type="button"
                disabled={activeSlideIdx >= project.slides.length - 1}
                onClick={() => setActiveSlideIdx((i) => Math.min((project.slides?.length || 1) - 1, i + 1))}
                className="px-3 py-1.5 rounded-lg bg-[#161B26] border border-slate-700 disabled:opacity-40 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : executionMode === 'sandpack' && sandpackConfig.canRunInSandpack ? (
          <div
            className={
              previewMode === 'mobile'
                ? 'w-[360px] max-w-full rounded-[28px] border-[5px] border-slate-800 bg-black shadow-2xl overflow-hidden p-1'
                : previewMode === 'tablet'
                ? 'w-[768px] max-w-full rounded-[20px] border-[4px] border-slate-800 bg-black shadow-2xl overflow-hidden p-1'
                : 'w-full h-full'
            }
          >
            <Suspense fallback={<div className="w-full h-full min-h-[320px] flex items-center justify-center bg-[#0D1017] text-xs text-slate-400">Loading interactive preview runtime...</div>}>
              <SandpackRunner
                config={sandpackConfig}
                height={isFullscreen ? 'calc(100vh - 120px)' : previewMode === 'mobile' ? 560 : 500}
                showConsole={showSandpackConsole}
                onToggleConsole={() => setShowSandpackConsole((s) => !s)}
                onRuntimeError={setRuntimeError}
                onConsoleLogs={(spLogs: SandpackConsoleEntry[]) => setConsoleLogs(spLogs)}
                onAutoFixError={(errTxt) =>
                  handleBuildProject(
                    'Inspect runtime error stack and repair the project so it runs with zero console/runtime errors.',
                    buildTarget,
                    'fix',
                    errTxt
                  )
                }
                isFixing={isBuilding}
              />
            </Suspense>
          </div>
        ) : previewMode === 'mobile' ? (
          <div className="w-[360px] max-w-full h-[640px] max-h-full rounded-[30px] border-[6px] border-slate-800 bg-black shadow-2xl overflow-hidden flex flex-col">
            <div className="h-4 bg-[#0D1017] border-b border-slate-800 flex items-center justify-center shrink-0">
              <div className="w-14 h-1 rounded-full bg-slate-700" />
            </div>
            <iframe
              ref={previewIframeRef}
              key={`mobile-${previewKey}`}
              title={project.projectTitle}
              srcDoc={livePreviewHtml}
              sandbox="allow-scripts allow-forms allow-pointer-lock"
              className="flex-1 w-full bg-[#0c0e14] border-0"
            />
          </div>
        ) : previewMode === 'tablet' ? (
          <div className="w-[768px] max-w-full h-[620px] max-h-full rounded-[22px] border-[5px] border-slate-800 bg-black shadow-2xl overflow-hidden flex flex-col">
            <div className="h-3.5 bg-[#0D1017] border-b border-slate-800 flex items-center justify-center shrink-0">
              <div className="w-12 h-1 rounded-full bg-slate-700" />
            </div>
            <iframe
              ref={previewIframeRef}
              key={`tablet-${previewKey}`}
              title={project.projectTitle}
              srcDoc={livePreviewHtml}
              sandbox="allow-scripts allow-forms allow-pointer-lock"
              className="flex-1 w-full bg-[#0c0e14] border-0"
            />
          </div>
        ) : (
          <iframe
            ref={previewIframeRef}
            key={`desktop-${previewKey}`}
            title={project.projectTitle}
            srcDoc={livePreviewHtml}
            sandbox="allow-scripts allow-forms allow-pointer-lock"
            className={`w-full rounded-lg border border-slate-800 bg-[#0c0e14] ${
              isFullscreen ? 'h-[calc(100vh-32px)]' : 'h-full min-h-[420px]'
            }`}
          />
        )}
      </div>
    </div>
  );

  const renderConsolePane = () => (
    <div className="flex flex-col h-full min-h-[160px] min-w-0 bg-[#080A0F] font-mono text-xs overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-800/90 bg-[#0C0F16] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="text-[11px] font-semibold text-slate-200 whitespace-nowrap">
            Console & Build Logs
          </span>
          <span className="text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
            · {consoleLogs.length}
          </span>
          {errorCount > 0 && (
            <span className="text-[10px] text-rose-400 font-semibold tabular-nums whitespace-nowrap">
              · {errorCount} err
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {errorCount > 0 && project && (
            <button
              type="button"
              disabled={isBuilding}
              onClick={() =>
                handleBuildProject(
                  'Inspect runtime console errors above and repair the project cleanly with zero console errors.',
                  buildTarget,
                  'fix'
                )
              }
              className="h-6 px-2 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Wrench className="w-3 h-3" />
              <span>AI Auto-Fix</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setConsoleLogs([])}
            className="h-6 px-2 rounded border border-slate-700 bg-[#11151E] hover:bg-slate-800 text-slate-300 text-[10px] cursor-pointer"
          >
            {t('devlab.clearConsole')}
          </button>
          <button
            type="button"
            onClick={() => setShowConsoleDrawer(false)}
            className="hidden lg:flex h-6 w-6 rounded items-center justify-center text-slate-400 hover:text-white cursor-pointer"
            aria-label="Collapse console"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1 select-text">
        {consoleLogs.length === 0 ? (
          <div className="text-slate-500 text-[11px] py-3">
            {t('devlab.noLogsHint')} <span className="text-cyan-400/80">{t('devlab.terminalTryHint')}</span>
          </div>
        ) : (
          consoleLogs.map((log) => (
            <div
              key={log.id}
              className={`px-2 py-1 rounded text-[11px] leading-relaxed flex items-start gap-2 ${
                log.level === 'error'
                  ? 'bg-rose-950/35 text-rose-300'
                  : log.level === 'warn'
                  ? 'bg-amber-950/30 text-amber-300'
                  : 'text-slate-300'
              }`}
            >
              <span className="text-[10px] text-slate-500 shrink-0 tabular-nums">{log.time}</span>
              <span
                className={`text-[9px] font-bold uppercase px-1 rounded shrink-0 ${
                  log.level === 'error'
                    ? 'bg-rose-600/80 text-white'
                    : log.level === 'warn'
                    ? 'bg-amber-600/80 text-white'
                    : 'bg-slate-800 text-cyan-300'
                }`}
              >
                {log.level}
              </span>
              <span className="flex-1 break-all whitespace-pre-wrap">{log.text}</span>
            </div>
          ))
        )}
      </div>

      <form
        onSubmit={handleTerminalSubmit}
        className="px-3 py-1.5 border-t border-slate-800/80 flex items-center gap-2 shrink-0 bg-[#0A0D13]"
      >
        <span className="text-emerald-400 font-bold text-[11px] select-none">$</span>
        <input
          type="text"
          value={terminalCmd}
          onChange={(e) => setTerminalCmd(e.target.value)}
          placeholder={t('devlab.terminalPlaceholder')}
          className="flex-1 min-w-0 bg-transparent text-[11px] text-slate-200 placeholder-slate-600 focus:outline-none font-mono"
        />
        <button
          type="submit"
          className="h-6 px-2 rounded border border-slate-700 bg-[#11151E] hover:border-cyan-500/60 text-cyan-300 text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
        >
          <Send className="w-3 h-3" />
          <span>Run</span>
        </button>
      </form>
    </div>
  );

  return (
    <div className="h-screen min-h-[600px] bg-[#090B10] text-slate-100 flex flex-col font-sans overflow-hidden">
      {/* Top IDE Studio Header */}
      <header className="px-3 py-2 border-b border-slate-800/90 bg-[#0D1017] flex items-center justify-between gap-2 shrink-0 safe-top">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="h-8 px-2.5 rounded-lg bg-[#131722] border border-slate-700/80 text-slate-300 hover:text-white hover:border-slate-500 transition-colors flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t('devlab.backToChat')}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowExplorerPane((v) => !v)}
            className="hidden lg:flex h-8 w-8 rounded-lg bg-[#131722] border border-slate-700/80 text-slate-300 hover:text-white items-center justify-center shrink-0 cursor-pointer"
            title={showExplorerPane ? t('devlab.hideFileTree') : t('devlab.showFileTree')}
            aria-label={showExplorerPane ? t('devlab.hideFileTree') : t('devlab.showFileTree')}
          >
            {showExplorerPane ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeftOpen className="w-3.5 h-3.5" />}
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <Rocket className="w-4 h-4 text-emerald-400 shrink-0" />
            <h1 className="text-xs sm:text-sm font-semibold text-white truncate">
              {project?.projectTitle || t('devlab.headerTitle', { appName })}
            </h1>
            <span className="hidden md:inline text-[10px] font-mono text-slate-500 whitespace-nowrap shrink-0">
              · IDE Studio
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 relative">
          {savedApps.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowSavedApps((prev) => !prev)}
                className="h-8 px-2.5 rounded-lg bg-[#131722] border border-slate-700/80 hover:border-cyan-500/50 text-cyan-300 text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                title={t('devlab.savedAppsTitle')}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span className="hidden md:inline tabular-nums">{savedApps.length}</span>
              </button>
              {showSavedApps && (
                <div className="absolute right-0 mt-2 w-72 max-h-80 overflow-y-auto rounded-xl bg-[#11151E] border border-slate-700 shadow-2xl p-2 space-y-1 z-40">
                  <div className="px-2 py-1 text-[10px] font-semibold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                    <span>{t('devlab.libraryProjects')}</span>
                    <button
                      type="button"
                      onClick={() => setShowSavedApps(false)}
                      className="text-slate-400 hover:text-white cursor-pointer"
                      aria-label={t('common.close')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {savedApps.map((appItem) => (
                    <button
                      key={appItem.id}
                      type="button"
                      onClick={() => {
                        const restoredFiles: DevLabFile[] =
                          appItem.files && appItem.files.length > 0
                            ? appItem.files
                            : [
                                {
                                  path: 'index.html',
                                  language: appItem.language || 'html',
                                  content: appItem.previewHtml || appItem.rawCode || '',
                                },
                              ];
                        setProject({
                          projectTitle: appItem.title,
                          summary: appItem.outputText || appItem.prompt,
                          target: appItem.target || 'web_app',
                          files: restoredFiles,
                          previewHtml: appItem.previewHtml || appItem.rawCode || restoredFiles[0]?.content || '',
                          slides: appItem.slides,
                          modelUsed: appItem.modelName,
                          providerUsed: appItem.provider,
                        });
                        setPendingAutoFix(null);
                        setBuildTarget(appItem.target || 'web_app');
                        setPromptInput(appItem.prompt || '');
                        setActiveFilePath(restoredFiles[0]?.path || 'index.html');
                        setPreviewKey((k) => k + 1);
                        setShowSavedApps(false);
                        setMobileTab('preview');
                      }}
                      className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[#19202E] transition-colors cursor-pointer space-y-0.5"
                    >
                      <div className="text-xs font-semibold text-white truncate">{appItem.title}</div>
                      <div className="text-[10px] text-slate-400 truncate">{appItem.prompt}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="hidden sm:flex items-center gap-1 h-8 bg-[#131722] border border-slate-700/80 rounded-lg px-2">
            <Cpu className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <select
              value={primaryModel}
              onChange={(e) => onModelChange(e.target.value)}
              className="bg-transparent text-[11px] font-medium text-slate-200 focus:outline-none cursor-pointer max-w-[165px]"
              aria-label={t('devlab.modelSelectorAria')}
            >
              <optgroup label={t('devlab.supportedModelsGroup')} className="bg-[#11151E] text-emerald-400">
                {SUPPORTED_CODING_MODELS.map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#11151E] text-slate-100">
                    {m.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('devlab.allModelsGroup')} className="bg-[#11151E] text-slate-400">
                {AVAILABLE_MODELS.filter((m) => !m.backgroundOnly && m.userSelectableInChat !== false).map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#11151E] text-slate-100">
                    {m.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          {project && (
            <>
              {projectRollbackHistory.length > 0 && !pendingAutoFix && (
                <button
                  type="button"
                  onClick={handleRestorePreviousProject}
                  className="h-8 px-2.5 rounded-lg bg-[#131722] border border-amber-500/40 hover:border-amber-400 text-amber-200 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  title={t('artifactWidget.restorePrevious')}
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">{t('artifactWidget.restorePrevious')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleDownloadHtml}
                className="hidden sm:flex h-8 px-2.5 rounded-lg bg-[#131722] border border-slate-700/80 hover:border-cyan-500/50 text-cyan-300 text-[11px] font-semibold items-center gap-1 whitespace-nowrap cursor-pointer"
                title={t('devlab.downloadHtmlTitle')}
              >
                <Download className="w-3.5 h-3.5" />
                <span>.HTML</span>
              </button>

              <button
                type="button"
                disabled={isExportingZip}
                onClick={handleDownloadApkOrSourceZip}
                className="h-8 px-2.5 rounded-lg bg-emerald-950/60 border border-emerald-500/40 hover:border-emerald-400 text-emerald-300 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
                title={t('devlab.downloadZipTitle')}
              >
                <FileArchive className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {buildTarget === 'mobile_apk' || project.target === 'mobile_apk' ? 'Export APK .zip' : 'Export .zip'}
                </span>
              </button>

              <button
                type="button"
                onClick={handlePushBackToChat}
                className="h-8 px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
                title={t('devlab.sendToChatTitle')}
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span className="hidden md:inline">{t('devlab.sendToChatBtn')}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Mobile Tab Switcher (< lg, clean 360px layout with zero horizontal overflow) */}
      <nav
        aria-label="IDE workspace panels"
        className="lg:hidden grid grid-cols-4 border-b border-slate-800 bg-[#0D1017] shrink-0"
      >
        {(
          [
            { id: 'files', label: 'Files', icon: FolderTree },
            { id: 'code', label: 'Code', icon: Code2 },
            { id: 'preview', label: 'Preview', icon: Eye },
            { id: 'console', label: 'Console', icon: Terminal },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = mobileTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`min-h-[44px] w-full flex items-center justify-center gap-1.5 text-[11px] font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-emerald-400 text-white bg-[#131722]'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
              {tab.id === 'console' && errorCount > 0 && (
                <span className="text-[10px] font-mono text-rose-400 tabular-nums">({errorCount})</span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Mobile Active Single Pane */}
      <div className="lg:hidden flex-1 min-h-0 w-full min-w-0 overflow-hidden">
        {mobileTab === 'files' && renderExplorerPane()}
        {mobileTab === 'code' && renderEditorPane()}
        {mobileTab === 'preview' && renderPreviewPane()}
        {mobileTab === 'console' && renderConsolePane()}
      </div>

      {/* Desktop 3-Pane Resizable IDE + Collapsible Bottom Console Drawer */}
      <div className="hidden lg:flex flex-1 flex-col min-h-0 min-w-0 overflow-hidden">
        <Group orientation="vertical" className="flex-1 min-h-0">
          <Panel defaultSize={showConsoleDrawer ? '74%' : '100%'} minSize="35%" className="min-h-0">
            <Group orientation="horizontal" className="h-full min-h-0">
              {showExplorerPane && (
                <>
                  <Panel defaultSize="22%" minSize="15%" maxSize="36%" className="min-w-0 overflow-hidden">
                    {renderExplorerPane()}
                  </Panel>
                  <Separator className="w-[3px] bg-slate-800/80 hover:bg-emerald-500/70 transition-colors cursor-col-resize" />
                </>
              )}
              <Panel
                defaultSize={showExplorerPane ? '40%' : '52%'}
                minSize="22%"
                className="min-w-0 overflow-hidden"
              >
                {renderEditorPane()}
              </Panel>
              <Separator className="w-[3px] bg-slate-800/80 hover:bg-cyan-500/70 transition-colors cursor-col-resize" />
              <Panel
                defaultSize={showExplorerPane ? '38%' : '48%'}
                minSize="22%"
                className="min-w-0 overflow-hidden"
              >
                {renderPreviewPane()}
              </Panel>
            </Group>
          </Panel>

          {showConsoleDrawer && (
            <>
              <Separator className="h-[3px] bg-slate-800/80 hover:bg-cyan-500/70 transition-colors cursor-row-resize" />
              <Panel defaultSize="26%" minSize="14%" maxSize="55%" className="min-h-0 overflow-hidden">
                {renderConsolePane()}
              </Panel>
            </>
          )}
        </Group>

        {/* Bottom Status / Console Toggle Bar */}
        <footer className="h-7 px-3 border-t border-slate-800/90 bg-[#0D1017] flex items-center justify-between gap-2 text-[11px] text-slate-400 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setShowConsoleDrawer((v) => !v)}
              className="flex items-center gap-1.5 text-slate-300 hover:text-white cursor-pointer whitespace-nowrap"
            >
              <Terminal className="w-3 h-3 text-cyan-400" />
              <span>Console</span>
              <span className="text-[10px] font-mono text-slate-500 tabular-nums">({consoleLogs.length})</span>
              {errorCount > 0 && (
                <span className="text-[10px] font-mono text-rose-400 tabular-nums">
                  · {errorCount} error{errorCount === 1 ? '' : 's'}
                </span>
              )}
              {showConsoleDrawer ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
            </button>
            {activeFile && (
              <span className="font-mono text-[10px] text-slate-500 truncate">
                {activeFile.path}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap shrink-0">
            <span>{previewMode}</span>
            <span>·</span>
            <span>{displayedFiles.length} file{displayedFiles.length === 1 ? '' : 's'}</span>
          </div>
        </footer>
      </div>
    </div>
  );
};
