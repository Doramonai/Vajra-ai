/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Lock,
  Mail,
  User,
  AlertCircle,
  CheckCircle2,
  Github,
  ShieldCheck,
  ChevronRight,
  Eye,
  EyeOff,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { useAppAuth } from '../context/AuthContext';
import { RobotAvatar } from './RobotAvatar';
import { ThemeAccent } from '../types';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import {
  diagnoseApiBaseConfig,
  getApiBaseUrl,
  hasNativeCapacitorGooglePlugin,
  isCapacitorOrAndroidWebView,
  setRuntimeApiBaseUrl,
  testBackendApiConnection,
} from '../lib/apiBase';

interface LoginViewProps {
  appName: string;
  themeAccent: ThemeAccent;
  onSuccess: () => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  appName,
  themeAccent,
  onSuccess,
}) => {
  const {
    signInWithGoogle,
    signInWithGoogleRedirect,
    signInWithGithub,
    signInWithEmail,
    signUpWithEmail,
    resetPassword,
    continueAsGuest,
    isAuthAvailable,
    authConfigMessage,
    firebaseAuthIssue,
    clearAuthIssue,
  } = useAppAuth();

  const brand = resolveActiveBrandIdentity(appName);
  const isAndroidApk = isCapacitorOrAndroidWebView();
  const hasNativeGooglePlugin = hasNativeCapacitorGooglePlugin();
  const [apiBaseDiag, setApiBaseDiag] = useState(() => diagnoseApiBaseConfig('/api/chat'));
  const [apkUrlInput, setApkUrlInput] = useState(() => getApiBaseUrl());
  const [apkUrlStatus, setApkUrlStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [isTestingApkUrl, setIsTestingApkUrl] = useState(false);
  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showRedirectHelper, setShowRedirectHelper] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSaveApkBackendUrl = async () => {
    const trimmed = apkUrlInput.trim();
    if (!trimmed) return;
    setIsTestingApkUrl(true);
    setApkUrlStatus(null);
    try {
      const probe = await testBackendApiConnection(trimmed);
      if (probe.ok) {
        const clean = setRuntimeApiBaseUrl(trimmed);
        setApkUrlInput(clean);
        setApiBaseDiag(diagnoseApiBaseConfig('/api/chat'));
        setApkUrlStatus({ ok: true, text: '✅ बैकएंड सर्वर जुड़ गया!' });
      } else {
        setApkUrlStatus({ ok: false, text: probe.error || 'सर्वर से कनेक्शन विफल।' });
      }
    } finally {
      setIsTestingApkUrl(false);
    }
  };

  useEffect(() => {
    if (firebaseAuthIssue?.message) {
      const lower = `${firebaseAuthIssue.code || ''} ${firebaseAuthIssue.message}`.toLowerCase();
      if (lower.includes('argument-error')) {
        return;
      }
      setErrorMessage(firebaseAuthIssue.message);
      if (
        !isAndroidApk &&
        (firebaseAuthIssue.code?.includes('popup') ||
          firebaseAuthIssue.code?.includes('cancelled'))
      ) {
        setShowRedirectHelper(true);
      }
    }
  }, [firebaseAuthIssue, isAndroidApk]);

  const accentStyles = {
    violet: {
      btn: 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-violet-600/30',
      tabActive: 'bg-violet-600 text-white',
      border: 'border-violet-500/40',
      inputFocus: 'focus:border-violet-500',
      text: 'text-violet-400',
      hoverText: 'hover:text-violet-300',
      glow: 'shadow-violet-500/20 border-violet-500/40',
    },
    amber: {
      btn: 'bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white shadow-amber-600/30',
      tabActive: 'bg-amber-600 text-white',
      border: 'border-amber-500/40',
      inputFocus: 'focus:border-orange-500',
      text: 'text-amber-400',
      hoverText: 'hover:text-orange-300',
      glow: 'shadow-amber-500/20 border-amber-500/40',
    },
    cyan: {
      btn: 'bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-slate-950 shadow-cyan-600/30',
      tabActive: 'bg-cyan-500 text-slate-950 font-bold',
      border: 'border-cyan-500/40',
      inputFocus: 'focus:border-cyan-500',
      text: 'text-cyan-400',
      hoverText: 'hover:text-cyan-300',
      glow: 'shadow-cyan-500/20 border-cyan-500/40',
    },
    emerald: {
      btn: 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-emerald-600/30',
      tabActive: 'bg-emerald-600 text-white',
      border: 'border-emerald-500/40',
      inputFocus: 'focus:border-emerald-500',
      text: 'text-emerald-400',
      hoverText: 'hover:text-emerald-300',
      glow: 'shadow-emerald-500/20 border-emerald-500/40',
    },
  }[themeAccent];

  const handleGoogleAuth = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    clearAuthIssue();
    try {
      await signInWithGoogle();
      onSuccess();
    } catch (err: any) {
      const code = String(err?.code || '');
      if (!isAndroidApk && (code.includes('popup') || code.includes('cancelled'))) {
        setShowRedirectHelper(true);
      }
      setErrorMessage(err.message || 'Google प्रमाणीकरण विफल रहा');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleRedirectAuth = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    clearAuthIssue();
    try {
      await signInWithGoogleRedirect();
    } catch (err: any) {
      setErrorMessage(err.message || 'Google Redirect प्रमाणीकरण विफल रहा');
      setIsSubmitting(false);
    }
  };

  const handleGithubAuth = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    clearAuthIssue();
    try {
      await signInWithGithub();
      onSuccess();
    } catch (err: any) {
      const code = String(err?.code || '');
      if (!isAndroidApk && code.includes('popup')) setShowRedirectHelper(true);
      setErrorMessage(err.message || 'GitHub प्रमाणीकरण विफल रहा');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    clearAuthIssue();

    try {
      if (mode === 'signin') {
        await signInWithEmail(email.trim(), password);
        onSuccess();
      } else if (mode === 'signup') {
        if (password.length < 6) {
          throw new Error('पासवर्ड कम से कम 6 अक्षरों का होना चाहिए');
        }
        await signUpWithEmail(email.trim(), password, displayName);
        onSuccess();
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'ईमेल प्रमाणीकरण में त्रुटि');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      await resetPassword(email.trim());
      setSuccessMessage('पासवर्ड रीसेट लिंक आपके ईमेल पर भेज दिया गया है। कृपया अपना इनबॉक्स व स्पैम फ़ोल्डर जांचें।');
    } catch (err: any) {
      setErrorMessage(err.message || 'पासवर्ड रीसेट लिंक भेजने में विफल');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGuestContinue = () => {
    continueAsGuest();
    onSuccess();
  };

  const oauthSection = mode !== 'forgot' && (
    <div className="space-y-2">
      {(!isAndroidApk || hasNativeGooglePlugin) ? (
        <button
          type="button"
          disabled={isSubmitting || !isAuthAvailable}
          onClick={handleGoogleAuth}
          className="w-full py-2.5 px-4 rounded-2xl bg-[#151821] hover:bg-[#1a1f2c] border border-[#262935] hover:border-slate-600 text-xs font-semibold text-white flex items-center justify-center gap-2.5 transition-all shadow-md active:scale-98 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          <svg className="w-4 h-4 flex-shrink-0" viewBox="0 0 24 24">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
            />
          </svg>
          <span>किसी भी Google / Gmail खाते से साइन इन करें</span>
        </button>
      ) : (
        <p className="text-[11px] leading-relaxed text-amber-200 bg-amber-950/50 border border-amber-500/30 rounded-xl px-3 py-2 text-center">
          इस APK बिल्ड में Google/GitHub OAuth शामिल नहीं है — ऊपर Email/Password से लॉगिन या नया खाता (Sign Up) उपयोग करें।
        </p>
      )}

      {!isAndroidApk && (
        <button
          type="button"
          disabled={isSubmitting || !isAuthAvailable}
          onClick={handleGithubAuth}
          className="w-full py-2.5 px-4 rounded-2xl bg-[#151821] hover:bg-[#1a1f2c] border border-[#262935] hover:border-slate-600 text-xs font-semibold text-white flex items-center justify-center gap-2.5 transition-all shadow-md active:scale-98 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          <Github className="w-4 h-4 text-slate-200" />
          <span>GitHub से साइन इन करें</span>
        </button>
      )}

      {!isAndroidApk && !showRedirectHelper && (
        <div className="flex justify-center">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleGoogleRedirectAuth}
            className="text-[11px] text-slate-400 hover:text-cyan-300 transition-colors flex items-center gap-1 cursor-pointer py-0.5"
          >
            <RefreshCw className="w-3 h-3" />
            <span>पॉपअप नहीं खुल रहा? Redirect से Google लॉगिन करें</span>
          </button>
        </div>
      )}
    </div>
  );

  const authDivider = mode !== 'forgot' && (
    <div className="relative flex items-center justify-center">
      <div className="border-t border-[#262935] w-full" />
      <span className="bg-[#0d0f14] px-3 text-[10px] font-mono text-slate-500 uppercase tracking-widest absolute">
        {isAndroidApk ? 'अन्य विकल्प' : 'या ईमेल द्वारा'}
      </span>
    </div>
  );

  const emailFormSection = (
    <form onSubmit={mode === 'forgot' ? handlePasswordReset : handleEmailAuth} className="space-y-3">
      {isAndroidApk && mode !== 'forgot' && (
        <div className="flex items-center justify-between text-[11px] text-emerald-300 bg-emerald-950/40 border border-emerald-500/30 rounded-xl px-3 py-1.5">
          <span className="font-semibold">Email / Password लॉगिन</span>
          <span className="text-[10px] font-mono text-emerald-200">APK में तुरंत कार्यरत</span>
        </div>
      )}
      {mode === 'signup' && (
        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1">आपका नाम (Display Name):</label>
          <div className="relative">
            <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <input
              type="text"
              placeholder="उदा. राहुल शर्मा"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className={`w-full pl-10 pr-3 py-2 rounded-xl bg-[#151821] border border-[#262935] ${accentStyles.inputFocus} text-xs text-white placeholder-slate-500 outline-none transition-colors`}
            />
          </div>
        </div>
      )}

      <div>
        <label className="block text-[11px] font-medium text-slate-400 mb-1">ईमेल पता (Email):</label>
        <div className="relative">
          <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
          <input
            type="email"
            required
            autoComplete="email"
            placeholder="you@gmail.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`w-full pl-10 pr-3 py-2 rounded-xl bg-[#151821] border border-[#262935] ${accentStyles.inputFocus} text-xs text-white placeholder-slate-500 outline-none transition-colors`}
          />
        </div>
      </div>

      {mode !== 'forgot' && (
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-[11px] font-medium text-slate-400">पासवर्ड (Password):</label>
            {mode === 'signin' && (
              <button
                type="button"
                onClick={() => {
                  setMode('forgot');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                className={`min-h-[40px] px-1 inline-flex items-center text-[11px] font-medium ${accentStyles.text} hover:underline cursor-pointer`}
              >
                पासवर्ड भूल गए?
              </button>
            )}
          </div>
          <div className="relative">
            <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <input
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`w-full min-h-[44px] pl-10 pr-12 py-2.5 rounded-xl bg-[#151821] border border-[#262935] ${accentStyles.inputFocus} text-xs text-white placeholder-slate-500 outline-none transition-colors`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="min-w-[44px] min-h-[44px] absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {mode === 'signup' && password.length > 0 && password.length < 6 && (
            <p className="text-[10px] text-amber-400 mt-1">कम से कम 6 अक्षर आवश्यक हैं।</p>
          )}
        </div>
      )}

      <button
        type="submit"
        disabled={isSubmitting || !isAuthAvailable}
        className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold transition-all shadow-lg active:scale-98 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${accentStyles.btn}`}
      >
        {isSubmitting ? (
          'प्रमाणित किया जा रहा है...'
        ) : mode === 'signin' ? (
          'साइन इन करें'
        ) : mode === 'signup' ? (
          'खाता बनाएं (Register)'
        ) : (
          'पासवर्ड रीसेट लिंक भेजें'
        )}
      </button>
    </form>
  );

  return (
    <div className="min-h-screen bg-[#08090C] text-slate-100 flex flex-col items-center justify-center p-4 relative overflow-hidden font-sans">
      {/* Ambient Background Glows */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-96 h-96 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none animate-pulse" />
      <div className="absolute -bottom-20 right-1/4 w-80 h-80 bg-violet-500/10 rounded-full blur-3xl pointer-events-none" />

      {/* Main Glass Login Card */}
      <div className="relative w-full max-w-md bg-[#0d0f14]/90 border border-[#262935] rounded-3xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl flex flex-col space-y-5 animate-fadeIn">
        {/* Top Branding Lockup */}
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="relative mb-1">
            <RobotAvatar size="lg" accent={themeAccent} pulse />
          </div>
          <h1 className="font-display font-bold text-xl sm:text-2xl text-white tracking-tight flex items-center gap-2">
            <span>{brand.fullName}</span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-950 text-cyan-300 border border-cyan-500/40">
              सुरक्षित लॉगिन
            </span>
          </h1>
          <p className="text-xs text-slate-400 max-w-xs">
            किसी भी Gmail, GitHub या ईमेल खाते से साइन इन करें — आपकी चैट, सेटिंग्स और Vector मेमोरी पूरी तरह अलग और सुरक्षित रहती हैं
          </p>
        </div>

        {/* Tab Switcher (Sign In / Sign Up) */}
        {mode !== 'forgot' && (
          <div className="flex items-center p-1 rounded-2xl bg-[#08090C] border border-[#262935] text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setErrorMessage(null);
                setSuccessMessage(null);
              }}
              className={`flex-1 py-2 rounded-xl transition-all cursor-pointer ${
                mode === 'signin'
                  ? accentStyles.tabActive + ' shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              साइन इन (Sign In)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setErrorMessage(null);
                setSuccessMessage(null);
              }}
              className={`flex-1 py-2 rounded-xl transition-all cursor-pointer ${
                mode === 'signup'
                  ? accentStyles.tabActive + ' shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              नया खाता (Sign Up)
            </button>
          </div>
        )}

        {/* Calm Notice if Firebase Auth is not configured */}
        {!isAuthAvailable && (
          <div className="p-3 rounded-2xl bg-slate-900/90 border border-slate-700/80 text-xs text-slate-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-cyan-400 flex-shrink-0 mt-0.5" />
            <span className="leading-relaxed">
              {authConfigMessage || 'अभी लॉगिन सेवा कॉन्फ़िगर नहीं है — आप गेस्ट मोड में जारी रख सकते हैं'}
            </span>
          </div>
        )}

        {/* Error / Success Alerts */}
        {errorMessage && (
          <div className="p-3 rounded-2xl bg-rose-950/80 border border-rose-500/40 text-xs text-rose-200 flex flex-col gap-2 animate-fadeIn">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
              <span className="leading-relaxed">{errorMessage}</span>
            </div>
            {!isAndroidApk && showRedirectHelper && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleGoogleRedirectAuth}
                className="w-full py-2 px-3 rounded-xl bg-rose-900/50 hover:bg-rose-800/60 border border-rose-400/30 text-[11px] font-semibold text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>पॉपअप के बिना Google Redirect से साइन इन करें</span>
              </button>
            )}
          </div>
        )}

        {successMessage && (
          <div className="p-3 rounded-2xl bg-emerald-950/80 border border-emerald-500/40 text-xs text-emerald-200 flex items-start gap-2 animate-fadeIn">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0 mt-0.5" />
            <span className="leading-relaxed">{successMessage}</span>
          </div>
        )}

        {isAndroidApk && apiBaseDiag.issue && (
          <div className="p-3 rounded-2xl bg-amber-950/60 border border-amber-500/40 text-xs text-amber-200 space-y-2">
            <div className="leading-relaxed">⚠️ {apiBaseDiag.issue}</div>
            <div className="flex gap-1.5">
              <input
                type="url"
                value={apkUrlInput}
                onChange={(e) => setApkUrlInput(e.target.value)}
                placeholder="https://your-service.run.app"
                className="flex-1 min-w-0 bg-[#08090C] border border-amber-500/30 rounded-xl px-2.5 py-1.5 text-xs text-white font-mono focus:outline-none"
              />
              <button
                type="button"
                disabled={isTestingApkUrl || !apkUrlInput.trim()}
                onClick={handleSaveApkBackendUrl}
                className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {isTestingApkUrl ? 'जांच...' : 'सेट करें'}
              </button>
            </div>
            {apkUrlStatus && (
              <div className={`text-[11px] ${apkUrlStatus.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                {apkUrlStatus.text}
              </div>
            )}
          </div>
        )}

        {isAndroidApk ? (
          <>
            {emailFormSection}
            {authDivider}
            {oauthSection}
          </>
        ) : (
          <>
            {oauthSection}
            {authDivider}
            {emailFormSection}
          </>
        )}

        {mode === 'forgot' && (
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
            className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer text-center"
          >
            ← वापस साइन इन पर जाएं
          </button>
        )}

        {/* Frictionless Guest Mode Button */}
        <div className="pt-2 border-t border-[#262935] flex flex-col items-center space-y-2">
          <button
            type="button"
            onClick={handleGuestContinue}
            className={`min-h-[44px] px-3 text-xs text-slate-400 ${accentStyles.hoverText} transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer font-medium py-1`}
          >
            <span>लॉगिन किए बिना आगे बढ़ें (Continue as Guest)</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <span className="text-[10px] text-slate-500 flex items-center gap-1 font-mono">
            <ShieldCheck className="w-3 h-3 text-emerald-400" />
            Zero-Trust Multi-User Firebase Auth Active
          </span>
        </div>
      </div>
    </div>
  );
};
