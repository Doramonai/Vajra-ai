/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * OmniAgent Code Sandbox & Live Simulation Component (Audited & Verified)
 */
import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Language, CodeSimulationResult } from '../types';
import { UI_STRINGS } from '../data/translations';
import { useI18n } from '../i18n';
import { prepareRunnableHtmlDocument } from '../utils/widgetRuntime';
import {
  buildSandpackConfigFromSnippet,
  ExecutionRuntimeMode,
} from '../utils/sandpackAdapter';
import { SandpackRunner } from './SandpackRunner';
import { getFirebaseAuthHeaders, toSafeCredentialHeader } from '../lib/firebase';
import {
  Play,
  Copy,
  Check,
  Terminal,
  Clock,
  HardDrive,
  ShieldCheck,
  Code2,
  Eye,
  AlertCircle,
  Wrench,
  Package,
  Globe,
  RotateCcw,
} from 'lucide-react';

import { apiUrl } from '../lib/apiBase';

interface CodeSandboxProps {
  code: string;
  language: Language;
  codeLanguage?: string;
  onCodeFixed?: (fixedCode: string, previousCode: string) => void;
  onCodeChange?: (nextCode: string, previousCode: string) => void;
}

function readCustomKeyHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const raw = localStorage.getItem('tatva_ai_settings');
    if (raw) {
      const s = JSON.parse(raw);
      const gem = toSafeCredentialHeader(s?.geminiApiKey);
      const grq = toSafeCredentialHeader(s?.groqApiKey);
      const nvd = toSafeCredentialHeader(s?.nvidiaApiKey);
      const opr = toSafeCredentialHeader(s?.openrouterApiKey);
      const srv = toSafeCredentialHeader(s?.sarvamApiKey);
      const cfa = toSafeCredentialHeader(s?.cloudflareAccountId);
      const cft = toSafeCredentialHeader(s?.cloudflareApiToken);
      if (gem) headers['x-gemini-api-key'] = gem;
      if (grq) headers['x-groq-api-key'] = grq;
      if (nvd) headers['x-nvidia-api-key'] = nvd;
      if (opr) headers['x-openrouter-api-key'] = opr;
      if (srv) headers['x-sarvam-api-key'] = srv;
      if (cfa) headers['x-cloudflare-account-id'] = cfa;
      if (cft) headers['x-cloudflare-api-token'] = cft;
    }
  } catch {
    // ignore storage read error
  }
  return headers;
}

export const CodeSandbox: React.FC<CodeSandboxProps> = ({
  code,
  language,
  codeLanguage,
  onCodeFixed,
  onCodeChange,
}) => {
  const [editableCode, setEditableCode] = useState(code);
  const [isRunning, setIsRunning] = useState(false);
  const [isAutoFixing, setIsAutoFixing] = useState(false);
  const [fixBannerMsg, setFixBannerMsg] = useState<string | null>(null);
  const [simulationResult, setSimulationResult] =
    useState<CodeSimulationResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [iframeKey, setIframeKey] = useState(1);

  useEffect(() => {
    setEditableCode(code);
    setRuntimeError(null);
    setFixBannerMsg(null);
  }, [code]);

  const trimmedCode = editableCode.trim();
  const isHtml =
    (codeLanguage || '').toLowerCase() === 'html' ||
    trimmedCode.startsWith('<') ||
    trimmedCode.includes('<!DOCTYPE') ||
    trimmedCode.includes('<html');

  const sandpackConfig = useMemo(
    () => buildSandpackConfigFromSnippet(editableCode, codeLanguage),
    [editableCode, codeLanguage]
  );

  const canPreviewHtml = isHtml || sandpackConfig.template === 'react-ts' || sandpackConfig.template === 'react';
  const canShowLivePreview = canPreviewHtml || sandpackConfig.canRunInSandpack;

  const [runtimeMode, setRuntimeMode] = useState<ExecutionRuntimeMode>(
    sandpackConfig.recommendedMode
  );
  const [activeTab, setActiveTab] = useState<'code' | 'sandbox' | 'preview'>(
    sandpackConfig.recommendedMode === 'sandpack' && sandpackConfig.canRunInSandpack
      ? 'preview'
      : 'code'
  );

  useEffect(() => {
    setRuntimeMode(sandpackConfig.recommendedMode);
  }, [sandpackConfig.recommendedMode]);

  const simAbortRef = useRef<AbortController | null>(null);
  const fixAbortRef = useRef<AbortController | null>(null);
  const previewIframeRef = useRef<HTMLIFrameElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      simAbortRef.current?.abort();
      fixAbortRef.current?.abort();
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Capture runtime errors strictly from this CodeSandbox's own HTML5 iframe
  useEffect(() => {
    const handleIframeErrorMsg = (e: MessageEvent) => {
      const targetWin = previewIframeRef.current?.contentWindow;
      if (!targetWin || e.source !== targetWin) return;
      if (e.data && e.data.type === 'WIDGET_RUNTIME_ERROR') {
        const msg =
          typeof e.data.error === 'string'
            ? e.data.error
            : JSON.stringify(e.data.error || 'Runtime error');
        setRuntimeError(msg);
      }
    };
    window.addEventListener('message', handleIframeErrorMsg);
    return () => window.removeEventListener('message', handleIframeErrorMsg);
  }, []);

  const { t: ti } = useI18n();
  const t = UI_STRINGS[language];
  const preparedPreviewHtml = useMemo(
    () =>
      canPreviewHtml
        ? prepareRunnableHtmlDocument(editableCode, {
            title: 'Sandbox Live Preview',
            enableConsoleBridge: false,
            includeBlankWatchdog: true,
          })
        : '',
    [editableCode, canPreviewHtml]
  );

  const handleCopy = () => {
    navigator.clipboard.writeText(editableCode);
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  const handleRunSimulation = async () => {
    simAbortRef.current?.abort();
    const ctrl = new AbortController();
    simAbortRef.current = ctrl;
    setIsRunning(true);
    setActiveTab('sandbox');
    try {
      const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({}));
      const response = await fetch(apiUrl('/api/agent/simulate-code'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...fbHeaders },
        body: JSON.stringify({ code: editableCode }),
        signal: ctrl.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.status === 'error') {
        setSimulationResult({
          output: data?.error || `Simulation failed (HTTP ${response.status})`,
          status: 'error',
          complexity: data?.complexity || { time: 'Unknown', space: 'Unknown' },
          securityScore: data?.securityScore || 'Warning',
          analysis: data?.analysis || 'Execution engine returned an error.',
        });
        return;
      }
      setSimulationResult(data);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setSimulationResult({
        output: 'Simulation failed to connect to execution engine.',
        status: 'error',
        complexity: { time: 'Unknown', space: 'Unknown' },
        securityScore: 'Warning',
        analysis: err?.message || 'Network or execution error',
      });
    } finally {
      setIsRunning(false);
    }
  };

  const handleAutoFixError = useCallback(
    async (errText: string) => {
      if (!errText || isAutoFixing) return;
      fixAbortRef.current?.abort();
      const ctrl = new AbortController();
      fixAbortRef.current = ctrl;
      setIsAutoFixing(true);
      setFixBannerMsg(null);
      try {
        const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({}));
        const filePath = isHtml
          ? 'index.html'
          : sandpackConfig.template === 'react-ts'
          ? 'src/App.tsx'
          : sandpackConfig.template === 'react'
          ? 'src/App.js'
          : 'index.js';

        const response = await fetch(apiUrl('/api/devlab/build'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...fbHeaders,
            ...readCustomKeyHeaders(),
          },
          signal: ctrl.signal,
          body: JSON.stringify({
            prompt:
              'Fix the runtime or syntax error in this snippet and return clean, complete, runnable code with zero errors.',
            buildTarget: isHtml ? 'web_app' : 'fullstack',
            action: 'fix',
            errorLogs: errText,
            existingFiles: [
              {
                path: filePath,
                language: codeLanguage || (isHtml ? 'html' : 'tsx'),
                content: editableCode,
              },
            ],
          }),
        });

        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.ok || !data?.project) {
          throw new Error(data?.error || `Auto-fix failed (HTTP ${response.status})`);
        }

        const fixedFiles: Array<{ path: string; content: string }> = Array.isArray(
          data.project.files
        )
          ? data.project.files
          : [];
        const preferredFile = isHtml
          ? fixedFiles.find((f) => f.path.endsWith('.html'))
          : fixedFiles.find((f) => /\.(?:tsx|jsx|ts|js)$/i.test(f.path)) || fixedFiles[0];
        const fixedCode =
          (isHtml ? data.project.previewHtml : preferredFile?.content) ||
          preferredFile?.content ||
          data.project.previewHtml;

        if (fixedCode && fixedCode.trim()) {
          const previousCode = editableCode;
          setEditableCode(fixedCode);
          onCodeFixed?.(fixedCode, previousCode);
          onCodeChange?.(fixedCode, previousCode);
          setRuntimeError(null);
          setIframeKey((k) => k + 1);
          setFixBannerMsg(ti('codeSandbox.autoFixed'));
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setFixBannerMsg(err?.message || 'Auto-fix failed');
        }
      } finally {
        setIsAutoFixing(false);
      }
    },
    [editableCode, isHtml, codeLanguage, isAutoFixing, sandpackConfig.template, ti, onCodeFixed, onCodeChange]
  );

  return (
    <div className="my-4 rounded-xl border border-amber-500/30 bg-slate-950 overflow-hidden shadow-lg">
      {/* Sandbox Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-900 border-b border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1 rounded bg-amber-500/20 text-amber-400 shrink-0">
            <Terminal className="w-4 h-4" />
          </div>
          <span className="text-xs font-bold text-amber-300 truncate">
            {t.codeSandboxTitle}
          </span>
          {sandpackConfig.detectedPackages.length > 0 && (
            <span className="hidden sm:inline text-[10px] font-mono text-cyan-300 truncate">
              · {sandpackConfig.detectedPackages.slice(0, 3).join(', ')}
            </span>
          )}
        </div>

        {/* Action Tabs & Buttons */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveTab('code')}
            className={`px-2 py-1 rounded text-xs font-medium transition-colors flex items-center gap-1 cursor-pointer ${
              activeTab === 'code'
                ? 'bg-slate-800 text-amber-300 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Code2 className="w-3 h-3" />
            Code
          </button>

          {canShowLivePreview && (
            <button
              type="button"
              onClick={() => setActiveTab('preview')}
              className={`px-2 py-1 rounded text-xs font-medium transition-colors flex items-center gap-1 cursor-pointer ${
                activeTab === 'preview'
                  ? 'bg-slate-800 text-cyan-300 border border-slate-700'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Eye className="w-3 h-3" />
              Preview
            </button>
          )}

          <button
            type="button"
            onClick={handleRunSimulation}
            disabled={isRunning}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-slate-950 font-bold text-xs shadow-sm transition-all disabled:opacity-50 cursor-pointer"
          >
            <Play className={`w-3 h-3 ${isRunning ? 'animate-spin' : ''}`} />
            {isRunning ? t.runningCode : t.runCodeBtn}
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition-colors cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span className="text-emerald-400">{t.copiedBtn}</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3 text-slate-400" />
                <span>{t.copyBtn}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      {activeTab === 'code' && (
        <div className="p-3 bg-slate-950 font-mono text-xs overflow-x-auto text-emerald-300 max-h-96">
          <pre>{editableCode}</pre>
        </div>
      )}

      {activeTab === 'preview' && canShowLivePreview && (
        <div className="p-2.5 bg-[#0d0f14] border-t border-[#262935] rounded-b-xl space-y-2">
          {/* Runtime Mode Switcher (Sandpack Live vs Fast HTML5 Sandbox) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 bg-[#08090C] border border-[#262935] rounded-lg p-0.5">
              {sandpackConfig.canRunInSandpack && (
                <button
                  type="button"
                  onClick={() => {
                    setRuntimeMode('sandpack');
                    setRuntimeError(null);
                  }}
                  className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                    runtimeMode === 'sandpack'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Package className="w-3 h-3" />
                  <span>Sandpack ({sandpackConfig.template})</span>
                </button>
              )}
              {canPreviewHtml && (
                <button
                  type="button"
                  onClick={() => {
                    setRuntimeMode('html5');
                    setRuntimeError(null);
                  }}
                  className={`px-2 py-1 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                    runtimeMode === 'html5'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Globe className="w-3 h-3" />
                  <span>HTML5 Sandbox</span>
                </button>
              )}
            </div>

            {runtimeMode === 'html5' && (
              <button
                type="button"
                onClick={() => {
                  setRuntimeError(null);
                  setIframeKey((k) => k + 1);
                }}
                className="px-2 py-1 rounded bg-[#151822] border border-[#262935] text-slate-300 hover:text-white text-[11px] flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reload</span>
              </button>
            )}
          </div>

          {fixBannerMsg && (
            <div className="px-3 py-2 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-xs">
              {fixBannerMsg}
            </div>
          )}

          {/* Runtime Error Banner with 1-Click Auto-Fix */}
          {runtimeError && (
            <div className="p-2.5 rounded-lg bg-rose-950/80 border border-rose-500/50 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <span className="font-bold text-rose-300">
                    {ti('codeSandbox.runtimeErrorLabel')}
                  </span>
                  <span className="font-mono text-[11px] break-all">{runtimeError}</span>
                </div>
              </div>
              <button
                type="button"
                disabled={isAutoFixing}
                onClick={() => handleAutoFixError(runtimeError)}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Wrench className={`w-3 h-3 ${isAutoFixing ? 'animate-spin' : ''}`} />
                <span>{isAutoFixing ? 'Fixing...' : '🔧 Auto-Fix Error'}</span>
              </button>
            </div>
          )}

          {runtimeMode === 'sandpack' && sandpackConfig.canRunInSandpack ? (
            <SandpackRunner
              config={sandpackConfig}
              height={340}
              onRuntimeError={setRuntimeError}
              onAutoFixError={handleAutoFixError}
              isFixing={isAutoFixing}
            />
          ) : (
            <iframe
              ref={previewIframeRef}
              key={iframeKey}
              srcDoc={preparedPreviewHtml || editableCode}
              title="Sandbox Live Preview"
              sandbox="allow-scripts allow-forms allow-pointer-lock allow-modals"
              className="w-full h-80 border-0 rounded bg-[#0c0e14]"
            />
          )}
        </div>
      )}

      {/* Sandbox Simulation Result Drawer */}
      {simulationResult && (
        <div className="p-3 border-t border-slate-800 bg-slate-900/90 text-xs">
          <div className="flex items-center justify-between mb-2">
            <span className="font-semibold text-slate-200 flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-cyan-400" />
              {t.outputTitle}
            </span>
            <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-950 text-emerald-300 border border-emerald-500/30">
              <ShieldCheck className="w-3 h-3 text-emerald-400" />
              {simulationResult.securityScore}
            </span>
          </div>

          {/* Console Output Terminal */}
          <div className="p-2.5 rounded-lg bg-black/80 font-mono text-cyan-300 text-[11px] whitespace-pre-wrap border border-slate-800 mb-2.5 max-h-48 overflow-y-auto">
            {simulationResult.output}
          </div>

          {/* Complexity Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <div className="p-2 rounded bg-slate-950 border border-slate-800">
              <span className="text-[10px] text-slate-400 flex items-center gap-1 mb-0.5">
                <Clock className="w-3 h-3 text-amber-400" />
                {t.timeComplexity}
              </span>
              <span className="font-mono font-bold text-amber-300">
                {simulationResult.complexity.time}
              </span>
            </div>

            <div className="p-2 rounded bg-slate-950 border border-slate-800">
              <span className="text-[10px] text-slate-400 flex items-center gap-1 mb-0.5">
                <HardDrive className="w-3 h-3 text-purple-400" />
                {t.spaceComplexity}
              </span>
              <span className="font-mono font-bold text-purple-300">
                {simulationResult.complexity.space}
              </span>
            </div>

            <div className="col-span-2 sm:col-span-1 p-2 rounded bg-slate-950 border border-slate-800">
              <span className="text-[10px] text-slate-400 block mb-0.5">
                {ti('codeSandbox.insight')}
              </span>
              <span className="text-[11px] text-slate-300 line-clamp-2">
                {simulationResult.analysis}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
