import React from 'react';
import { AlertTriangle, RefreshCw, ShieldAlert } from 'lucide-react';
import { getSavedUiLanguage, translate } from '../i18n';
import { isDynamicImportError } from '../lib/lazyWithRetry';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isFirestorePermissionError: boolean;
  isModuleLoadError: boolean;
  firestorePath?: string | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      isFirestorePermissionError: false,
      isModuleLoadError: false,
      firestorePath: null,
    };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const raw = error instanceof Error ? error.message : String(error || 'Unknown application error');
    const isModuleErr = isDynamicImportError(error);
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && 'operationType' in parsed && 'error' in parsed) {
        return {
          hasError: true,
          errorMessage: String(parsed.error),
          isFirestorePermissionError: true,
          isModuleLoadError: isModuleErr,
          firestorePath: parsed.path ? String(parsed.path) : null,
        };
      }
    } catch {
      // Standard runtime error
    }

    return {
      hasError: true,
      errorMessage: raw,
      isFirestorePermissionError: false,
      isModuleLoadError: isModuleErr,
      firestorePath: null,
    };
  }

  override componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('[ErrorBoundary] Uncaught error:', error, info.componentStack);
  }

  handleReset = () => {
    if (this.state.isModuleLoadError && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({
      hasError: false,
      errorMessage: '',
      isFirestorePermissionError: false,
      isModuleLoadError: false,
      firestorePath: null,
    });
  };

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#08090C] text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-3xl bg-[#111318] border border-rose-500/30 p-6 shadow-2xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 flex-shrink-0">
              {this.state.isFirestorePermissionError ? (
                <ShieldAlert className="w-6 h-6" />
              ) : (
                <AlertTriangle className="w-6 h-6" />
              )}
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                {this.state.isFirestorePermissionError
                  ? translate(getSavedUiLanguage(), 'errorBoundary.firestoreTitle')
                  : translate(getSavedUiLanguage(), 'errorBoundary.title')}
              </h2>
              <p className="text-xs text-slate-400">
                {this.state.isFirestorePermissionError
                  ? translate(getSavedUiLanguage(), 'errorBoundary.firestoreSubtitle')
                  : translate(getSavedUiLanguage(), 'errorBoundary.subtitle')}
              </p>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#08090C] border border-[#262935] text-xs font-mono text-rose-300 break-words max-h-36 overflow-y-auto">
            {this.state.firestorePath && (
              <div className="text-slate-400 mb-1">Path: {this.state.firestorePath}</div>
            )}
            {this.state.errorMessage || 'Unexpected rendering error'}
          </div>

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="flex-1 py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{translate(getSavedUiLanguage(), 'app.retry')}</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="py-2.5 px-4 rounded-xl bg-[#151821] hover:bg-[#1e222e] border border-[#262935] text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              {translate(getSavedUiLanguage(), 'errorBoundary.reload')}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
