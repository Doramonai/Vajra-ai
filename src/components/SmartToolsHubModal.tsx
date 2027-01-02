/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-Loaded Smart Tools Hub Modal
 * Bundles 6 100% client-side, $0 server-cost productivity utilities:
 * 1. PDF Toolkit (pdf-lib)
 * 2. Image Utility Pack (Canvas API)
 * 3. AI Background Remover (Opt-in WASM/WebGPU or Canvas fallback)
 * 4. Offline Voice Studio (Web Speech API + Hindi danda support)
 * 5. QR & Barcode Studio (URL, Text, Wi-Fi, UPI, Contact)
 * 6. Local Knowledge Vault (IndexedDB offline search & JSON export/import)
 */

import React, { useState, lazy, Suspense } from 'react';
import {
  X,
  Wrench,
  ArrowLeft,
  FileText,
  Image as ImageIcon,
  Eraser,
  Volume2,
  QrCode,
  Bookmark,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { ThemeAccent } from '../types';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/types';
import type { SmartToolId } from '../lib/smartToolsUtils';

const PdfToolkitPanel = lazy(() =>
  import('./tools/PdfToolkitPanel').then((m) => ({ default: m.PdfToolkitPanel }))
);
const ImageUtilityPanel = lazy(() =>
  import('./tools/ImageUtilityPanel').then((m) => ({ default: m.ImageUtilityPanel }))
);
const BackgroundRemoverPanel = lazy(() =>
  import('./tools/BackgroundRemoverPanel').then((m) => ({ default: m.BackgroundRemoverPanel }))
);
const OfflineVoiceStudioPanel = lazy(() =>
  import('./tools/OfflineVoiceStudioPanel').then((m) => ({ default: m.OfflineVoiceStudioPanel }))
);
const QrBarcodeStudioPanel = lazy(() =>
  import('./tools/QrBarcodeStudioPanel').then((m) => ({ default: m.QrBarcodeStudioPanel }))
);
const KnowledgeVaultPanel = lazy(() =>
  import('./tools/KnowledgeVaultPanel').then((m) => ({ default: m.KnowledgeVaultPanel }))
);

export interface SmartToolsHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent?: ThemeAccent;
}

interface ToolCardMeta {
  id: SmartToolId;
  titleKey: TranslationKey;
  descKey: TranslationKey;
  metaLabel: string;
  icon: React.FC<{ className?: string }>;
  iconColorClass: string;
}

const TOOL_CARDS: ToolCardMeta[] = [
  {
    id: 'pdf',
    titleKey: 'toolsHub.pdfTitle',
    descKey: 'toolsHub.pdfDesc',
    metaLabel: 'Merge · Split · Reorder',
    icon: FileText,
    iconColorClass: 'text-cyan-400',
  },
  {
    id: 'image',
    titleKey: 'toolsHub.imageTitle',
    descKey: 'toolsHub.imageDesc',
    metaLabel: 'Compress · Crop · Strip EXIF',
    icon: ImageIcon,
    iconColorClass: 'text-emerald-400',
  },
  {
    id: 'bg_remove',
    titleKey: 'toolsHub.bgTitle',
    descKey: 'toolsHub.bgDesc',
    metaLabel: 'Transparent PNG · Solid Fill',
    icon: Eraser,
    iconColorClass: 'text-amber-400',
  },
  {
    id: 'voice',
    titleKey: 'toolsHub.voiceTitle',
    descKey: 'toolsHub.voiceDesc',
    metaLabel: 'Hindi (।) + English · 0.7x–1.5x',
    icon: Volume2,
    iconColorClass: 'text-violet-400',
  },
  {
    id: 'qr',
    titleKey: 'toolsHub.qrTitle',
    descKey: 'toolsHub.qrDesc',
    metaLabel: 'URL · Wi-Fi · UPI · PNG/SVG',
    icon: QrCode,
    iconColorClass: 'text-sky-400',
  },
  {
    id: 'vault',
    titleKey: 'toolsHub.vaultTitle',
    descKey: 'toolsHub.vaultDesc',
    metaLabel: 'IndexedDB · Search · JSON',
    icon: Bookmark,
    iconColorClass: 'text-rose-400',
  },
];

const ToolLoadingFallback: React.FC = () => (
  <div className="py-16 flex flex-col items-center justify-center gap-3 text-xs text-slate-400">
    <Loader2 className="w-6 h-6 animate-spin text-cyan-400" />
    <span>Loading local tool module...</span>
  </div>
);

export const SmartToolsHubModal: React.FC<SmartToolsHubModalProps> = ({ isOpen, onClose }) => {
  const { t } = useI18n();
  const [activeTool, setActiveTool] = useState<SmartToolId | null>(null);

  if (!isOpen) return null;

  const activeMeta = activeTool ? TOOL_CARDS.find((c) => c.id === activeTool) || null : null;

  const renderActiveTool = () => {
    switch (activeTool) {
      case 'pdf':
        return <PdfToolkitPanel />;
      case 'image':
        return <ImageUtilityPanel />;
      case 'bg_remove':
        return <BackgroundRemoverPanel />;
      case 'voice':
        return <OfflineVoiceStudioPanel />;
      case 'qr':
        return <QrBarcodeStudioPanel />;
      case 'vault':
        return <KnowledgeVaultPanel />;
      default:
        return null;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('toolsHub.title')}
    >
      <div className="relative w-full max-w-5xl max-h-[95vh] sm:max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-slate-950 border border-slate-800 text-slate-100 shadow-2xl overflow-hidden">
        <header className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-800 bg-slate-950 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {activeMeta ? (
              <button
                type="button"
                onClick={() => setActiveTool(null)}
                aria-label={t('toolsHub.backBtn')}
                className="min-h-[40px] px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{t('toolsHub.backBtn')}</span>
              </button>
            ) : (
              <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0">
                <Wrench className="w-5 h-5 text-cyan-400" />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight text-slate-100 truncate">
                {activeMeta ? t(activeMeta.titleKey) : t('toolsHub.title')}
              </h2>
              <p className="text-xs text-slate-400 flex items-center gap-1.5 truncate">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">{t('toolsHub.privacyNote')}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Smart Tools Hub"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {!activeTool ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {TOOL_CARDS.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setActiveTool(card.id)}
                    className="group text-left rounded-2xl bg-slate-900 hover:bg-slate-800/80 border border-slate-800 hover:border-cyan-500/50 p-5 flex flex-col justify-between gap-4 transition-colors cursor-pointer min-h-[144px]"
                  >
                    <div className="space-y-2.5">
                      <div className="w-10 h-10 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center">
                        <Icon className={`w-5 h-5 ${card.iconColorClass}`} />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-slate-100 group-hover:text-cyan-200 transition-colors">
                          {t(card.titleKey)}
                        </h3>
                        <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                          {t(card.descKey)}
                        </p>
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-500 pt-2 border-t border-slate-800/80">
                      {card.metaLabel}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <Suspense fallback={<ToolLoadingFallback />}>
              {renderActiveTool()}
            </Suspense>
          )}
        </div>
      </div>
    </div>
  );
};
