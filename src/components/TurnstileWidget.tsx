/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight Guest Cloudflare Turnstile Client Widget (v20)
 * Renders ONLY when VITE_TURNSTILE_SITE_KEY is configured AND the user is an unauthenticated guest.
 * Zero network impact when unconfigured or signed in.
 */

import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'dark' | 'light' | 'auto';
          size?: 'normal' | 'compact' | 'flexible';
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let turnstileScriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector(`script[src="${TURNSTILE_SCRIPT_SRC}"]`) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Turnstile script')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      turnstileScriptPromise = null;
      reject(new Error('Failed to load Turnstile verification script'));
    };
    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

export function getConfiguredTurnstileSiteKey(): string {
  try {
    const key = (import.meta as any)?.env?.VITE_TURNSTILE_SITE_KEY;
    return typeof key === 'string' ? key.trim() : '';
  } catch {
    return '';
  }
}

interface TurnstileWidgetProps {
  isGuestUser: boolean;
  resetNonce: number;
  onTokenChange: (token: string | null) => void;
}

export const TurnstileWidget: React.FC<TurnstileWidgetProps> = ({
  isGuestUser,
  resetNonce,
  onTokenChange,
}) => {
  const siteKey = getConfiguredTurnstileSiteKey();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!siteKey || !isGuestUser) {
      onTokenChange(null);
      return;
    }

    let cancelled = false;
    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {}
          widgetIdRef.current = null;
        }
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: 'dark',
          size: 'flexible',
          callback: (token: string) => {
            setLoadFailed(false);
            onTokenChange(token || null);
          },
          'expired-callback': () => onTokenChange(null),
          'error-callback': () => {
            setLoadFailed(true);
            onTokenChange(null);
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadFailed(true);
          onTokenChange(null);
        }
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {}
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, isGuestUser, onTokenChange]);

  useEffect(() => {
    if (!resetNonce || !widgetIdRef.current || !window.turnstile) return;
    try {
      window.turnstile.reset(widgetIdRef.current);
      onTokenChange(null);
    } catch {}
  }, [resetNonce, onTokenChange]);

  if (!siteKey || !isGuestUser) {
    return null;
  }

  return (
    <div className="mb-2 px-3 py-2 rounded-2xl bg-slate-100 dark:bg-[#11141d] border border-cyan-600/35 dark:border-cyan-500/25 flex flex-wrap items-center justify-between gap-2 shadow-sm dark:shadow-lg">
      <div className="flex items-center gap-2 text-[11px] font-medium text-slate-800 dark:text-slate-200">
        <ShieldCheck className="w-4 h-4 text-cyan-700 dark:text-cyan-400 shrink-0" />
        <span>
          {loadFailed
            ? 'अतिथि सत्यापन इस ऐप डोमेन पर उपलब्ध नहीं है — कृपया Email/Password से साइन इन करें।'
            : 'अतिथि सुरक्षा सत्यापन (Guest Verification)'}
        </span>
      </div>
      <div ref={containerRef} className="min-h-[36px]" />
    </div>
  );
};
