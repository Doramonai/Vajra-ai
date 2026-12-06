import React, { useState } from 'react';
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
} from 'lucide-react';
import { useAppAuth } from '../context/AuthContext';
import { ThemeAccent } from '../types';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent: ThemeAccent;
}

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose, themeAccent }) => {
  const {
    signInWithGoogle,
    signInWithGithub,
    signInWithEmail,
    signUpWithEmail,
    resetPassword,
  } = useAppAuth();

  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen) return null;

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
    try {
      await signInWithGoogle();
      onClose();
    } catch (err: any) {
      setErrorMessage(err.message || 'Google प्रमाणीकरण विफल रहा');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGithubAuth = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await signInWithGithub();
      onClose();
    } catch (err: any) {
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
      setSuccessMessage('पासवर्ड रीसेट लिंक आपके ईमेल पर भेज दिया गया है।');
    } catch (err: any) {
      setErrorMessage(err.message || 'पासवर्ड रीसेट लिंक भेजने में विफल');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
      <div className="bg-[#111318] border border-[#262935] rounded-3xl max-w-md w-full shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-4 px-6 border-b border-[#262935] flex items-center justify-between bg-[#151821]">
          <div className="flex items-center gap-2">
            <div className={`p-1.5 rounded-xl border ${accentStyles.iconBadge}`}>
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-white flex items-center gap-1.5">
                <span>Firebase प्रमाणीकरण (Authentication)</span>
                <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-950 border border-emerald-500/30 text-emerald-300 font-mono">
                  Firebase Active
                </span>
              </h3>
              <p className="text-[10px] text-slate-400">Zero-Trust प्रमाणीकरण व उपयोगकर्ता सत्र अलगाव</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="px-6 pt-4 flex items-center gap-1.5 border-b border-[#202330] pb-3 text-xs">
          <button
            onClick={() => {
              setMode('signin');
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              mode === 'signin' ? accentStyles.tabActive : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            साइन इन (Sign In)
          </button>
          <button
            onClick={() => {
              setMode('signup');
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              mode === 'signup' ? accentStyles.tabActive : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            नया खाता (Register)
          </button>
          <button
            onClick={() => {
              setMode('forgot');
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              mode === 'forgot' ? accentStyles.tabActive : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            पासवर्ड रीसेट
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto custom-scrollbar">
          {errorMessage && (
            <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
              <span>{errorMessage}</span>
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
                    placeholder="name@example.com"
                    className={`w-full bg-[#08090C] border border-[#262935] ${accentStyles.inputFocus} rounded-xl pl-9 pr-3 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none`}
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
            /* STANDARD SOCIAL + EMAIL AUTH */
            <>
              {/* Social Login Options */}
              <div className="space-y-2">
                {/* 1. Continue with Google */}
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
                  <span>Continue with Google</span>
                </button>

                {/* 2. Continue with GitHub */}
                <button
                  type="button"
                  onClick={handleGithubAuth}
                  disabled={isSubmitting}
                  className="w-full flex items-center justify-center gap-2.5 bg-[#181a20] hover:bg-[#20232b] text-slate-100 border border-[#2a2d3d] font-semibold px-4 py-2.5 rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-60 cursor-pointer text-xs"
                >
                  <Github className="w-4 h-4 text-slate-100" />
                  <span>Continue with GitHub</span>
                </button>
              </div>

              {/* Divider */}
              <div className="relative flex items-center justify-center my-3">
                <div className="w-full border-t border-[#262935]" />
                <span className="bg-[#111318] px-3 text-[10px] text-slate-500 font-medium uppercase tracking-wider">
                  या ईमेल द्वारा जारी रखें
                </span>
              </div>

              {/* Email Form */}
              <form onSubmit={handleEmailAuth} className="space-y-3 text-xs">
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
                        className={`w-full bg-[#08090C] border border-[#262935] ${accentStyles.inputFocus} rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none`}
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
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      className={`w-full bg-[#08090C] border border-[#262935] ${accentStyles.inputFocus} rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none`}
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
                        className={`text-[10px] ${accentStyles.text} cursor-pointer`}
                      >
                        पासवर्ड भूल गए?
                      </button>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <Lock className="w-3.5 h-3.5 absolute left-3 text-slate-500" />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className={`w-full bg-[#08090C] border border-[#262935] ${accentStyles.inputFocus} rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none`}
                      required
                    />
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
            </>
          )}
        </div>
      </div>
    </div>
  );
};
