/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Downscales & compresses large uploaded/pasted images on the client before sending to
 * Vision analysis or Image Editing APIs so large phone photos upload rapidly without
 * timing out or overflowing model payloads.
 */
export async function compressImageDataUrl(
  dataUrl: string,
  maxDimension: number = 1280,
  quality: number = 0.88
): Promise<{ dataUrl: string; mimeType: string }> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return { dataUrl, mimeType: 'image/jpeg' };
  }

  // Leave small images (<280 KB base64) and vector SVGs completely untouched
  if (dataUrl.startsWith('data:image/svg') || dataUrl.length < 380_000) {
    const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);/);
    return { dataUrl, mimeType: mimeMatch?.[1] || 'image/png' };
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);/);
    return { dataUrl, mimeType: mimeMatch?.[1] || 'image/jpeg' };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const origW = img.naturalWidth || img.width || 1024;
        const origH = img.naturalHeight || img.height || 1024;
        const scale = Math.min(1, maxDimension / Math.max(origW, origH));
        const targetW = Math.max(1, Math.round(origW * scale));
        const targetH = Math.max(1, Math.round(origH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl, mimeType: 'image/jpeg' });
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);

        // Use PNG if original is PNG with potential transparency and not huge, otherwise crisp JPEG
        const prefersPng = dataUrl.startsWith('data:image/png') && targetW * targetH <= 900_000;
        const outMime = prefersPng ? 'image/png' : 'image/jpeg';
        const outUrl = prefersPng
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL('image/jpeg', quality);

        if (outUrl && outUrl.length < dataUrl.length) {
          resolve({ dataUrl: outUrl, mimeType: outMime });
        } else {
          const fallbackJpeg = canvas.toDataURL('image/jpeg', quality);
          resolve({ dataUrl: fallbackJpeg, mimeType: 'image/jpeg' });
        }
      } catch {
        const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);/);
        resolve({ dataUrl, mimeType: mimeMatch?.[1] || 'image/jpeg' });
      }
    };
    img.onerror = () => {
      const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);/);
      resolve({ dataUrl, mimeType: mimeMatch?.[1] || 'image/jpeg' });
    };
    img.src = dataUrl;
  });
}

/**
 * Converts a File / Blob (e.g. from clipboard paste or drag/drop) into a compressed image attachment.
 */
export async function fileToCompressedAttachment(
  file: File,
  fallbackName: string = `pasted-image-${Date.now()}.png`
): Promise<{ data: string; mimeType: string; name: string; previewUrl?: string }> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => resolve(String(ev.target?.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  if (file.type.startsWith('image/')) {
    const compressed = await compressImageDataUrl(rawDataUrl);
    return {
      data: compressed.dataUrl,
      mimeType: compressed.mimeType,
      name: file.name || fallbackName,
      previewUrl: compressed.dataUrl,
    };
  }

  return {
    data: rawDataUrl,
    mimeType: file.type || 'application/octet-stream',
    name: file.name || fallbackName,
  };
}
