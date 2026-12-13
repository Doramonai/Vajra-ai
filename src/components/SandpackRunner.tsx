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

class SandpackReactErrorBoundary extends React.Component<
  { children: React.ReactNode; onError: (msg: string) => void },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; onError: (msg: string) => void }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Sandpack render error' };
  }

  componentDidCatch(error: Error) {
    this.props.onError(error?.stack || error?.message || 'Sandpack component error');
  }

  render() {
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
        ? entry.data.map((d) => (typeof d === 'string' ? d : JSON.stringify(d))).join(' ')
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

    const firstConsoleErr = mapped.find((m) => m.level === 'error' && m.text.trim())?.text || null;
    const combinedErr = bundlerError || firstConsoleErr || null;
    if (combinedErr !== lastEmittedErrorRef.current) {
      lastEmittedErrorRef.current = combinedErr;
      onRuntimeError?.(combinedErr);
    }
  }, [bundlerError, logs, onConsoleLogs, onRuntimeError]);

  return null;
};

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
  const [internalError, setInternalError] = useState<string | null>(null);
  const [internalConsoleOpen, setInternalConsoleOpen] = useState(showConsole);

  useEffect(() => {
    setInternalConsoleOpen(showConsole);
  }, [showConsole]);

  const filesKey = useMemo(
    () =>
      `${config.template}:${Object.keys(config.files)
        .sort()
        .join(',')}:${Object.keys(config.dependencies).sort().join(',')}`,
    [config]
  );

  const handleCapturedError = (msg: string | null) => {
    setInternalError(msg);
    onRuntimeError?.(msg);
  };

  return (
    <div className="w-full flex flex-col bg-[#08090C] rounded-xl overflow-hidden border border-[#262935]">
      <SandpackReactErrorBoundary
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
