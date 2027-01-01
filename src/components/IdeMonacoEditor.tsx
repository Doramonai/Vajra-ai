import React, { Component, Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Columns2, Code2, Loader2 } from 'lucide-react';

interface MonacoEditorModule {
  Editor: React.ComponentType<MonacoEditorProps>;
  DiffEditor: React.ComponentType<MonacoDiffEditorProps>;
}

interface MonacoEditorProps {
  value: string;
  language: string;
  theme?: string;
  height?: string | number;
  onChange?: (value: string | undefined) => void;
  options?: Record<string, unknown>;
  loading?: React.ReactNode;
}

interface MonacoDiffEditorProps {
  original: string;
  modified: string;
  language: string;
  theme?: string;
  height?: string | number;
  options?: Record<string, unknown>;
  loading?: React.ReactNode;
}

const LazyMonacoEditor = lazy(async () => {
  const mod = (await import('@monaco-editor/react')) as unknown as {
    default?: MonacoEditorModule['Editor'];
    Editor?: MonacoEditorModule['Editor'];
  };
  const Resolved = mod.Editor || mod.default;
  if (!Resolved) {
    throw new Error('Monaco Editor export unavailable');
  }
  return { default: Resolved };
});

const LazyMonacoDiffEditor = lazy(async () => {
  const mod = (await import('@monaco-editor/react')) as unknown as {
    DiffEditor?: MonacoEditorModule['DiffEditor'];
  };
  if (!mod.DiffEditor) {
    throw new Error('Monaco DiffEditor export unavailable');
  }
  return { default: mod.DiffEditor };
});

const EXTENSION_LANGUAGE_MAP = new Map<string, string>([
  ['html', 'html'],
  ['htm', 'html'],
  ['css', 'css'],
  ['scss', 'scss'],
  ['sass', 'scss'],
  ['less', 'less'],
  ['js', 'javascript'],
  ['mjs', 'javascript'],
  ['cjs', 'javascript'],
  ['jsx', 'javascript'],
  ['ts', 'typescript'],
  ['mts', 'typescript'],
  ['cts', 'typescript'],
  ['tsx', 'typescript'],
  ['json', 'json'],
  ['jsonc', 'json'],
  ['py', 'python'],
  ['md', 'markdown'],
  ['markdown', 'markdown'],
  ['xml', 'xml'],
  ['svg', 'xml'],
  ['yaml', 'yaml'],
  ['yml', 'yaml'],
  ['sql', 'sql'],
  ['sh', 'shell'],
  ['bash', 'shell'],
  ['txt', 'plaintext'],
  ['gradle', 'groovy'],
  ['kt', 'kotlin'],
  ['java', 'java'],
]);

const EXPLICIT_LANGUAGE_MAP = new Map<string, string>([
  ['html', 'html'],
  ['html5', 'html'],
  ['htm', 'html'],
  ['css', 'css'],
  ['javascript', 'javascript'],
  ['js', 'javascript'],
  ['jsx', 'javascript'],
  ['typescript', 'typescript'],
  ['ts', 'typescript'],
  ['tsx', 'typescript'],
  ['json', 'json'],
  ['python', 'python'],
  ['py', 'python'],
  ['markdown', 'markdown'],
  ['md', 'markdown'],
  ['svg', 'xml'],
  ['xml', 'xml'],
  ['sql', 'sql'],
  ['bash', 'shell'],
  ['sh', 'shell'],
  ['shell', 'shell'],
  ['yaml', 'yaml'],
  ['yml', 'yaml'],
  ['text', 'plaintext'],
  ['plaintext', 'plaintext'],
]);

export function mapPathToMonacoLanguage(filePath?: string, explicitLang?: string): string {
  const normalizedLang = (explicitLang || '').trim().toLowerCase();
  if (normalizedLang) {
    const mapped = EXPLICIT_LANGUAGE_MAP.get(normalizedLang);
    if (mapped) return mapped;
  }
  const cleanPath = (filePath || '').trim().toLowerCase();
  if (cleanPath) {
    const dotIndex = cleanPath.lastIndexOf('.');
    if (dotIndex >= 0 && dotIndex < cleanPath.length - 1) {
      const ext = cleanPath.slice(dotIndex + 1);
      const mapped = EXTENSION_LANGUAGE_MAP.get(ext);
      if (mapped) return mapped;
    }
  }
  return 'html';
}

interface BoundaryProps {
  children: React.ReactNode;
  fallback: React.ReactNode;
  onError?: () => void;
}

interface BoundaryState {
  hasError: boolean;
}

class EditorErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  constructor(props: BoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(): void {
    this.props.onError?.();
  }

  override render(): React.ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

interface FallbackCodeTextareaProps {
  value: string;
  onChange?: (next: string) => void;
  readOnly?: boolean;
  label?: string;
  notice?: string;
}

const FallbackCodeTextarea: React.FC<FallbackCodeTextareaProps> = ({
  value,
  onChange,
  readOnly = false,
  label = 'Code editor',
  notice,
}) => {
  const lineCount = useMemo(() => {
    const lines = value.split('\n').length;
    return Math.max(1, Math.min(lines, 5000));
  }, [value]);

  const gutterNumbers = useMemo(() => {
    const arr: number[] = [];
    for (let i = 1; i <= lineCount; i += 1) arr.push(i);
    return arr;
  }, [lineCount]);

  return (
    <div className="flex flex-col w-full h-full min-h-[260px] bg-[#0B0D12] text-slate-100">
      {notice && (
        <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-amber-200/90 bg-amber-950/35 border-b border-amber-500/20">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0 break-words">{notice}</span>
        </div>
      )}
      <div className="flex flex-1 min-h-0 overflow-hidden font-mono text-[12px] leading-5">
        <div
          aria-hidden="true"
          className="hidden sm:block shrink-0 select-none overflow-hidden py-3 px-2.5 text-right text-slate-600 bg-[#090B10] border-r border-slate-800/80 tabular-nums"
        >
          {gutterNumbers.slice(0, 400).map((num) => (
            <div key={num}>{num}</div>
          ))}
        </div>
        <textarea
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          readOnly={readOnly}
          spellCheck={false}
          aria-label={label}
          className="w-full h-full flex-1 min-w-0 p-3 bg-[#0B0D12] text-slate-100 outline-none resize-none overflow-auto font-mono text-[12px] leading-5 focus-visible:ring-1 focus-visible:ring-sky-500/60"
        />
      </div>
    </div>
  );
};

interface FallbackDiffViewProps {
  original: string;
  modified: string;
  filePath?: string;
}

const FallbackDiffView: React.FC<FallbackDiffViewProps> = ({ original, modified, filePath }) => (
  <div className="flex flex-col w-full h-full min-h-[260px] bg-[#0B0D12] text-slate-100">
    <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-slate-300 bg-[#11151E] border-b border-slate-800">
      <Columns2 className="w-3.5 h-3.5 shrink-0 text-sky-400" />
      <span className="truncate font-mono">{filePath || 'Diff preview'}</span>
      <span className="ml-auto text-slate-500 shrink-0">Lite diff mode</span>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-2 flex-1 min-h-0 overflow-auto divide-y md:divide-y-0 md:divide-x divide-slate-800">
      <div className="flex flex-col min-w-0">
        <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-rose-300 bg-rose-950/25 border-b border-slate-800">
          Before
        </div>
        <pre className="flex-1 p-3 text-[11px] leading-5 font-mono text-rose-100/90 whitespace-pre-wrap break-words overflow-auto">
          {original}
        </pre>
      </div>
      <div className="flex flex-col min-w-0">
        <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-300 bg-emerald-950/25 border-b border-slate-800">
          After (Proposed Fix)
        </div>
        <pre className="flex-1 p-3 text-[11px] leading-5 font-mono text-emerald-100/90 whitespace-pre-wrap break-words overflow-auto">
          {modified}
        </pre>
      </div>
    </div>
  </div>
);

export interface IdeCodeEditorProps {
  value: string;
  onChange?: (next: string) => void;
  filePath?: string;
  language?: string;
  readOnly?: boolean;
  height?: string | number;
  ariaLabel?: string;
  minimap?: boolean;
  wordWrap?: 'on' | 'off';
}

export const IdeCodeEditor: React.FC<IdeCodeEditorProps> = ({
  value,
  onChange,
  filePath,
  language,
  readOnly = false,
  height = '100%',
  ariaLabel,
  minimap = false,
  wordWrap = 'on',
}) => {
  const [monacoFailed, setMonacoFailed] = useState(false);
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const resolvedLanguage = useMemo(
    () => mapPathToMonacoLanguage(filePath, language),
    [filePath, language]
  );

  const fallback = (
    <FallbackCodeTextarea
      value={value}
      onChange={onChange}
      readOnly={readOnly}
      label={ariaLabel || filePath || 'Code editor'}
      notice={monacoFailed ? 'Using lightweight editor (Monaco unavailable offline).' : undefined}
    />
  );

  if (!isMounted || monacoFailed) {
    return fallback;
  }

  return (
    <div className="relative w-full h-full min-h-[240px] min-w-0 bg-[#0B0D12]">
      <EditorErrorBoundary fallback={fallback} onError={() => setMonacoFailed(true)}>
        <Suspense fallback={fallback}>
          <LazyMonacoEditor
            value={value}
            language={resolvedLanguage}
            theme="vs-dark"
            height={height}
            onChange={(nextVal) => {
              if (!readOnly && typeof nextVal === 'string') {
                onChange?.(nextVal);
              }
            }}
            loading={
              <div className="flex flex-col w-full h-full bg-[#0B0D12]">
                <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-slate-400 border-b border-slate-800/80">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                  <span>Loading editor…</span>
                </div>
                <div className="flex-1 min-h-0">
                  <FallbackCodeTextarea
                    value={value}
                    onChange={onChange}
                    readOnly={readOnly}
                    label={ariaLabel || filePath || 'Code editor'}
                  />
                </div>
              </div>
            }
            options={{
              readOnly,
              automaticLayout: true,
              minimap: { enabled: minimap },
              fontSize: 12.5,
              lineHeight: 20,
              fontFamily:
                "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
              scrollBeyondLastLine: false,
              wordWrap,
              tabSize: 2,
              smoothScrolling: true,
              renderLineHighlight: 'line',
              padding: { top: 10, bottom: 10 },
              bracketPairColorization: { enabled: true },
              fixedOverflowWidgets: true,
            }}
          />
        </Suspense>
      </EditorErrorBoundary>
    </div>
  );
};

export interface IdeDiffEditorProps {
  original: string;
  modified: string;
  filePath?: string;
  language?: string;
  height?: string | number;
  renderSideBySide?: boolean;
}

export const IdeDiffEditor: React.FC<IdeDiffEditorProps> = ({
  original,
  modified,
  filePath,
  language,
  height = '100%',
  renderSideBySide = true,
}) => {
  const [monacoFailed, setMonacoFailed] = useState(false);
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const resolvedLanguage = useMemo(
    () => mapPathToMonacoLanguage(filePath, language),
    [filePath, language]
  );

  const fallback = <FallbackDiffView original={original} modified={modified} filePath={filePath} />;

  if (!isMounted || monacoFailed) {
    return fallback;
  }

  return (
    <div className="relative w-full h-full min-h-[260px] min-w-0 bg-[#0B0D12]">
      <EditorErrorBoundary fallback={fallback} onError={() => setMonacoFailed(true)}>
        <Suspense fallback={fallback}>
          <LazyMonacoDiffEditor
            original={original}
            modified={modified}
            language={resolvedLanguage}
            theme="vs-dark"
            height={height}
            loading={
              <div className="flex flex-col w-full h-full bg-[#0B0D12]">
                <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-slate-400 border-b border-slate-800/80">
                  <Code2 className="w-3.5 h-3.5 text-sky-400" />
                  <span>Loading diff view…</span>
                </div>
                <div className="flex-1 min-h-0">{fallback}</div>
              </div>
            }
            options={{
              readOnly: true,
              automaticLayout: true,
              renderSideBySide,
              enableSplitViewResizing: true,
              minimap: { enabled: false },
              fontSize: 12,
              lineHeight: 19,
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              padding: { top: 8, bottom: 8 },
            }}
          />
        </Suspense>
      </EditorErrorBoundary>
    </div>
  );
};
