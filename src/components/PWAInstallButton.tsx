import React, { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { Download, Share2, PlusSquare, X } from 'lucide-react';

interface PWAInstallButtonProps {
  className?: string;
  variant?: 'pill' | 'sidebar' | 'icon';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  className = '',
  variant = 'pill',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // If already running as an installed PWA, hide the button
  if (isInstalled) {
    return null;
  }

  // Chromium / Android flow
  if (isInstallable) {
    if (variant === 'sidebar') {
      return (
        <button
          onClick={install}
          className={`flex items-center gap-2.5 w-full p-2.5 rounded-xl bg-violet-600/20 border border-violet-500/40 text-violet-300 hover:bg-violet-600/30 text-xs font-semibold transition-all ${className}`}
        >
          <Download className="w-4 h-4 text-violet-400" />
          <span>ऐप इनस्टॉल करें (Install App)</span>
        </button>
      );
    }

    return (
      <button
        onClick={install}
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold shadow-md shadow-violet-600/30 transition-all active:scale-95 ${className}`}
      >
        <Download className="w-3.5 h-3.5" />
        <span>Install App</span>
      </button>
    );
  }

  // iOS Safari flow
  if (isIOS) {
    return (
      <>
        <button
          onClick={() => setShowIOSGuide(true)}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-slate-700/80 bg-slate-900/60 text-slate-300 hover:text-white text-xs font-medium transition-all ${className}`}
        >
          <Share2 className="w-3.5 h-3.5 text-violet-400" />
          <span>Install on iOS</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl text-slate-100 relative">
              <button
                onClick={() => setShowIOSGuide(false)}
                className="absolute top-4 right-4 p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-2.5 mb-3">
                <div className="p-2 rounded-xl bg-violet-600/20 border border-violet-500/40 text-violet-400">
                  <PlusSquare className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold">iPhone / iPad पर Install करें</h3>
                  <p className="text-[11px] text-slate-400">Home screen पर जोड़ें</p>
                </div>
              </div>

              <div className="space-y-2 text-xs text-slate-300 bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <p className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-slate-800 flex items-center justify-center font-bold text-violet-400">1</span>
                  Safari ब्राउज़र में <strong>Share</strong> बटन दबाएं।
                </p>
                <p className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-slate-800 flex items-center justify-center font-bold text-violet-400">2</span>
                  नीचे स्क्रॉल करें और <strong>Add to Home Screen</strong> चुनें।
                </p>
              </div>

              <button
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-xl bg-violet-600 py-2.5 text-xs font-bold text-white hover:bg-violet-500 transition-colors"
              >
                समझ गया
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
