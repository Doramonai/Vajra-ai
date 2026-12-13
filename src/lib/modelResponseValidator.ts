/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Common Provider Response Validation & Standardized Error Classification Layer.
 * Ensures user-facing answers contain genuine non-empty content and separates
 * thinking/reasoning internals from final answers.
 */

export type ModelErrorCode =
  | 'AUTH_ERROR'
  | 'RATE_LIMIT'
  | 'QUOTA_EXCEEDED'
  | 'MODEL_NOT_FOUND'
  | 'PROVIDER_UNAVAILABLE'
  | 'TIMEOUT'
  | 'EMPTY_RESPONSE'
  | 'SAFETY_BLOCK'
  | 'INVALID_RESPONSE'
  | 'STREAM_PARSE_ERROR'
  | 'NETWORK_ERROR';

export type ModelResult = {
  ok: boolean;
  provider: string;
  model: string;
  text?: string;
  errorCode?: ModelErrorCode;
  httpStatus?: number;
  latencyMs: number;
  finishReason?: string;
};

export function validateModelText(text: unknown): {
  valid: boolean;
  normalized: string;
  reason?: 'NON_STRING_RESPONSE' | 'EMPTY_RESPONSE';
} {
  if (typeof text !== 'string') {
    return {
      valid: false,
      normalized: '',
      reason: 'NON_STRING_RESPONSE',
    };
  }

  const normalized = text.trim();

  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      reason: 'EMPTY_RESPONSE',
    };
  }

  return {
    valid: true,
    normalized,
  };
}

/**
 * Classifies HTTP status and provider error messages into standardized error codes.
 * Explicitly distinguishes temporary rate limits (RPM 429) from daily quota exhaustion (RPD),
 * and never confuses HTTP 429 with invalid credentials (AUTH_ERROR).
 */
export function classifyModelError(
  error: unknown,
  httpStatus?: number
): { code: ModelErrorCode; isTransient: boolean; message: string } {
  const msg = String((error as any)?.message || error || '').trim();
  const status = typeof httpStatus === 'number' ? httpStatus : (error as any)?.status || (error as any)?.statusCode;
  const lower = `${msg} ${status || ''}`.toLowerCase();

  // Authentication & API Key errors (401, 403 where key is invalid/missing)
  if (
    status === 401 ||
    lower.includes('invalid api key') ||
    lower.includes('api_key_invalid') ||
    lower.includes('authentication required') ||
    lower.includes('unauthorized') ||
    (status === 403 && (lower.includes('permission_denied') || lower.includes('forbidden') || lower.includes('credentials')))
  ) {
    return {
      code: 'AUTH_ERROR',
      isTransient: false,
      message: 'Invalid or missing API key.',
    };
  }

  // Model not found or deprecated (404)
  if (
    status === 404 ||
    lower.includes('not_found') ||
    lower.includes('model not found') ||
    lower.includes('unsupported model') ||
    lower.includes('unknown model')
  ) {
    return {
      code: 'MODEL_NOT_FOUND',
      isTransient: false,
      message: 'Model is unavailable or not found on the upstream provider.',
    };
  }

  // Safety / Policy blocks
  if (
    lower.includes('safety') ||
    lower.includes('safety_block') ||
    lower.includes('content moderation') ||
    lower.includes('blocked by policy') ||
    lower.includes('prohibited content') ||
    lower.includes('recitation')
  ) {
    return {
      code: 'SAFETY_BLOCK',
      isTransient: false,
      message: 'Generation blocked by provider content safety filters.',
    };
  }

  // Quota Exceeded (Per-Day RPD / Plan limit: 0) vs Rate Limit (Per-Minute RPM)
  const isDailyQuota =
    lower.includes('perday') ||
    lower.includes('rpd') ||
    lower.includes('limit: 0') ||
    lower.includes('limit:0') ||
    lower.includes('generaterequestsperday') ||
    lower.includes('daily limit') ||
    lower.includes('per day') ||
    lower.includes('insufficient_quota') ||
    lower.includes('credit limit');

  if (isDailyQuota) {
    return {
      code: 'QUOTA_EXCEEDED',
      isTransient: false,
      message: 'Daily provider quota exhausted. Resets at midnight Pacific or requires upgraded billing tier.',
    };
  }

  if (
    status === 429 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return {
      code: 'RATE_LIMIT',
      isTransient: true,
      message: 'Temporary rate limit reached. Retrying automatically or switching to next priority tier.',
    };
  }

  // Timeouts
  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('deadline_exceeded') ||
    status === 504 ||
    status === 408
  ) {
    return {
      code: 'TIMEOUT',
      isTransient: true,
      message: 'Provider connection or inference timed out.',
    };
  }

  // Provider Unavailable (503 / 502)
  if (
    status === 503 ||
    status === 502 ||
    status === 500 ||
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('bad gateway') ||
    lower.includes('internal server error') ||
    lower.includes('service temporarily overloaded')
  ) {
    return {
      code: 'PROVIDER_UNAVAILABLE',
      isTransient: true,
      message: 'Upstream provider service temporarily overloaded or unavailable.',
    };
  }

  // Network / Socket errors
  if (
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('enotfound') ||
    lower.includes('network') ||
    lower.includes('socket hang up') ||
    lower.includes('failed to fetch')
  ) {
    return {
      code: 'NETWORK_ERROR',
      isTransient: true,
      message: 'Network error connecting to provider endpoint.',
    };
  }

  // Empty response
  if (lower.includes('empty response') || lower.includes('no content') || lower.includes('empty stream')) {
    return {
      code: 'EMPTY_RESPONSE',
      isTransient: true,
      message: 'Provider returned an empty response.',
    };
  }

  // Stream parse errors
  if (lower.includes('parse') || lower.includes('malformed') || lower.includes('syntaxerror')) {
    return {
      code: 'STREAM_PARSE_ERROR',
      isTransient: true,
      message: 'Error parsing provider stream payload.',
    };
  }

  return {
    code: 'INVALID_RESPONSE',
    isTransient: true,
    message: msg || 'Unexpected provider response format.',
  };
}
