/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure helpers for chat message retry safety and full attachment/flag preservation.
 */

import type { MobileChatMessage } from '../types';

export interface RetryAttachmentPayload {
  data?: string;
  fileUri?: string;
  mimeType: string;
  name: string;
  size?: number;
  previewUrl?: string;
}

export interface RetryRequestOptions {
  councilMode?: boolean;
  crossVerify?: boolean;
}

export interface RetrySubmission {
  truncateToIndex: number;
  text: string;
  attachments?: RetryAttachmentPayload[];
  options?: RetryRequestOptions;
}

/**
 * Extracts the exact MIME type declared in a data URL header (e.g. `data:image/png;base64,...`).
 * Never guesses or hardcodes `image/jpeg`.
 */
export function extractMimeTypeFromDataUrl(url?: string): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith('data:')) return null;
  const match = /^data:([^;,]+)(?:[;,]|$)/i.exec(trimmed);
  if (!match || !match[1]) return null;
  return match[1].trim().toLowerCase();
}

/**
 * Restricts retry/regenerate exclusively to the latest conversation turn so users
 * can never accidentally wipe subsequent chat history.
 *
 * Allowed indices:
 * - The final message (`messages.length - 1`), whether user or assistant.
 * - The preceding user message (`messages.length - 2`) when the final message is an assistant reply.
 */
export function isRetryAllowedForMessageIndex(
  messages: ReadonlyArray<Pick<MobileChatMessage, 'role'>>,
  msgIndex: number
): boolean {
  if (!Array.isArray(messages) || messages.length === 0) return false;
  if (!Number.isInteger(msgIndex) || msgIndex < 0 || msgIndex >= messages.length) return false;
  const lastIndex = messages.length - 1;
  if (msgIndex === lastIndex) return true;
  const lastMsg = messages.at(lastIndex);
  const candidateMsg = messages.at(msgIndex);
  if (
    msgIndex === lastIndex - 1 &&
    lastMsg !== undefined &&
    lastMsg.role !== 'user' &&
    candidateMsg !== undefined &&
    candidateMsg.role === 'user'
  ) {
    return true;
  }
  return false;
}

/**
 * Reconstructs ALL attachments from a saved user message without dropping audio, PDFs,
 * documents, HD images, or extra files, and without forcing `mimeType: 'image/jpeg'`.
 */
export function buildRetryAttachmentsFromMessage(
  msg: MobileChatMessage
): RetryAttachmentPayload[] | undefined {
  if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
    const reconstructed: RetryAttachmentPayload[] = [];
    for (const [i, att] of msg.attachments.entries()) {
      if (!att) continue;
      const inlineData =
        (typeof att.data === 'string' && att.data) ||
        (typeof att.previewUrl === 'string' && att.previewUrl) ||
        (i === 0 && typeof att.mimeType === 'string' && att.mimeType.startsWith('image/') && msg.imageUri
          ? msg.imageUri
          : undefined);
      const fileUri = typeof att.fileUri === 'string' && att.fileUri.trim() ? att.fileUri.trim() : undefined;
      if (!fileUri && !inlineData) continue;

      const resolvedMimeType =
        (typeof att.mimeType === 'string' && att.mimeType.trim()) ||
        extractMimeTypeFromDataUrl(inlineData) ||
        'application/octet-stream';

      reconstructed.push({
        ...(inlineData ? { data: inlineData } : {}),
        ...(fileUri ? { fileUri } : {}),
        mimeType: resolvedMimeType,
        name: (typeof att.name === 'string' && att.name.trim()) || `attachment-${i + 1}`,
        ...(typeof att.size === 'number' ? { size: att.size } : {}),
        ...(typeof att.previewUrl === 'string' && att.previewUrl ? { previewUrl: att.previewUrl } : {}),
      });
    }
    if (reconstructed.length > 0) {
      return reconstructed;
    }
  }

  // Legacy fallback for older messages persisted with only `imageUri`
  if (typeof msg.imageUri === 'string' && msg.imageUri.trim()) {
    const derivedMime = extractMimeTypeFromDataUrl(msg.imageUri) || 'application/octet-stream';
    return [
      {
        data: msg.imageUri,
        mimeType: derivedMime,
        name: msg.documentName || 'attachment',
      },
    ];
  }

  return undefined;
}

/**
 * Validates and builds a safe retry submission payload for `messageId`.
 * Returns `null` if the message does not exist or is NOT in the latest turn.
 */
export function buildRetrySubmission(
  messages: ReadonlyArray<MobileChatMessage>,
  messageId: string
): RetrySubmission | null {
  if (!Array.isArray(messages) || messages.length === 0 || !messageId) return null;
  const msgIndex = messages.findIndex((m) => m.id === messageId);
  if (msgIndex === -1) return null;
  if (!isRetryAllowedForMessageIndex(messages, msgIndex)) return null;

  const targetMsg = messages.at(msgIndex);
  if (!targetMsg) return null;

  let truncateToIndex: number;
  let sourceUserMsg: MobileChatMessage;

  if (targetMsg.role === 'user') {
    truncateToIndex = msgIndex;
    sourceUserMsg = targetMsg;
  } else {
    const prevUserIdx = msgIndex - 1;
    const prevUserMsg = prevUserIdx >= 0 ? messages.at(prevUserIdx) : undefined;
    if (!prevUserMsg || prevUserMsg.role !== 'user') {
      return null;
    }
    truncateToIndex = prevUserIdx;
    sourceUserMsg = prevUserMsg;
  }

  const attachments = buildRetryAttachmentsFromMessage(sourceUserMsg);
  const options: RetryRequestOptions | undefined = sourceUserMsg.requestOptions
    ? {
        ...(typeof sourceUserMsg.requestOptions.councilMode === 'boolean'
          ? { councilMode: sourceUserMsg.requestOptions.councilMode }
          : {}),
        ...(typeof sourceUserMsg.requestOptions.crossVerify === 'boolean'
          ? { crossVerify: sourceUserMsg.requestOptions.crossVerify }
          : {}),
      }
    : undefined;

  return {
    truncateToIndex,
    text: sourceUserMsg.content,
    ...(attachments ? { attachments } : {}),
    ...(options && Object.keys(options).length > 0 ? { options } : {}),
  };
}
