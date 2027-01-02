/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-Loaded Tool 2: Client-Side Image Utility Pack (Canvas API)
 * Zero heavy dependencies: compress/resize JPG, PNG, WebP with live
 * Before vs After size comparison, automatic EXIF metadata stripping via
 * Canvas re-encoding, and 1:1 / 4:5 / 16:9 / YouTube Thumbnail crop presets.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Upload, Download, Image as ImageIcon, ShieldCheck, AlertCircle } from 'lucide-react';
import {
  type ImageCropPreset,
  computeAspectCropRect,
  computeImageSavings,
} from '../../lib/smartToolsUtils';
import { formatBytes } from '../../lib/mediaConverter';

type OutputImgFormat = 'image/webp' | 'image/jpeg' | 'image/png';

const CROP_PRESETS: Array<{ id: ImageCropPreset; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: '1:1', label: '1:1 Square' },
  { id: '4:5', label: '4:5 Portrait' },
  { id: '16:9', label: '16:9 Wide' },
  { id: 'youtube', label: 'YouTube Thumb (1280×720)' },
];

export const ImageUtilityPanel: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [srcDims, setSrcDims] = useState<{ width: number; height: number } | null>(null);
  const [quality, setQuality] = useState(82);
  const [maxWidth, setMaxWidth] = useState(1600);
  const [format, setFormat] = useState<OutputImgFormat>('image/webp');
  const [cropPreset, setCropPreset] = useState<ImageCropPreset>('original');

  const [outUrl, setOutUrl] = useState('');
  const [outBytes, setOutBytes] = useState(0);
  const [outDims, setOutDims] = useState<{ width: number; height: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (outUrl) URL.revokeObjectURL(outUrl);
    };
  }, [outUrl]);

  const processImage = useCallback(
    async (
      targetFile: File,
      qPercent: number,
      widthLimit: number,
      outFormat: OutputImgFormat,
      preset: ImageCropPreset
    ) => {
      setErrorMsg(null);
      const srcUrl = URL.createObjectURL(targetFile);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Failed to decode image file.'));
          el.src = srcUrl;
        });

        setSrcDims({ width: img.naturalWidth, height: img.naturalHeight });
        const rect = computeAspectCropRect(img.naturalWidth, img.naturalHeight, preset, widthLimit);

        const canvas = document.createElement('canvas');
        canvas.width = rect.outW;
        canvas.height = rect.outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context is unavailable.');

        if (outFormat === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, rect.outW, rect.outH);
        }

        // Drawing onto a fresh HTML5 Canvas strips all EXIF, GPS, and camera metadata automatically
        ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, rect.outW, rect.outH);

        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Could not encode processed image.'))),
            outFormat,
            outFormat === 'image/png' ? undefined : Math.max(0.1, Math.min(1, qPercent / 100))
          );
        });

        const nextUrl = URL.createObjectURL(blob);
        setOutUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
        setOutBytes(blob.size);
        setOutDims({ width: rect.outW, height: rect.outH });
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Image processing failed.');
      } finally {
        URL.revokeObjectURL(srcUrl);
      }
    },
    []
  );

  useEffect(() => {
    if (!file) return;
    const timer = window.setTimeout(() => {
      void processImage(file, quality, maxWidth, format, cropPreset);
    }, 90);
    return () => window.clearTimeout(timer);
  }, [file, quality, maxWidth, format, cropPreset, processImage]);

  const handleDownload = () => {
    if (!outUrl || !file) return;
    const ext = format === 'image/png' ? 'png' : format === 'image/jpeg' ? 'jpg' : 'webp';
    const base = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'image';
    const a = document.createElement('a');
    a.href = outUrl;
    a.download = `${base}_clean.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const savings = file && outBytes > 0 ? computeImageSavings(file.size, outBytes) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-100">Image Utility Pack</h3>
          <p className="text-xs text-slate-400">
            Compress, resize, crop presets & strip EXIF/GPS location metadata completely offline.
          </p>
        </div>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Upload className="w-4 h-4" />
          <span>{file ? 'Change Image' : 'Choose Image'}</span>
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/*"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0] || null;
          if (picked) setFile(picked);
          e.target.value = '';
        }}
      />

      {!file ? (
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
          <ImageIcon className="w-8 h-8 text-cyan-400 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-200">Pick a JPG, PNG, or WebP photo</p>
          <p className="text-xs text-slate-400 mt-1">Zero external dependencies · EXIF/camera metadata automatically stripped.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-6 space-y-3">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden p-3">
              {outUrl ? (
                <img
                  src={outUrl}
                  alt="Processed preview"
                  className="w-full max-h-64 object-contain rounded-lg bg-slate-950"
                />
              ) : null}
            </div>

            {savings && (
              <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-2 tabular-nums">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="text-[11px] text-slate-400">Before</div>
                    <div className="text-xs font-semibold text-slate-200">{formatBytes(savings.beforeBytes)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">After</div>
                    <div className="text-xs font-semibold text-emerald-300">{formatBytes(savings.afterBytes)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Saved</div>
                    <div className={`text-xs font-semibold ${savings.isSmaller ? 'text-emerald-300' : 'text-amber-300'}`}>
                      {savings.savedPercent > 0 ? `-${savings.savedPercent}%` : `+${Math.abs(savings.savedPercent)}%`}
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 text-center flex items-center justify-center gap-1.5 pt-1 border-t border-slate-800">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>
                    EXIF stripped · {srcDims ? `${srcDims.width}×${srcDims.height}` : ''} → {outDims ? `${outDims.width}×${outDims.height}` : ''}
                  </span>
                </p>
              </div>
            )}
          </div>

          <div className="lg:col-span-6 space-y-4">
            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-400">Output Format</label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'image/webp', label: 'WebP' },
                    { id: 'image/jpeg', label: 'JPG' },
                    { id: 'image/png', label: 'PNG' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFormat(item.id)}
                    className={`min-h-[44px] rounded-xl text-xs font-semibold border cursor-pointer ${
                      format === item.id
                        ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-400">Crop & Aspect Preset</label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {CROP_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setCropPreset(p.id)}
                    className={`min-h-[44px] px-2.5 rounded-xl text-xs font-medium border cursor-pointer ${
                      cropPreset === p.id
                        ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200 font-semibold'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {format !== 'image/png' && (
              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-400">Quality</span>
                  <span className="font-mono tabular-nums text-cyan-300">{quality}%</span>
                </div>
                <input
                  type="range"
                  min={25}
                  max={98}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </label>
            )}

            <label className="block space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Max Width (px)</span>
                <span className="font-mono tabular-nums text-cyan-300">{maxWidth}px</span>
              </div>
              <input
                type="range"
                min={480}
                max={2560}
                step={80}
                value={maxWidth}
                onChange={(e) => setMaxWidth(Number(e.target.value))}
                className="w-full accent-cyan-400 cursor-pointer"
              />
            </label>

            {errorMsg && (
              <div role="alert" className="rounded-xl p-3 bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="button"
              disabled={!outUrl}
              onClick={handleDownload}
              className="w-full min-h-[48px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download Clean Image</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
