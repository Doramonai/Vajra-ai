/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Support & Privacy Contact Configuration (Single Source of Truth)
 */

export const DEFAULT_SUPPORT_EMAIL = 'tattva.mitra.vajra.ai.support@gmail.com';

const rawEnvSupportEmail =
  (typeof import.meta !== 'undefined' &&
    ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_PRIVACY_CONTACT_EMAIL ||
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SUPPORT_EMAIL)) ||
  '';

const trimmedEnvEmail = rawEnvSupportEmail.trim();

export const SUPPORT_EMAIL: string =
  trimmedEnvEmail && !trimmedEnvEmail.toLowerCase().endsWith('.local')
    ? trimmedEnvEmail
    : DEFAULT_SUPPORT_EMAIL;

export const SUPPORT_DISPLAY_NAME = 'तत्व AI / मित्र AI / वज्र AI Support Team';

export const GRIEVANCE_OFFICER_NAME: string =
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_GRIEVANCE_OFFICER_NAME?.trim()) ||
  '';

export function buildSupportMailtoUrl(params: {
  subject?: string;
  body?: string;
  to?: string;
} = {}): string {
  const recipient = (params.to || SUPPORT_EMAIL).trim() || DEFAULT_SUPPORT_EMAIL;
  const queryParts: string[] = [];
  if (params.subject) {
    queryParts.push(`subject=${encodeURIComponent(params.subject)}`);
  }
  if (params.body) {
    queryParts.push(`body=${encodeURIComponent(params.body)}`);
  }
  return `mailto:${recipient}${queryParts.length > 0 ? `?${queryParts.join('&')}` : ''}`;
}
