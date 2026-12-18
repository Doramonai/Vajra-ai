/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * OmniAgent Development Lab & 3D / Code Studio Component (Audited & Verified)
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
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
  Plus,
  Trash2,
  Terminal,
  Bug,
  Wrench,
  CheckCircle2,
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
import { buildAndroidApkBundleEntries, buildZipBlob } from '../utils/projectPackager';
import { triggerBlobDownload } from '../utils/fileDownload';
import { buildReactStandaloneHtml, prepareRunnableHtmlDocument } from '../utils/widgetRuntime';
import { buildSandpackConfigFromFiles, ExecutionRuntimeMode } from '../utils/sandpackAdapter';
import { SandpackRunner, SandpackConsoleEntry } from './SandpackRunner';
import { validateDevLabProject } from '../utils/projectValidator';
import { loadLibraryItems, saveLibraryItem, TATTVA_LIBRARY_UPDATED_EVENT } from '../lib/libraryStore';
import { getFirebaseAuthHeaders } from '../lib/firebase';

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

const TARGET_OPTIONS: Array<{
  id: DevLabBuildTarget;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
}> = [
  { id: 'mobile_apk', label: 'Android APK Bundle', shortLabel: 'APK Bundle', icon: <Smartphone className="w-3.5 h-3.5 text-emerald-400" /> },
  { id: 'web_app', label: 'Interactive Web App', shortLabel: 'Web App', icon: <Globe className="w-3.5 h-3.5 text-cyan-400" /> },
  { id: 'fullstack', label: 'Full-Stack App + API', shortLabel: 'Full-Stack', icon: <Layers className="w-3.5 h-3.5 text-violet-400" /> },
  { id: 'game_3d', label: '4K 3D Scene / Game Engine', shortLabel: '4K 3D / Game', icon: <Gamepad2 className="w-3.5 h-3.5 text-rose-400" /> },
  { id: 'slides', label: 'Presentation Slides', shortLabel: 'Slides Deck', icon: <Presentation className="w-3.5 h-3.5 text-amber-400" /> },
  { id: 'widget', label: 'Widget & Live Graph', shortLabel: 'Widget / Chart', icon: <BarChart3 className="w-3.5 h-3.5 text-pink-400" /> },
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
    label: '⚡ Auto Hybrid Cascade',
    provider: 'Hybrid',
    desc: 'Groq 120B/20B → NVIDIA Laguna/Nemotron → Gemini Cascade',
  },
];

const QUICK_STARTERS: Array<{ label: string; target: DevLabBuildTarget; prompt: string }> = [
  {
    label: '📱 Expense Tracker APK',
    target: 'mobile_apk',
    prompt: 'Build a sleek dark-slate Android mobile Expense & Budget Tracker app with category totals, quick add expense, monthly bar chart using Chart.js, and localStorage persistence.',
  },
  {
    label: '🌌 3D Solar Orbit Simulation',
    target: 'widget',
    prompt: 'Create an interactive Three.js 3D solar system orbital simulation with glowing sun, planets revolving in 3D, smooth touch orbit drag, pinch zoom, speed slider, and telemetry.',
  },
  {
    label: '📊 Currency Compare + Graph',
    target: 'widget',
    prompt: 'Create an interactive USD vs INR vs EUR currency comparison calculator with a dynamic Chart.js bar graph showing 5-year benchmark rate trends.',
  },
  {
    label: '🎞️ Startup Pitch Slides',
    target: 'slides',
    prompt: 'Create a 6-slide modern startup pitch presentation for an AI Agritech & Rural Commerce platform in India with problem, solution, market size, traction, revenue model, and ask.',
  },
  {
    label: '🎮 4K 3D Mech / Orbital Stage',
    target: 'game_3d',
    prompt: 'Build a 4K Three.js r170 ES Module PBR 3D Sci-Fi Orbital Mech & Reactor Hangar with RoomEnvironment IBL, ACESFilmicToneMapping, PCFSoftShadowMap, UnrealBloomPass, composite 10-part articulated 3D model, OrbitControls + camera preset buttons in a collapsible bottom dock.',
  },
  {
    label: '⚡ Full-Stack Notes Workspace',
    target: 'fullstack',
    prompt: 'Build a clean Full-Stack Notes & Task Manager architecture with Express REST API endpoints (server.ts) plus a complete live interactive HTML preview UI.',
  },
  {
    label: '🕹️ Neon Space Shooter Game',
    target: 'web_app',
    prompt: 'Build a polished 60fps HTML5 Canvas 2D Neon Space Shooter arcade game with start screen, keyboard + mobile touch controls, waves of enemies, boss fight, power-ups, screen shake, particle explosions, Web Audio API SFX, pause/restart, combo multiplier, and localStorage high score.',
  },
];

/**
 * Wraps HTML safely with:
 * 1. Chart.js CDN (if needed)
 * 2. Three.js OrbitControls CDN (if Three.js is present)
 * 3. Responsive Touch-Action & Pointer styles (prevents mobile touch scroll stealing)
 * 4. Universal 3D Auto-Orbit Controller (makes ANY 3D scene smoothly draggable and pinch/wheel zoomable)
 * 5. In-Browser Console Bridge (routes console.log/warn/error to Development Labs terminal)
 */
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
  const [buildTarget, setBuildTarget] = useState<DevLabBuildTarget>(initialDraft?.target || 'mobile_apk');
  const [promptInput, setPromptInput] = useState<string>(initialDraft?.prompt || '');
  const [isBuilding, setIsBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [buildStatusLabel, setBuildStatusLabel] = useState<string>('');
  const [buildEngine, setBuildEngine] = useState<'local' | 'antigravity' | null>(null);
  const [buildElapsedSec, setBuildElapsedSec] = useState<number>(0);
  const [agentSteps, setAgentSteps] = useState<Array<{ type: string; label: string }>>([]);
  const [agentThoughts, setAgentThoughts] = useState<string>('');
  const [previewMode, setPreviewMode] = useState<'mobile' | 'tablet' | 'desktop'>(
    initialDraft?.target === 'slides' || initialDraft?.target === 'web_app' || initialDraft?.target === 'fullstack' || initialDraft?.target === 'game_3d'
      ? 'desktop'
      : 'mobile'
  );
  const [previewKey, setPreviewKey] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [stageView, setStageView] = useState<'preview' | 'slides'>('preview');

  // Bottom Pane: 'editor' | 'terminal'
  const [bottomTab, setBottomTab] = useState<'editor' | 'terminal'>('editor');
  const [consoleLogs, setConsoleLogs] = useState<DevLabConsoleLog[]>([]);
  const [terminalCmd, setTerminalCmd] = useState('');

  // Multi-File Explorer Tree & Saved Library Projects State
  const [showFileTree, setShowFileTree] = useState(true);
  const [isCreatingFile, setIsCreatingFile] = useState(false);
  const [newFileNameInput, setNewFileNameInput] = useState('');
  const [savedApps, setSavedApps] = useState<LibraryItem[]>([]);
  const [showSavedApps, setShowSavedApps] = useState(false);

  // AI Copilot Refine / Fix Modal
  const [isRefining, setIsRefining] = useState(false);
  const [refinePromptInput, setRefinePromptInput] = useState('');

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
    const targetFiles = initialDraft.files && initialDraft.files.length > 0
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
  const [showSandpackConsole, setShowSandpackConsole] = useState(false);

  const sandpackConfig = useMemo(() => {
    if (!project) {
      return buildSandpackConfigFromFiles([], { target: buildTarget });
    }
    return buildSandpackConfigFromFiles(project.files || [], { target: project.target || buildTarget });
  }, [project, buildTarget]);

  const [executionMode, setExecutionMode] = useState<ExecutionRuntimeMode>(
    sandpackConfig.recommendedMode
  );

  const gutterRef = useRef<HTMLDivElement>(null);
  const previewIframeRef = useRef<HTMLIFrameElement>(null);
  const buildAbortRef = useRef<AbortController | null>(null);
  const buildCanceledRef = useRef<boolean>(false);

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

  // Listen for iframe console bridge & runtime error messages strictly from our active preview iframe
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      const targetWin = previewIframeRef.current?.contentWindow;
      if (!targetWin || e.source !== targetWin) return;
      if (e.data && e.data.type === 'DEVLAB_CONSOLE') {
        const lvl = e.data.level || 'log';
        const txt = String(e.data.text || '');
        const newLog: DevLabConsoleLog = {
          id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          level: lvl,
          text: txt,
          time: e.data.time || new Date().toLocaleTimeString(),
        };
        setConsoleLogs((prev) => [...prev.slice(-120), newLog]);
        if (lvl === 'error' && txt.trim()) {
          setRuntimeError(txt);
        }
      } else if (e.data && e.data.type === 'WIDGET_RUNTIME_ERROR') {
        const msg = typeof e.data.error === 'string' ? e.data.error : JSON.stringify(e.data.error || 'Runtime error');
        setRuntimeError(msg);
        setConsoleLogs((prev) => [
          ...prev.slice(-120),
          {
            id: `err-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            level: 'error',
            text: msg,
            time: new Date().toLocaleTimeString(),
          },
        ]);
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
      const nextCfg = buildSandpackConfigFromFiles(initialProject.files || [], {
        target: initialProject.target,
      });
      setExecutionMode(nextCfg.recommendedMode);
      setStageView(initialProject.slides && initialProject.slides.length > 0 ? 'slides' : 'preview');
    }
  }, [initialProject]);

  const activeFile: DevLabFile | undefined = useMemo(() => {
    if (!project || project.files.length === 0) return undefined;
    return project.files.find((f) => f.path === activeFilePath) || project.files[0];
  }, [project, activeFilePath]);

  const projectValidation = useMemo(() => {
    if (!project) return null;
    return validateDevLabProject(project.files || [], project.previewHtml);
  }, [project]);

  /**
   * Bundles multi-file CSS & JS into the preview HTML while stripping duplicate local <link>/<script src> refs
   * so srcDoc never triggers parent SPA 404 HTML fallback errors!
   */
  const livePreviewHtml = useMemo(() => {
    if (!project) return '';
    const htmlFile = project.files.find((f) => f.path.endsWith('.html'));
    let raw = htmlFile ? htmlFile.content : project.previewHtml || '';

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

    // Strip relative <link href="...css"> & <script src="...js"> pointing to inlined project files (never strip external https:// CDN links!)
    if (cssFiles.length > 0) {
      const cssNames = new Set(cssFiles.map((f) => f.path.split('/').pop()?.toLowerCase()));
      raw = raw.replace(/<link[^>]*href=["'](?!https?:\/\/|\/\/)([^"']+)["'][^>]*>/gi, (tag, href) => {
        const base = String(href).split('?')[0].split('/').pop()?.toLowerCase();
        return base && cssNames.has(base) ? '' : tag;
      });
    }
    if (jsFiles.length > 0) {
      const jsNames = new Set(jsFiles.map((f) => f.path.split('/').pop()?.toLowerCase()));
      raw = raw.replace(/<script[^>]*src=["'](?!https?:\/\/|\/\/)([^"']+)["'][^>]*>\s*<\/script>/gi, (tag, src) => {
        const base = String(src).split('?')[0].split('/').pop()?.toLowerCase();
        return base && jsNames.has(base) ? '' : tag;
      });
    }

    if (cssFiles.length > 0) {
      const combinedCss = cssFiles.map((c) => `/* ${c.path} */\n${c.content}`).join('\n\n');
      const cssTag = `<style id="__devlab_bundled_css">\n${combinedCss}\n</style>`;
      if (raw.includes('</head>')) {
        raw = raw.replace('</head>', `${cssTag}\n</head>`);
      } else {
        raw = `${cssTag}\n${raw}`;
      }
    }

    if (jsFiles.length > 0) {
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

  const appendConsoleLog = (level: 'log' | 'info' | 'warn' | 'error', text: string) => {
    setConsoleLogs((prev) => [
      ...prev.slice(-120),
      {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        level,
        text,
        time: new Date().toLocaleTimeString(),
      },
    ]);
  };

  const collectDevLabHeaders = async (): Promise<Record<string, string>> => {
    const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({}));
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...fbHeaders,
    };
    const cleanHdr = (v: unknown) => {
      if (typeof v !== 'string') return '';
      const t = v.trim();
      if (!t || t.includes('•') || /\*{3,}/.test(t) || t.startsWith('[REDACTED')) return '';
      return t;
    };
    if (cleanHdr(customGeminiKey)) headers['x-gemini-api-key'] = cleanHdr(customGeminiKey);
    if (cleanHdr(customGroqKey)) headers['x-groq-api-key'] = cleanHdr(customGroqKey);
    try {
      const raw = localStorage.getItem('tatva_ai_settings');
      if (raw) {
        const s = JSON.parse(raw);
        if (!headers['x-gemini-api-key'] && cleanHdr(s?.geminiApiKey)) headers['x-gemini-api-key'] = cleanHdr(s?.geminiApiKey);
        if (!headers['x-groq-api-key'] && cleanHdr(s?.groqApiKey)) headers['x-groq-api-key'] = cleanHdr(s?.groqApiKey);
        if (cleanHdr(s?.nvidiaApiKey)) headers['x-nvidia-api-key'] = cleanHdr(s?.nvidiaApiKey);
        if (cleanHdr(s?.openrouterApiKey)) headers['x-openrouter-api-key'] = cleanHdr(s?.openrouterApiKey);
        if (cleanHdr(s?.sarvamApiKey)) headers['x-sarvam-api-key'] = cleanHdr(s?.sarvamApiKey);
        if (cleanHdr(s?.cloudflareAccountId)) headers['x-cloudflare-account-id'] = cleanHdr(s?.cloudflareAccountId);
        if (cleanHdr(s?.cloudflareApiToken)) headers['x-cloudflare-api-token'] = cleanHdr(s?.cloudflareApiToken);
      }
    } catch {
      // ignore localStorage read errors
    }
    return headers;
  };

  const applyBuiltProject = (
    built: DevLabProject,
    finalPrompt: string,
    targetToUse: DevLabBuildTarget
  ) => {
    setProject(built);
    setActiveFilePath(built.files?.[0]?.path || 'index.html');
    setActiveSlideIdx(0);
    setConsoleLogs([]);
    setRuntimeError(null);
    const nextCfg = buildSandpackConfigFromFiles(built.files || [], { target: built.target || targetToUse });
    setExecutionMode(nextCfg.recommendedMode);
    setPreviewKey((k) => k + 1);
    setStageView(built.slides && built.slides.length > 0 && targetToUse === 'slides' ? 'slides' : 'preview');
    if (targetToUse === 'mobile_apk') setPreviewMode('mobile');
    else if (targetToUse === 'slides' || targetToUse === 'fullstack' || targetToUse === 'web_app' || targetToUse === 'game_3d') {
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
        ? 'कोड ऑडिट और बग फिक्स चल रहा है...'
        : action === 'refine'
        ? 'कोड अपडेट तैयार हो रहा है...'
        : `बिल्ड हो रहा है (${primaryModel === 'auto' ? 'Smart Cascade' : primaryModel})...`
    );
    setAgentSteps([]);
    setAgentThoughts('');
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

      const combinedErrs = [explicitErrorLogs || runtimeError, diagLogs].filter(Boolean).join('\n');
      const fixLogsPayload = action === 'fix'
        ? (combinedErrs || 'Manual debug/audit requested: check for blank canvas/screen, broken DOM IDs, missing ES module importmap, or runtime JS syntax errors.')
        : undefined;

      const res = await fetch('/api/devlab/build', {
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
      let data: any = null;
      try {
        data = rawText && !rawText.trim().startsWith('<') ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!res.ok || !data?.ok || !data?.project) {
        const diagNote = Array.isArray(data?.diagnostics) && data.diagnostics.length > 0
          ? ` (${data.diagnostics.slice(0, 3).join(' | ')})`
          : '';
        throw new Error((data?.error || `Development Labs build failed (HTTP ${res.status})`) + diagNote);
      }

      applyBuiltProject(data.project as DevLabProject, finalPrompt, targetToUse);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setBuildError(
          buildCanceledRef.current
            ? 'बिल्ड रद्द कर दिया गया।'
            : 'बिल्ड समय-सीमा (4 मिनट) समाप्त हुई — कृपया सरल प्रॉम्प्ट या दूसरा मॉडल चुनें।'
        );
      } else {
        setBuildError(err?.message || 'प्रोजेक्ट बिल्ड करने में त्रुटि आई।');
      }
    } finally {
      clearTimeout(timer);
      setIsBuilding(false);
      setBuildEngine(null);
      setBuildStatusLabel('');
    }
  };

  const handleRunAntigravity = async () => {
    const finalPrompt = promptInput.trim();
    if (!finalPrompt || isBuilding) return;

    buildAbortRef.current?.abort();
    buildCanceledRef.current = false;
    const controller = new AbortController();
    buildAbortRef.current = controller;

    setIsBuilding(true);
    setBuildEngine('antigravity');
    setBuildStatusLabel('Antigravity सैंडबॉक्स (gemini-4-hydrogen) शुरू हो रहा है...');
    setBuildError(null);
    setAgentSteps([{ type: 'init', label: 'Starting managed sandbox (gemini-4-hydrogen)' }]);
    setAgentThoughts('');
    appendConsoleLog('info', 'Antigravity Sandbox Agent (antigravity-preview-09-2026 / gemini-4-hydrogen) शुरू हुआ...');

    let handedOffToLocal = false;
    const fallbackToLocalBuilder = async (reason: string) => {
      if (buildCanceledRef.current) return;
      appendConsoleLog('warn', `${reason} लोकल बिल्डर (Gemini 4 Hydrogen / NVIDIA / Groq) पर स्विच कर रहे हैं...`);
      handedOffToLocal = true;
      await handleBuildProject(finalPrompt, buildTarget, 'build', undefined, { bypassBusyGuard: true });
    };

    try {
      const headers = await collectDevLabHeaders();
      const runRes = await fetch('/api/antigravity/run', {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          instruction: finalPrompt,
          background: true,
          buildTarget,
          projectName: project?.projectTitle || undefined,
          existingFiles: project?.files?.slice(0, 8) || [],
        }),
      });
      const runData = await runRes.json().catch(() => ({}));

      if (!runRes.ok || !runData.ok) {
        if (
          runData?.fallbackSuggested === 'local_agent' ||
          runRes.status === 429 ||
          runRes.status === 403 ||
          runRes.status === 503 ||
          runRes.status === 504
        ) {
          await fallbackToLocalBuilder(`Antigravity उपलब्ध नहीं (${runData?.error || `HTTP ${runRes.status}`}).`);
          return;
        }
        throw new Error(runData?.error || `Antigravity run failed (HTTP ${runRes.status})`);
      }

      if (Array.isArray(runData.steps) && runData.steps.length > 0) setAgentSteps(runData.steps);
      if (runData.thoughts) setAgentThoughts(String(runData.thoughts));

      if (runData.status === 'completed' && runData.project) {
        appendConsoleLog('info', 'Antigravity प्रोजेक्ट तुरंत तैयार हो गया।');
        applyBuiltProject(runData.project as DevLabProject, finalPrompt, buildTarget);
        return;
      }

      const interactionId = runData.interactionId;
      if (!interactionId) {
        await fallbackToLocalBuilder('Antigravity ने interaction ID नहीं दिया।');
        return;
      }

      appendConsoleLog('info', `Antigravity interaction ID: ${interactionId}. लाइव पोलिंग जारी है...`);
      setBuildStatusLabel('Antigravity सैंडबॉक्स में कोड बना रहा है...');

      const pollDeadline = Date.now() + 300_000;
      const sleepAbortable = (ms: number) =>
        new Promise<void>((resolve, reject) => {
          const t = window.setTimeout(() => {
            controller.signal.removeEventListener('abort', onAbort);
            resolve();
          }, ms);
          const onAbort = () => {
            window.clearTimeout(t);
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          };
          controller.signal.addEventListener('abort', onAbort, { once: true });
        });

      while (Date.now() < pollDeadline) {
        await sleepAbortable(3000);
        const statusRes = await fetch(`/api/antigravity/status/${encodeURIComponent(interactionId)}`, {
          headers,
          signal: controller.signal,
        });
        const statusData = await statusRes.json().catch(() => ({}));

        if (Array.isArray(statusData?.steps) && statusData.steps.length > 0) {
          setAgentSteps(statusData.steps);
          const latestStep = statusData.steps[statusData.steps.length - 1];
          if (latestStep?.label) setBuildStatusLabel(`Antigravity: ${latestStep.label}`);
        }
        if (typeof statusData?.thoughts === 'string' && statusData.thoughts.trim()) {
          setAgentThoughts(statusData.thoughts.trim());
        }

        if (!statusRes.ok && statusRes.status >= 400 && statusRes.status !== 503 && statusRes.status !== 504) {
          throw new Error(statusData?.error || `Antigravity status check failed (HTTP ${statusRes.status})`);
        }

        const st = String(statusData?.status || '').toLowerCase();
        if (st === 'completed' || st === 'incomplete') {
          if (statusData?.project) {
            appendConsoleLog(
              'info',
              st === 'incomplete'
                ? 'Antigravity ने आंशिक लेकिन चलाने योग्य प्रोजेक्ट लौटाया।'
                : 'Antigravity प्रोजेक्ट सफलतापूर्वक लोड हो गया।'
            );
            applyBuiltProject(statusData.project as DevLabProject, finalPrompt, buildTarget);
            return;
          }
          if (typeof statusData?.output === 'string' && /<!doctype\s+html|<html[\s>]/i.test(statusData.output)) {
            const rawHtml = statusData.output.replace(/^```html?\s*/i, '').replace(/\s*```$/i, '').trim();
            applyBuiltProject(
              {
                projectTitle: project?.projectTitle || finalPrompt.slice(0, 42) || 'Antigravity Project',
                summary: 'Generated directly by Antigravity managed sandbox (gemini-4-hydrogen).',
                target: buildTarget,
                files: [{ path: 'index.html', language: 'html', content: rawHtml }],
                previewHtml: rawHtml,
                modelUsed: 'gemini-4-hydrogen',
                providerUsed: 'Google Antigravity',
              },
              finalPrompt,
              buildTarget
            );
            return;
          }
          await fallbackToLocalBuilder('Antigravity आउटपुट में runnable कोड नहीं मिला।');
          return;
        }

        if (st === 'failed' || st === 'cancelled' || st === 'timed_out' || st === 'unknown') {
          const reasonLabel =
            st === 'timed_out'
              ? 'Antigravity sandbox timed out'
              : st === 'unknown'
              ? 'Antigravity returned an unknown/missing status'
              : `Antigravity sandbox ${st}`;
          throw new Error(statusData?.error || reasonLabel);
        }
      }

      await fallbackToLocalBuilder('Antigravity सैंडबॉक्स समय-सीमा (5 मिनट) पार हो गई।');
    } catch (err: any) {
      if (buildCanceledRef.current) {
        appendConsoleLog('warn', 'Antigravity बिल्ड उपयोगकर्ता द्वारा रद्द किया गया।');
        setBuildError('बिल्ड रद्द कर दिया गया।');
        return;
      }
      await fallbackToLocalBuilder(`Antigravity त्रुटि: ${err?.message || 'unknown'}.`);
    } finally {
      if (!handedOffToLocal) {
        setIsBuilding(false);
        setBuildEngine(null);
        setBuildStatusLabel('');
      }
    }
  };

  const handleEditActiveFile = (newContent: string) => {
    if (!project || !activeFile) return;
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
      setBuildError(`फ़ाइल "${cleanName}" पहले से मौजूद है!`);
      return;
    }
    setBuildError(null);
    const ext = cleanName.split('.').pop()?.toLowerCase() || 'txt';
    let defaultContent = '';
    if (ext === 'css') defaultContent = '/* New Stylesheet */\n';
    else if (ext === 'js') defaultContent = '// New JavaScript module\nconsole.log("' + cleanName + ' loaded");\n';
    else if (ext === 'json') defaultContent = '{\n  "name": "' + cleanName + '"\n}\n';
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
  };

  const handleDeleteFile = (filePath: string) => {
    if (!project || project.files.length <= 1) {
      setBuildError('प्रोजेक्ट में कम से कम एक फ़ाइल रहनी चाहिए!');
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
      // ignore
    }
  };

  const handleDownloadHtml = () => {
    if (!project) return;
    const slug = project.projectTitle.toLowerCase().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'tattva_app';
    const blob = new Blob([livePreviewHtml], { type: 'text/html;charset=utf-8' });
    triggerBlobDownload(blob, `${slug}.html`);
  };

  const handleDownloadApkOrSourceZip = () => {
    if (!project) return;
    const slug = project.projectTitle.toLowerCase().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'tattva_project';
    if (project.target === 'mobile_apk' || buildTarget === 'mobile_apk') {
      const entries = buildAndroidApkBundleEntries({
        appTitle: project.projectTitle,
        htmlContent: livePreviewHtml,
        files: project.files,
      });
      const zipBlob = buildZipBlob(entries);
      triggerBlobDownload(zipBlob, `${slug}_android_apk_bundle.zip`);
    } else {
      const entries = project.files.map((f) => ({ name: f.path, content: f.content }));
      if (!entries.some((e) => e.name.endsWith('index.html'))) {
        entries.unshift({ name: 'index.html', content: livePreviewHtml });
      }
      const zipBlob = buildZipBlob(entries);
      triggerBlobDownload(zipBlob, `${slug}_source.zip`);
    }
  };

  const handlePushBackToChat = () => {
    if (!project) return;
    onSendToChat({
      ...project,
      previewHtml: livePreviewHtml,
    });
  };

  const errorCount = consoleLogs.filter((l) => l.level === 'error').length;

  return (
    <div className="min-h-screen bg-[#08090C] text-slate-100 flex flex-col font-sans">
      {/* Top Studio Header */}
      <header className="px-3 sm:px-4 py-2.5 border-b border-[#262935] bg-[#0b0d13]/95 backdrop-blur-md sticky top-0 z-30 flex flex-wrap items-center justify-between gap-2 safe-top">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="px-2.5 py-1.5 rounded-xl bg-[#111318] border border-[#262935] text-slate-300 hover:text-white hover:border-slate-500 transition-colors flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">चैट पर लौटें</span>
          </button>
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-emerald-500/20 to-cyan-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Rocket className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="text-xs sm:text-sm font-bold text-white truncate">
                  {appName} डेवलपमेंट लैब्स (Development Labs)
                </h1>
                <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-500/40">
                  IDE Studio
                </span>
              </div>
              <p className="text-[10px] text-slate-400 truncate hidden sm:block">
                Replit & AI Studio Coder — Laguna XS • GPT-OSS 120B • Hydrogen • APK Package
              </p>
            </div>
          </div>
        </div>

        {/* Right Controls: Library Loader + Model Selector + Downloads + Send to Chat */}
        <div className="flex items-center gap-1.5 flex-wrap relative">
          {savedApps.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowSavedApps((prev) => !prev)}
                className="px-2.5 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-cyan-500/50 text-cyan-300 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                title="लाइब्रेरी से पुराने ऐप्स खोलें"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">सेव्ड ({savedApps.length})</span>
              </button>
              {showSavedApps && (
                <div className="absolute right-0 mt-2 w-72 max-h-80 overflow-y-auto rounded-2xl bg-[#131620] border border-[#2a2f40] shadow-2xl p-2 space-y-1 z-40">
                  <div className="px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                    <span>लाइब्रेरी प्रोजेक्ट्स</span>
                    <button type="button" onClick={() => setShowSavedApps(false)} className="text-slate-400 hover:text-white cursor-pointer">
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
                            : [{ path: 'index.html', language: appItem.language || 'html', content: appItem.previewHtml || appItem.rawCode || '' }];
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
                        setBuildTarget(appItem.target || 'web_app');
                        setPromptInput(appItem.prompt || '');
                        setActiveFilePath(restoredFiles[0]?.path || 'index.html');
                        setPreviewKey((k) => k + 1);
                        setShowSavedApps(false);
                      }}
                      className="w-full px-2.5 py-2 rounded-xl text-left hover:bg-[#1a1f2e] transition-colors cursor-pointer space-y-0.5"
                    >
                      <div className="text-xs font-bold text-white truncate">{appItem.title}</div>
                      <div className="text-[10px] text-slate-400 truncate">{appItem.prompt}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Supported Coding Models Dropdown */}
          <div className="flex items-center gap-1 bg-[#111318] border border-[#262935] rounded-xl px-2 py-1">
            <Cpu className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <select
              value={primaryModel}
              onChange={(e) => onModelChange(e.target.value)}
              className="bg-transparent text-[11px] font-semibold text-slate-200 focus:outline-none cursor-pointer max-w-[150px] sm:max-w-[210px]"
              aria-label="Supported Coding Model Selector"
            >
              <optgroup label="⚡ समर्थित कोडिंग मॉडल्स (Supported Coding Models)" className="bg-[#111318] text-emerald-400 font-bold">
                {SUPPORTED_CODING_MODELS.map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#111318] text-slate-100">
                    [{m.badge}] {m.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="🌐 सभी उपलब्ध मॉडल्स (All Available Models)" className="bg-[#111318] text-slate-400 font-bold">
                {AVAILABLE_MODELS.filter((m) => !m.backgroundOnly && m.userSelectableInChat !== false).map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#111318] text-slate-100">
                    {m.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          {project && (
            <>
              <button
                type="button"
                onClick={handleDownloadHtml}
                className="px-2.5 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-cyan-500/50 text-cyan-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                title="Download Single-File HTML"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.HTML</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadApkOrSourceZip}
                className="px-2.5 py-1.5 rounded-xl bg-emerald-950/70 border border-emerald-500/40 hover:border-emerald-400 text-emerald-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                title="Download Android Capacitor/Gradle APK Project ZIP or Source ZIP"
              >
                <FileArchive className="w-3.5 h-3.5" />
                <span>{buildTarget === 'mobile_apk' || project.target === 'mobile_apk' ? '.ZIP (APK)' : '.ZIP'}</span>
              </button>

              <button
                type="button"
                onClick={handlePushBackToChat}
                className="px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-[11px] font-bold flex items-center gap-1 shadow-md cursor-pointer transition-all active:scale-95"
                title="इस प्रोजेक्ट को सक्रिय चैट में भेजें"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>चैट में भेजें</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-3 p-3 sm:p-4 max-w-[1680px] w-full mx-auto">
        {/* LEFT PANE: Prompt Builder + Target Tabs + Multi-File Explorer + Code Editor / Terminal */}
        <div className="lg:col-span-5 flex flex-col gap-3 min-h-[540px]">
          {/* Target Selector & Prompt Builder Card */}
          <div className="rounded-2xl bg-[#111318] border border-[#262935] p-3.5 space-y-3 shadow-xl">
            <div className="flex flex-wrap gap-1.5">
              {TARGET_OPTIONS.map((opt) => {
                const active = buildTarget === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setBuildTarget(opt.id);
                      if (opt.id === 'mobile_apk') setPreviewMode('mobile');
                      else if (opt.id === 'slides' || opt.id === 'web_app' || opt.id === 'fullstack') setPreviewMode('desktop');
                    }}
                    className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-400/60 text-white shadow-sm'
                        : 'bg-[#08090C] border-[#262935] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.icon}
                    <span>{opt.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <textarea
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              rows={3}
              placeholder="बताएं कि आप क्या बनाना चाहते हैं (जैसे: Android Expense Tracker APK, 3D Solar Orbit Simulation, Live Currency Chart, Startup Pitch Slides, या Full-Stack App)..."
              className="w-full px-3 py-2.5 rounded-xl bg-[#08090C] border border-[#262935] focus:border-emerald-500 focus:outline-none text-xs text-slate-100 placeholder-slate-500 resize-y"
            />

            {/* Quick Starter Chips */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_STARTERS.map((starter) => (
                <button
                  key={starter.label}
                  type="button"
                  onClick={() => {
                    setPromptInput(starter.prompt);
                    setBuildTarget(starter.target);
                  }}
                  className="px-2 py-1 rounded-lg bg-[#08090C] border border-[#262935] hover:border-cyan-500/50 text-[10px] text-slate-300 hover:text-cyan-200 transition-colors cursor-pointer"
                >
                  {starter.label}
                </button>
              ))}
            </div>

            {/* Build Action Buttons */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isBuilding || !promptInput.trim()}
                onClick={() => handleBuildProject(undefined, undefined, 'build')}
                className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg cursor-pointer transition-all active:scale-95"
              >
                {isBuilding && buildEngine === 'local' ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                    <span className="truncate">
                      {buildStatusLabel || `बिल्ड हो रहा है...`} ({formatElapsed(buildElapsedSec)})
                    </span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>{project ? 'प्रोजेक्ट रिजनरेट करें' : 'ऐप बिल्ड करें (Build App)'}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={isBuilding || !promptInput.trim()}
                onClick={handleRunAntigravity}
                className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg cursor-pointer transition-all active:scale-95 shrink-0"
                title="Antigravity Managed Sandbox Agent (gemini-4-hydrogen — auto fallback enabled)"
              >
                {isBuilding && buildEngine === 'antigravity' ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-violet-100" />
                    <span className="hidden sm:inline">Agent ({formatElapsed(buildElapsedSec)})</span>
                    <span className="sm:hidden">{formatElapsed(buildElapsedSec)}</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5 text-violet-200" />
                    <span className="hidden sm:inline">Antigravity Agent</span>
                    <span className="sm:hidden">Agent</span>
                  </>
                )}
              </button>

              {project && (
                <>
                  <button
                    type="button"
                    onClick={() => setIsRefining(true)}
                    className="py-2.5 px-3 rounded-xl bg-indigo-950/80 border border-indigo-500/40 hover:bg-indigo-900 text-indigo-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    title="AI से कोड में नया फ़ीचर या सुधार करवाएं"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                    <span className="hidden sm:inline">सुधारें</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleBuildProject('बग फिक्स करें और कोड को बिना किसी त्रुटि के सुचारू रूप से चलाएं', buildTarget, 'fix')}
                    className="py-2.5 px-3 rounded-xl bg-rose-950/70 border border-rose-500/40 hover:bg-rose-900 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    title="AI बग फिक्स: कंसोल एरर और कोड इश्यू ठीक करें"
                  >
                    <Bug className="w-3.5 h-3.5 text-rose-400" />
                    <span className="hidden sm:inline">बग फिक्स</span>
                  </button>
                </>
              )}
            </div>

            {/* Quick Refine Inline Input Modal */}
            {isRefining && (
              <div className="p-3 rounded-xl bg-[#0e111a] border border-indigo-500/40 space-y-2 animate-fadeIn">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-indigo-300 flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-indigo-400" />
                    <span>AI कोड सुधार निर्देश (Refine Code)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsRefining(false)}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <input
                  type="text"
                  value={refinePromptInput}
                  onChange={(e) => setRefinePromptInput(e.target.value)}
                  placeholder="जैसे: डार्क मोड टॉगल जोड़ें, कैमरा स्पीड कंट्रोल बढ़ाएं, या रिसेट बटन दें..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#08090C] border border-[#262935] text-xs text-white focus:outline-none focus:border-indigo-400"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && refinePromptInput.trim()) {
                      handleBuildProject(refinePromptInput, buildTarget, 'refine');
                    }
                  }}
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsRefining(false)}
                    className="px-2.5 py-1 rounded-md text-[10px] text-slate-400 hover:text-white cursor-pointer"
                  >
                    रद्द करें
                  </button>
                  <button
                    type="button"
                    disabled={!refinePromptInput.trim() || isBuilding}
                    onClick={() => handleBuildProject(refinePromptInput, buildTarget, 'refine')}
                    className="px-3 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-[11px] font-bold cursor-pointer"
                  >
                    अपडेट लागू करें
                  </button>
                </div>
              </div>
            )}

            {isBuilding && (
              <div className="p-2.5 rounded-xl bg-[#0c101b] border border-emerald-500/35 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <RefreshCw className="w-3.5 h-3.5 text-emerald-400 animate-spin shrink-0" />
                    <span className="text-[11px] font-semibold text-emerald-200 truncate">
                      {buildStatusLabel || (buildEngine === 'antigravity' ? 'Antigravity सैंडबॉक्स सक्रिय...' : 'कोड बिल्ड हो रहा है...')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-mono text-slate-300">
                      {formatElapsed(buildElapsedSec)}
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelBuild}
                      className="px-2 py-0.5 rounded-md bg-rose-950/70 border border-rose-500/40 hover:bg-rose-900 text-rose-200 text-[10px] font-semibold cursor-pointer transition-colors"
                    >
                      रद्द करें
                    </button>
                  </div>
                </div>
                {agentSteps.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {agentSteps.slice(-4).map((st, idx) => (
                      <span
                        key={`${st.type}-${idx}`}
                        className="px-1.5 py-0.5 rounded bg-violet-950/70 border border-violet-500/30 text-[10px] text-violet-200 truncate max-w-[200px]"
                      >
                        {st.label}
                      </span>
                    ))}
                  </div>
                )}
                {agentThoughts && (
                  <p className="text-[10px] text-slate-400 line-clamp-2 leading-relaxed border-l-2 border-violet-500/40 pl-2">
                    {agentThoughts.slice(-220)}
                  </p>
                )}
              </div>
            )}

            {buildError && (
              <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-[11px] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{buildError}</span>
              </div>
            )}

            {project && (
              <div className="p-2.5 rounded-xl bg-[#08090C] border border-[#262935] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-300 truncate">{project.projectTitle}</span>
                  {project.modelUsed && (
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {project.providerUsed} • {project.modelUsed} {project.latencyMs ? `(${Math.round(project.latencyMs / 100) / 10}s)` : ''}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">{project.summary}</p>
              </div>
            )}
          </div>

          {/* Multi-File Explorer & Live Code IDE / In-Browser Terminal Split */}
          <div className="flex-1 rounded-2xl bg-[#111318] border border-[#262935] flex flex-col overflow-hidden min-h-[320px]">
            {/* Tab Header: [File Tabs + New File] and [Editor vs Terminal] */}
            <div className="px-3 py-2 border-b border-[#262935] bg-[#0d1017] flex items-center justify-between gap-2 flex-wrap">
              {/* File Tabs Strip */}
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-[340px] sm:max-w-md">
                {(project?.files || []).map((f) => {
                  const isSel = activeFile?.path === f.path;
                  return (
                    <div
                      key={f.path}
                      className={`flex items-center rounded-lg text-[11px] font-mono shrink-0 transition-colors ${
                        isSel
                          ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40 font-semibold'
                          : 'bg-[#08090C] text-slate-400 border border-[#262935] hover:text-slate-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveFilePath(f.path)}
                        className="px-2 py-1 flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileCode2 className="w-3 h-3" />
                        <span>{f.path}</span>
                      </button>
                      {project && project.files.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteFile(f.path)}
                          className="pr-1.5 pl-0.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                          title={`फ़ाइल ${f.path} हटाएं`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}

                {project && (
                  <button
                    type="button"
                    onClick={() => setIsCreatingFile(true)}
                    className="px-2 py-1 rounded-lg bg-[#08090C] border border-dashed border-[#262935] hover:border-emerald-500 text-[10px] text-emerald-300 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                    title="नई फ़ाइल जोड़ें (e.g. style.css, script.js)"
                  >
                    <Plus className="w-3 h-3" />
                    <span>नई फ़ाइल</span>
                  </button>
                )}

                {!project && (
                  <span className="text-[11px] text-slate-500 flex items-center gap-1.5 px-1">
                    <FileCode2 className="w-3.5 h-3.5" />
                    Source Files (Build के बाद यहाँ दिखाई देंगी)
                  </span>
                )}
              </div>

              {/* Editor vs Terminal Toggle, Tree Toggle & Copy */}
              <div className="flex items-center gap-1.5">
                {bottomTab === 'editor' && (
                  <button
                    type="button"
                    onClick={() => setShowFileTree((prev) => !prev)}
                    className={`p-1 rounded-lg bg-[#08090C] border border-[#262935] text-slate-300 hover:text-white cursor-pointer`}
                    title={showFileTree ? 'फ़ाइल ट्री छुपाएं' : 'फ़ाइल ट्री दिखाएं'}
                  >
                    {showFileTree ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeftOpen className="w-3.5 h-3.5" />}
                  </button>
                )}

                <div className="flex items-center bg-[#08090C] border border-[#262935] rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => setBottomTab('editor')}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                      bottomTab === 'editor' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    कोड एडिटर
                  </button>
                  <button
                    type="button"
                    onClick={() => setBottomTab('terminal')}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                      bottomTab === 'terminal' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Terminal className="w-3 h-3" />
                    <span>कंसोल</span>
                    {errorCount > 0 && (
                      <span className="w-3.5 h-3.5 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                        {errorCount}
                      </span>
                    )}
                  </button>
                </div>

                {activeFile && bottomTab === 'editor' && (
                  <button
                    type="button"
                    onClick={handleCopyFile}
                    className="px-2 py-1 rounded-lg bg-[#08090C] border border-[#262935] text-[10px] text-slate-300 hover:text-white flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    {copiedPath === activeFile.path ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Inline New File Creator Bar */}
            {isCreatingFile && (
              <div className="px-3 py-2 bg-[#0c0f16] border-b border-[#262935] flex items-center gap-2 animate-fadeIn">
                <span className="text-[11px] text-slate-400 font-mono">नाम:</span>
                <input
                  type="text"
                  value={newFileNameInput}
                  onChange={(e) => setNewFileNameInput(e.target.value)}
                  placeholder="e.g. style.css, script.js, utils.ts, data.json"
                  className="flex-1 px-2.5 py-1 rounded bg-[#08090C] border border-[#262935] text-xs text-white focus:outline-none focus:border-emerald-400 font-mono"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateNewFile();
                    else if (e.key === 'Escape') setIsCreatingFile(false);
                  }}
                  autoFocus
                />
                <button
                  type="button"
                  onClick={handleCreateNewFile}
                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                >
                  बनाएं
                </button>
                <button
                  type="button"
                  onClick={() => setIsCreatingFile(false)}
                  className="px-2 py-1 rounded text-slate-400 hover:text-white text-xs cursor-pointer"
                >
                  रद्द करें
                </button>
              </div>
            )}

            {/* Editor (with Collapsible File Tree + Line Numbers) OR Terminal Display */}
            {bottomTab === 'editor' ? (
              <div className="flex-1 flex min-h-[260px] overflow-hidden bg-[#090b10]">
                {showFileTree && (
                  <aside className="w-36 sm:w-44 shrink-0 border-r border-[#202430] bg-[#0b0e14] flex flex-col overflow-y-auto p-1.5 space-y-0.5">
                    <div className="px-1.5 py-1 text-[9px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <FolderTree className="w-3 h-3 text-emerald-400" />
                      <span>Files ({project?.files?.length || 0})</span>
                    </div>
                    {(project?.files || []).map((f) => {
                      const isSel = activeFile?.path === f.path;
                      return (
                        <button
                          key={`tree-${f.path}`}
                          type="button"
                          onClick={() => setActiveFilePath(f.path)}
                          className={`w-full px-2 py-1.5 rounded-lg text-left text-[10px] font-mono truncate flex items-center gap-1.5 cursor-pointer transition-colors ${
                            isSel
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold'
                              : 'text-slate-400 hover:text-slate-200 hover:bg-[#131722]'
                          }`}
                          title={f.path}
                        >
                          <FileCode2 className="w-3 h-3 shrink-0" />
                          <span className="truncate">{f.path}</span>
                        </button>
                      );
                    })}
                    {!project && (
                      <div className="px-1.5 py-2 text-[10px] text-slate-600">
                        बिल्ड के बाद फ़ाइलें यहाँ दिखेंगी
                      </div>
                    )}
                  </aside>
                )}

                <div className="flex-1 flex min-w-0 overflow-hidden relative">
                  <div
                    ref={gutterRef}
                    aria-hidden="true"
                    className="w-9 sm:w-10 shrink-0 py-3 px-1.5 bg-[#07090d] border-r border-[#1c202c] text-right font-mono text-[10px] leading-relaxed text-slate-600 select-none overflow-hidden"
                  >
                    {Array.from({ length: Math.max(12, (activeFile?.content || '').split('\n').length) }, (_, idx) => (
                      <div key={idx + 1}>{idx + 1}</div>
                    ))}
                  </div>
                  <textarea
                    value={activeFile?.content || ''}
                    onChange={(e) => handleEditActiveFile(e.target.value)}
                    onScroll={(e) => {
                      if (gutterRef.current) {
                        gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                      }
                    }}
                    spellCheck={false}
                    placeholder="// कोड यहाँ संपादित करें — index.html, style.css, या script.js में बदलाव तुरंत दाईं ओर लाइव दिखेगा!"
                    className="flex-1 w-full p-3 bg-[#090b10] text-slate-200 font-mono text-[11px] leading-relaxed focus:outline-none resize-none min-h-[260px]"
                  />
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col bg-[#07090e] p-3 font-mono text-xs overflow-hidden min-h-[260px]">
                <div className="flex items-center justify-between pb-2 border-b border-[#1f2433] mb-2 text-slate-400 text-[11px]">
                  <span className="flex items-center gap-1.5 text-cyan-400 font-semibold">
                    <Terminal className="w-3.5 h-3.5" />
                    <span>In-Browser Developer Terminal & Live Console</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-slate-500">
                      {consoleLogs.length} संदेश
                    </span>
                    <button
                      type="button"
                      onClick={() => setConsoleLogs([])}
                      className="px-2 py-0.5 rounded bg-[#111318] border border-[#262935] hover:border-slate-500 text-slate-300 text-[10px] cursor-pointer"
                    >
                      कंसोल साफ करें (Clear)
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 select-text">
                  {consoleLogs.length === 0 ? (
                    <div className="text-slate-500 text-center py-6 text-[11px] space-y-1">
                      <div>कोई कंसोल लॉग नहीं। प्रीव्यू में कोड रन होते ही `console.log` और एरर्स यहाँ दिखाई देंगे।</div>
                      <div className="text-[10px] text-cyan-400/80 font-mono">टर्मिनल कमांड आज़माएं: help • ls • cat index.html • fix • ai &lt;prompt&gt; • clear</div>
                    </div>
                  ) : (
                    consoleLogs.map((log) => (
                      <div
                        key={log.id}
                        className={`p-1.5 rounded-lg border text-[11px] leading-relaxed flex items-start gap-2 ${
                          log.level === 'error'
                            ? 'bg-rose-950/40 border-rose-500/30 text-rose-300'
                            : log.level === 'warn'
                            ? 'bg-amber-950/40 border-amber-500/30 text-amber-300'
                            : 'bg-[#0d1017] border-[#1f2433] text-slate-300'
                        }`}
                      >
                        <span className="text-[10px] text-slate-500 shrink-0 select-none">
                          {log.time}
                        </span>
                        <span
                          className={`text-[9px] font-black uppercase px-1 rounded shrink-0 ${
                            log.level === 'error'
                              ? 'bg-rose-600 text-white'
                              : log.level === 'warn'
                              ? 'bg-amber-600 text-white'
                              : 'bg-cyan-950 text-cyan-300 border border-cyan-500/40'
                          }`}
                        >
                          {log.level}
                        </span>
                        <span className="flex-1 break-all whitespace-pre-wrap">{log.text}</span>
                      </div>
                    ))
                  )}
                </div>

                {/* 1-Click AI Auto-Fix Runtime Errors Banner */}
                {errorCount > 0 && project && (
                  <div className="mt-2 p-2 rounded-xl bg-rose-950/60 border border-rose-500/40 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-rose-200 flex items-center gap-1.5">
                      <Bug className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span>{errorCount} runtime error(s) detected in live preview</span>
                    </span>
                    <button
                      type="button"
                      disabled={isBuilding}
                      onClick={() => handleBuildProject('Inspect runtime console errors above and repair the project cleanly with zero console errors.', buildTarget, 'fix')}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Wrench className="w-3 h-3" />
                      <span>AI Auto-Fix</span>
                    </button>
                  </div>
                )}

                {/* Replit-style Interactive Terminal Command Bar */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const rawCmd = terminalCmd.trim();
                    if (!rawCmd) return;
                    const nowStr = new Date().toLocaleTimeString();
                    const appendLog = (level: 'log' | 'info' | 'warn' | 'error', text: string) => {
                      setConsoleLogs((prev) => [
                        ...prev.slice(-120),
                        { id: `term-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, level, text, time: nowStr },
                      ]);
                    };
                    appendLog('info', `$ ${rawCmd}`);
                    setTerminalCmd('');
                    const lower = rawCmd.toLowerCase();
                    if (lower === 'clear') {
                      setConsoleLogs([]);
                    } else if (lower === 'help') {
                      appendLog('log', 'Commands: ls (list files) | cat <path> (inspect file) | fix (AI auto-fix errors) | ai <instruction> (modify project with AI) | clear');
                    } else if (lower === 'ls') {
                      appendLog('log', (project?.files || []).map((f) => `${f.path} (${f.content.length} chars)`).join('\n') || '(no project loaded)');
                    } else if (lower.startsWith('cat ')) {
                      const targetPath = rawCmd.slice(4).trim();
                      const match = project?.files.find((f) => f.path === targetPath || f.path.endsWith(targetPath));
                      appendLog(match ? 'log' : 'warn', match ? match.content.slice(0, 1200) : `File not found: ${targetPath}`);
                    } else if (lower === 'fix') {
                      if (project) handleBuildProject('Fix runtime errors and polish project.', buildTarget, 'fix');
                      else appendLog('warn', 'Build or open a project first before running fix.');
                    } else if (lower.startsWith('ai ')) {
                      const inst = rawCmd.slice(3).trim();
                      if (inst) handleBuildProject(inst, buildTarget, project ? 'refine' : 'build');
                    } else {
                      appendLog('warn', `Unknown command "${rawCmd}". Type "help" for available commands.`);
                    }
                  }}
                  className="mt-2 pt-2 border-t border-[#1f2433] flex items-center gap-2"
                >
                  <span className="text-emerald-400 font-bold text-[11px] select-none">$</span>
                  <input
                    type="text"
                    value={terminalCmd}
                    onChange={(e) => setTerminalCmd(e.target.value)}
                    placeholder="टर्मिनल कमांड (help, ls, cat index.html, fix, ai <prompt>)..."
                    className="flex-1 bg-transparent text-[11px] text-slate-200 placeholder-slate-600 focus:outline-none font-mono"
                  />
                  <button
                    type="submit"
                    className="px-2 py-1 rounded bg-[#111318] border border-[#262935] hover:border-cyan-500/50 text-cyan-300 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Send className="w-3 h-3" />
                    <span>Run</span>
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT PANE: Live Preview Stage (Mobile Phone View / Desktop / Slides) */}
        <div className="lg:col-span-7 rounded-2xl bg-[#111318] border border-[#262935] flex flex-col overflow-hidden min-h-[540px] shadow-2xl">
          <div className="px-3.5 py-2.5 border-b border-[#262935] bg-[#0d1017] flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-bold text-slate-100">लाइव प्रीव्यू स्टेज</span>
              {project?.slides && project.slides.length > 0 && (
                <div className="flex items-center bg-[#08090C] border border-[#262935] rounded-lg p-0.5 ml-1">
                  <button
                    type="button"
                    onClick={() => setStageView('preview')}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                      stageView === 'preview' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    HTML Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setStageView('slides')}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                      stageView === 'slides' ? 'bg-amber-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Slides ({project.slides.length})
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {project && stageView === 'preview' && sandpackConfig.canRunInSandpack && (
                <div className="flex items-center bg-[#08090C] border border-[#262935] rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setExecutionMode('html5');
                      setRuntimeError(null);
                    }}
                    className={`px-2 py-1 rounded-md text-[10px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                      executionMode === 'html5' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                    title="Fast Standalone HTML5 / Canvas / Three.js Sandbox"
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
                    className={`px-2 py-1 rounded-md text-[10px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                      executionMode === 'sandpack' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                    title={`Sandpack Live In-Browser Bundler (${sandpackConfig.template})`}
                  >
                    <Package className="w-3 h-3" />
                    <span>Sandpack ({sandpackConfig.template})</span>
                  </button>
                </div>
              )}

              <div className="flex items-center bg-[#08090C] border border-[#262935] rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewMode('mobile')}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    previewMode === 'mobile' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                  title="Mobile Phone View (340px)"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('tablet')}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    previewMode === 'tablet' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                  title="Tablet View (768px)"
                >
                  <Tablet className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('desktop')}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    previewMode === 'desktop' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                  title="Desktop Full View"
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setRuntimeError(null);
                  setPreviewKey((k) => k + 1);
                }}
                className="p-1.5 rounded-lg bg-[#08090C] border border-[#262935] text-slate-300 hover:text-white cursor-pointer"
                title="Refresh Live Preview"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setIsFullscreen((f) => !f)}
                className="p-1.5 rounded-lg bg-[#08090C] border border-[#262935] text-slate-300 hover:text-white cursor-pointer"
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Preview'}
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* 1-Click Runtime Error Auto-Fix Banner (HTML5 postMessage + SandpackConsole) */}
          {runtimeError && project && (
            <div className="mx-3 mt-2.5 p-2.5 rounded-xl bg-gradient-to-r from-rose-950/90 via-red-950/80 to-slate-900 border border-rose-500/50 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200 shadow-lg">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <span className="font-bold text-rose-300">रनटाइम एरर (Runtime Error): </span>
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
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer shrink-0 shadow-md"
              >
                <Wrench className={`w-3.5 h-3.5 ${isBuilding ? 'animate-spin' : ''}`} />
                <span>{isBuilding ? 'ठीक हो रहा है...' : '🔧 Auto-Fix Error'}</span>
              </button>
            </div>
          )}

          <div
            className={`flex-1 bg-[#08090C] flex items-center justify-center p-3 overflow-auto ${
              isFullscreen ? 'fixed inset-0 z-50 bg-[#08090C] p-4' : ''
            }`}
          >
            {isFullscreen && (
              <button
                type="button"
                onClick={() => setIsFullscreen(false)}
                className="fixed top-4 right-4 z-50 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>बंद करें</span>
              </button>
            )}

            {project && projectValidation && (projectValidation.errors.length > 0 || projectValidation.warnings.length > 0) && (
              <div
                className={`w-full max-w-4xl mb-3 px-3 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                  projectValidation.errors.length > 0
                    ? 'bg-rose-950/55 border-rose-500/40 text-rose-100'
                    : 'bg-amber-950/45 border-amber-500/35 text-amber-100'
                }`}
              >
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="font-semibold flex items-center gap-1.5">
                    <Bug className={`w-3.5 h-3.5 shrink-0 ${projectValidation.errors.length > 0 ? 'text-rose-400' : 'text-amber-400'}`} />
                    <span>
                      {projectValidation.errors.length} error(s), {projectValidation.warnings.length} warning(s) detected before preview
                    </span>
                  </span>
                  <div className="text-[10px] opacity-85 truncate">
                    {[...projectValidation.errors, ...projectValidation.warnings]
                      .slice(0, 3)
                      .map((issue) => `${issue.file}${issue.line ? `:${issue.line}` : ''} — ${issue.message}`)
                      .join(' | ')}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isBuilding}
                  onClick={() => {
                    const details = [...projectValidation.errors, ...projectValidation.warnings]
                      .slice(0, 8)
                      .map((issue) => `[${issue.severity}] ${issue.file}${issue.line ? `:${issue.line}` : ''}: ${issue.message}`)
                      .join('\n');
                    handleBuildProject(
                      'दिए गए pre-preview validation errors और warnings ठीक करें और पूरा प्रोजेक्ट बिना किसी त्रुटि के चलाने योग्य बनाएं।',
                      buildTarget,
                      'fix',
                      details
                    );
                  }}
                  className={`px-2.5 py-1 rounded-lg disabled:opacity-50 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0 ${
                    projectValidation.errors.length > 0 ? 'bg-rose-600 hover:bg-rose-500' : 'bg-amber-600 hover:bg-amber-500'
                  }`}
                >
                  <Wrench className="w-3 h-3" />
                  <span>Auto-Repair</span>
                </button>
              </div>
            )}

            {!project ? (
              <div className="text-center max-w-md space-y-3 p-6">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-emerald-500/20 to-cyan-500/20 border border-emerald-500/30 flex items-center justify-center">
                  <Rocket className="w-7 h-7 text-emerald-400" />
                </div>
                <h2 className="text-base font-bold text-white">Replit & Google AI Studio स्टाइल डेवलपमेंट लैब्स तैयार है</h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  ऊपर समर्थित कोडिंग मॉडल्स (Laguna XS, GPT-OSS 120B/20B, Hydrogen, Kimi, Nemotron) में से चुनें, अपना विचार लिखें और <b>Build App</b> दबाएं।
                  यहाँ Sandpack Live React/TS/NPM बंडलर, तेज़ HTML5/Canvas/3D प्रीव्यू, मल्टी-फ़ाइल एडिटर, इन-ब्राउज़र टर्मिनल, Android APK `.zip` बंडल और 1-क्लिक Auto-Fix Error सुविधा उपलब्ध है।
                </p>
              </div>
            ) : stageView === 'slides' && project.slides && project.slides.length > 0 ? (
              <div className="w-full max-w-2xl bg-[#111318] border border-[#262935] rounded-2xl overflow-hidden shadow-2xl">
                <div className="p-6 sm:p-8 min-h-[320px] bg-gradient-to-br from-[#131722] to-[#0b0d14] space-y-4">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300 bg-amber-500/15 px-2.5 py-1 rounded-lg border border-amber-500/30">
                    Slide {activeSlideIdx + 1} / {project.slides.length}
                  </span>
                  <h3 className="text-xl font-bold text-white">
                    {project.slides[activeSlideIdx]?.title}
                  </h3>
                  <ul className="space-y-2.5 text-sm text-slate-300 list-disc pl-5">
                    {(project.slides[activeSlideIdx]?.bullets || []).map((b, idx) => (
                      <li key={idx}>{b}</li>
                    ))}
                  </ul>
                </div>
                <div className="px-4 py-3 border-t border-[#262935] flex items-center justify-between bg-[#0b0d13]">
                  <button
                    type="button"
                    disabled={activeSlideIdx === 0}
                    onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
                    className="px-3 py-1.5 rounded-xl bg-[#181c26] border border-[#2a3040] disabled:opacity-40 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    disabled={activeSlideIdx >= project.slides.length - 1}
                    onClick={() => setActiveSlideIdx((i) => Math.min((project.slides?.length || 1) - 1, i + 1))}
                    className="px-3 py-1.5 rounded-xl bg-[#181c26] border border-[#2a3040] disabled:opacity-40 text-xs font-semibold flex items-center gap-1 cursor-pointer"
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
                    ? 'w-[360px] max-w-full rounded-[30px] border-[5px] border-[#1f2433] bg-black shadow-2xl overflow-hidden p-1'
                    : previewMode === 'tablet'
                    ? 'w-[768px] max-w-full rounded-[22px] border-[4px] border-[#1f2433] bg-black shadow-2xl overflow-hidden p-1'
                    : 'w-full'
                }
              >
                <SandpackRunner
                  config={sandpackConfig}
                  height={isFullscreen ? 'calc(100vh - 150px)' : previewMode === 'mobile' ? 560 : 520}
                  showConsole={showSandpackConsole}
                  onToggleConsole={() => setShowSandpackConsole((s) => !s)}
                  onRuntimeError={setRuntimeError}
                  onConsoleLogs={(spLogs: SandpackConsoleEntry[]) => {
                    setConsoleLogs(spLogs);
                  }}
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
              </div>
            ) : previewMode === 'mobile' ? (
              <div className="w-[340px] max-w-full h-[640px] max-h-[82vh] rounded-[34px] border-[6px] border-[#1f2433] bg-black shadow-2xl overflow-hidden flex flex-col">
                <div className="h-5 bg-[#0e1118] border-b border-[#1f2433] flex items-center justify-center">
                  <div className="w-16 h-1.5 rounded-full bg-[#2a3042]" />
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
              <div className="w-[768px] max-w-full h-[620px] max-h-[82vh] rounded-[24px] border-[5px] border-[#1f2433] bg-black shadow-2xl overflow-hidden flex flex-col">
                <div className="h-4 bg-[#0e1118] border-b border-[#1f2433] flex items-center justify-center">
                  <div className="w-12 h-1 rounded-full bg-[#2a3042]" />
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
                className={`w-full rounded-xl border border-[#262935] bg-[#0c0e14] ${
                  isFullscreen ? 'h-[calc(100vh-32px)]' : 'h-[580px]'
                }`}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
