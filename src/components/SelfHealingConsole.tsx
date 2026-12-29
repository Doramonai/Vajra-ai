import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  Activity,
  CheckCircle2,
  Play,
  RotateCw,
  Terminal,
  Zap,
  ArrowLeft,
  RefreshCw,
  History,
  Wrench,
  Database,
  Download,
  FileCode2,
  AlertTriangle,
  KeyRound,
  Loader2,
} from 'lucide-react';
import { ThemeAccent } from '../types';
import { LatencyChart } from './LatencyChart';
import { authenticatedFetch, getFirebaseAuthHeaders, toSafeIsoHeader } from '../lib/firebase';
import { downloadFromApi } from '../utils/fileDownload';

import { apiUrl } from '../lib/apiBase';
import { useI18n } from '../i18n';

interface SelfHealingConsoleProps {
  onBack: () => void;
  themeAccent?: ThemeAccent;
}

export const SelfHealingConsole: React.FC<SelfHealingConsoleProps> = ({
  onBack,
}) => {
  const { t } = useI18n();
  const [status, setStatus] = useState<any>(null);
  const [diagnosticsScan, setDiagnosticsScan] = useState<any>(null);
  const [healthSnapshot, setHealthSnapshot] = useState<any>(null);
  const [providerDiagnostics, setProviderDiagnostics] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isFixing, setIsFixing] = useState(false);
  const [testComponent, setTestComponent] = useState('Google Workspace & API Gateway');
  const [customErrorInput, setCustomErrorInput] = useState('');
  const [healingReports, setHealingReports] = useState<any[]>([]);
  const [latencyData, setLatencyData] = useState<{ time: Date; value: number }[]>([]);
  const [isRecovering, setIsRecovering] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [recoveryActions, setRecoveryActions] = useState<
    Array<{
      name: string;
      action: string;
      status: 'acted' | 'no_effect' | 'escalated' | string;
      rolledBack?: boolean;
      recoveryTimeMs?: number;
    }>
  >([]);
  const [isLiveMonitoring, setIsLiveMonitoring] = useState(true);
  const [dbDownloadKind, setDbDownloadKind] = useState<string | null>(null);
  const [dbDownloadNotice, setDbDownloadNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  const handleDownloadChromaFile = async (kind: 'snapshot' | 'primary' | 'backup') => {
    const endpoint =
      kind === 'snapshot'
        ? '/api/chroma/backup'
        : kind === 'primary'
        ? '/api/chroma/file/primary'
        : '/api/chroma/file/backup';
    const fallbackName =
      kind === 'snapshot'
        ? `mitra-chroma-backup-${Date.now()}.json`
        : kind === 'primary'
        ? 'mitra-chroma-vector-store.json'
        : 'mitra-chroma-vector-store.bak.json';

    setDbDownloadKind(kind);
    const fbHeaders = await getFirebaseAuthHeaders();
    const res = await downloadFromApi(endpoint, fallbackName, fbHeaders);
    setDbDownloadKind(null);
    if (res.ok) {
      const kb = res.sizeBytes ? ` (${(res.sizeBytes / 1024).toFixed(1)} KB)` : '';
      setDbDownloadNotice({ text: t('heal.downloadSuccess', { filename: `${res.filename}${kb}` }) });
    } else {
      setDbDownloadNotice({ text: t('heal.downloadFailed', { error: res.error || 'Error' }), isError: true });
    }
    setTimeout(() => setDbDownloadNotice(null), 5000);
  };

  const getCustomKeyHeaders = useCallback((): Record<string, string> => {
    try {
      const saved = localStorage.getItem('tatva_ai_settings');
      if (!saved) return {};
      const parsed = JSON.parse(saved);
      const headers: Record<string, string> = {};
      const safeGemini = toSafeIsoHeader(parsed.geminiApiKey);
      const safeGroq = toSafeIsoHeader(parsed.groqApiKey);
      const safeCfAcct = toSafeIsoHeader(parsed.cloudflareAccountId);
      const safeCfTok = toSafeIsoHeader(parsed.cloudflareApiToken);
      if (safeGemini) headers['x-gemini-api-key'] = safeGemini;
      if (safeGroq) headers['x-groq-api-key'] = safeGroq;
      if (safeCfAcct) headers['x-cloudflare-account-id'] = safeCfAcct;
      if (safeCfTok) headers['x-cloudflare-api-token'] = safeCfTok;
      return headers;
    } catch {
      return {};
    }
  }, []);

  const [authRequiredNotice, setAuthRequiredNotice] = useState<string | null>(null);

  const fetchStatus = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const t0 = Date.now();
      const customHeaders = getCustomKeyHeaders();
      const [statusRes, mgrRes, scanRes, provDiagRes] = await Promise.all([
        authenticatedFetch(apiUrl('/api/self-healing/status'), { headers: customHeaders, signal: AbortSignal.timeout(15_000) }),
        authenticatedFetch(apiUrl('/api/health/manager'), { headers: customHeaders, signal: AbortSignal.timeout(15_000) }).catch(() => null),
        authenticatedFetch(apiUrl('/api/diagnostics/scan'), { headers: customHeaders, signal: AbortSignal.timeout(20_000) }).catch(() => null),
        authenticatedFetch(apiUrl('/api/admin/providers/diagnostics'), { headers: customHeaders, signal: AbortSignal.timeout(15_000) }).catch(() => null),
      ]);
      if (statusRes.status === 401 || statusRes.status === 403) {
        const errPayload = await statusRes.json().catch(() => null) as {
          error?: string;
          reason?: string;
          hint?: string;
        } | null;
        const reason = errPayload?.reason;
        const hint =
          errPayload?.hint ||
          (reason === 'ADMIN_EMAILS_AND_UIDS_UNSET'
            ? 'Set ADMIN_EMAILS or ADMIN_UIDS in environment Secrets to enable the Self-Healing Console.'
            : reason === 'EMAIL_NOT_VERIFIED'
            ? 'Verify your email address (or sign in via Google Auth) to access admin diagnostics.'
            : reason === 'EMAIL_NOT_IN_ADMIN_EMAILS'
            ? 'Your signed-in account is not listed in ADMIN_EMAILS or ADMIN_UIDS.'
            : t('heal.adminOnlyStatus'));
        setAuthRequiredNotice(reason ? `${hint} (${reason})` : hint);
        setStatus(null);
        setProviderDiagnostics(null);
        return;
      }
      if (!statusRes.ok) {
        throw new Error(`Status check returned HTTP ${statusRes.status}`);
      }
      setAuthRequiredNotice(null);
      const data = await statusRes.json();
      const roundtripLatency = Math.max(1, typeof data.latencyMs === 'number' ? data.latencyMs : Date.now() - t0);
      setStatus(data);
      if (mgrRes && mgrRes.ok) {
        const mgrData = await mgrRes.json();
        setHealthSnapshot(mgrData);
      }
      if (scanRes && scanRes.ok) {
        const scanData = await scanRes.json();
        setDiagnosticsScan(scanData);
      }
      if (provDiagRes && provDiagRes.ok) {
        const provDiagData = await provDiagRes.json();
        setProviderDiagnostics(provDiagData);
      }

      setLatencyData((prev) => {
        const now = new Date();
        const updated = [...prev, { time: now, value: roundtripLatency }];
        return updated.slice(-25);
      });
    } catch (err: unknown) {
      console.error('Failed to fetch self-healing status:', err);
      if (!silent) {
        const isTimeout = err instanceof Error && err.name === 'TimeoutError';
        const errMsg = err instanceof Error ? err.message : t('heal.networkError');
        setAuthRequiredNotice(
          t('heal.statusLoadFailed', { error: isTimeout ? t('heal.timeout15s') : errMsg })
        );
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [getCustomKeyHeaders, t]);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  // Periodic Live Monitoring: Refreshes latency data and status every 30 seconds
  useEffect(() => {
    if (!isLiveMonitoring) return;
    const interval = setInterval(() => {
      fetchStatus(true);
    }, 30000);
    return () => clearInterval(interval);
  }, [isLiveMonitoring, fetchStatus]);

  const handleRunAutoFix = async (errText?: string) => {
    setIsFixing(true);
    try {
      const explicitErr = (errText || customErrorInput.trim() || '').trim();
      const customHeaders = getCustomKeyHeaders();

      // Run a live file & env scan first so we never trigger simulated alerts
      const scanRes = await authenticatedFetch(apiUrl('/api/diagnostics/scan'), { headers: customHeaders, signal: AbortSignal.timeout(25_000) });
      if (scanRes.status === 401 || scanRes.status === 403) {
        const errPayload = await scanRes.json().catch(() => null) as {
          reason?: string;
          hint?: string;
        } | null;
        setAuthRequiredNotice(
          errPayload?.hint
            ? `${errPayload.hint}${errPayload.reason ? ` (${errPayload.reason})` : ''}`
            : t('heal.adminOnlyAutoFix')
        );
        return;
      }
      const scanData = scanRes.ok ? await scanRes.json() : null;
      if (scanData) setDiagnosticsScan(scanData);

      const hasRealIssues = Array.isArray(scanData?.issues) && scanData.issues.length > 0;

      if (!explicitErr && !hasRealIssues) {
        setHealingReports((prev) => [
          {
            timestamp: new Date().toLocaleTimeString(),
            noActionNeeded: true,
            healingStatus: t('heal.healthyStatus'),
            detectedBug: null,
            rootCause: t('heal.scanCleanRootCause', { count: String(scanData?.scannedFilesCount ?? 0) }),
            autoFixSteps: [],
            latencyMs: scanData?.latencyMs ?? 0,
          },
          ...prev,
        ]);
        await fetchStatus(true);
        return;
      }

      const res = await authenticatedFetch(apiUrl('/api/self-healing/auto-fix'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...customHeaders,
        },
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          component: testComponent,
          errorContext: explicitErr,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAuthRequiredNotice(data?.error || `Auto-fix blocked (HTTP ${res.status})`);
        return;
      }
      if (data.healingReport) {
        setHealingReports((prev) => [
          {
            timestamp: new Date().toLocaleTimeString(),
            noActionNeeded: Boolean(data.noActionNeeded),
            ...data.healingReport,
            latencyMs: data.latencyMs,
          },
          ...prev,
        ]);
      }
      await fetchStatus(true);
    } catch (err: unknown) {
      console.error('Auto fix error:', err);
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      const errMsg = err instanceof Error ? err.message : t('heal.networkError');
      setAuthRequiredNotice(
        t('heal.autoFixFailed', { error: isTimeout ? t('heal.timeout45s') : errMsg })
      );
    } finally {
      setIsFixing(false);
    }
  };

  // Closed-Loop Recovery Protocol: Detect -> Classify -> Act (allow-listed + cooldown) -> Verify (re-probe / rollback) -> Record
  const handleRunRecovery = async () => {
    setIsRecovering(true);
    setRecoveryMessage(t('heal.recoveryStarting'));
    setRecoveryActions([]);

    try {
      const res = await authenticatedFetch(apiUrl('/api/self-healing/execute-app-heal'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getCustomKeyHeaders(),
        },
        signal: AbortSignal.timeout(25_000),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        executionTimeMs?: number;
        measuredRecoveryTimeMs?: number | null;
        overallOutcome?: 'acted' | 'no_effect' | 'escalated';
        serverActions?: Array<{
          name: string;
          action: string;
          status: string;
          rolledBack?: boolean;
          recoveryTimeMs?: number;
        }>;
      };
      if (!res.ok) {
        const reason = (data as { reason?: string; hint?: string })?.reason;
        const hint = (data as { reason?: string; hint?: string })?.hint;
        setRecoveryMessage(
          res.status === 401 || res.status === 403
            ? (hint ? `${hint}${reason ? ` (${reason})` : ''}` : t('heal.adminOnlyRecovery'))
            : t('heal.errorPrefix', { error: data?.error || `HTTP ${res.status}` })
        );
        setTimeout(() => setRecoveryMessage(null), 6000);
        return;
      }
      if (Array.isArray(data.serverActions)) {
        setRecoveryActions(data.serverActions);
      }
      await fetchStatus(false);
      const outcome = data.overallOutcome || 'no_effect';
      const timingSuffix =
        typeof data.measuredRecoveryTimeMs === 'number'
          ? ` • verified recovery ${data.measuredRecoveryTimeMs}ms`
          : ` • ${data.executionTimeMs || 0}ms`;
      if (outcome === 'escalated') {
        setRecoveryMessage(t('heal.outcomeEscalated', { timing: timingSuffix }));
      } else if (outcome === 'acted') {
        setRecoveryMessage(t('heal.outcomeActed', { timing: timingSuffix }));
      } else {
        setRecoveryMessage(t('heal.outcomeNoEffect', { timing: timingSuffix }));
      }
      setTimeout(() => setRecoveryMessage(null), 8000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Recovery protocol failed';
      setRecoveryMessage(t('heal.errorPrefix', { error: msg }));
      setTimeout(() => setRecoveryMessage(null), 6000);
    } finally {
      setIsRecovering(false);
    }
  };

  const healthScore = diagnosticsScan?.healthScore ?? status?.healthScore ?? 100;
  const openCircuits = status?.systemModules?.liteLLMGateway?.openCircuits ?? 0;
  const totalFallbacks = status?.systemModules?.liteLLMGateway?.fallbacks ?? 0;
  const chromaInfo = status?.systemModules?.chromaVectorDb;
  const liveLatency = typeof diagnosticsScan?.latencyMs === 'number'
    ? `${diagnosticsScan.latencyMs}ms`
    : typeof status?.latencyMs === 'number'
    ? `${status.latencyMs}ms`
    : 'Measuring...';
  const providers: Array<{ displayName?: string; provider?: string; authStatus?: string; connectivity?: string; rollingLatencyMs?: number; lastErrorClass?: string }> =
    healthSnapshot?.healthManager?.providers || status?.apiHealthManager?.providers || [];
  const realIssues: Array<{ id?: string; file?: string; line?: number; severity?: string; category?: string; message?: string; detail?: string }> =
    diagnosticsScan?.issues || status?.issues || [];
  const scannedFilesCount: number = diagnosticsScan?.scannedFilesCount ?? status?.scannedFilesCount ?? 0;
  const scannerMode: string = diagnosticsScan?.scannerMode ?? status?.scannerMode ?? 'python3';
  const scannerNote: string | null = diagnosticsScan?.scannerNote ?? status?.scannerNote ?? null;
  const envStatus = status?.envStatus || diagnosticsScan?.envStatus;

  return (
    <div className="min-h-screen bg-[#08090C] text-slate-100 p-4 sm:p-6 flex flex-col font-sans overflow-x-hidden">
      {/* Header */}
      <header className="flex items-center justify-between gap-2 pb-4 border-b border-[#202330] mb-6">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('heal.goBackAria')}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 hover:bg-slate-800 text-slate-300 transition-colors flex-shrink-0"
            title={t('heal.goBackAria')}
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-xl font-bold bg-gradient-to-r from-orange-400 via-amber-200 to-cyan-300 bg-clip-text text-transparent truncate">
                {t('heal.title')}
              </h1>
              <span className="text-[10px] uppercase font-mono font-bold px-2 py-0.5 rounded-full bg-orange-950 border border-orange-500/50 text-orange-300">
                GPT OSS 120B Commander
              </span>
            </div>
            <p className="text-xs text-slate-400 truncate">
              {t('heal.subtitle')}
            </p>
          </div>
        </div>

        <button
          onClick={() => fetchStatus(false)}
          disabled={isLoading}
          className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white transition-colors flex items-center gap-1.5 text-xs font-semibold flex-shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span className="hidden xs:inline">{t('heal.refresh')}</span>
        </button>
      </header>

      {authRequiredNotice && (
        <div className="mb-5 p-3.5 rounded-2xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs font-medium">
          {authRequiredNotice}
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Left Column: Live Status & Engines */}
        <div className="space-y-4 lg:col-span-1">
          {/* Diagnostic Monitor */}
          <div className="p-4 rounded-2xl bg-[#0c0e14] border border-[#202330] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-cyan-400" />
                <span>{t('heal.monitorHeading')}</span>
              </span>
              <span className={`w-2.5 h-2.5 rounded-full ${status?.status === 'degraded' ? 'bg-amber-400' : 'bg-emerald-400'} animate-pulse`} />
            </div>
            <div className="space-y-1.5 text-xs text-slate-300">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t('heal.scannedFilesLabel')}</span>
                <span className="font-mono text-cyan-400 font-bold text-right">
                  {scannedFilesCount} files ({scannerMode === 'node_fallback' ? 'Node.js + TS AST' : 'Python AST + TS'})
                </span>
              </div>
              {scannerNote && (
                <div className="text-[11px] text-sky-300/90 bg-sky-950/40 border border-sky-500/30 rounded-lg px-2 py-1">
                  INFO: {scannerNote}
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">{t('heal.openCircuitsLabel')}</span>
                <span className="font-mono text-slate-200">{openCircuits} open • {totalFallbacks} fallbacks</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{t('heal.liveLatencyLabel')}</span>
                <span className="font-mono text-emerald-400">{liveLatency}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{t('heal.systemStatusLabel')}</span>
                <span className={`font-bold ${realIssues.length > 0 || status?.status === 'degraded' ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {realIssues.length > 0 ? `ALERT (${realIssues.length} REAL)` : status?.status === 'degraded' ? 'DEGRADED 🟡' : 'HEALTHY 🟢'}
                </span>
              </div>
            </div>
          </div>

          {/* Commander Engine */}
          <div className="p-4 rounded-2xl bg-[#0c0e14] border border-orange-500/40 space-y-3 shadow-lg shadow-orange-500/5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-orange-300 uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-orange-400" />
                <span>{t('heal.commanderHeading')}</span>
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-orange-950 text-orange-300 border border-orange-500/40 font-bold">
                COMMANDER
              </span>
            </div>
            <div className="space-y-1.5 text-xs text-slate-300">
              <div className="flex justify-between">
                <span className="text-slate-500">{t('heal.primaryAiCoreLabel')}</span>
                <span className="font-mono text-cyan-300 font-bold">Gemini 4 Hydrogen</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{t('heal.securityChannelLabel')}</span>
                <span className="font-mono text-emerald-400">Llama Prompt Guard 2 Active</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{t('heal.chromaVectorsLabel')}</span>
                <span className="font-mono text-emerald-400">
                  {chromaInfo?.totalVectors ?? 0} vectors ({chromaInfo?.persistenceVerified ? 'Disk Synced' : 'In-Memory'})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{t('heal.healthScoreLabel')}</span>
                <span className={`font-bold ${healthScore >= 85 ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {healthScore}% {healthScore >= 85 ? 'NOMINAL 🛡️' : 'ATTENTION ⚠️'}
                </span>
              </div>
            </div>
          </div>

          {/* Live Central API Health Providers & ChromaDB Safeguards */}
          <div className="p-4 rounded-2xl bg-[#0c0e14] border border-[#202330] space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap mb-1">
              <span className="text-xs font-bold text-slate-300">{t('heal.activeGuardsLabel')}</span>
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleDownloadChromaFile('snapshot')}
                  disabled={dbDownloadKind !== null}
                  className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-900 flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  title="Download ChromaDB Full JSON Snapshot"
                >
                  {dbDownloadKind === 'snapshot' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                  <span>Backup DB</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadChromaFile('primary')}
                  disabled={dbDownloadKind !== null}
                  className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-200 hover:border-cyan-500/40 flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  title="Download Primary Store File (.chroma-vector-store.json)"
                >
                  {dbDownloadKind === 'primary' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3 text-emerald-400" />}
                  <span>.json</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadChromaFile('backup')}
                  disabled={dbDownloadKind !== null}
                  className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-200 hover:border-violet-500/40 flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  title="Download Rollback Backup File (.chroma-vector-store.json.bak)"
                >
                  {dbDownloadKind === 'backup' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3 text-violet-400" />}
                  <span>.bak</span>
                </button>
              </div>
            </div>
            {dbDownloadNotice && (
              <div
                className={`p-2 rounded-lg text-[10px] font-medium border ${
                  dbDownloadNotice.isError
                    ? 'bg-rose-950/50 border-rose-500/40 text-rose-300'
                    : 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                }`}
              >
                {dbDownloadNotice.text}
              </div>
            )}
            {chromaInfo?.externalChromaWarning && (
              <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 text-[11px] flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 mt-0.5" />
                <span>{chromaInfo.externalChromaWarning}</span>
              </div>
            )}
            {[
              { label: 'LiteLLM Gateway Waterfall Cascade', ok: openCircuits === 0 },
              { label: 'Chroma Vector DB Semantic Store', ok: chromaInfo?.status !== 'degraded' },
              ...(envStatus
                ? Object.entries(envStatus as Record<string, { configured?: boolean; source?: string }>).map(([k, v]) => ({
                    label: `ENV: ${k}`,
                    ok: Boolean(v?.configured),
                    tag: v?.configured ? `CONFIGURED (${v.source})` : 'MISSING',
                  }))
                : []),
              ...providers.map((p) => ({
                label: `${p.displayName || p.provider} (${p.authStatus})`,
                ok: p.connectivity === 'connected',
                tag: p.connectivity === 'connected' ? `${p.rollingLatencyMs}ms` : (p.lastErrorClass && p.lastErrorClass !== 'OK' ? p.lastErrorClass : p.connectivity),
              })),
            ].map((g: { label: string; ok: boolean; tag?: string }, idx) => (
              <div key={idx} className="flex items-center justify-between text-xs p-2 rounded-lg bg-slate-950 border border-slate-900 gap-2">
                <span className="text-slate-400 truncate">{g.label}</span>
                <span className={`font-mono text-[10px] flex-shrink-0 ${g.ok ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {g.tag ? g.tag : g.ok ? 'OPERATIONAL ✓' : 'RECOVERING'}
                </span>
              </div>
            ))}
          </div>

          {/* Latency Trends Visualization */}
          <div className="p-4 rounded-2xl bg-[#0c0e14] border border-[#202330] space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-bold text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
                <History className="w-4 h-4 text-cyan-400" />
                <span>{t('heal.latencyTrendsHeading')}</span>
              </span>
              <button
                type="button"
                onClick={() => setIsLiveMonitoring((prev) => !prev)}
                className={`px-2.5 py-1 rounded-full text-[10px] font-bold border transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
                  isLiveMonitoring
                    ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-300 shadow-sm shadow-emerald-500/20'
                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
                title={t('heal.liveMonitoringToggleTitle')}
              >
                <span className={`w-2 h-2 rounded-full ${isLiveMonitoring ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
                <span>{isLiveMonitoring ? 'Live Monitoring: ON (30s)' : 'Live Monitoring: OFF'}</span>
              </button>
            </div>
            {latencyData.length > 0 ? (
              <LatencyChart data={latencyData} height={120} width={280} />
            ) : (
              <div className="h-[120px] flex items-center justify-center text-xs text-slate-500 font-mono">
                {t('heal.collectingSamples')}
              </div>
            )}
            {recoveryActions.length > 0 && (
              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                {recoveryActions.map((act, idx) => {
                  const badgeCls =
                    act.status === 'acted'
                      ? 'bg-emerald-950 text-emerald-300 border-emerald-500/40'
                      : act.status === 'escalated'
                      ? 'bg-rose-950 text-rose-300 border-rose-500/40'
                      : 'bg-slate-900 text-slate-300 border-slate-700';
                  return (
                    <div key={idx} className="text-[10px] font-mono flex items-start justify-between gap-2">
                      <div className="flex items-start gap-1.5 text-slate-300 min-w-0">
                        <Database className="w-3 h-3 mt-0.5 flex-shrink-0 text-cyan-400" />
                        <span>{act.action}</span>
                      </div>
                      <span className={`px-1.5 py-0.5 rounded border shrink-0 uppercase ${badgeCls}`}>
                        {act.status}
                        {act.rolledBack ? ' (rolled_back)' : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="flex items-center justify-between text-[10px] text-slate-500">
              <span className="italic">{t('heal.realApiLatencyNote')}</span>
              {isLiveMonitoring && (
                <span className="text-emerald-400 font-mono text-[9px] flex items-center gap-1">
                  <RefreshCw className="w-2.5 h-2.5 animate-spin text-emerald-400" />
                  {t('heal.autoRefreshing30s')}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Live Testing & Healing Console Log */}
        <div className="space-y-4 lg:col-span-2">
          {/* Real File & Log Diagnostics Scan + Self-Healing Controls */}
          <div className="p-5 rounded-2xl bg-[#0c0e14] border border-[#202330] space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-orange-950 text-orange-400">
                  <FileCode2 className="w-4 h-4" />
                </div>
                <h2 className="text-sm font-bold text-slate-200">
                  {t('heal.fileScanHeading')}
                </h2>
              </div>
              <span className="text-[10px] font-mono text-slate-400">
                {scannedFilesCount} Files Scanned
              </span>
            </div>

            {realIssues.length > 0 ? (
              <div className="space-y-2 max-h-56 overflow-y-auto custom-scrollbar pr-1">
                {realIssues.map((issue, idx: number) => (
                  <div
                    key={issue.id || idx}
                    className="p-3 rounded-xl bg-amber-950/20 border border-amber-500/40 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-amber-300 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                        <span>{issue.file}:{issue.line}</span>
                      </span>
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-slate-900 text-amber-300 border border-amber-500/30">
                        {issue.severity} • {issue.category}
                      </span>
                    </div>
                    <p className="text-slate-200">{issue.message}</p>
                    {issue.detail && (
                      <p className="text-[11px] font-mono text-slate-400 truncate">{issue.detail}</p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-emerald-950/20 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                <span>
                  {t('heal.allFilesClean', { count: String(scannedFilesCount) })}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                  {t('heal.componentLabel')}
                </label>
                <select
                  value={testComponent}
                  onChange={(e) => setTestComponent(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2 text-xs text-slate-200 focus:outline-none focus:border-orange-500"
                >
                  <option value="Google Workspace & API Gateway">Google Workspace & API Gateway</option>
                  <option value="DAG Reasoner Engine">DAG Reasoner Engine</option>
                  <option value="LiteLLM Model Router">LiteLLM Model Router</option>
                  <option value="Chroma Vector DB Semantic Sync">Chroma Vector DB Semantic Sync</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-400 block mb-1 flex items-center gap-1">
                  <KeyRound className="w-3 h-3 text-slate-400" />
                  <span>{t('heal.errorLogLabel')}</span>
                </label>
                <input
                  type="text"
                  placeholder={t('heal.errorLogPlaceholder')}
                  value={customErrorInput}
                  onChange={(e) => setCustomErrorInput(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2 text-xs text-slate-200 focus:outline-none focus:border-orange-500 placeholder-slate-600"
                />
              </div>
            </div>

            <button
              onClick={() => handleRunAutoFix()}
              disabled={isFixing}
              className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-orange-600 via-amber-600 to-cyan-600 hover:from-orange-500 hover:to-cyan-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-orange-600/20 transition-all active:scale-98 disabled:opacity-50"
            >
              {isFixing ? (
                <>
                  <RotateCw className="w-4 h-4 animate-spin text-white" />
                  <span>{t('heal.scanningBtn')}</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-white" />
                  <span>{t('heal.runScanBtn')}</span>
                </>
              )}
            </button>

            {/* Run Recovery Protocol Button */}
            <div className="pt-2 border-t border-slate-800/50">
              <button
                onClick={handleRunRecovery}
                disabled={isRecovering}
                className="w-full py-2 px-4 rounded-xl border border-rose-500/40 bg-rose-950/20 hover:bg-rose-900/40 text-rose-400 font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-98 disabled:opacity-50"
              >
                {isRecovering ? (
                  <RotateCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wrench className="w-3.5 h-3.5" />
                )}
                <span>{t('heal.runRecoveryBtn')}</span>
              </button>
              {recoveryMessage && (
                <p className="text-[10px] text-center mt-2 text-rose-300 font-medium animate-fadeIn">
                  {recoveryMessage}
                </p>
              )}
            </div>
          </div>

          {/* Real Upstream Governor & Provider Diagnostics (P6) */}
          <div className="p-5 rounded-2xl bg-[#0c0e14] border border-[#202330] space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold text-cyan-300 flex items-center gap-2">
                <Zap className="w-4 h-4 text-cyan-400" />
                <span>{t('heal.governorHeading')}</span>
              </span>
              {providerDiagnostics?.governor && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300">
                  Governor: {providerDiagnostics.governor.enabled ? 'ON' : 'OFF'}
                </span>
              )}
            </div>
            {providerDiagnostics?.apiKeysPresent && (
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(providerDiagnostics.apiKeysPresent).map(([name, present]) => (
                  <span
                    key={name}
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                      present
                        ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    {name}: {present ? 'KEY_SET' : 'MISSING'}
                  </span>
                ))}
              </div>
            )}
            {Array.isArray(providerDiagnostics?.governor?.providers) &&
            providerDiagnostics.governor.providers.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] font-mono text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-1.5 pr-3">Provider</th>
                      <th className="py-1.5 pr-3">Sent</th>
                      <th className="py-1.5 pr-3">Blocked</th>
                      <th className="py-1.5 pr-3">429</th>
                      <th className="py-1.5 pr-3">5xx</th>
                      <th className="py-1.5 pr-3">Timeout</th>
                      <th className="py-1.5 pr-3">Empty</th>
                      <th className="py-1.5">TTFT p50/p95</th>
                    </tr>
                  </thead>
                  <tbody>
                    {providerDiagnostics.governor.providers.map((row: { provider: string; blockedByReason?: Record<string, unknown>; requestsSent?: number; status429?: number; status5xx?: number; timeouts?: number; emptyOutputs?: number; ttftP50Ms?: number; ttftP95Ms?: number }) => {
                      const blockedTotal = Object.values(row.blockedByReason || {}).reduce<number>(
                        (sum, v) => sum + (Number(v) || 0),
                        0
                      );
                      return (
                        <tr key={row.provider} className="border-b border-slate-900 text-slate-200">
                          <td className="py-1.5 pr-3 text-cyan-300">{row.provider}</td>
                          <td className="py-1.5 pr-3">{row.requestsSent}</td>
                          <td className="py-1.5 pr-3 text-amber-300">{blockedTotal}</td>
                          <td className="py-1.5 pr-3 text-rose-300">{row.status429}</td>
                          <td className="py-1.5 pr-3 text-orange-300">{row.status5xx}</td>
                          <td className="py-1.5 pr-3 text-amber-300">{row.timeouts}</td>
                          <td className="py-1.5 pr-3 text-slate-300">{row.emptyOutputs}</td>
                          <td className="py-1.5 text-slate-300">
                            {row.ttftP50Ms ?? '-'} / {row.ttftP95Ms ?? '-'}ms
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-[11px] text-slate-500 font-mono">
                {t('heal.noUpstreamCalls')}
              </div>
            )}
          </div>

          {/* Healing Reports & Patch Logs */}
          <div className="p-5 rounded-2xl bg-[#0c0e14] border border-[#202330] space-y-3 min-h-[300px]">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-2">
                <Terminal className="w-4 h-4 text-emerald-400" />
                <span>{t('heal.reportsHeading')}</span>
              </span>
              <span className="text-[10px] font-mono text-slate-500">
                {healingReports.length} Auto-Fix Reports
              </span>
            </div>

            {healingReports.length === 0 ? (
              <div className="text-center py-12 text-slate-500 text-xs italic space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-500/50 mx-auto" />
                <div>{t('heal.allSystemsNominal')}</div>
                <p className="text-[10px] text-slate-600">
                  {t('heal.allSystemsNominalHint')}
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[450px] overflow-y-auto custom-scrollbar pr-1">
                {healingReports.map((rep, idx) => (
                  <div
                    key={idx}
                    className={`p-3.5 rounded-xl bg-slate-950 border text-xs space-y-2 animate-fadeIn ${
                      rep.noActionNeeded ? 'border-emerald-500/30' : 'border-amber-500/40'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-emerald-400 flex items-center gap-1.5 font-mono">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{rep.healingStatus || 'Real Diagnostic Analysis Complete'}</span>
                      </span>
                      <span className="font-mono text-slate-500">{rep.timestamp} • {rep.latencyMs}ms</span>
                    </div>

                    {rep.detectedBug ? (
                      <div className="text-slate-200 font-semibold">
                        🐞 {t('heal.detectedBugLabel')}: <span className="text-rose-300 font-mono">{rep.detectedBug}</span>
                      </div>
                    ) : (
                      <div className="text-emerald-300 font-semibold">
                        {t('heal.noRealErrorsFound')}
                      </div>
                    )}

                    <div className="text-slate-400 text-[11px]">
                      🔍 {t('heal.detailsLabel')}: {rep.rootCause}
                    </div>

                    {Array.isArray(rep.autoFixSteps) && rep.autoFixSteps.length > 0 && (
                      <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 space-y-1">
                        <span className="text-[10px] font-mono uppercase text-cyan-400 font-bold block">
                          {t('heal.executedStepsLabel')}
                        </span>
                        {rep.autoFixSteps.map((step: string, sIdx: number) => (
                          <div key={sIdx} className="text-[11px] text-slate-300 flex items-center gap-1.5 font-mono">
                            <span className="text-emerald-400 font-bold">✓</span>
                            <span>{step}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {rep.codeHotfix && (
                      <div className="p-2 rounded bg-black/80 font-mono text-[10px] text-emerald-300 overflow-x-auto border border-emerald-950">
                        <pre>{rep.codeHotfix}</pre>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
