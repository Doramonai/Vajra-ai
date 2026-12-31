/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Persistent User Library Store (IndexedDB via localforage):
 * Stores generated/edited images, Development Labs apps/code/slides,
 * uploaded documents/files, and important Q&A responses along with their
 * corresponding inputs (prompts, source photos, filenames).
 */

import { storage } from './storage';
import type { LibraryItem, LibraryItemType } from '../types';

const LIBRARY_STORAGE_KEY = 'tattva_library_items_v1';
const MAX_LIBRARY_ITEMS = 120;
export const TATTVA_LIBRARY_UPDATED_EVENT = 'tattva:library_updated';

function emitLibraryUpdated(items: LibraryItem[]) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(TATTVA_LIBRARY_UPDATED_EVENT, { detail: { count: items.length } }));
  }
}

export async function loadLibraryItems(): Promise<LibraryItem[]> {
  try {
    const raw = await storage.getItem<LibraryItem[]>(LIBRARY_STORAGE_KEY);
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch {
    return [];
  }
}

export interface SaveLibraryItemInput {
  id?: string;
  type: LibraryItemType;
  title: string;
  prompt: string;
  inputSummary?: string;
  sourceImageUri?: string;
  fileName?: string;
  fileMimeType?: string;
  outputText?: string;
  imageUrl?: string;
  previewHtml?: string;
  rawCode?: string;
  language?: string;
  target?: LibraryItem['target'];
  files?: LibraryItem['files'];
  slides?: LibraryItem['slides'];
  modelName?: string;
  provider?: string;
  sessionId?: string;
  isEditedImage?: boolean;
}

export async function saveLibraryItem(input: SaveLibraryItemInput): Promise<LibraryItem> {
  const existing = await loadLibraryItems();
  const now = new Date().toISOString();
  const safeTitle = (input.title || 'Untitled Creation').trim().slice(0, 140);
  const safePrompt = (input.prompt || input.fileName || safeTitle).trim().slice(0, 4000);

  // Deduplicate if same ID or near-identical entry created just moments ago
  const matchIdx = existing.findIndex(
    (it) =>
      (input.id && it.id === input.id) ||
      (it.type === input.type &&
        it.title === safeTitle &&
        it.prompt === safePrompt &&
        (!input.sessionId || it.sessionId === input.sessionId) &&
        input.type === 'code_app')
  );

  const matchedExisting = matchIdx >= 0 ? existing.at(matchIdx) : undefined;
  const newItem: LibraryItem = {
    id: input.id || matchedExisting?.id || `lib-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type: input.type,
    title: safeTitle,
    prompt: safePrompt,
    inputSummary: input.inputSummary?.slice(0, 1200),
    sourceImageUri: input.sourceImageUri,
    fileName: input.fileName,
    fileMimeType: input.fileMimeType,
    outputText: input.outputText ? input.outputText.slice(0, 16000) : undefined,
    imageUrl: input.imageUrl,
    previewHtml: input.previewHtml ? input.previewHtml.slice(0, 250000) : undefined,
    rawCode: input.rawCode ? input.rawCode.slice(0, 120000) : undefined,
    language: input.language,
    target: input.target,
    files: input.files?.slice(0, 12),
    slides: input.slides,
    modelName: input.modelName,
    provider: input.provider,
    sessionId: input.sessionId,
    isEditedImage: input.isEditedImage,
    createdAt: matchedExisting?.createdAt || now,
  };

  let nextList: LibraryItem[];
  if (matchIdx >= 0) {
    nextList = [newItem, ...existing.filter((_, i) => i !== matchIdx)];
  } else {
    nextList = [newItem, ...existing];
  }

  nextList = nextList.slice(0, MAX_LIBRARY_ITEMS);

  try {
    await storage.setItem(LIBRARY_STORAGE_KEY, nextList);
  } catch {
    // If IndexedDB quota pressure occurs on oversized base64 blobs, trim oldest heavy payloads
    const trimmed = nextList.slice(0, 40);
    await storage.setItem(LIBRARY_STORAGE_KEY, trimmed).catch(() => {});
    nextList = trimmed;
  }

  emitLibraryUpdated(nextList);
  return newItem;
}

export async function deleteLibraryItem(id: string): Promise<LibraryItem[]> {
  const existing = await loadLibraryItems();
  const next = existing.filter((it) => it.id !== id);
  await storage.setItem(LIBRARY_STORAGE_KEY, next).catch(() => {});
  emitLibraryUpdated(next);
  return next;
}

export async function clearLibraryItems(): Promise<void> {
  await storage.setItem(LIBRARY_STORAGE_KEY, []).catch(() => {});
  emitLibraryUpdated([]);
}
