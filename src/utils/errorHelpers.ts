/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared strict unknown-error narrowing helpers (erasable Node v22 TypeScript).
 */

export interface ErrorLikeObject {
  message?: unknown;
  name?: unknown;
  code?: unknown;
  status?: unknown;
  statusCode?: unknown;
  response?: {
    status?: unknown;
    data?: unknown;
  };
  cause?: unknown;
  stack?: unknown;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function getErrorMessage(err: unknown, fallback = 'Unknown error'): string {
  if (err instanceof Error) return err.message || fallback;
  if (typeof err === 'string') return err || fallback;
  if (isRecord(err) && typeof err.message === 'string' && err.message.trim()) {
    return err.message;
  }
  if (isRecord(err) && isRecord(err.error) && typeof err.error.message === 'string' && err.error.message.trim()) {
    return err.error.message;
  }
  return fallback;
}

export function getErrorName(err: unknown): string {
  if (err instanceof Error) return err.name;
  if (isRecord(err) && typeof err.name === 'string') return err.name;
  return '';
}

export function getErrorStatus(err: unknown): number | undefined {
  if (!isRecord(err)) return undefined;
  const direct = err.status ?? err.statusCode;
  if (typeof direct === 'number' && Number.isFinite(direct)) return direct;
  if (isRecord(err.response) && typeof err.response.status === 'number' && Number.isFinite(err.response.status)) {
    return err.response.status;
  }
  return undefined;
}

export function getErrorCode(err: unknown): string | undefined {
  if (!isRecord(err)) return undefined;
  if (typeof err.code === 'string' || typeof err.code === 'number') return String(err.code);
  return undefined;
}

export function isAbortLikeError(err: unknown): boolean {
  const name = getErrorName(err);
  if (name === 'AbortError') return true;
  const code = getErrorCode(err);
  if (code === 'ABORT_ERR') return true;
  const msg = getErrorMessage(err, '');
  return /abort/i.test(msg);
}
