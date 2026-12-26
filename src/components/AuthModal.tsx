import React, { useState, useEffect } from 'react';
import {
  X,
  Lock,
  Mail,
  User,
  AlertCircle,
  CheckCircle2,
  Github,
  ShieldCheck,
  ArrowRight,
  Eye,
  EyeOff,
  LogOut,
  RefreshCw,
  Copy,
  Check,
  Users,
  ExternalLink,
  Unlink,
} from 'lucide-react';
import { useAppAuth } from '../context/AuthContext';
import { ThemeAccent } from '../types';
import {
  getWorkspaceSessionInfo,
  disconnectWorkspace,
  subscribeToAuth,
  type WorkspaceOAuthSession,
} from '../lib/googleDocs';

import { resolveActiveBrandIdentity, DEFAULT_APP_BRAND_NAME } from '../lib/brandIdentity';
import { hasNativeCapacitorGooglePlugin, isCapacitorOrAndroidWebView } from '../lib/apiBase';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent: ThemeAccent;
  appName?: string;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  themeAccent,
  appName = DEFAULT_APP_BRAND_NAME,
}) => {
  const brand = resolveActiveBrandIdentity(appName);
  const isAndroidApk = isCapacitorOrAndroidWebView();
  const hasNativeGooglePlugin = hasNativeCapacitorGooglePlugin();
  const {
    user,
    signInWithGoogle,
    signInWithGoogleRedirect,
    switchGoogleAccount,
    signInWithGithub,
    signInWithEmail,
    signUpWithEmail,
    resetPassword,
    resendVerificationEmail,
    refreshAuthSession,
    refreshProfileName,
    signOut,
    firebaseAuthIssue,
    clearAuthIssue,
  } = useAppAuth();

  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [editingName, setEditingName] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [showRedirectHelper, setShowRedirectHelper] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);
  const [workspaceSession, setWorkspaceSession] = useState<WorkspaceOAuthSession | null>(() =>
    getWorkspaceSessionInfo()
  );

  useEffect(() => {
    if (!isOpen) return;
    const issueMsg = firebaseAuthIssue?.message || '';
    const isArgError =
      firebaseAuthIssue?.code === 'auth/argument-error' ||
      issueMsg.toLowerCase().includes('argument-error');
    setErrorMessage(isArgError ? null : (issueMsg || null));
    setSuccessMessage(null);
    setEditingName(user?.displayName || '');
    setWorkspaceSession(getWorkspaceSessionInfo());

    const unsub = subscribeToAuth(() => {
      setWorkspaceSession(getWorkspaceSessionInfo());
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unsub();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, user?.id, user?.displayName, firebaseAuthIssue, onClose]);

  if (!isOpen) return null;

  const isSignedInAccount = Boolean(user && user.provider !== 'guest');

  const accentStyles = {
    violet: {
      btn: 'bg-violet-600 hover:bg-violet-500 text-white shadow-violet-600/30',
      tabActive: 'bg-violet-600 text-white',
      border: 'border-violet-500/40',
      iconBadge: 'bg-violet-950/80 border-violet-500/40 text-violet-400',
      inputFocus: 'focus:border-violet-500',
      text: 'text-violet-400 hover:text-violet-300',
    },
    amber: {
      btn: 'bg-orange-600 hover:bg-orange-500 text-white shadow-orange-600/30',
      tabActive: 'bg-orange-600 text-white',
      border: 'border-orange-500/40',
      iconBadge: 'bg-orange-950/80 border-orange-500/40 text-orange-400',
      inputFocus: 'focus:border-orange-500',
      text: 'text-orange-400 hover:text-orange-300',
    },
    cyan: {
      btn: 'bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-bold shadow-cyan-600/30',
      tabActive: 'bg-cyan-500 text-slate-950 font-bold',
      border: 'border-cyan-500/40',
      iconBadge: 'bg-cyan-950/80 border-cyan-500/40 text-cyan-400',
      inputFocus: 'focus:border-cyan-500',
      text: 'text-cyan-400 hover:text-cyan-300',
    },
    emerald: {
      btn: 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/30',
      tabActive: 'bg-emerald-600 text-white',
      border: 'border-emerald-500/40',
      iconBadge: 'bg-emerald-950/80 border-emerald-500/40 text-emerald-400',
      inputFocus: 'focus:border-emerald-500',
      text: 'text-emerald-400 hover:text-emerald-300',
    },
  }[themeAccent];

  const handleGoogleAuth = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    clearAuthIssue();
    try {
      await signInWithGoogle();
      onClose();
    } catch (err: unknown) {
      const e = err as { code?: unknown; message?: string };
      const code = String(e?.code || '');
      if (!isAndroidApk && (code.includes('popup') || code.includes('cancelled'))) {
        setShowRedirectHelper(true);
      }
      setErrorMessage(e?.message || 'Google प्रमाणीकरण विफल रहा');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSwitchAccount = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    clearAuthIssue();
    try {
      const nextUser = await switchGoogleAccount();
      setSuccessMessage(`खाता सफलतापूर्वक बदला गया: ${nextUser.email || nextUser.displayName}`);
      setWorkspaceSession(getWorkspaceSessionInfo());
    } catch (err: unknown) {
      const e = err as { code?: unknown; message?: string };
      const code = String(e?.code || '');
      if (!isAndroidApk && (code.includes('popup') || code.includes('cancelled'))) {
        setShowRedirectHelper(true);
      }
      setErrorMessage(e?.message || 'खाता बदलने में त्रुटि हुई');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleRedirect = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    clearAuthIssue();
    try {
      await signInWithGoogleRedirect();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Google Redirect लॉगिन विफल रहा');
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
      onClose();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'GitHub प्रमाणीकरण विफल रहा');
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
        onClose();
      } else if (mode === 'signup') {
        if (password.length < 6) {
          throw new Error('पासवर्ड कम से कम 6 अक्षरों का होना चाहिए');
        }
        await signUpWithEmail(email.trim(), password, displayName);
        onClose();
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'ईमेल प्रमाणीकरण में त्रुटि');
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
      setSuccessMessage('पासवर्ड रीसेट लिंक आपके ईमेल पर भेज दिया गया है।');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'पासवर्ड रीसेट लिंक भेजने में विफल');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRefreshSession = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const fresh = await refreshAuthSession(true);
      if (fresh) {
        setSuccessMessage('Firebase सुरक्षा टोकन सफलतापूर्वक रिफ्रेश किया गया।');
      } else {
        setErrorMessage('सत्र टोकन रिफ्रेश नहीं हो सका। कृपया पुनः साइन इन करें।');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await resendVerificationEmail();
      setSuccessMessage('सत्यापन ईमेल आपके पते पर भेज दिया गया है।');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'सत्यापन ईमेल भेजने में समस्या आई');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateDisplayName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingName.trim()) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await refreshProfileName(editingName.trim());
      setSuccessMessage('प्रोफ़ाइल नाम अपडेट हो गया।');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'नाम अपडेट करने में त्रुटि');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyUid = () => {
    if (!user?.id) return;
    navigator.clipboard?.writeText(user.id).catch(() => {});
    setCopiedUid(true);
    setTimeout(() => setCopiedUid(false), 1800);
  };

  const socialButtonsSection = (
    <div className="space-y-2">
      {(!isAndroidApk || hasNativeGooglePlugin) ? (
        <button
          type="button"
          onClick={handleGoogleAuth}
          disabled={isSubmitting}
          className={`w-full flex items-center justify-center gap-3 bg-[#181a20] hover:bg-[#20232b] text-slate-100 border ${accentStyles.border} font-semibold px-4 py-2.5 rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-60 cursor-pointer text-xs`}
        >
          <svg className="w-4 h-4 flex-shrink-0" viewBox="0 0 48 48">
            <path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
          </svg>
          <span>किसी भी Google / Gmail से जारी रखें</span>
        </button>
      ) : (
        <p className="text-[11px] leading-relaxed text-amber-200 bg-amber-950/50 border border-amber-500/30 rounded-xl px-3 py-2 text-center">
          इस APK बिल्ड में Google/GitHub OAuth शामिल नहीं है — ऊपर Email/Password से लॉगिन या नया खाता (Register) उपयोग करें।
        </p>
      )}

      {!isAndroidApk && (
        <button
          type="button"
          onClick={handleGithubAuth}
          disabled={isSubmitting}
          className="w-full flex items-center justify-center gap-2.5 bg-[#181a20] hover:bg-[#20232b] text-slate-100 border border-[#2a2d3d] font-semibold px-4 py-2.5 rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-60 cursor-pointer text-xs"
        >
          <Github className="w-4 h-4 text-slate-100" />
          <span>Continue with GitHub</span>
        </button>
      )}

      {!isAndroidApk && !showRedirectHelper && (
        <div className="flex justify-center">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleGoogleRedirect}
            className="text-[11px] text-slate-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>पॉपअप ब्लॉक हो तो Redirect से लॉगिन करें</span>
          </button>
        </div>
      )}
    </div>
  );

  const authDivider = (
    <div className="relative flex items-center justify-center my-3">
      <div className="w-full border-t border-[#262935]" />
      <span className="bg-[#111318] px-3 text-[10px] text-slate-500 font-medium uppercase tracking-wider">
        {isAndroidApk ? 'या अन्य विकल्प' : 'या ईमेल द्वारा जारी रखें'}
      </span>
    </div>
  );

  const emailFormSection = (
    <form onSubmit={handleEmailAuth} className="space-y-3 text-xs">
      {isAndroidApk && (
        <div className="flex items-center justify-between text-[11px] text-emerald-300 bg-emerald-950/40 border border-emerald-500/30 rounded-xl px-3 py-1.5">
          <span className="font-semibold">Email / Password लॉगिन</span>
          <span className="text-[10px] font-mono text-emerald-200">APK में तुरंत कार्यरत</span>
        </div>
      )}
      {mode === 'signup' && (
        <div>
          <label className="block text-slate-400 mb-1">आपका नाम (Display Name)</label>
          <div className="relative flex items-center">
            <User className="w-3.5 h-3.5 absolute left-3 text-slate-500" />
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="उदा. राहुल शर्मा"
              className={`w-full bg-[#08090C] border border-[#262935] ${accentStyles.inputFocus} rounded-xl pl-9 pr-3 py-2 text-[16px] sm:text-xs text-white placeholder-slate-500 focus:outline-none`}
            />
          </div>
        </div>
      )}

      <div>
        <label className="block text-slate-400 mb-1">ईमेल पता (Email)</label>
        <div className="relative flex items-center">
          <Mail className="w-3.5 h-3.5 absolute left-3 text-slate-500" />
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@gmail.com"
            className={`w-full bg-[#08090C] border border-[#262935] ${accentStyles.inputFocus} rounded-xl pl-9 pr-3 py-2 text-[16px] sm:text-xs text-white placeholder-slate-500 focus:outline-none`}
            required
          />
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-slate-400">पासवर्ड (Password)</label>
          {mode === 'signin' && (
            <button
              type="button"
              onClick={() => {
                setMode('forgot');
                setErrorMessage(null);
              }}
              className={`min-h-[40px] px-1 inline-flex items-center text-[10px] ${accentStyles.text} cursor-pointer`}
            >
              पासवर्ड भूल गए?
            </button>
          )}
        </div>
        <div className="relative flex items-center">
          <Lock className="w-3.5 h-3.5 absolute left-3 text-slate-500" />
          <input
            type={showPassword ? 'text' : 'password'}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className={`w-full bg-[#08090C] border border-[#262935] ${accentStyles.inputFocus} rounded-xl pl-9 pr-12 py-2 text-[16px] sm:text-xs text-white placeholder-slate-500 focus:outline-none`}
            required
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
      </div>

      <button
        type="submit"
        disabled={isSubmitting || !email.trim() || !password}
        className={`w-full py-2.5 rounded-xl ${accentStyles.btn} font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 disabled:opacity-50 shadow-md`}
      >
        <span>
          {isSubmitting
            ? 'प्रक्रिया जारी है...'
            : mode === 'signin'
            ? 'साइन इन करें (Sign In)'
            : 'खाता बनाएं (Create Account)'}
        </span>
        <ArrowRight className="w-3.5 h-3.5" />
      </button>
    </form>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Authentication modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 safe-top safe-bottom bg-black/80 backdrop-blur-md animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#111318] border border-[#262935] rounded-3xl max-w-md w-full max-h-[90dvh] shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-3.5 px-4 sm:p-4 sm:px-6 border-b border-[#262935] flex items-center justify-between gap-2 bg-[#151821] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className={`p-1.5 rounded-xl border shrink-0 ${accentStyles.iconBadge}`}>
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-sm text-white flex flex-wrap items-center gap-1.5">
                <span className="truncate">{isSignedInAccount ? `${brand.fullName} — खाता सुरक्षा` : `${brand.fullName} प्रमाणीकरण`}</span>
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-500/30 text-emerald-300 font-mono shrink-0">
                  {isSignedInAccount ? user!.provider.toUpperCase() : 'Firebase Active'}
                </span>
              </h3>
              <p className="text-[10px] text-slate-400 truncate">
                {isSignedInAccount
                  ? 'मल्टी-यूज़र आइसोलेशन व लाइव सेशन सुरक्षा'
                  : `${brand.fullName} • Zero-Trust प्रमाणीकरण व सत्र सुरक्षा`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isSignedInAccount && user ? (
          /* SIGNED-IN ACCOUNT MANAGEMENT CONSOLE */
          <div className="p-6 space-y-4 max-h-[78vh] overflow-y-auto custom-scrollbar">
            {errorMessage && (
              <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-300 text-xs flex flex-col gap-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
                {!isAndroidApk && showRedirectHelper && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleGoogleRedirect}
                    className="w-full py-1.5 px-3 rounded-lg bg-rose-900/50 hover:bg-rose-800/60 text-[11px] font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Redirect से दूसरा Gmail चुनें</span>
                  </button>
                )}
              </div>
            )}

            {successMessage && (
              <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-400" />
                <span>{successMessage}</span>
              </div>
            )}

            {/* Profile Card */}
            <div className="p-4 rounded-2xl bg-[#08090C] border border-[#222634] space-y-3">
              <div className="flex items-center gap-3">
                {user.photoUrl ? (
                  <img
                    src={user.photoUrl}
                    alt={user.displayName || 'User'}
                    className="w-12 h-12 rounded-2xl object-cover border border-[#2a2d3d]"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-2xl bg-violet-950 border border-violet-500/40 text-violet-200 flex items-center justify-center text-lg font-bold">
                    {(user.displayName || user.email || 'U')[0].toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-white truncate">
                    {user.displayName || 'प्रमाणीकृत उपयोगकर्ता'}
                  </div>
                  <div className="text-xs text-slate-400 truncate font-mono">
                    {user.email || 'No email'}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    {user.emailVerified ? (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-500/30 font-medium">
                        ✓ ईमेल सत्यापित
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={handleResendVerification}
                        className="text-[10px] px-2 py-0.5 rounded-full bg-amber-950 text-amber-300 border border-amber-500/40 hover:bg-amber-900/50 cursor-pointer"
                      >
                        सत्यापन लिंक भेजें
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCopyUid}
                      className="text-[10px] px-2 py-0.5 rounded-full bg-[#151821] text-slate-400 hover:text-white border border-[#262935] font-mono flex items-center gap-1 cursor-pointer"
                      title="Copy Firebase UID"
                    >
                      <span>UID: {user.id.slice(0, 8)}…</span>
                      {copiedUid ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Copy className="w-2.5 h-2.5" />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick Display Name Edit */}
              <form onSubmit={handleUpdateDisplayName} className="flex items-center gap-2 pt-2 border-t border-[#1b1e29]">
                <input
                  type="text"
                  value={editingName}
                  onChange={(e) => setEditingName(e.target.value)}
                  placeholder="आपका नाम बदलें"
                  className={`flex-1 min-w-0 bg-[#111318] border border-[#262935] ${accentStyles.inputFocus} rounded-xl px-3 py-1.5 text-[16px] sm:text-xs text-white focus:outline-none`}
                />
                <button
                  type="submit"
                  disabled={isSubmitting || !editingName.trim() || editingName.trim() === (user.displayName || '')}
                  className="px-3 py-1.5 rounded-xl bg-[#1b1f2b] hover:bg-[#252a3a] border border-[#2d3345] text-xs font-semibold text-slate-200 disabled:opacity-40 cursor-pointer"
                >
                  सेव करें
                </button>
              </form>
            </div>

            {/* Workspace Link Status */}
            <div className="p-3.5 rounded-2xl bg-[#0b0d12] border border-[#222634] flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-slate-200">Google Workspace सत्र</div>
                <div className="text-[11px] text-slate-400 truncate">
                  {workspaceSession
                    ? `कनेक्टेड: ${workspaceSession.email || user.email || 'Active'}`
                    : 'डिस्कनेक्टेड (Docs/Gmail खोलने पर जुड़ेगा)'}
                </div>
              </div>
              {workspaceSession && (
                <button
                  type="button"
                  onClick={async () => {
                    await disconnectWorkspace();
                    setWorkspaceSession(null);
                    setSuccessMessage('Google Workspace सत्र अलग कर दिया गया है।');
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-rose-950/60 hover:bg-rose-900/60 border border-rose-500/30 text-rose-300 text-[11px] flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Unlink className="w-3 h-3" />
                  <span>हटाएं</span>
                </button>
              )}
            </div>

            {/* Multi-Account & Session Actions */}
            <div className="space-y-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleSwitchAccount}
                className={`w-full py-2.5 px-4 rounded-xl ${accentStyles.btn} font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-98 disabled:opacity-50 cursor-pointer`}
              >
                <Users className="w-4 h-4" />
                <span>दूसरा Google / Gmail खाता चुनें (Switch Account)</span>
              </button>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleRefreshSession}
                className="w-full py-2 px-4 rounded-xl bg-[#181a20] hover:bg-[#20232b] border border-[#2a2d3d] text-slate-200 font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSubmitting ? 'animate-spin' : ''}`} />
                <span>सुरक्षा टोकन रिफ्रेश करें (Refresh Session)</span>
              </button>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={async () => {
                  await signOut();
                  onClose();
                }}
                className="w-full py-2 px-4 rounded-xl bg-rose-950/40 hover:bg-rose-950/70 border border-rose-500/30 text-rose-300 font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>
                  {user.provider === 'guest'
                    ? 'अतिथि सत्र बंद करें (Exit Guest Mode)'
                    : 'सुरक्षित लॉग आउट (Sign Out)'}
                </span>
              </button>
            </div>
          </div>
        ) : (
          /* SIGNED-OUT / GUEST AUTH VIEW */
          <>
            {/* Tab Switcher */}
            <div className="px-4 sm:px-6 pt-3.5 flex items-center gap-1.5 border-b border-[#202330] pb-3 text-xs overflow-x-auto no-scrollbar shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  mode === 'signin' ? accentStyles.tabActive : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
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
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  mode === 'signup' ? accentStyles.tabActive : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                नया खाता (Register)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('forgot');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                }}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  mode === 'forgot' ? accentStyles.tabActive : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                पासवर्ड रीसेट
              </button>
            </div>

            {/* Content Body */}
            <div className="p-4 sm:p-6 space-y-4 flex-1 min-h-0 max-h-[75dvh] overflow-y-auto custom-scrollbar">
              {user?.provider === 'guest' && (
                <div className="p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/30 text-[11px] text-amber-200">
                  आप अभी अतिथि मोड (Guest Mode) में हैं। क्लाउड मेमोरी व व्यक्तिगत सेटिंग्स सुरक्षित रखने के लिए अपने Google या ईमेल खाते से लॉगिन करें।
                </div>
              )}

              {errorMessage && (
                <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-300 text-xs flex flex-col gap-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400 mt-0.5" />
                    <span>{errorMessage}</span>
                  </div>
                  {!isAndroidApk && showRedirectHelper && (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleGoogleRedirect}
                      className="w-full py-1.5 px-3 rounded-lg bg-rose-900/50 hover:bg-rose-800/60 text-[11px] font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>पॉपअप के बिना Google Redirect से साइन इन करें</span>
                    </button>
                  )}
                </div>
              )}

              {successMessage && (
                <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-400" />
                  <span>{successMessage}</span>
                </div>
              )}

              {mode === 'forgot' ? (
                /* PASSWORD RESET FLOW */
                <form onSubmit={handlePasswordReset} className="space-y-3.5 text-xs">
                  <p className="text-slate-400 text-[11px]">
                    अपना पंजीकृत ईमेल दर्ज करें। हम आपको पासवर्ड रीसेट करने के लिए एक सुरक्षित लिंक भेजेंगे।
                  </p>

                  <div>
                    <label className="block text-slate-400 mb-1">ईमेल पता (Email)</label>
                    <div className="relative flex items-center">
                      <Mail className="w-3.5 h-3.5 absolute left-3 text-slate-500" />
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@gmail.com"
                        className={`w-full bg-[#08090C] border border-[#262935] ${accentStyles.inputFocus} rounded-xl pl-9 pr-3 py-2.5 text-[16px] sm:text-xs text-white placeholder-slate-500 focus:outline-none`}
                        required
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting || !email.trim()}
                    className={`w-full py-2.5 rounded-xl ${accentStyles.btn} font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50`}
                  >
                    <span>{isSubmitting ? 'भेजा जा रहा है...' : 'रीसेट लिंक भेजें (Send Reset Link)'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setMode('signin')}
                    className="w-full text-center text-[11px] text-slate-400 hover:text-white cursor-pointer pt-1"
                  >
                    साइन इन पर वापस लौटें
                  </button>
                </form>
              ) : (
                /* STANDARD SOCIAL + EMAIL AUTH (Email/Password prioritized on Android APK) */
                isAndroidApk ? (
                  <>
                    {emailFormSection}
                    {authDivider}
                    {socialButtonsSection}
                  </>
                ) : (
                  <>
                    {socialButtonsSection}
                    {authDivider}
                    {emailFormSection}
                  </>
                )
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
