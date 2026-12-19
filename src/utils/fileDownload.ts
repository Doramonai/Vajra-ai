/**
 * Reliable client-side file download helper using fetch -> Blob -> ObjectURL.
 * Works reliably inside sandboxed iframes and Android WebViews where raw <a href="/api/..." download> fails.
 */

import { apiUrl } from '../lib/apiBase';

export interface DownloadResult {
  ok: boolean;
  filename: string;
  sizeBytes?: number;
  textContent?: string;
  error?: string;
}

export function triggerBlobDownload(
  content: BlobPart,
  filename: string,
  mimeType: string = 'application/json;charset=utf-8'
): number {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();

  setTimeout(() => {
    try {
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch {
      // ignore cleanup error
    }
  }, 15000);

  return blob.size;
}

export async function downloadFromApi(
  url: string,
  fallbackFilename: string,
  headers?: Record<string, string>
): Promise<DownloadResult> {
  try {
    const targetUrl = url.startsWith('/api/') ? apiUrl(url) : url;
    const res = await fetch(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      headers,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        filename: fallbackFilename,
        error: errText || `HTTP ${res.status} download error`,
      };
    }

    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";\n]+)"?/i);
    const filename = (match?.[1] || fallbackFilename).trim();

    const text = await res.text();
    if (!text || text.trim().length === 0) {
      return {
        ok: false,
        filename,
        error: 'Downloaded file was empty.',
      };
    }

    const contentType = res.headers.get('content-type') || 'application/json;charset=utf-8';
    const sizeBytes = triggerBlobDownload(text, filename, contentType);

    return {
      ok: true,
      filename,
      sizeBytes,
      textContent: text,
    };
  } catch (err: any) {
    return {
      ok: false,
      filename: fallbackFilename,
      error: err?.message || 'File download failed',
    };
  }
}
