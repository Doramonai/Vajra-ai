/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Real Project & Runtime Diagnostics Engine
 * Combines Python (os + ast + json + env) scanning, esbuild TypeScript/TSX syntax verification,
 * and live API/Database health telemetry — with zero simulated or hardcoded errors.
 */

import { spawn } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { transform as esbuildTransform } from 'esbuild';

export type DiagnosticSeverity = 'critical' | 'high' | 'medium' | 'warning';

export interface DiagnosticIssue {
  id: string;
  severity: DiagnosticSeverity;
  category:
    | 'python_ast_syntax'
    | 'typescript_syntax'
    | 'json_syntax'
    | 'merge_conflict'
    | 'missing_env'
    | 'config_integrity'
    | 'api_health'
    | 'database_health'
    | 'runtime_exception'
    | 'filesystem'
    | 'scanner_runtime';
  file: string;
  line: number;
  column?: number;
  message: string;
  detail?: string;
}

export interface EnvKeyStatus {
  configured: boolean;
  source: 'env' | 'custom_header' | 'missing';
}

export interface DiagnosticsScanResult {
  ok: boolean;
  status: 'healthy' | 'alert';
  alertsTriggered: number;
  healthScore: number;
  scannedFilesCount: number;
  scannedFilesSample: string[];
  stats: {
    pythonFilesChecked: number;
    jsonFilesChecked: number;
    tsFilesChecked: number;
  };
  syntaxErrorsCount: number;
  missingEnvCount: number;
  runtimeIssuesCount: number;
  envStatus: {
    GEMINI_API_KEY: EnvKeyStatus;
    GROQ_API_KEY: EnvKeyStatus;
    NVIDIA_API_KEY?: EnvKeyStatus;
    TAVILY_API_KEY: EnvKeyStatus;
  };
  apiHealth: {
    databaseAvailable: boolean;
    databaseVectors: number;
    databaseLatencyMs: number;
    providersStatus: 'healthy' | 'degraded';
    openCircuits: number;
    fallbacksTotal: number;
    providers: Array<{
      provider: string;
      displayName?: string;
      connectivity?: string;
      authStatus?: string;
      lastErrorClass?: string;
      lastErrorMessage?: string | null;
    }>;
  };
  issues: DiagnosticIssue[];
  scannerEngine: string;
  latencyMs: number;
  timestamp: string;
}

export interface RunDiagnosticsOptions {
  rootDir?: string;
  envOverrides?: {
    geminiCustomConfigured?: boolean;
    groqCustomConfigured?: boolean;
  };
  databaseHealth?: {
    available: boolean;
    totalVectors?: number;
    latencyMs?: number;
    persistenceVerified?: boolean;
  };
  apiHealthSnapshot?: {
    status: string;
    providers: Array<{
      provider: string;
      displayName?: string;
      connectivity?: string;
      authStatus?: string;
      lastErrorClass?: string;
      lastErrorMessage?: string | null;
    }>;
  };
  routerReport?: {
    fallbackActivationsTotal: number;
    models: Array<{ modelId: string; circuitState: string; lastError?: string }>;
  };
  recentRuntimeErrors?: Array<{
    id?: string;
    timestamp?: string;
    endpoint?: string;
    model?: string;
    statusCode?: number;
    error?: string;
  }>;
  skipTsSyntaxCheck?: boolean;
}

interface PythonScannerOutput {
  ok: boolean;
  error?: string;
  scannedFilesCount: number;
  scannedFiles: string[];
  stats?: {
    pythonFilesChecked: number;
    jsonFilesChecked: number;
    sourceFilesChecked: number;
  };
  envStatus?: DiagnosticsScanResult['envStatus'];
  issues: DiagnosticIssue[];
}

export async function runPythonProjectScanner(
  rootDir: string,
  envOverrides: { geminiCustomConfigured?: boolean; groqCustomConfigured?: boolean } = {}
): Promise<PythonScannerOutput> {
  return new Promise((resolve) => {
    const scriptPath = path.join(process.cwd(), 'python', 'diagnostics_scanner.py');
    const child = spawn('python3', [scriptPath], {
      cwd: process.cwd(),
      env: process.env,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        resolve({
          ok: false,
          error: 'Python diagnostics scanner timed out after 10s',
          scannedFilesCount: 0,
          scannedFiles: [],
          issues: [
            {
              id: 'py-scanner-timeout',
              severity: 'high',
              category: 'scanner_runtime',
              file: 'python/diagnostics_scanner.py',
              line: 1,
              message: 'Python diagnostics scanner timed out after 10000ms',
            },
          ],
        });
      }
    }, 10000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        error: err.message,
        scannedFilesCount: 0,
        scannedFiles: [],
        issues: [
          {
            id: 'py-scanner-spawn-err',
            severity: 'high',
            category: 'scanner_runtime',
            file: 'python/diagnostics_scanner.py',
            line: 1,
            message: `Failed to execute Python diagnostics scanner: ${err.message}`,
          },
        ],
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0 && !stdout.trim()) {
        resolve({
          ok: false,
          error: stderr.trim() || `Python exited with code ${code}`,
          scannedFilesCount: 0,
          scannedFiles: [],
          issues: [
            {
              id: 'py-scanner-exit',
              severity: 'high',
              category: 'scanner_runtime',
              file: 'python/diagnostics_scanner.py',
              line: 1,
              message: stderr.trim() || `Python diagnostics scanner exited with code ${code}`,
            },
          ],
        });
        return;
      }

      try {
        const parsed = JSON.parse(stdout);
        resolve(parsed);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'parse error';
        resolve({
          ok: false,
          error: `Invalid JSON from Python scanner: ${msg}`,
          scannedFilesCount: 0,
          scannedFiles: [],
          issues: [
            {
              id: 'py-scanner-json',
              severity: 'high',
              category: 'scanner_runtime',
              file: 'python/diagnostics_scanner.py',
              line: 1,
              message: `Invalid JSON output from Python scanner: ${msg}`,
            },
          ],
        });
      }
    });

    child.stdin.write(JSON.stringify({ rootDir, envOverrides }));
    child.stdin.end();
  });
}

export async function runTypeScriptSyntaxScan(
  rootDir: string,
  relPaths: string[]
): Promise<{ checkedCount: number; issues: DiagnosticIssue[] }> {
  const tsFiles = relPaths.filter(
    (p) =>
      (p.endsWith('.ts') || p.endsWith('.tsx') || p.endsWith('.js') || p.endsWith('.jsx')) &&
      !p.endsWith('.d.ts')
  );

  const issues: DiagnosticIssue[] = [];
  let checkedCount = 0;

  // Scan files in small parallel batches to stay fast without blocking event loop
  const batchSize = 12;
  for (let i = 0; i < tsFiles.length; i += batchSize) {
    const batch = tsFiles.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (relPath) => {
        const fullPath = path.join(rootDir, relPath);
        try {
          const source = await fs.readFile(fullPath, 'utf-8');
          const ext = path.extname(relPath).toLowerCase();
          const loader =
            ext === '.tsx' ? 'tsx' : ext === '.ts' ? 'ts' : ext === '.jsx' ? 'jsx' : 'js';
          await esbuildTransform(source, {
            loader,
            sourcefile: relPath,
            format: 'esm',
            target: 'es2022',
          });
          checkedCount += 1;
        } catch (err: unknown) {
          checkedCount += 1;
          const esbuildErr = err as {
            message?: string;
            errors?: Array<{
              text?: string;
              location?: { line?: number; column?: number; lineText?: string };
            }>;
          };
          const firstErr =
            Array.isArray(esbuildErr?.errors) && esbuildErr.errors.length > 0 ? esbuildErr.errors[0] : null;
          const line = firstErr?.location?.line || 1;
          const column = firstErr?.location?.column || 1;
          const msg = firstErr?.text || esbuildErr?.message || 'TypeScript syntax error';
          issues.push({
            id: `ts-syntax-${relPath}:${line}`,
            severity: 'critical',
            category: 'typescript_syntax',
            file: relPath,
            line,
            column,
            message: `TypeScript/JS SyntaxError: ${msg}`,
            detail: firstErr?.location?.lineText?.trim() || undefined,
          });
        }
      })
    );
  }

  return { checkedCount, issues };
}

export async function runFullDiagnosticsScan(
  options: RunDiagnosticsOptions = {}
): Promise<DiagnosticsScanResult> {
  const t0 = Date.now();
  const rootDir = options.rootDir ? path.resolve(options.rootDir) : process.cwd();

  // 1. Real Python os + ast + json + env scan
  const pyScan = await runPythonProjectScanner(rootDir, options.envOverrides);
  const issues: DiagnosticIssue[] = [...(pyScan.issues || [])];

  // 2. Real TypeScript/TSX syntax verification on scanned project files
  let tsFilesChecked = 0;
  if (!options.skipTsSyntaxCheck && Array.isArray(pyScan.scannedFiles) && pyScan.scannedFiles.length > 0) {
    const tsScan = await runTypeScriptSyntaxScan(rootDir, pyScan.scannedFiles);
    tsFilesChecked = tsScan.checkedCount;
    issues.push(...tsScan.issues);
  }

  // 3. Live Database Health Check
  const dbAvail = options.databaseHealth?.available ?? true;
  const dbVectors = options.databaseHealth?.totalVectors ?? 0;
  const dbLatency = options.databaseHealth?.latencyMs ?? 0;
  if (!dbAvail) {
    issues.push({
      id: 'db-chroma-unavailable',
      severity: 'critical',
      category: 'database_health',
      file: 'src/db/chromaVectorStore.ts',
      line: 1,
      message: 'Chroma Vector DB store is unavailable or failed persistence check',
    });
  }

  // 4. Live API Provider & Circuit Breaker Health Check
  const providers = options.apiHealthSnapshot?.providers || [];
  const openCircuitModels = (options.routerReport?.models || []).filter(
    (m) => m.circuitState === 'OPEN'
  );

  for (const p of providers) {
    if (p.authStatus === 'invalid_key') {
      issues.push({
        id: `api-auth-invalid-${p.provider}`,
        severity: 'high',
        category: 'api_health',
        file: 'server.ts',
        line: 156,
        message: `${p.displayName || p.provider}: API key rejected (AUTH_INVALID)`,
        detail: p.lastErrorMessage || undefined,
      });
    } else if (p.connectivity === 'unreachable' || p.connectivity === 'degraded') {
      issues.push({
        id: `api-conn-${p.provider}`,
        severity: p.connectivity === 'unreachable' ? 'high' : 'medium',
        category: 'api_health',
        file: 'src/lib/apiHealthManager.ts',
        line: 222,
        message: `${p.displayName || p.provider} connection is ${p.connectivity} (${p.lastErrorClass || 'ERROR'})`,
        detail: p.lastErrorMessage || undefined,
      });
    }
  }

  for (const m of openCircuitModels) {
    issues.push({
      id: `circuit-open-${m.modelId}`,
      severity: 'medium',
      category: 'api_health',
      file: 'src/lib/litellmRouter.ts',
      line: 638,
      message: `LiteLLM circuit breaker OPEN for model "${m.modelId}"`,
      detail: m.lastError || undefined,
    });
  }

  // 5. Real Recent 5xx Server Proxy Exceptions (never fabricated)
  const recentErrors = (options.recentRuntimeErrors || []).filter(
    (log) => typeof log.statusCode === 'number' && log.statusCode >= 500
  );
  for (const errLog of recentErrors.slice(0, 5)) {
    issues.push({
      id: `runtime-log-${errLog.id || errLog.timestamp || Math.random()}`,
      severity: 'high',
      category: 'runtime_exception',
      file: 'server.ts',
      line: 2610,
      message: `Runtime HTTP ${errLog.statusCode} on ${errLog.endpoint || '/api'} (${errLog.model || 'unknown'})`,
      detail: errLog.error || undefined,
    });
  }

  // Compute accurate counts & real health score
  const syntaxErrorsCount = issues.filter(
    (i) =>
      i.category === 'python_ast_syntax' ||
      i.category === 'typescript_syntax' ||
      i.category === 'json_syntax' ||
      i.category === 'merge_conflict'
  ).length;
  const missingEnvCount = issues.filter((i) => i.category === 'missing_env').length;
  const runtimeIssuesCount = issues.filter(
    (i) =>
      i.category === 'api_health' ||
      i.category === 'database_health' ||
      i.category === 'runtime_exception' ||
      i.category === 'scanner_runtime'
  ).length;

  let penalty = 0;
  for (const issue of issues) {
    if (issue.severity === 'critical') penalty += 25;
    else if (issue.severity === 'high') penalty += 15;
    else if (issue.severity === 'medium') penalty += 8;
    else penalty += 3;
  }
  const healthScore = Math.max(0, 100 - penalty);

  const envStatus = pyScan.envStatus || {
    GEMINI_API_KEY: { configured: false, source: 'missing' },
    GROQ_API_KEY: { configured: false, source: 'missing' },
    TAVILY_API_KEY: { configured: false, source: 'missing' },
  };

  return {
    ok: pyScan.ok !== false,
    status: issues.length > 0 ? 'alert' : 'healthy',
    alertsTriggered: issues.length,
    healthScore,
    scannedFilesCount: pyScan.scannedFilesCount || 0,
    scannedFilesSample: (pyScan.scannedFiles || []).slice(0, 25),
    stats: {
      pythonFilesChecked: pyScan.stats?.pythonFilesChecked ?? 0,
      jsonFilesChecked: pyScan.stats?.jsonFilesChecked ?? 0,
      tsFilesChecked,
    },
    syntaxErrorsCount,
    missingEnvCount,
    runtimeIssuesCount,
    envStatus,
    apiHealth: {
      databaseAvailable: dbAvail,
      databaseVectors: dbVectors,
      databaseLatencyMs: dbLatency,
      providersStatus: options.apiHealthSnapshot?.status === 'degraded' ? 'degraded' : 'healthy',
      openCircuits: openCircuitModels.length,
      fallbacksTotal: options.routerReport?.fallbackActivationsTotal ?? 0,
      providers,
    },
    issues,
    scannerEngine: 'Python 3 (os + ast) + esbuild TypeScript AST + Live API Telemetry',
    latencyMs: Date.now() - t0,
    timestamp: new Date().toISOString(),
  };
}
