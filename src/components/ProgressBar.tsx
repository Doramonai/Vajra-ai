import React, { useEffect, useState } from 'react';

interface ProgressBarProps {
  isLoading: boolean;
  accentColor?: string;
  label?: string;
}

export const ProgressBar: React.FC<ProgressBarProps> = ({
  isLoading,
  accentColor = 'bg-gradient-to-r from-cyan-500 via-indigo-500 to-purple-500',
  label = 'API Syncing...',
}) => {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let timer: any;
    if (isLoading) {
      setProgress(10);
      timer = setInterval(() => {
        setProgress((prev) => {
          if (prev >= 90) return prev;
          const diff = Math.random() * 15;
          return Math.min(prev + diff, 90);
        });
      }, 200);
    } else {
      setProgress(100);
      const timeout = setTimeout(() => {
        setProgress(0);
      }, 300);
      return () => clearTimeout(timeout);
    }

    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isLoading]);

  if (progress === 0) return null;

  return (
    <div className="fixed top-0 left-0 right-0 z-50 pointer-events-none">
      <div className="h-1 w-full bg-slate-900/50 overflow-hidden">
        <div
          className={`h-full ${accentColor} transition-all duration-300 ease-out shadow-sm shadow-cyan-500/50`}
          style={{ width: `${progress}%` }}
        />
      </div>
      {isLoading && (
        <div className="absolute top-2 right-4 bg-slate-900/90 border border-slate-800 text-[10px] text-cyan-300 font-mono px-2.5 py-1 rounded-full shadow-lg backdrop-blur-md flex items-center gap-1.5 animate-fadeIn">
          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
          <span>{label}</span>
        </div>
      )}
    </div>
  );
};
