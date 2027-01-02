/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-Loaded Tool 1: Client-Side PDF Toolkit (pdf-lib)
 * Merge multiple PDFs, split by page range, reorder/delete page chips,
 * preview basic text, and download processed PDF — 100% on-device.
 */

import React, { useState, useRef, useCallback } from 'react';
import {
  FileText,
  Upload,
  Plus,
  Trash2,
  ArrowLeft,
  ArrowRight,
  Download,
  Loader2,
  Scissors,
  Layers,
  AlertCircle,
  Eye,
} from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import { parsePdfPageRanges } from '../../lib/smartToolsUtils';
import { formatBytes } from '../../lib/mediaConverter';

interface LoadedPdfItem {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  bytes: Uint8Array;
}

interface PageChip {
  key: string;
  sourceDocId: string;
  sourceDocName: string;
  sourcePageIndex: number; // 0-based
}

function extractReadablePdfTextPreview(bytes: Uint8Array): string {
  // Fast client-side heuristic extraction of literal PDF text tokens (TJ/Tj) without heavy worker downloads
  const sample = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 300_000)));
  const snippets: string[] = [];
  let inParens = false;
  let escaped = false;
  let buf = '';

  for (let i = 0; i < sample.length && snippets.join(' ').length < 2400; i++) {
    const ch = sample.charAt(i);
    if (!inParens) {
      if (ch === '(') {
        inParens = true;
        buf = '';
      }
      continue;
    }
    if (escaped) {
      if (ch === 'n') buf += '\n';
      else if (ch === 'r') buf += ' ';
      else if (ch === 't') buf += ' ';
      else buf += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === ')') {
      inParens = false;
      const cleaned = buf.replace(/[^\x20-\x7E\n\u0900-\u097F]/g, '').trim();
      if (cleaned.length >= 2 && /[A-Za-z0-9\u0900-\u097F]/.test(cleaned)) {
        snippets.push(cleaned);
      }
      continue;
    }
    if (buf.length < 200) {
      buf += ch;
    }
  }

  return snippets.join(' ').replace(/\s+/g, ' ').trim();
}

export const PdfToolkitPanel: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [docs, setDocs] = useState<LoadedPdfItem[]>([]);
  const [chips, setChips] = useState<PageChip[]>([]);
  const [rangeExpr, setRangeExpr] = useState('');
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleFilesSelected = useCallback(async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const addedDocs: LoadedPdfItem[] = [];
      const addedChips: PageChip[] = [];

      for (const file of Array.from(fileList)) {
        if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
          continue;
        }
        const rawBytes = new Uint8Array(await file.arrayBuffer());
        const pdfDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
        const count = pdfDoc.getPageCount();
        const docId = `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        addedDocs.push({
          id: docId,
          name: file.name,
          size: file.size,
          pageCount: count,
          bytes: rawBytes,
        });
        for (let p = 0; p < count; p++) {
          addedChips.push({
            key: `${docId}_p${p}`,
            sourceDocId: docId,
            sourceDocName: file.name,
            sourcePageIndex: p,
          });
        }
      }

      if (addedDocs.length === 0) {
        setErrorMsg('Please select one or more valid PDF files.');
        return;
      }

      setDocs((prev) => [...prev, ...addedDocs]);
      setChips((prev) => [...prev, ...addedChips]);
      setStatusMsg(`Loaded ${addedDocs.length} PDF(s) (${addedChips.length} pages). Zero server upload.`);
    } catch {
      setErrorMsg('Could not read one of the selected PDF files.');
    } finally {
      setBusy(false);
    }
  }, []);

  const moveChip = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= chips.length) return;
    setChips((prev) => {
      const next = [...prev];
      const currentItem = next.at(idx);
      const swapItem = next.at(target);
      if (!currentItem || !swapItem) return prev;
      next.splice(idx, 1, swapItem);
      next.splice(target, 1, currentItem);
      return next;
    });
  };

  const removeChip = (idx: number) => {
    setChips((prev) => prev.filter((_, i) => i !== idx));
  };

  const applyRangeFilter = () => {
    setErrorMsg(null);
    if (chips.length === 0) return;
    const parsed = parsePdfPageRanges(rangeExpr, chips.length);
    if (parsed.invalidTokens.length > 0) {
      setErrorMsg(`Invalid page range token(s): ${parsed.invalidTokens.join(', ')}`);
      return;
    }
    if (parsed.zeroBased.length === 0) {
      setErrorMsg('No pages matched that range.');
      return;
    }
    setChips((prev) =>
      parsed.zeroBased
        .map((idx) => prev.at(idx))
        .filter((c): c is PageChip => Boolean(c))
    );
    setRangeExpr('');
    setStatusMsg(`Kept ${parsed.zeroBased.length} page(s) in custom order.`);
  };

  const handleExtractTextPreview = () => {
    if (docs.length === 0) return;
    const combined = docs
      .map((d) => `--- ${d.name} ---\n${extractReadablePdfTextPreview(d.bytes) || '(Scanned/vector PDF — no embedded ASCII/Devanagari text literals found)'}`)
      .join('\n\n');
    setTextPreview(combined);
  };

  const handleBuildAndDownload = async () => {
    if (chips.length === 0 || busy) return;
    setBusy(true);
    setErrorMsg(null);

    try {
      const outPdf = await PDFDocument.create();
      const loadedCache = new Map<string, PDFDocument>();

      for (const chip of chips) {
        let srcDoc = loadedCache.get(chip.sourceDocId);
        if (!srcDoc) {
          const docMeta = docs.find((d) => d.id === chip.sourceDocId);
          if (!docMeta) continue;
          srcDoc = await PDFDocument.load(docMeta.bytes, { ignoreEncryption: true });
          loadedCache.set(chip.sourceDocId, srcDoc);
        }
        const [copied] = await outPdf.copyPages(srcDoc, [chip.sourcePageIndex]);
        if (copied) outPdf.addPage(copied);
      }

      const outBytes = await outPdf.save();
      const safeBytes = new Uint8Array(outBytes.byteLength);
      safeBytes.set(outBytes);
      const blob = new Blob([safeBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const baseName = (docs[0]?.name || 'document.pdf').replace(/\.pdf$/i, '').slice(0, 48);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}_edited_${chips.length}p.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      setStatusMsg(`Downloaded ${chips.length}-page PDF (${formatBytes(blob.size)}).`);
    } catch {
      setErrorMsg('Failed to build output PDF.');
    } finally {
      setBusy(false);
    }
  };

  const resetAll = () => {
    setDocs([]);
    setChips([]);
    setRangeExpr('');
    setTextPreview(null);
    setErrorMsg(null);
    setStatusMsg(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-100">PDF Toolkit (Merge, Split & Reorder)</h3>
          <p className="text-xs text-slate-400">
            Merge multiple PDFs, keep or reorder pages via tap chips, and export offline.
          </p>
        </div>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
        >
          {docs.length > 0 ? <Plus className="w-4 h-4" /> : <Upload className="w-4 h-4" />}
          <span>{docs.length > 0 ? 'Add Another PDF' : 'Choose PDF File(s)'}</span>
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {docs.length === 0 ? (
        <div
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className="rounded-2xl border-2 border-dashed border-slate-700 hover:border-cyan-500/60 bg-slate-900/50 p-8 text-center cursor-pointer transition-colors"
        >
          <FileText className="w-8 h-8 text-cyan-400 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-200">Select one or multiple PDFs from your device</p>
          <p className="text-xs text-slate-400 mt-1">100% browser processing with pdf-lib — nothing leaves your phone or PC.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Split / Filter by Page Range */}
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="flex-1">
                <label className="block text-xs text-slate-400 mb-1">
                  Split / Keep Page Range (1 to {chips.length})
                </label>
                <input
                  type="text"
                  value={rangeExpr}
                  onChange={(e) => setRangeExpr(e.target.value)}
                  placeholder="e.g. 1-3, 5, 7-9"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={applyRangeFilter}
                  disabled={!rangeExpr.trim() || busy}
                  className="min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <Scissors className="w-4 h-4 text-cyan-400" />
                  <span>Apply Range</span>
                </button>
                <button
                  type="button"
                  onClick={handleExtractTextPreview}
                  className="min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Eye className="w-4 h-4 text-amber-400" />
                  <span>Text Preview</span>
                </button>
              </div>
            </div>

            <p className="text-xs text-slate-400 tabular-nums">
              {docs.length} source file(s) · {chips.length} output page(s)
            </p>
          </div>

          {/* Mobile-Friendly Page Chips */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
            {chips.map((chip, idx) => (
              <div
                key={`${chip.key}_${idx}`}
                className="rounded-xl bg-slate-900 border border-slate-800 p-2.5 flex flex-col justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-cyan-300 tabular-nums">
                    Page {idx + 1}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {chip.sourceDocName} · p.{chip.sourcePageIndex + 1}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-800/80">
                  <button
                    type="button"
                    aria-label={`Move page ${idx + 1} earlier`}
                    disabled={idx === 0 || busy}
                    onClick={() => moveChip(idx, -1)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move page ${idx + 1} later`}
                    disabled={idx === chips.length - 1 || busy}
                    onClick={() => moveChip(idx, 1)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove page ${idx + 1}`}
                    disabled={busy}
                    onClick={() => removeChip(idx)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-rose-950/60 text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {textPreview !== null && (
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">Basic Text Preview</span>
                <button
                  type="button"
                  onClick={() => setTextPreview(null)}
                  className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Hide
                </button>
              </div>
              <pre className="text-xs text-slate-300 whitespace-pre-wrap max-h-48 overflow-y-auto font-sans leading-relaxed">
                {textPreview}
              </pre>
            </div>
          )}

          {errorMsg && (
            <div role="alert" className="rounded-xl p-3 bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {statusMsg && !errorMsg && (
            <p className="text-xs text-emerald-300 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>{statusMsg}</span>
            </p>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={chips.length === 0 || busy}
              onClick={() => void handleBuildAndDownload()}
              className="flex-1 min-h-[48px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              <span>Download Edited PDF ({chips.length} pages)</span>
            </button>
            <button
              type="button"
              onClick={resetAll}
              disabled={busy}
              className="min-h-[48px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
            >
              Clear All
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
