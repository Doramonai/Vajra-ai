import React, { useState, useEffect } from 'react';
import { WifiOff, RefreshCw } from 'lucide-react';
import { useI18n } from '../i18n';

interface OfflineIndicatorProps {
  queuedCount?: number;
  isFlushing?: boolean;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  queuedCount = 0,
  isFlushing = false,
}) => {
  const { t } = useI18n();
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
      <div
        role="status"
        aria-live="polite"
        className="fixed top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 max-w-[calc(100vw-1.5rem)] rounded-full bg-amber-500/95 backdrop-blur-md px-3.5 py-1.5 text-xs font-semibold text-slate-950 shadow-xl border border-amber-300/40"
      >
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">
          {queuedCount > 0
            ? t('offline.modeQueued', { count: queuedCount })
            : t('offline.mode')}
        </span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 max-w-[calc(100vw-1.5rem)] rounded-full bg-cyan-500/95 backdrop-blur-md px-3.5 py-1.5 text-xs font-semibold text-slate-950 shadow-xl border border-cyan-300/40"
    >
      <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isFlushing ? 'animate-spin' : ''}`} />
      <span className="truncate">
        {isFlushing
          ? t('offline.flushing', { count: queuedCount })
          : t('offline.waiting', { count: queuedCount })}
      </span>
    </div>
  );
};
