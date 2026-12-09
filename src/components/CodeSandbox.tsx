import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Language, CodeSimulationResult } from '../types';
import { UI_STRINGS } from '../data/translations';
import { prepareRunnableHtmlDocument } from '../utils/widgetRuntime';
import { getFirebaseAuthHeaders } from '../lib/firebase';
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
} from 'lucide-react';

interface CodeSandboxProps {
  code: string;
  language: Language;
}

export const CodeSandbox: React.FC<CodeSandboxProps> = ({ code, language }) => {
  const [isRunning, setIsRunning] = useState(false);
  const [simulationResult, setSimulationResult] =
    useState<CodeSimulationResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'code' | 'sandbox' | 'preview'>('code');
  const simAbortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      simAbortRef.current?.abort();
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const t = UI_STRINGS[language];
  const isHtml = code.trim().startsWith('<') || code.includes('<!DOCTYPE') || code.includes('<html');
  const preparedPreviewHtml = useMemo(
    () => (isHtml ? prepareRunnableHtmlDocument(code, { title: 'Sandbox Live Preview' }) : ''),
    [code, isHtml]
  );

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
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
      const response = await fetch('/api/agent/simulate-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...fbHeaders },
        body: JSON.stringify({ code }),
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

  return (
    <div className="my-4 rounded-xl border border-amber-500/30 bg-slate-950 overflow-hidden shadow-lg">
      {/* Sandbox Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-900 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <div className="p-1 rounded bg-amber-500/20 text-amber-400">
            <Terminal className="w-4 h-4" />
          </div>
          <span className="text-xs font-bold text-amber-300">
            {t.codeSandboxTitle}
          </span>
        </div>

        {/* Action Tabs & Buttons */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setActiveTab('code')}
            className={`px-2 py-1 rounded text-xs font-medium transition-colors flex items-center gap-1 ${
              activeTab === 'code'
                ? 'bg-slate-800 text-amber-300 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Code2 className="w-3 h-3" />
            Code
          </button>

          {isHtml && (
            <button
              onClick={() => setActiveTab('preview')}
              className={`px-2 py-1 rounded text-xs font-medium transition-colors flex items-center gap-1 ${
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
            onClick={handleRunSimulation}
            disabled={isRunning}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-slate-950 font-bold text-xs shadow-sm transition-all disabled:opacity-50"
          >
            <Play className={`w-3 h-3 ${isRunning ? 'animate-spin' : ''}`} />
            {isRunning ? t.runningCode : t.runCodeBtn}
          </button>

          <button
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition-colors"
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
          <pre>{code}</pre>
        </div>
      )}

      {activeTab === 'preview' && isHtml && (
        <div className="p-2 bg-[#0d0f14] border-t border-[#262935] rounded-b-xl min-h-[250px]">
          <iframe
            srcDoc={preparedPreviewHtml || code}
            title="Sandbox Live Preview"
            sandbox="allow-scripts allow-forms"
            className="w-full h-72 border-0 rounded"
          />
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
                {language === 'hi' ? 'विश्लेषण' : 'Insight'}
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
