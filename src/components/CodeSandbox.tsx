/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * OmniAgent Code Sandbox — Resizable IDE Preview & Diff Auto-Fix Component
 */
import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { Language, CodeSimulationResult } from '../types';
import { UI_STRINGS } from '../data/translations';
import { useI18n } from '../i18n';
import { prepareRunnableHtmlDocument } from '../utils/widgetRuntime';
import {
  buildSandpackConfigFromSnippet,
  ExecutionRuntimeMode,
} from '../utils/sandpackAdapter';
import { buildProjectZipWithJsZip } from '../utils/projectPackager';
import { triggerBlobDownload } from '../utils/fileDownload';
import { SandpackRunner } from './SandpackRunner';
import { IdeCodeEditor, IdeDiffEditor } from './IdeMonacoEditor';
import { getFirebaseAuthHeaders, toSafeCredentialHeader } from '../lib/firebase';
import {
  appendCapturedPreviewError,
  formatRuntimeErrorForRepair,
  isAllowedPreviewSource,
  parsePreviewPostMessage,
  pushRollbackSnapshot,
  type CapturedPreviewError,
} from '../lib/previewTelemetry';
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
  Monitor,
  Tablet,
  Smartphone,
  FileArchive,
  GitCompare,
  Undo2,
  Columns2,
} from 'lucide-react';
import { apiUrl } from '../lib/apiBase';

interface CodeSandboxProps {
  code: string;
  language: Language;
  codeLanguage?: string;
  onCodeFixed?: (fixedCode: string, previousCode: string) => void;
  onCodeChange?: (nextCode: string, previousCode: string) => void;
}

interface PendingSandboxFix {
  previousCode: string;
  proposedCode: string;
}

type SandboxViewTab = 'code' | 'preview' | 'console';

function readCustomKeyHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const raw = localStorage.getItem('tatva_ai_settings');
    if (raw) {
      const s = JSON.parse(raw) as Record<string, unknown>;
      const gem = toSafeCredentialHeader(s.geminiApiKey);
      const grq = toSafeCredentialHeader(s.groqApiKey);
      const nvd = toSafeCredentialHeader(s.nvidiaApiKey);
      const opr = toSafeCredentialHeader(s.openrouterApiKey);
      const srv = toSafeCredentialHeader(s.sarvamApiKey);
      const cfa = toSafeCredentialHeader(s.cloudflareAccountId);
      const cft = toSafeCredentialHeader(s.cloudflareApiToken);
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
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [fixBannerMsg, setFixBannerMsg] = useState<string | null>(null);
  const [pendingFix, setPendingFix] = useState<PendingSandboxFix | null>(null);
  const [rollbackHistory, setRollbackHistory] = useState<string[]>([]);
  const [simulationResult, setSimulationResult] = useState<CodeSimulationResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [capturedErrors, setCapturedErrors] = useState<CapturedPreviewError[]>([]);
  const [iframeKey, setIframeKey] = useState(1);
  const [deviceFrame, setDeviceFrame] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [splitView, setSplitView] = useState(false);

  useEffect(() => {
    setEditableCode(code);
    setRuntimeError(null);
    setCapturedErrors([]);
    setFixBannerMsg(null);
    setPendingFix(null);
    setRollbackHistory([]);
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

  const canPreviewHtml =
    isHtml || sandpackConfig.template === 'react-ts' || sandpackConfig.template === 'react';
  const canShowLivePreview = canPreviewHtml || sandpackConfig.canRunInSandpack;

  const [runtimeMode, setRuntimeMode] = useState<ExecutionRuntimeMode>(sandpackConfig.recommendedMode);
  const [activeTab, setActiveTab] = useState<SandboxViewTab>(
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
  const capturedErrorsRef = useRef<CapturedPreviewError[]>([]);
  capturedErrorsRef.current = capturedErrors;

  useEffect(() => {
    return () => {
      simAbortRef.current?.abort();
      fixAbortRef.current?.abort();
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const handleIframeErrorMsg = (e: MessageEvent) => {
      if (!isAllowedPreviewSource(e.source, [previewIframeRef.current?.contentWindow])) {
        return;
      }
      const parsed = parsePreviewPostMessage(e.data);
      if (!parsed) return;

      if (parsed.kind === 'error') {
        setCapturedErrors((prev) => appendCapturedPreviewError(prev, parsed.payload, 10));
        setRuntimeError(parsed.displayText);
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
    window.addEventListener('message', handleIframeErrorMsg);
    return () => window.removeEventListener('message', handleIframeErrorMsg);
  }, []);

  const { t: ti } = useI18n();
  const t = UI_STRINGS[language];

  const virtualFilePath = isHtml
    ? 'index.html'
    : sandpackConfig.template === 'react-ts'
    ? 'src/App.tsx'
    : sandpackConfig.template === 'react'
    ? 'src/App.js'
    : `snippet.${(codeLanguage || 'js').toLowerCase()}`;

  const preparedPreviewHtml = useMemo(
    () =>
      canPreviewHtml
        ? prepareRunnableHtmlDocument(editableCode, {
            title: ti('codeSandbox.sandboxLivePreview'),
            enableConsoleBridge: false,
            includeBlankWatchdog: true,
          })
        : '',
    [editableCode, canPreviewHtml, ti]
  );

  const handleCopy = () => {
    navigator.clipboard.writeText(pendingFix ? pendingFix.proposedCode : editableCode);
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  const handleExportZip = async () => {
    if (isExportingZip) return;
    setIsExportingZip(true);
    try {
      const entries = [{ path: virtualFilePath, name: virtualFilePath, content: editableCode }];
      if (isHtml && virtualFilePath !== 'index.html') {
        entries.push({ path: 'index.html', name: 'index.html', content: preparedPreviewHtml || editableCode });
      }
      const blob = await buildProjectZipWithJsZip(entries);
      triggerBlobDownload(blob, 'omniagent_sandbox_project.zip');
    } catch {
      setFixBannerMsg(ti('codeSandbox.exportZipFailed'));
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleRunSimulation = async () => {
    simAbortRef.current?.abort();
    const ctrl = new AbortController();
    simAbortRef.current = ctrl;
    setIsRunning(true);
    setActiveTab('console');
    try {
      const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({}));
      const response = await fetch(apiUrl('/api/agent/simulate-code'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...fbHeaders },
        body: JSON.stringify({ code: editableCode }),
        signal: ctrl.signal,
      });
      const data = (await response.json().catch(() => null)) as CodeSimulationResult & { error?: string } | null;
      if (!response.ok || !data || data.status === 'error') {
        setSimulationResult({
          output: data?.error || ti('codeSandbox.simulationFailedHttp', { status: response.status }),
          status: 'error',
          complexity: data?.complexity || { time: ti('codeSandbox.unknown'), space: ti('codeSandbox.unknown') },
          securityScore: data?.securityScore || 'Warning',
          analysis: data?.analysis || ti('codeSandbox.executionEngineError'),
        });
        return;
      }
      setSimulationResult(data);
    } catch (err: unknown) {
      const errObj = err instanceof Error ? err : null;
      if (errObj?.name === 'AbortError') return;
      setSimulationResult({
        output: ti('codeSandbox.simulationConnectError'),
        status: 'error',
        complexity: { time: ti('codeSandbox.unknown'), space: ti('codeSandbox.unknown') },
        securityScore: 'Warning',
        analysis: errObj?.message || ti('codeSandbox.networkExecutionError'),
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
        const structuredErrLogs =
          capturedErrorsRef.current.length > 0
            ? formatRuntimeErrorForRepair(capturedErrorsRef.current, editableCode) || errText
            : errText;

        const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({}));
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
            errorLogs: structuredErrLogs,
            existingFiles: [
              {
                path: virtualFilePath,
                language: codeLanguage || (isHtml ? 'html' : 'tsx'),
                content: editableCode,
              },
            ],
          }),
        });

        const data = (await response.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          project?: {
            files?: Array<{ path: string; content: string }>;
            previewHtml?: string;
          };
        } | null;
        if (!response.ok || !data?.ok || !data?.project) {
          throw new Error(data?.error || ti('codeSandbox.autoFixFailedHttp', { status: response.status }));
        }

        const fixedFiles = Array.isArray(data.project.files) ? data.project.files : [];
        const preferredFile = isHtml
          ? fixedFiles.find((f) => f.path.endsWith('.html'))
          : fixedFiles.find((f) => /\.(?:tsx|jsx|ts|js)$/i.test(f.path)) || fixedFiles[0];
        const fixedCode =
          (isHtml ? data.project.previewHtml : preferredFile?.content) ||
          preferredFile?.content ||
          data.project.previewHtml;

        if (fixedCode && fixedCode.trim()) {
          setPendingFix({
            previousCode: editableCode,
            proposedCode: fixedCode,
          });
          setActiveTab('code');
          setFixBannerMsg(ti('codeSandbox.reviewAutoFixDiff'));
        }
      } catch (err: unknown) {
        const errObj = err instanceof Error ? err : null;
        if (errObj?.name !== 'AbortError') {
          setFixBannerMsg(errObj?.message || ti('codeSandbox.autoFixFailed'));
        }
      } finally {
        setIsAutoFixing(false);
      }
    },
    [editableCode, isHtml, codeLanguage, isAutoFixing, virtualFilePath, ti]
  );

  const handleAcceptFix = () => {
    if (!pendingFix) return;
    const { previousCode, proposedCode } = pendingFix;
    setRollbackHistory((prev) => pushRollbackSnapshot(prev, previousCode, 5));
    setEditableCode(proposedCode);
    setPendingFix(null);
    setRuntimeError(null);
    setCapturedErrors([]);
    setIframeKey((k) => k + 1);
    onCodeFixed?.(proposedCode, previousCode);
    onCodeChange?.(proposedCode, previousCode);
    setFixBannerMsg(ti('codeSandbox.autoFixed'));
  };

  const handleRestorePreviousCode = () => {
    if (rollbackHistory.length === 0) return;
    const prevSnapshot = rollbackHistory[rollbackHistory.length - 1];
    const currentSnapshot = editableCode;
    setRollbackHistory((prev) => prev.slice(0, -1));
    setEditableCode(prevSnapshot);
    setPendingFix(null);
    setRuntimeError(null);
    setCapturedErrors([]);
    setIframeKey((k) => k + 1);
    onCodeFixed?.(prevSnapshot, currentSnapshot);
    onCodeChange?.(prevSnapshot, currentSnapshot);
    setFixBannerMsg(ti('codeSandbox.revertedFix'));
  };

  const handleRevertFix = () => {
    setPendingFix(null);
    setFixBannerMsg(ti('codeSandbox.revertedFix'));
  };

  const renderCodePanel = () => (
    <div className="flex flex-col h-full min-h-[300px] min-w-0 bg-[#090B10]">
      {pendingFix && (
        <div className="px-3 py-2 bg-amber-950/35 border-b border-amber-500/35 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <GitCompare className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span className="text-[11px] font-semibold text-amber-100 truncate">
              {ti('codeSandbox.diffTitle', { file: virtualFilePath })}
            </span>
          </div>
          {/* Accept Fix & Revert diff controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRevertFix}
              className="h-7 px-2 rounded border border-slate-600 bg-[#11151E] hover:bg-slate-800 text-slate-200 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Undo2 className="w-3 h-3" />
              <span>{ti('codeSandbox.revert')}</span>
            </button>
            <button
              type="button"
              onClick={handleAcceptFix}
              className="h-7 px-2.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Check className="w-3 h-3" />
              <span>{ti('codeSandbox.acceptFix')}</span>
            </button>
          </div>
        </div>
      )}
      <div className="flex-1 min-h-[280px] h-[340px] min-w-0 overflow-hidden">
        {pendingFix ? (
          <IdeDiffEditor
            original={pendingFix.previousCode}
            modified={pendingFix.proposedCode}
            filePath={virtualFilePath}
            language={codeLanguage}
          />
        ) : (
          <IdeCodeEditor
            value={editableCode}
            onChange={(nextVal) => {
              const prev = editableCode;
              setEditableCode(nextVal);
              onCodeChange?.(nextVal, prev);
            }}
            filePath={virtualFilePath}
            language={codeLanguage}
            ariaLabel={ti('codeSandbox.editFileAria', { file: virtualFilePath })}
          />
        )}
      </div>
    </div>
  );

  const renderPreviewPanel = () => (
    <div className="flex flex-col h-full min-h-[300px] min-w-0 bg-[#0B0E14] p-2.5 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 bg-[#090B10] border border-slate-800 rounded-md p-0.5">
          {sandpackConfig.canRunInSandpack && (
            <button
              type="button"
              onClick={() => {
                setRuntimeMode('sandpack');
                setRuntimeError(null);
              }}
              className={`px-2 py-1 rounded text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                runtimeMode === 'sandpack' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Package className="w-3 h-3" />
              <span>Sandpack</span>
            </button>
          )}
          {canPreviewHtml && (
            <button
              type="button"
              onClick={() => {
                setRuntimeMode('html5');
                setRuntimeError(null);
              }}
              className={`px-2 py-1 rounded text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                runtimeMode === 'html5' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Globe className="w-3 h-3" />
              <span>HTML5</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex items-center bg-[#090B10] border border-slate-800 rounded-md p-0.5">
            <button
              type="button"
              onClick={() => setDeviceFrame('desktop')}
              className={`p-1 rounded cursor-pointer ${
                deviceFrame === 'desktop' ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
              title={ti('codeSandbox.desktopPreview')}
              aria-label={ti('codeSandbox.desktopPreview')}
            >
              <Monitor className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setDeviceFrame('tablet')}
              className={`p-1 rounded cursor-pointer ${
                deviceFrame === 'tablet' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
              title={ti('codeSandbox.tabletPreview')}
              aria-label={ti('codeSandbox.tabletPreview')}
            >
              <Tablet className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setDeviceFrame('mobile')}
              className={`p-1 rounded cursor-pointer ${
                deviceFrame === 'mobile' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
              title={ti('codeSandbox.mobilePreview')}
              aria-label={ti('codeSandbox.mobilePreview')}
            >
              <Smartphone className="w-3 h-3" />
            </button>
          </div>

          {runtimeMode === 'html5' && (
            <button
              type="button"
              onClick={() => {
                setRuntimeError(null);
                setCapturedErrors([]);
                setIframeKey((k) => k + 1);
              }}
              className="h-7 px-2 rounded-md bg-[#131722] border border-slate-700 text-slate-300 hover:text-white text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span className="hidden sm:inline">{ti('codeSandbox.reload')}</span>
            </button>
          )}
        </div>
      </div>

      {runtimeError && (
        <div className="p-2 rounded-lg bg-rose-950/75 border border-rose-500/45 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-100 shrink-0">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <span className="font-semibold text-rose-200">{ti('codeSandbox.runtimeErrorLabel')}</span>
              <span className="font-mono text-[11px] break-all">{runtimeError}</span>
            </div>
          </div>
          <button
            type="button"
            disabled={isAutoFixing}
            onClick={() => handleAutoFixError(runtimeError)}
            className="h-7 px-2.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
          >
            <Wrench className={`w-3 h-3 ${isAutoFixing ? 'animate-spin' : ''}`} />
            <span>{isAutoFixing ? ti('codeSandbox.fixing') : ti('codeSandbox.aiAutoFix')}</span>
          </button>
        </div>
      )}

      <div className="flex-1 flex items-start justify-center overflow-auto min-h-[280px]">
        {runtimeMode === 'sandpack' && sandpackConfig.canRunInSandpack ? (
          <div
            className={
              deviceFrame === 'mobile'
                ? 'w-[360px] max-w-full rounded-xl border border-slate-700 overflow-hidden'
                : deviceFrame === 'tablet'
                ? 'w-[768px] max-w-full rounded-xl border border-slate-700 overflow-hidden'
                : 'w-full'
            }
          >
            <SandpackRunner
              config={sandpackConfig}
              height={320}
              onRuntimeError={setRuntimeError}
              onAutoFixError={handleAutoFixError}
              isFixing={isAutoFixing}
            />
          </div>
        ) : (
          <div
            className={`transition-all max-w-full ${
              deviceFrame === 'mobile'
                ? 'w-[360px] rounded-xl border-4 border-slate-800 overflow-hidden'
                : deviceFrame === 'tablet'
                ? 'w-[768px] rounded-xl border-4 border-slate-800 overflow-hidden'
                : 'w-full'
            }`}
          >
            <iframe
              ref={previewIframeRef}
              key={iframeKey}
              srcDoc={preparedPreviewHtml || editableCode}
              title={ti('codeSandbox.sandboxLivePreview')}
              sandbox="allow-scripts allow-forms allow-pointer-lock allow-modals"
              className="w-full h-80 border-0 rounded bg-[#0c0e14]"
            />
          </div>
        )}
      </div>
    </div>
  );

  const renderConsolePanel = () => (
    <div className="p-3 bg-[#090B10] text-xs space-y-2.5 min-h-[180px]">
      {!simulationResult && !runtimeError ? (
        <div className="text-slate-500 text-[11px] py-4">
          {ti('codeSandbox.consoleEmptyHint')}
        </div>
      ) : (
        <>
          {runtimeError && (
            <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-500/40 flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-rose-200 break-all">{runtimeError}</span>
              <button
                type="button"
                disabled={isAutoFixing}
                onClick={() => handleAutoFixError(runtimeError)}
                className="h-7 px-2.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Wrench className="w-3 h-3" />
                <span>{isAutoFixing ? ti('codeSandbox.fixing') : ti('codeSandbox.aiAutoFix')}</span>
              </button>
            </div>
          )}

          {simulationResult && (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-cyan-400" />
                  <span>{t.outputTitle}</span>
                </span>
                <span className="flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
                  <ShieldCheck className="w-3 h-3 text-emerald-400" />
                  <span>{simulationResult.securityScore === 'Warning' ? ti('codeSandbox.warning') : simulationResult.securityScore}</span>
                </span>
              </div>

              <div className="p-2.5 rounded-lg bg-black/80 font-mono text-cyan-300 text-[11px] whitespace-pre-wrap border border-slate-800 max-h-48 overflow-y-auto">
                {simulationResult.output}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div className="p-2 rounded bg-[#0D1017] border border-slate-800">
                  <span className="text-[10px] text-slate-400 flex items-center gap-1 mb-0.5">
                    <Clock className="w-3 h-3 text-amber-400" />
                    {t.timeComplexity}
                  </span>
                  <span className="font-mono font-semibold text-amber-300 tabular-nums">
                    {simulationResult.complexity.time}
                  </span>
                </div>

                <div className="p-2 rounded bg-[#0D1017] border border-slate-800">
                  <span className="text-[10px] text-slate-400 flex items-center gap-1 mb-0.5">
                    <HardDrive className="w-3 h-3 text-purple-400" />
                    {t.spaceComplexity}
                  </span>
                  <span className="font-mono font-semibold text-purple-300 tabular-nums">
                    {simulationResult.complexity.space}
                  </span>
                </div>

                <div className="col-span-2 sm:col-span-1 p-2 rounded bg-[#0D1017] border border-slate-800">
                  <span className="text-[10px] text-slate-400 block mb-0.5">
                    {ti('codeSandbox.insight')}
                  </span>
                  <span className="text-[11px] text-slate-300 line-clamp-2">
                    {simulationResult.analysis}
                  </span>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );

  return (
    <div className="my-4 rounded-xl border border-slate-800 bg-[#090B10] overflow-hidden shadow-lg w-full min-w-0">
      {/* Sandbox Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#0D1017] border-b border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold text-slate-100 truncate">{t.codeSandboxTitle}</span>
          <span className="hidden sm:inline text-[10px] font-mono text-slate-500 truncate">
            · {virtualFilePath}
          </span>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveTab('code')}
            className={`h-7 px-2 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer ${
              activeTab === 'code'
                ? 'bg-[#19202E] text-white border border-slate-700'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Code2 className="w-3 h-3" />
            <span>{ti('codeSandbox.tabCode')}</span>
          </button>

          {canShowLivePreview && (
            <button
              type="button"
              onClick={() => setActiveTab('preview')}
              className={`h-7 px-2 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'preview'
                  ? 'bg-[#19202E] text-cyan-300 border border-slate-700'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Eye className="w-3 h-3" />
              <span>{ti('codeSandbox.tabPreview')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveTab('console')}
            className={`h-7 px-2 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer ${
              activeTab === 'console'
                ? 'bg-[#19202E] text-amber-300 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Terminal className="w-3 h-3" />
            <span>{ti('codeSandbox.tabConsole')}</span>
          </button>

          {canShowLivePreview && (
            <button
              type="button"
              onClick={() => setSplitView((v) => !v)}
              className={`hidden md:flex h-7 px-2 rounded-md text-[11px] font-medium items-center gap-1 whitespace-nowrap cursor-pointer ${
                splitView
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-slate-800'
              }`}
              title={ti('codeSandbox.toggleSplitTitle')}
            >
              <Columns2 className="w-3 h-3" />
              <span>{ti('codeSandbox.split')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleRunSimulation}
            disabled={isRunning}
            className="h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Play className={`w-3 h-3 ${isRunning ? 'animate-spin' : ''}`} />
            <span>{isRunning ? t.runningCode : t.runCodeBtn}</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="h-7 px-2 rounded-md bg-[#131722] border border-slate-700/80 hover:bg-slate-800 text-slate-300 text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer"
            aria-label={t.copyBtn}
          >
            {copied ? (
              <Check className="w-3 h-3 text-emerald-400" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
          </button>

          <button
            type="button"
            disabled={isExportingZip}
            onClick={handleExportZip}
            className="h-7 px-2 rounded-md bg-[#131722] border border-slate-700/80 hover:border-emerald-500/50 text-emerald-300 text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
            title={ti('codeSandbox.exportZipTitle')}
            aria-label={ti('codeSandbox.exportZipTitle')}
          >
            <FileArchive className="w-3 h-3" />
            <span className="hidden sm:inline">.zip</span>
          </button>
        </div>
      </div>

      {(fixBannerMsg || (rollbackHistory.length > 0 && !pendingFix)) && (
        <div className="px-3 py-1.5 bg-emerald-950/45 border-b border-emerald-500/30 text-emerald-200 text-[11px] flex flex-wrap items-center justify-between gap-2">
          <span>{fixBannerMsg || ti('codeSandbox.autoFixed')}</span>
          {rollbackHistory.length > 0 && !pendingFix && (
            <button
              type="button"
              onClick={handleRestorePreviousCode}
              className="h-6 px-2 rounded border border-emerald-500/40 bg-[#11151E] hover:bg-slate-800 text-emerald-200 text-[10px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Undo2 className="w-3 h-3" />
              <span>{ti('artifactWidget.restorePrevious')}</span>
            </button>
          )}
        </div>
      )}

      {/* Desktop Resizable Split View OR Active Tab */}
      {splitView && canShowLivePreview ? (
        <div className="hidden md:block">
          <Group orientation="horizontal" className="min-h-[340px]">
            <Panel defaultSize="50%" minSize="25%" className="min-w-0 overflow-hidden">
              {renderCodePanel()}
            </Panel>
            <Separator className="w-[3px] bg-slate-800 hover:bg-emerald-500/70 transition-colors cursor-col-resize" />
            <Panel defaultSize="50%" minSize="25%" className="min-w-0 overflow-hidden">
              {renderPreviewPanel()}
            </Panel>
          </Group>
          {(simulationResult || runtimeError) && (
            <div className="border-t border-slate-800">{renderConsolePanel()}</div>
          )}
        </div>
      ) : null}

      <div className={splitView && canShowLivePreview ? 'md:hidden' : 'block'}>
        {activeTab === 'code' && renderCodePanel()}
        {activeTab === 'preview' && canShowLivePreview && renderPreviewPanel()}
        {activeTab === 'console' && renderConsolePanel()}
      </div>
    </div>
  );
};
