/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-Loaded Tool 5: QR & Barcode Studio (Client-Side)
 * URL, Text, Wi-Fi, UPI Payment, and Contact vCard QR codes with
 * size/color customization and instant PNG & SVG download.
 */

import React, { useState, useEffect, useMemo } from 'react';
import { QrCode, Download, AlertCircle } from 'lucide-react';
import QRCode from 'qrcode';
import { type QrTemplateKind, buildQrPayload } from '../../lib/smartToolsUtils';

const TEMPLATES: Array<{ id: QrTemplateKind; label: string }> = [
  { id: 'url', label: 'URL' },
  { id: 'text', label: 'Text' },
  { id: 'wifi', label: 'Wi-Fi' },
  { id: 'upi', label: 'UPI Pay' },
  { id: 'contact', label: 'Contact' },
];

export const QrBarcodeStudioPanel: React.FC = () => {
  const [kind, setKind] = useState<QrTemplateKind>('url');
  const [url, setUrl] = useState('https://example.com');
  const [text, setText] = useState('Hello from Smart Tools Hub');
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [wifiSecurity, setWifiSecurity] = useState<'WPA' | 'WEP' | 'nopass'>('WPA');
  const [upiId, setUpiId] = useState('');
  const [upiName, setUpiName] = useState('');
  const [upiAmount, setUpiAmount] = useState('');
  const [upiNote, setUpiNote] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');

  const [sizePx, setSizePx] = useState(280);
  const [fgColor, setFgColor] = useState('#0f172a');
  const [bgColor, setBgColor] = useState('#ffffff');

  const [pngUrl, setPngUrl] = useState('');
  const [svgMarkup, setSvgMarkup] = useState('');
  const [renderError, setRenderError] = useState<string | null>(null);

  const built = useMemo(
    () =>
      buildQrPayload({
        kind,
        url,
        text,
        wifiSsid,
        wifiPassword,
        wifiSecurity,
        upiId,
        upiName,
        upiAmount,
        upiNote,
        contactName,
        contactPhone,
        contactEmail,
      }),
    [
      kind,
      url,
      text,
      wifiSsid,
      wifiPassword,
      wifiSecurity,
      upiId,
      upiName,
      upiAmount,
      upiNote,
      contactName,
      contactPhone,
      contactEmail,
    ]
  );

  useEffect(() => {
    let active = true;
    if (!built.payload) {
      setPngUrl('');
      setSvgMarkup('');
      setRenderError(built.error || null);
      return;
    }

    setRenderError(null);
    const opts = {
      width: sizePx,
      margin: 2,
      color: { dark: fgColor, light: bgColor },
    };

    Promise.all([
      QRCode.toDataURL(built.payload, opts),
      QRCode.toString(built.payload, { ...opts, type: 'svg' }),
    ])
      .then(([dataUrl, svg]) => {
        if (!active) return;
        setPngUrl(dataUrl);
        setSvgMarkup(svg);
      })
      .catch(() => {
        if (!active) return;
        setRenderError('Input is too large for a QR code.');
      });

    return () => {
      active = false;
    };
  }, [built, sizePx, fgColor, bgColor]);

  const downloadPng = () => {
    if (!pngUrl) return;
    const a = document.createElement('a');
    a.href = pngUrl;
    a.download = `qr_${kind}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const downloadSvg = () => {
    if (!svgMarkup) return;
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `qr_${kind}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-base font-semibold text-slate-100">QR & Barcode Studio</h3>
        <p className="text-xs text-slate-400">
          Generate custom PNG & vector SVG QR codes offline for links, Wi-Fi, UPI, and contacts.
        </p>
      </div>

      {/* Template Tabs */}
      <div className="flex flex-wrap gap-2">
        {TEMPLATES.map((tpl) => (
          <button
            key={tpl.id}
            type="button"
            onClick={() => setKind(tpl.id)}
            className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold border cursor-pointer ${
              kind === tpl.id
                ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
            }`}
          >
            {tpl.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-3.5">
          {kind === 'url' && (
            <label className="block space-y-1">
              <span className="text-xs text-slate-400">Website URL</span>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
              />
            </label>
          )}

          {kind === 'text' && (
            <label className="block space-y-1">
              <span className="text-xs text-slate-400">Plain Text</span>
              <textarea
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="w-full p-3.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
              />
            </label>
          )}

          {kind === 'wifi' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-slate-400">Wi-Fi Name (SSID)</span>
                <input
                  type="text"
                  value={wifiSsid}
                  onChange={(e) => setWifiSsid(e.target.value)}
                  placeholder="MyHomeWiFi"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-slate-400">Security</span>
                <select
                  value={wifiSecurity}
                  onChange={(e) => setWifiSecurity(e.target.value as 'WPA' | 'WEP' | 'nopass')}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                >
                  <option value="WPA">WPA / WPA2</option>
                  <option value="WEP">WEP</option>
                  <option value="nopass">Open (No Password)</option>
                </select>
              </label>
              {wifiSecurity !== 'nopass' && (
                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs text-slate-400">Password</span>
                  <input
                    type="text"
                    value={wifiPassword}
                    onChange={(e) => setWifiPassword(e.target.value)}
                    placeholder="Wi-Fi password"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                  />
                </label>
              )}
            </div>
          )}

          {kind === 'upi' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-slate-400">UPI ID</span>
                <input
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="name@bank"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-slate-400">Payee Name</span>
                <input
                  type="text"
                  value={upiName}
                  onChange={(e) => setUpiName(e.target.value)}
                  placeholder="Recipient"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-slate-400">Amount (INR optional)</span>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={upiAmount}
                  onChange={(e) => setUpiAmount(e.target.value)}
                  placeholder="250"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-slate-400">Note (optional)</span>
                <input
                  type="text"
                  value={upiNote}
                  onChange={(e) => setUpiNote(e.target.value)}
                  placeholder="Invoice #12"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                />
              </label>
            </div>
          )}

          {kind === 'contact' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="sm:col-span-2 block space-y-1">
                <span className="text-xs text-slate-400">Full Name</span>
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-slate-400">Phone</span>
                <input
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="+91 9876543210"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-slate-400">Email</span>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100"
                />
              </label>
            </div>
          )}

          {/* Customization */}
          <div className="grid grid-cols-3 gap-3 pt-1">
            <label className="block space-y-1">
              <span className="text-xs text-slate-400">Size ({sizePx}px)</span>
              <input
                type="range"
                min={192}
                max={512}
                step={16}
                value={sizePx}
                onChange={(e) => setSizePx(Number(e.target.value))}
                className="w-full accent-cyan-400 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300">
              <span>Dots</span>
              <input
                type="color"
                value={fgColor}
                onChange={(e) => setFgColor(e.target.value)}
                className="w-7 h-7 bg-transparent border-0 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300">
              <span>Backdrop</span>
              <input
                type="color"
                value={bgColor}
                onChange={(e) => setBgColor(e.target.value)}
                className="w-7 h-7 bg-transparent border-0 cursor-pointer"
              />
            </label>
          </div>
        </div>

        {/* Preview + Export */}
        <div className="lg:col-span-5 flex flex-col items-center gap-3 rounded-2xl bg-slate-900 border border-slate-800 p-5">
          {pngUrl ? (
            <img
              src={pngUrl}
              alt="Generated QR code"
              className="w-56 h-56 rounded-xl bg-white p-2 object-contain"
            />
          ) : (
            <div className="w-56 h-56 rounded-xl bg-slate-950 border border-slate-800 flex flex-col items-center justify-center p-4 text-center text-xs text-slate-400 gap-2">
              <QrCode className="w-8 h-8 text-slate-600" />
              <span>{renderError || 'Fill in details to preview QR'}</span>
            </div>
          )}

          {renderError && pngUrl && (
            <p className="text-xs text-rose-300 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" />
              <span>{renderError}</span>
            </p>
          )}

          <div className="w-full grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              disabled={!pngUrl}
              onClick={downloadPng}
              className="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>PNG</span>
            </button>
            <button
              type="button"
              disabled={!svgMarkup}
              onClick={downloadSvg}
              className="min-h-[44px] px-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>SVG</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
