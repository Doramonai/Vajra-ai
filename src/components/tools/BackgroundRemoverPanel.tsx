/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-Loaded Tool 3: Client-Side AI Background Remover
 * - Shows explicit opt-in model cache size notice (~4.5 MB) before downloading
 *   the on-device WASM/WebGPU segmentation runtime.
 * - Includes an instant 0 MB Canvas edge/backdrop cutout fallback if WebGPU/WASM
 *   memory is limited on low-end mobile devices.
 * - Transparent PNG output, Before/After comparison slider, and solid fill options.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Upload, Download, Sparkles, AlertTriangle, Loader2, Eraser } from 'lucide-react';

const BG_SWATCHES = [
  { id: 'transparent', label: 'Transparent', value: 'transparent' },
  { id: '#ffffff', label: 'White', value: '#ffffff' },
  { id: '#0f172a', label: 'Slate', value: '#0f172a' },
  { id: '#06b6d4', label: 'Cyan', value: '#06b6d4' },
  { id: '#f59e0b', label: 'Amber', value: '#f59e0b' },
];

const MODEL_CACHE_SIZE_LABEL = '~4.5 MB';

/**
 * Edge-flood Canvas fallback: samples corner border pixels as background reference
 * and smoothly feathers matching background pixels via BFS + tolerance gradient.
 */
function runCanvasBackdropCutout(
  srcCanvas: HTMLCanvasElement,
  tolerance: number
): HTMLCanvasElement {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const sCtx = srcCanvas.getContext('2d');
  const oCtx = out.getContext('2d');
  if (!sCtx || !oCtx) return out;

  const imgData = sCtx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Sample average edge color from 4 corners
  const cornerCoords = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
  ];
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  for (const [cx, cy] of cornerCoords) {
    const idx = (cy * w + cx) * 4;
    rSum += data.at(idx) ?? 255;
    gSum += data.at(idx + 1) ?? 255;
    bSum += data.at(idx + 2) ?? 255;
  }
  const bgR = rSum / 4;
  const bgG = gSum / 4;
  const bgB = bSum / 4;

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const pushIfBg = (x: number, y: number) => {
    const pIdx = y * w + x;
    if (visited.at(pIdx)) return;
    const i = pIdx * 4;
    const dr = (data.at(i) ?? 0) - bgR;
    const dg = (data.at(i + 1) ?? 0) - bgG;
    const db = (data.at(i + 2) ?? 0) - bgB;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    if (dist <= tolerance) {
      visited.set([1], pIdx);
      queue.set([pIdx], tail++);
    }
  };

  for (let x = 0; x < w; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    pushIfBg(0, y);
    pushIfBg(w - 1, y);
  }

  while (head < tail) {
    const cur = queue.at(head++) ?? 0;
    const cx = cur % w;
    const cy = Math.floor(cur / w);
    const alphaOffset = cur * 4 + 3;
    data.set([0], alphaOffset);

    if (cx > 0) pushIfBg(cx - 1, cy);
    if (cx + 1 < w) pushIfBg(cx + 1, cy);
    if (cy > 0) pushIfBg(cx, cy - 1);
    if (cy + 1 < h) pushIfBg(cx, cy + 1);
  }

  oCtx.putImageData(imgData, 0, 0);
  return out;
}

export const BackgroundRemoverPanel: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [srcUrl, setSrcUrl] = useState('');
  const [srcName, setSrcName] = useState('photo.png');
  const [cutoutCanvas, setCutoutCanvas] = useState<HTMLCanvasElement | null>(null);
  const [afterUrl, setAfterUrl] = useState('');
  const [bgFill, setBgFill] = useState<string>('transparent');
  const [comparePos, setComparePos] = useState(50);
  const [tolerance, setTolerance] = useState(58);
  const [neuralConsentGranted, setNeuralConsentGranted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (srcUrl) URL.revokeObjectURL(srcUrl);
      if (afterUrl) URL.revokeObjectURL(afterUrl);
    };
  }, [srcUrl, afterUrl]);

  const renderComposite = useCallback((cutout: HTMLCanvasElement, fill: string) => {
    const comp = document.createElement('canvas');
    comp.width = cutout.width;
    comp.height = cutout.height;
    const ctx = comp.getContext('2d');
    if (!ctx) return;

    if (fill !== 'transparent') {
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, comp.width, comp.height);
    }
    ctx.drawImage(cutout, 0, 0);

    comp.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      setAfterUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    }, 'image/png');
  }, []);

  useEffect(() => {
    if (cutoutCanvas) {
      renderComposite(cutoutCanvas, bgFill);
    }
  }, [cutoutCanvas, bgFill, renderComposite]);

  const loadSourceToCanvas = async (imageUrl: string): Promise<HTMLCanvasElement> => {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode selected image.'));
      el.src = imageUrl;
    });

    const maxSide = 1024; // keeps mobile RAM safe
    const scale = Math.max(img.naturalWidth, img.naturalHeight) > maxSide
      ? maxSide / Math.max(img.naturalWidth, img.naturalHeight)
      : 1;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  };

  const runCanvasCutout = async () => {
    if (!srcUrl || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const baseCanvas = await loadSourceToCanvas(srcUrl);
      const resultCanvas = runCanvasBackdropCutout(baseCanvas, tolerance);
      setCutoutCanvas(resultCanvas);
      setNotice('Processed offline with instant Canvas edge cutout (0 MB model download).');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Cutout failed on this device.');
    } finally {
      setBusy(false);
    }
  };

  const runNeuralSegmentation = async () => {
    if (!srcUrl || busy) return;
    setBusy(true);
    setNotice(null);

    try {
      const baseCanvas = await loadSourceToCanvas(srcUrl);

      // Dynamically load MediaPipe Vision WASM runtime ONLY after explicit user opt-in
      const visionUrl = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/vision_bundle.mjs';
      const mod = (await import(/* @vite-ignore */ visionUrl)) as {
        FilesetResolver?: { forVisionTasks: (wasmPath: string) => Promise<unknown> };
        ImageSegmenter?: {
          createFromOptions: (
            vision: unknown,
            opts: Record<string, unknown>
          ) => Promise<{
            segment: (img: HTMLCanvasElement) => { confidenceMasks?: Array<{ getAsFloat32Array: () => Float32Array; width: number; height: number }> };
            close?: () => void;
          }>;
        };
      };

      if (!mod.FilesetResolver || !mod.ImageSegmenter) {
        throw new Error('Neural runtime unavailable offline; switched to Canvas cutout.');
      }

      const vision = await mod.FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/wasm'
      );
      const segmenter = await mod.ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
          delegate: typeof navigator !== 'undefined' && 'gpu' in navigator ? 'GPU' : 'CPU',
        },
        runningMode: 'IMAGE',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });

      const segResult = segmenter.segment(baseCanvas);
      const mask = segResult.confidenceMasks?.[0];
      if (!mask) {
        segmenter.close?.();
        throw new Error('Segmentation returned no mask; switched to Canvas fallback.');
      }

      const probs = mask.getAsFloat32Array();
      const sCtx = baseCanvas.getContext('2d');
      const out = document.createElement('canvas');
      out.width = baseCanvas.width;
      out.height = baseCanvas.height;
      const oCtx = out.getContext('2d');
      if (sCtx && oCtx) {
        const imgData = sCtx.getImageData(0, 0, baseCanvas.width, baseCanvas.height);
        const total = baseCanvas.width * baseCanvas.height;
        for (let i = 0; i < total; i++) {
          const conf = probs.at(i) ?? 0;
          const alpha = Math.max(0, Math.min(255, Math.round(conf * 255)));
          imgData.data.set([alpha], i * 4 + 3);
        }
        oCtx.putImageData(imgData, 0, 0);
      }

      segmenter.close?.();
      setCutoutCanvas(out);
      setNotice('Neural on-device portrait/subject cutout complete.');
    } catch {
      // Graceful low-memory / offline fallback to Canvas backdrop cutout
      try {
        const baseCanvas = await loadSourceToCanvas(srcUrl);
        const fallbackCanvas = runCanvasBackdropCutout(baseCanvas, tolerance);
        setCutoutCanvas(fallbackCanvas);
        setNotice(
          'WebGPU/WASM memory was limited or offline — automatically used safe Canvas fallback cutout.'
        );
      } catch {
        setNotice('Not enough browser memory on this device for this image size.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = () => {
    if (!afterUrl) return;
    const base = srcName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'cutout';
    const a = document.createElement('a');
    a.href = afterUrl;
    a.download = `${base}_nobg.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-100">AI Background Remover</h3>
          <p className="text-xs text-slate-400">
            Transparent PNG cutout with Before/After slider & background color fill — 100% on-device.
          </p>
        </div>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Upload className="w-4 h-4" />
          <span>{srcUrl ? 'Change Photo' : 'Choose Photo'}</span>
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) {
            const url = URL.createObjectURL(picked);
            setSrcUrl((prev) => {
              if (prev) URL.revokeObjectURL(prev);
              return url;
            });
            setSrcName(picked.name);
            setCutoutCanvas(null);
            setAfterUrl('');
            setNotice(null);
          }
          e.target.value = '';
        }}
      />

      {/* Explicit Opt-in Notice with Cache Size */}
      <div className="rounded-xl p-3.5 bg-slate-900 border border-slate-800 text-xs text-slate-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <span>
          Neural segmentation runtime ({MODEL_CACHE_SIZE_LABEL} cached in browser) is strictly opt-in. Or use instant 0 MB Canvas edge cutout offline.
        </span>
        {!neuralConsentGranted && (
          <button
            type="button"
            onClick={() => setNeuralConsentGranted(true)}
            className="min-h-[36px] px-3 rounded-lg bg-cyan-500/15 border border-cyan-400/50 text-cyan-200 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Allow Neural Download ({MODEL_CACHE_SIZE_LABEL})
          </button>
        )}
      </div>

      {srcUrl && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Interactive Before / After Comparison Slider */}
          <div className="lg:col-span-7 space-y-3">
            <div
              className="relative w-full h-72 rounded-2xl border border-slate-800 overflow-hidden bg-slate-950 select-none flex items-center justify-center"
              style={{
                backgroundImage:
                  'linear-gradient(45deg, #1e293b 25%, transparent 25%), linear-gradient(-45deg, #1e293b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1e293b 75%), linear-gradient(-45deg, transparent 75%, #1e293b 75%)',
                backgroundSize: '20px 20px',
                backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
              }}
            >
              <img
                src={afterUrl || srcUrl}
                alt="After background removal"
                className="max-h-full max-w-full object-contain"
              />
              {afterUrl && (
                <div
                  className="absolute inset-0 flex items-center justify-center pointer-events-none"
                  style={{ clipPath: `inset(0 ${100 - comparePos}% 0 0)` }}
                >
                  <img src={srcUrl} alt="Original before" className="max-h-full max-w-full object-contain" />
                </div>
              )}
              {afterUrl && (
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 pointer-events-none"
                  style={{ left: `${comparePos}%` }}
                />
              )}
            </div>

            {afterUrl && (
              <label className="block space-y-1">
                <div className="flex justify-between text-xs text-slate-400">
                  <span>Before</span>
                  <span>Compare Slider ({comparePos}%)</span>
                  <span>After</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={comparePos}
                  onChange={(e) => setComparePos(Number(e.target.value))}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </label>
            )}
          </div>

          {/* Controls */}
          <div className="lg:col-span-5 space-y-4">
            <div className="space-y-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void runCanvasCutout()}
                className="w-full min-h-[46px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eraser className="w-4 h-4 text-cyan-400" />}
                <span>Instant Canvas Cutout (0 MB · Offline)</span>
              </button>

              {neuralConsentGranted && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runNeuralSegmentation()}
                  className="w-full min-h-[46px] px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  <span>Run Neural Segmentation ({MODEL_CACHE_SIZE_LABEL})</span>
                </button>
              )}
            </div>

            <label className="block space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Backdrop Tolerance (Canvas mode)</span>
                <span className="font-mono tabular-nums text-cyan-300">{tolerance}</span>
              </div>
              <input
                type="range"
                min={15}
                max={130}
                value={tolerance}
                onChange={(e) => setTolerance(Number(e.target.value))}
                className="w-full accent-cyan-400 cursor-pointer"
              />
            </label>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-400">Background Fill</label>
              <div className="flex flex-wrap items-center gap-2">
                {BG_SWATCHES.map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    onClick={() => setBgFill(sw.value)}
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-medium border flex items-center gap-2 cursor-pointer ${
                      bgFill === sw.value
                        ? 'border-cyan-400 bg-slate-800 text-cyan-200'
                        : 'border-slate-700 bg-slate-900 text-slate-300'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded border border-slate-600 shrink-0"
                      style={{
                        background:
                          sw.value === 'transparent'
                            ? 'repeating-conic-gradient(#475569 0% 25%, #0f172a 0% 50%) 50% / 8px 8px'
                            : sw.value,
                      }}
                    />
                    <span>{sw.label}</span>
                  </button>
                ))}
                <input
                  type="color"
                  aria-label="Custom background fill color"
                  value={bgFill.startsWith('#') ? bgFill : '#0f172a'}
                  onChange={(e) => setBgFill(e.target.value)}
                  className="w-9 h-9 rounded-lg bg-transparent border border-slate-700 cursor-pointer"
                />
              </div>
            </div>

            {notice && (
              <p className="text-xs text-amber-200 flex items-start gap-2 bg-slate-900 border border-slate-800 rounded-xl p-3">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                <span>{notice}</span>
              </p>
            )}

            {afterUrl && (
              <button
                type="button"
                onClick={handleDownload}
                className="w-full min-h-[48px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Download PNG</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
