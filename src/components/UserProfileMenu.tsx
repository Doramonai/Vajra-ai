import React, { useState, useRef, useEffect } from 'react';
import {
  User as UserIcon,
  LogOut,
  ShieldCheck,
  ChevronDown,
  Sparkles,
  KeyRound,
  Check,
} from 'lucide-react';
import { useAppAuth } from '../context/AuthContext';
import { ThemeAccent } from '../types';
import { useI18n } from '../i18n';

interface UserProfileMenuProps {
  onOpenAuthModal: () => void;
  themeAccent: ThemeAccent;
}

export const UserProfileMenu: React.FC<UserProfileMenuProps> = ({
  onOpenAuthModal,
  themeAccent,
}) => {
  const { user, signOut } = useAppAuth();
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const accentStyles = {
    violet: {
      badge: 'bg-violet-950/80 border-violet-500/40 text-violet-300',
      btn: 'bg-violet-600 hover:bg-violet-500 text-white',
    },
    amber: {
      badge: 'bg-orange-950/80 border-orange-500/40 text-orange-300',
      btn: 'bg-orange-600 hover:bg-orange-500 text-white',
    },
    cyan: {
      badge: 'bg-cyan-950/80 border-cyan-500/40 text-cyan-300',
      btn: 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold',
    },
    emerald: {
      badge: 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300',
      btn: 'bg-emerald-600 hover:bg-emerald-500 text-white',
    },
  }[themeAccent];

  if (!user) {
    return (
      <button
        type="button"
        onClick={onOpenAuthModal}
        aria-label="Sign In"
        className={`min-h-[40px] sm:min-h-[42px] px-2.5 sm:px-3 py-1.5 rounded-xl ${accentStyles.btn} text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-md transition-all active:scale-95 cursor-pointer`}
      >
        <UserIcon className="w-3.5 h-3.5 shrink-0" />
        <span className="xs:hidden">{t('profile.loginShort')}</span>
        <span className="hidden xs:inline sm:hidden">{t('profile.signIn')}</span>
        <span className="hidden sm:inline">{t('profile.signIn')}</span>
      </button>
    );
  }

  const effectiveDisplayName =
    user.provider === 'guest' || user.displayName === 'अतिथि (Guest)'
      ? t('auth.guestLabel')
      : user.displayName || user.email || t('profile.verifiedUser');

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={`Account menu: ${effectiveDisplayName}`}
        className="min-h-[40px] sm:min-h-[42px] flex items-center gap-1.5 sm:gap-2 px-2 py-1 rounded-xl bg-slate-100 dark:bg-[#151821] border border-slate-300 dark:border-[#262935] hover:border-slate-400 dark:hover:border-slate-500 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer shrink-0"
      >
        {user.photoUrl ? (
          <img
            src={user.photoUrl}
            alt={effectiveDisplayName}
            className="w-6 h-6 rounded-lg object-cover border border-slate-300 dark:border-[#262935] shrink-0"
          />
        ) : (
          <div className="w-6 h-6 rounded-lg bg-blue-100 dark:bg-blue-950 border border-blue-400/60 dark:border-blue-500/40 text-blue-800 dark:text-blue-300 flex items-center justify-center text-xs font-bold shrink-0">
            {(effectiveDisplayName || 'U')[0].toUpperCase()}
          </div>
        )}
        <span className="text-xs font-medium max-w-[110px] truncate hidden sm:inline">
          {effectiveDisplayName}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
      </button>

      {isOpen && (
        <div
          role="menu"
          className="fixed right-2 top-[calc(env(safe-area-inset-top)+3.75rem)] sm:absolute sm:top-auto sm:right-0 sm:mt-2 w-64 max-w-[calc(100vw-1rem)] bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#262935] rounded-2xl shadow-2xl p-3 z-50 space-y-2.5 animate-fadeIn"
        >
          {/* User Details */}
          <div className="p-2 rounded-xl bg-slate-50 dark:bg-[#08090C] border border-slate-200 dark:border-[#202330] space-y-1">
            <div className="font-bold text-xs text-slate-900 dark:text-white truncate">
              {effectiveDisplayName}
            </div>
            <div className="text-[10px] text-slate-600 dark:text-slate-400 truncate font-mono">
              {user.email || (user.provider === 'guest' ? t('profile.guestSession') : t('profile.unknownEmail'))}
            </div>
            <div className="flex items-center gap-1.5 pt-1">
              {user.provider === 'guest' ? (
                <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-400/60 dark:border-amber-500/30 flex items-center gap-1 font-mono font-semibold">
                  <Sparkles className="w-2.5 h-2.5" />
                  <span>GUEST MODE</span>
                </span>
              ) : (
                <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-400/60 dark:border-emerald-500/30 flex items-center gap-1 font-mono font-semibold">
                  <ShieldCheck className="w-2.5 h-2.5" />
                  <span>FIREBASE {user.provider.toUpperCase()}</span>
                </span>
              )}
            </div>
          </div>

          {/* Quick Action: Account Info / Switch */}
          <button
            type="button"
            onClick={() => {
              setIsOpen(false);
              onOpenAuthModal();
            }}
            className="w-full min-h-[40px] p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#181b24] text-left text-xs text-slate-700 dark:text-slate-300 flex items-center justify-between transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <KeyRound className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{user.provider === 'guest' ? t('profile.signInWithProvider') : t('profile.switchAccountSecurity')}</span>
            </div>
            <span className="text-[10px] text-slate-700 dark:text-slate-300 font-semibold">{user.provider === 'guest' ? t('profile.loginShort') : t('profile.view')}</span>
          </button>

          {/* Sign Out Button */}
          <button
            type="button"
            onClick={async () => {
              setIsOpen(false);
              await signOut();
            }}
            className="w-full min-h-[40px] p-2 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:text-rose-800 dark:hover:text-rose-200 border border-transparent hover:border-rose-300 dark:hover:border-rose-500/30 text-xs flex items-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>
              {user.provider === 'guest'
                ? t('profile.exitGuest')
                : t('profile.signOut')}
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
