/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Reusable 5-Star Feedback Card & Modal (Settings, Privacy Policy, Left Drawer)
 */

import React, { useEffect, useState } from 'react';
import {
  Star,
  Send,
  Mail,
  Check,
  Copy,
  Loader2,
  AlertCircle,
  MessageSquareHeart,
  X,
} from 'lucide-react';
import { authenticatedFetch } from '../lib/firebase';
import { apiUrl } from '../lib/apiBase';
import {
  SUPPORT_EMAIL,
  SUPPORT_DISPLAY_NAME,
  buildSupportMailtoUrl,
} from '../lib/supportConfig';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/types';

export type FeedbackCategory = 'appreciation' | 'feature' | 'bug' | 'privacy_support';

export interface FeedbackCardProps {
  source?: 'settings' | 'privacy_policy' | 'drawer' | 'chat' | 'other';
  appName?: string;
  compact?: boolean;
  onClose?: () => void;
}

const APP_VERSION = '2026.12';

function getRatingLabel(star: number, t?: (key: TranslationKey, params?: Record<string, string | number>) => string): string {
  switch (star) {
    case 1:
      return t ? (t('feedback.rating1') || 'बहुत सुधार चाहिए') : 'बहुत सुधार चाहिए';
    case 2:
      return t ? (t('feedback.rating2') || 'थोड़ा बेहतर हो सकता है') : 'थोड़ा बेहतर हो सकता है';
    case 3:
      return t ? (t('feedback.rating3') || 'ठीक है') : 'ठीक है';
    case 4:
      return t ? (t('feedback.rating4') || 'अच्छा है') : 'अच्छा है';
    case 5:
      return t ? (t('feedback.rating5') || 'बहुत शानदार!') : 'बहुत शानदार!';
    default:
      return '';
  }
}

const CATEGORIES: Array<{ id: FeedbackCategory; labelKey: TranslationKey; fallbackLabel: string }> = [
  { id: 'appreciation', labelKey: 'feedback.catAppreciation', fallbackLabel: 'तारीफ़ / Appreciation' },
  { id: 'feature', labelKey: 'feedback.catFeature', fallbackLabel: 'नया फ़ीचर (Feature Request)' },
  { id: 'bug', labelKey: 'feedback.catBug', fallbackLabel: 'बग / एरर (Bug Report)' },
  { id: 'privacy_support', labelKey: 'feedback.catPrivacySupport', fallbackLabel: 'प्राइवेसी / सपोर्ट (Privacy / Support)' },
];

function getCategoryLabel(id: FeedbackCategory, t?: (key: TranslationKey, params?: Record<string, string | number>) => string): string {
  const item = CATEGORIES.find((c) => c.id === id) || CATEGORIES[0];
  return t ? (t(item.labelKey) || item.fallbackLabel) : item.fallbackLabel;
}

export const FeedbackCard: React.FC<FeedbackCardProps> = ({
  source = 'settings',
  appName = '',
  compact = false,
  onClose,
}) => {
  const { t } = useI18n();
  const [rating, setRating] = useState<number>(0);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [category, setCategory] = useState<FeedbackCategory>('appreciation');
  const [message, setMessage] = useState<string>('');
  const [optionalContact, setOptionalContact] = useState<string>('');
  const [honeypot, setHoneypot] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState<boolean>(false);
  const [submitResult, setSubmitResult] = useState<{
    id: string;
    rating: number;
    deliveredViaWebhook: boolean;
    mailtoFallback: string;
  } | null>(null);

  const activeStar = hoverRating || rating;

  const buildLocalMailto = (overrideId?: string) => {
    const chosenRating = rating || 0;
    const catLabel = getCategoryLabel(category, t);
    const stars = chosenRating > 0 ? `${'★'.repeat(chosenRating)}${'☆'.repeat(5 - chosenRating)}` : 'N/A';
    const brandPrefix = appName || 'तत्व AI';
    const subject = `[${brandPrefix} Feedback] ${chosenRating > 0 ? `${chosenRating}/5 ${stars} - ` : ''}${catLabel}${
      overrideId ? ` (${overrideId})` : ''
    }`;
    const lines = [
      ...(overrideId ? [`Reference ID: ${overrideId}`] : []),
      `Rating: ${chosenRating > 0 ? `${chosenRating}/5 (${stars})` : 'Not selected'}`,
      `Category: ${catLabel}`,
      ...(optionalContact.trim() ? [`Contact: ${optionalContact.trim()}`] : []),
      `Source: ${source}`,
      '',
      message.trim() || '(अपना संदेश यहाँ लिखें)',
    ];
    return buildSupportMailtoUrl({ subject, body: lines.join('\n') });
  };

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2200);
    } catch {
      // Clipboard API may be unavailable in restricted iframe
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (rating < 1 || rating > 5) {
      setErrorMsg(t('feedback.errorSelectRating') || 'कृपया सबमिट करने से पहले 1 से 5 स्टार चुनें।');
      return;
    }

    const trimmedMsg = message.trim();
    if (trimmedMsg.length < 1) {
      setErrorMsg(t('feedback.errorMessageReq') || 'कृपया अपना फ़ीडबैक संदेश लिखें (1 से 2000 अक्षर)।');
      return;
    }

    setIsSubmitting(true);
    try {
      const viewport =
        typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : 'unknown';

      const res = await authenticatedFetch(apiUrl('/api/feedback'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating,
          category,
          message: trimmedMsg,
          optionalContact: optionalContact.trim(),
          appVersion: APP_VERSION,
          viewport,
          timestamp: new Date().toISOString(),
          source,
          appName,
          website: honeypot,
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        id?: string;
        deliveredViaWebhook?: boolean;
        mailtoFallback?: string;
        error?: string;
      } | null;

      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error || t('feedback.errorGeneric') || 'फ़ीडबैक भेजने में समस्या आई। कृपया नीचे दिए ईमेल बटन का उपयोग करें।');
      }

      const id = payload.id || 'SAVED';
      setSubmitResult({
        id,
        rating,
        deliveredViaWebhook: Boolean(payload.deliveredViaWebhook),
        mailtoFallback: payload.mailtoFallback || buildLocalMailto(id),
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : (t('feedback.errorGeneric') || 'फ़ीडबैक सबमिट नहीं हो पाया। नीचे दिए Gmail बटन से सीधे भेजें।')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReset = () => {
    setSubmitResult(null);
    setRating(0);
    setHoverRating(0);
    setCategory('appreciation');
    setMessage('');
    setOptionalContact('');
    setErrorMsg(null);
  };

  const fallbackMailtoHref = buildLocalMailto();

  return (
    <div
      data-testid="feedback-card"
      className={`w-full max-w-full overflow-hidden rounded-2xl border border-slate-200 dark:border-[#262935] bg-white dark:bg-[#111318] ${
        compact ? 'p-4' : 'p-4 sm:p-5'
      } space-y-4 shadow-lg`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <MessageSquareHeart
              className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0"
              aria-hidden="true"
            />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
              {t('feedback.title')}
            </h3>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed break-words">
            {SUPPORT_DISPLAY_NAME}
          </p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close feedback modal"
            className="min-w-[44px] min-h-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Direct Support Email Row */}
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={fallbackMailtoHref}
          data-testid="feedback-email-link"
          className="min-h-[44px] max-w-full inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#151821] hover:bg-slate-200 dark:hover:bg-[#1c202c] border border-slate-300 dark:border-[#262935] text-[11px] font-semibold text-slate-800 dark:text-slate-200 transition-colors break-all"
          title={`Email ${SUPPORT_EMAIL}`}
        >
          <Mail className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
          <span className="break-all">{SUPPORT_EMAIL}</span>
        </a>
        <button
          type="button"
          onClick={handleCopyEmail}
          data-testid="feedback-copy-email-btn"
          aria-label={copiedEmail ? 'Support email copied' : (t('feedback.copyEmailTitle') || 'Copy support email')}
          className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl bg-slate-100 dark:bg-[#151821] hover:bg-slate-200 dark:hover:bg-[#1c202c] border border-slate-300 dark:border-[#262935] text-slate-700 dark:text-slate-300 transition-colors shrink-0 cursor-pointer"
          title={t('feedback.copyEmailTitle') || 'ईमेल कॉपी करें'}
        >
          {copiedEmail ? (
            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          ) : (
            <Copy className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Confirmation State */}
      {submitResult ? (
        <div data-testid="feedback-success-card" className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-300 dark:border-emerald-500/40 space-y-3">
          <div className="flex items-start gap-2.5">
            <Check
              className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-1 text-xs min-w-0">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">
                {t('feedback.successPrefix')} ({submitResult.rating}/5 ★)
              </p>
              <p className="text-emerald-800 dark:text-emerald-300 text-[11px] font-mono break-all">
                Reference ID: {submitResult.id}
              </p>
              {!submitResult.deliveredViaWebhook && (
                <p className="text-amber-800 dark:text-amber-300 text-[11px] leading-relaxed">
                  {t('feedback.successHelp')}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <a
              href={submitResult.mailtoFallback}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition-colors"
            >
              <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('feedback.emailFallback')}</span>
            </a>
            <button
              type="button"
              onClick={handleReset}
              data-testid="feedback-reset-btn"
              className="min-h-[44px] px-4 py-2 rounded-xl bg-white dark:bg-[#151821] hover:bg-slate-100 dark:hover:bg-[#1c202c] border border-slate-300 dark:border-[#262935] text-slate-800 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              {t('feedback.newFeedback')}
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          {/* Hidden anti-spam honeypot */}
          <input
            type="text"
            name="website"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
            autoComplete="off"
            tabIndex={-1}
            aria-hidden="true"
            className="hidden"
          />

          {/* 1-5 Star Rating */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {t('feedback.chooseRating') || 'रेटिंग चुनें (1–5 Stars)'}
              </span>
              {activeStar > 0 && (
                <span
                  data-testid="feedback-rating-label"
                  className="text-xs font-bold text-amber-700 dark:text-amber-300"
                >
                  {activeStar}/5 · {getRatingLabel(activeStar, t)}
                </span>
              )}
            </div>

            <div
              role="radiogroup"
              aria-label="Star rating"
              className="flex items-center gap-1 flex-wrap"
              onMouseLeave={() => setHoverRating(0)}
            >
              {[1, 2, 3, 4, 5].map((star) => {
                const filled = star <= activeStar;
                return (
                  <button
                    key={star}
                    type="button"
                    role="radio"
                    data-testid={`feedback-star-${star}`}
                    aria-checked={rating === star}
                    aria-label={star === 1 ? '1 star' : `${star} stars`}
                    onMouseEnter={() => setHoverRating(star)}
                    onClick={() => {
                      setRating(star);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-amber-500/10 active:scale-95 transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    <Star
                      className={`w-7 h-7 transition-colors ${
                        filled
                          ? 'text-amber-500 fill-amber-400 dark:text-amber-400 dark:fill-amber-400'
                          : 'text-slate-400 dark:text-slate-600'
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Single-select Wrapping Category Chips */}
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {t('feedback.chooseCategory') || 'श्रेणी चुनें (Category)'}
            </span>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Feedback category">
              {CATEGORIES.map((cat) => {
                const selected = category === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    data-testid={`feedback-category-${cat.id}`}
                    aria-pressed={selected}
                    onClick={() => setCategory(cat.id)}
                    className={`min-h-[44px] px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-teal-600 text-white border-teal-500 shadow-sm'
                        : 'bg-slate-50 dark:bg-[#151821] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#262935] hover:border-teal-500/60'
                    }`}
                  >
                    {getCategoryLabel(cat.id, t)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Required Message Textarea */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`feedback-msg-${source}`}
                className="text-xs font-semibold text-slate-800 dark:text-slate-200"
              >
                {t('feedback.messageLabel') || 'आपका संदेश (आवश्यक)'}
              </label>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                {message.length}/2000
              </span>
            </div>
            <textarea
              id={`feedback-msg-${source}`}
              data-testid="feedback-message-textarea"
              required
              minLength={1}
              maxLength={2000}
              rows={compact ? 3 : 4}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder={t('feedback.messagePlaceholder')}
              className="w-full rounded-xl bg-slate-50 dark:bg-[#08090C] border border-slate-300 dark:border-[#262935] focus:border-teal-500 px-3 py-2.5 text-sm sm:text-xs text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none resize-y min-h-[84px]"
            />
          </div>

          {/* Optional Contact Input */}
          <div className="space-y-1">
            <label
              htmlFor={`feedback-contact-${source}`}
              className="text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {t('feedback.contactLabel') || 'नाम या ईमेल (वैकल्पिक)'}
            </label>
            <input
              id={`feedback-contact-${source}`}
              data-testid="feedback-contact-input"
              type="text"
              maxLength={120}
              value={optionalContact}
              onChange={(e) => setOptionalContact(e.target.value)}
              placeholder={t('feedback.contactPlaceholder')}
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#08090C] border border-slate-300 dark:border-[#262935] focus:border-teal-500 px-3 py-2 text-sm sm:text-xs text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none"
            />
          </div>

          {/* Error Notice + Gmail Fallback */}
          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-500/40 space-y-2.5"
            >
              <div className="flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
                <AlertCircle
                  className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400"
                  aria-hidden="true"
                />
                <span>{errorMsg}</span>
              </div>
              <a
                href={fallbackMailtoHref}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#151821] border border-rose-300 dark:border-rose-500/40 text-xs font-semibold text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/40 transition-colors"
              >
                <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t('feedback.sendViaEmail') || 'Gmail / ईमेल ऐप से भेजें'}</span>
              </a>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="submit"
              data-testid="feedback-submit-btn"
              disabled={isSubmitting || rating === 0}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-55 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>{t('feedback.submitting') || 'भेजा जा रहा है...'}</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('feedback.submit')}</span>
                </>
              )}
            </button>

            <a
              href={fallbackMailtoHref}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 transition-colors"
            >
              <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t('feedback.emailFallback')}</span>
            </a>
          </div>
        </form>
      )}
    </div>
  );
};

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  source?: 'settings' | 'privacy_policy' | 'drawer' | 'chat' | 'other';
  appName?: string;
}

export const FeedbackModal: React.FC<FeedbackModalProps> = ({
  isOpen,
  onClose,
  source = 'drawer',
  appName = '',
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      data-testid="feedback-modal"
      className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Feedback and Support Modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg my-auto max-h-[92vh] overflow-y-auto rounded-2xl">
        <FeedbackCard source={source} appName={appName} compact onClose={onClose} />
      </div>
    </div>
  );
};
