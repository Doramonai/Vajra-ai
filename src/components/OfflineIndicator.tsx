import React, { useState, useEffect } from 'react';
import { WifiOff, RefreshCw } from 'lucide-react';

interface OfflineIndicatorProps {
  queuedCount?: number;
  isFlushing?: boolean;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  queuedCount = 0,
  isFlushing = false,
}) => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline && !isFlushing && queuedCount === 0) return null;

  if (!isOnline) {
    return (
      <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full bg-amber-500/95 backdrop-blur-md px-3.5 py-1.5 text-xs font-semibold text-slate-950 shadow-xl border border-amber-300/40">
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
        <span>
          ऑफलाइन मोड — पिछले चैट उपलब्ध
          {queuedCount > 0 ? ` · ${queuedCount} संदेश कतार में (Pending)` : ''}
        </span>
      </div>
    );
  }

  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full bg-cyan-500/95 backdrop-blur-md px-3.5 py-1.5 text-xs font-semibold text-slate-950 shadow-xl border border-cyan-300/40">
      <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isFlushing ? 'animate-spin' : ''}`} />
      <span>
        {isFlushing
          ? `कनेक्ट हो गया — ${queuedCount} कतारबद्ध संदेश भेजे जा रहे हैं...`
          : `${queuedCount} ऑफलाइन संदेश पुनः प्रयास की प्रतीक्षा में`}
      </span>
    </div>
  );
};
