/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  SandpackProvider,
  SandpackPreview,
  SandpackConsole,
  useErrorMessage,
  useSandpackConsole,
} from '@codesandbox/sandpack-react';
import { nightOwl } from '@codesandbox/sandpack-themes';
import { Terminal, AlertCircle, Wrench } from 'lucide-react';
import { SandpackConfigResult } from '../utils/sandpackAdapter';
import { useI18n } from '../i18n';

export interface SandpackConsoleEntry {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error';
  text: string;
  time: string;
}

interface SandpackRunnerProps {
  config: SandpackConfigResult;
  height?: number | string;
  showConsole?: boolean;
  onToggleConsole?: () => void;
  onRuntimeError?: (errorText: string | null) => void;
  onConsoleLogs?: (logs: SandpackConsoleEntry[]) => void;
  onAutoFixError?: (errorText: string) => void;
  isFixing?: boolean;
}

/**
 * Deterministic 32-bit FNV-1a hash helper (fast, pure, zero Node/WebCrypto dependency).
 */
function hashStringFnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Computes a stable cache/remount key that changes whenever:
 * - template changes
 * - ANY file path OR file content changes
 * - ANY dependency name OR version changes
 * - externalResources change
 */
export function computeSandpackFilesKey(config: SandpackConfigResult): string {
  const sortedFileEntries = Object.keys(config.files || {})
    .sort()
    .map((p) => {
      const code = config.files[p]?.code ?? '';
      return `${p}#${code.length}:${hashStringFnv1a(code)}`;
    })
    .join('|');

  const sortedDepEntries = Object.keys(config.dependencies || {})
    .sort()
    .map((name) => `${name}@${config.dependencies[name] ?? ''}`)
    .join('|');

  const extRes = (config.externalResources || []).join('|');
  const fullSig = `${config.template}::${sortedFileEntries}::${sortedDepEntries}::${extRes}`;
  return `${config.template}:${hashStringFnv1a(fullSig)}:${sortedFileEntries.length}:${sortedDepEntries.length}`;
}

class SandpackReactErrorBoundary extends React.Component<
  { children: React.ReactNode; resetKey: string; onError: (msg: string) => void },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; resetKey: string; onError: (msg: string) => void }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Sandpack render error' };
  }

  override componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }

  override componentDidCatch(error: Error) {
    this.props.onError(error?.stack || error?.message || 'Sandpack component error');
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="p-4 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>Sandpack Runtime Error: {this.state.message}</span>
        </div>
      );
    }
    return this.props.children;
  }
}

const SandpackObserverBridge: React.FC<{
  onRuntimeError?: (err: string | null) => void;
  onConsoleLogs?: (logs: SandpackConsoleEntry[]) => void;
}> = ({ onRuntimeError, onConsoleLogs }) => {
  const bundlerError = useErrorMessage();
  const { logs } = useSandpackConsole({
    resetOnPreviewRestart: true,
    showSyntaxError: true,
    maxMessageCount: 80,
  });
  const lastEmittedErrorRef = useRef<string | null>(null);
  const lastLogSigRef = useRef<string>('');

  useEffect(() => {
    const mapped: SandpackConsoleEntry[] = (logs || []).map((entry, idx) => {
      const textParts = Array.isArray(entry.data)
        ? entry.data
            .map((d) => {
              if (typeof d === 'string') return d;
              if (d && typeof d === 'object' && 'message' in (d as any)) {
                return String((d as any).message);
              }
              try {
                return JSON.stringify(d);
              } catch {
                return String(d);
              }
            })
            .join(' ')
        : String(entry.data || '');
      const lvl: SandpackConsoleEntry['level'] =
        entry.method === 'error'
          ? 'error'
          : entry.method === 'warn'
          ? 'warn'
          : entry.method === 'info'
          ? 'info'
          : 'log';
      return {
        id: entry.id || `sp-${idx}`,
        level: lvl,
        text: textParts,
        time: new Date().toLocaleTimeString(),
      };
    });

    const sig = mapped.map((m) => `${m.id}:${m.level}:${m.text.slice(0, 60)}`).join('|');
    if (sig !== lastLogSigRef.current) {
      lastLogSigRef.current = sig;
      onConsoleLogs?.(mapped);
    }

    const firstConsoleErr =
      mapped.find(
        (m) =>
          (m.level === 'error' && m.text.trim()) ||
          /Uncaught|SyntaxError|TypeError|ReferenceError|Unhandled\s+Promise\s+Rejection/i.test(m.text)
      )?.text || null;
    const combinedErr = bundlerError || firstConsoleErr || null;
    if (combinedErr !== lastEmittedErrorRef.current) {
      lastEmittedErrorRef.current = combinedErr;
      onRuntimeError?.(combinedErr);
    }
  }, [bundlerError, logs, onConsoleLogs, onRuntimeError]);

  return null;
};

function hasValidEntryFile(config: SandpackConfigResult): { ok: boolean; reason?: string } {
  const paths = Object.keys(config.files || {});
  if (paths.length === 0) {
    return { ok: false, reason: 'No runnable files were generated for preview.' };
  }
  const hasNonEmpty = paths.some((p) => (config.files[p]?.code || '').trim().length > 0);
  if (!hasNonEmpty) {
    return { ok: false, reason: 'Generated project files are empty.' };
  }
  if (config.template === 'react-ts' && !config.files['/App.tsx'] && !config.files['/App.js']) {
    return { ok: false, reason: 'Missing React entry file (/App.tsx or /App.js).' };
  }
  if (config.template === 'react' && !config.files['/App.js'] && !config.files['/App.tsx']) {
    return { ok: false, reason: 'Missing React entry file (/App.js or /App.tsx).' };
  }
  if (config.template === 'static' && !paths.some((p) => p.toLowerCase().endsWith('.html'))) {
    return { ok: false, reason: 'Missing HTML entry file (/index.html).' };
  }
  if (
    (config.template === 'vanilla' || config.template === 'vanilla-ts') &&
    !config.files['/index.js'] &&
    !config.files['/index.ts'] &&
    !paths.some((p) => p.toLowerCase().endsWith('.html'))
  ) {
    return { ok: false, reason: 'Missing script entry file (/index.js or /index.ts).' };
  }
  return { ok: true };
}

export const SandpackRunner: React.FC<SandpackRunnerProps> = ({
  config,
  height = 480,
  showConsole = false,
  onToggleConsole,
  onRuntimeError,
  onConsoleLogs,
  onAutoFixError,
  isFixing = false,
}) => {
  const { t } = useI18n();
  const [internalError, setInternalError] = useState<string | null>(null);
  const [internalConsoleOpen, setInternalConsoleOpen] = useState(showConsole);

  useEffect(() => {
    setInternalConsoleOpen(showConsole);
  }, [showConsole]);

  const filesKey = useMemo(() => computeSandpackFilesKey(config), [config]);
  const entryCheck = useMemo(() => hasValidEntryFile(config), [config]);

  useEffect(() => {
    setInternalError(null);
  }, [filesKey]);

  const handleCapturedError = (msg: string | null) => {
    setInternalError(msg);
    onRuntimeError?.(msg);
  };

  if (!config.canRunInSandpack || !entryCheck.ok) {
    const fallbackMsg = entryCheck.reason || 'Preview unavailable: content is not a runnable web/React project.';
    return (
      <div
        className="w-full flex flex-col items-center justify-center gap-3 p-6 bg-[#08090C] rounded-xl border border-[#262935] text-center"
        style={{ minHeight: '280px' }}
      >
        <AlertCircle className="w-6 h-6 text-amber-400" />
        <div className="space-y-1 max-w-md">
          <p className="text-xs font-semibold text-amber-200">{t('sandpack.previewLoadFailed')}</p>
          <p className="text-[11px] text-slate-400">{fallbackMsg}</p>
        </div>
        {onAutoFixError && (
          <button
            type="button"
            disabled={isFixing}
            onClick={() => onAutoFixError(fallbackMsg)}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Auto-Repair</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="w-full flex flex-col bg-[#08090C] rounded-xl overflow-hidden border border-[#262935]">
      {internalError && (
        <div className="px-3 py-2 bg-rose-950/70 border-b border-rose-500/40 flex items-center justify-between gap-2 text-[11px] text-rose-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span className="truncate font-mono">{internalError.slice(0, 260)}</span>
          </div>
          {onAutoFixError && (
            <button
              type="button"
              disabled={isFixing}
              onClick={() => onAutoFixError(internalError)}
              className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[10px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Wrench className="w-3 h-3" />
              <span>{isFixing ? 'Repairing...' : 'Auto-Repair'}</span>
            </button>
          )}
        </div>
      )}

      <SandpackReactErrorBoundary
        resetKey={filesKey}
        onError={(err) => {
          handleCapturedError(err);
        }}
      >
        <SandpackProvider
          key={filesKey}
          template={config.template}
          files={config.files}
          customSetup={{
            dependencies: config.dependencies,
          }}
          theme={nightOwl}
          options={{
            externalResources: config.externalResources,
            recompileMode: 'delayed',
            recompileDelay: 500,
            autorun: true,
            autoReload: true,
          }}
        >
          <SandpackObserverBridge
            onRuntimeError={handleCapturedError}
            onConsoleLogs={onConsoleLogs}
          />

          <div className="relative w-full">
            <SandpackPreview
              showRefreshButton
              showRestartButton
              showOpenInCodeSandbox={false}
              showSandpackErrorOverlay
              style={{
                height: typeof height === 'number' ? `${height}px` : height,
                minHeight: '320px',
                backgroundColor: '#0c0e14',
              }}
              actionsChildren={
                <div className="flex items-center gap-1.5">
                  {internalError && onAutoFixError && (
                    <button
                      type="button"
                      disabled={isFixing}
                      onClick={() => onAutoFixError(internalError)}
                      className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Wrench className="w-3 h-3" />
                      <span>🔧 Auto-Fix Error</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (onToggleConsole) onToggleConsole();
                      else setInternalConsoleOpen((prev) => !prev);
                    }}
                    className={`px-2 py-1 rounded text-[10px] font-semibold flex items-center gap-1 border cursor-pointer transition-colors ${
                      internalConsoleOpen
                        ? 'bg-cyan-600/20 border-cyan-500/40 text-cyan-200'
                        : 'bg-[#111318] border-[#262935] text-slate-300 hover:text-white'
                    }`}
                    title="Toggle Sandpack Console"
                  >
                    <Terminal className="w-3 h-3" />
                    <span>Console</span>
                  </button>
                </div>
              }
            />
          </div>

          {internalConsoleOpen && (
            <div className="border-t border-[#262935] bg-[#07090e]">
              <SandpackConsole
                showHeader={false}
                showSyntaxError
                resetOnPreviewRestart
                style={{ height: '150px' }}
              />
            </div>
          )}
        </SandpackProvider>
      </SandpackReactErrorBoundary>
    </div>
  );
};
