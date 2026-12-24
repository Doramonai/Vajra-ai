import React from 'react';
import { RobotAvatar } from './RobotAvatar';
import { PWAInstallButton } from './PWAInstallButton';
import { UserProfileMenu } from './UserProfileMenu';
import { ThemeAccent } from '../types';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import {
  MessageSquare,
  Image as ImageIcon,
  FileText,
  Code2,
  ArrowRight,
  ShieldCheck,
  Sparkles,
  Cpu,
  Settings,
  CheckSquare,
  FileSpreadsheet,
  Presentation,
  Mail,
  Calendar,
  BookOpen,
  Rocket,
  Sun,
  Moon,
} from 'lucide-react';

interface LandingViewProps {
  appName: string;
  themeAccent: ThemeAccent;
  colorMode?: 'dark' | 'light';
  onToggleColorMode?: () => void;
  onStartChat: (initialPrompt?: string, actionType?: 'chat' | 'photo' | 'doc' | 'code') => void;
  onOpenPrivacy: () => void;
  onOpenSettings: () => void;
  onOpenStudio: () => void;
  onOpenDocs?: () => void;
  onOpenTasks?: () => void;
  onOpenForms?: () => void;
  onOpenSlides?: () => void;
  onOpenGmail?: () => void;
  onOpenCalendar?: () => void;
  onOpenClassroom?: () => void;
  onOpenDevLab?: () => void;
  onCycleTheme?: () => void;
  onSetTheme?: (theme: ThemeAccent) => void;
  onOpenAuthModal?: () => void;
}


export const LandingView: React.FC<LandingViewProps> = ({
  appName,
  themeAccent,
  colorMode = 'dark',
  onToggleColorMode,
  onStartChat,
  onOpenPrivacy,
  onOpenSettings,
  onOpenStudio,
  onOpenDocs,
  onOpenTasks,
  onOpenForms,
  onOpenSlides,
  onOpenGmail,
  onOpenCalendar,
  onOpenClassroom,
  onOpenDevLab,
  onCycleTheme,

  onSetTheme,
  onOpenAuthModal,
}) => {
  void onCycleTheme;
  const brand = resolveActiveBrandIdentity(appName);

  const accentClasses = {
    text: 'text-indigo-600 dark:text-teal-400',
    gradientText: 'from-indigo-600 via-indigo-500 to-teal-500 dark:from-indigo-400 dark:via-teal-300 dark:to-teal-200',
    btn: 'bg-gradient-to-r from-indigo-600 to-teal-600 hover:from-indigo-500 hover:to-teal-500 shadow-indigo-600/20',
    cardIconBg: 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-teal-300 border-indigo-200 dark:border-indigo-500/30',
    borderGlow: 'hover:border-teal-500/60',
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col relative overflow-hidden font-sans">
      {/* Subtle Top Bar */}
      <header className="sticky top-0 z-30 px-4 py-3 flex items-center justify-between border-b border-slate-200 dark:border-[#262935] bg-white/90 dark:bg-[#08090C]/90 safe-top">
        <div className="flex items-center gap-2.5">
          <RobotAvatar size="sm" accent={themeAccent} pulse={false} />
          <div className="flex items-center gap-1.5">
            <span className="font-display font-bold text-base sm:text-lg tracking-tight text-slate-900 dark:text-white">
              {brand.fullName}
            </span>
            <span className="text-xs font-semibold uppercase px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-500/40 text-indigo-700 dark:text-teal-300 font-mono">
              {brand.englishShortName}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5">
          {onToggleColorMode && (
            <button
              type="button"
              onClick={onToggleColorMode}
              aria-label={colorMode === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-[12px] bg-slate-100 dark:bg-[#111318] border border-slate-200 dark:border-[#262935] text-slate-700 dark:text-slate-200 hover:border-teal-500 transition-colors cursor-pointer"
              title={colorMode === 'light' ? 'Dark Mode' : 'Light Mode'}
            >
              {colorMode === 'light' ? (
                <Moon className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Sun className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          )}

          {/* Interactive Theme Accent Swatches */}
          <div className="hidden xs:flex items-center gap-1 p-1 rounded-full bg-slate-100 dark:bg-[#111318] border border-slate-200 dark:border-[#262935]">
            <button
              type="button"
              onClick={() => onSetTheme?.('violet')}
              aria-label="Indigo Teal accent theme"
              className={`w-4 h-4 rounded-full bg-indigo-600 transition-transform cursor-pointer ${
                themeAccent === 'violet' ? 'ring-2 ring-slate-900 dark:ring-white scale-110' : 'opacity-70 hover:opacity-100'
              }`}
              title="Indigo Teal थीम"
            />
            <button
              type="button"
              onClick={() => onSetTheme?.('amber')}
              aria-label="Warm Amber accent theme"
              className={`w-4 h-4 rounded-full bg-orange-500 transition-transform cursor-pointer ${
                themeAccent === 'amber' ? 'ring-2 ring-slate-900 dark:ring-white scale-110' : 'opacity-70 hover:opacity-100'
              }`}
              title="Warm Amber थीम"
            />
            <button
              type="button"
              onClick={() => onSetTheme?.('cyan')}
              aria-label="Teal Cyan accent theme"
              className={`w-4 h-4 rounded-full bg-teal-500 transition-transform cursor-pointer ${
                themeAccent === 'cyan' ? 'ring-2 ring-slate-900 dark:ring-white scale-110' : 'opacity-70 hover:opacity-100'
              }`}
              title="Teal Cyan थीम"
            />
            <button
              type="button"
              onClick={() => onSetTheme?.('emerald')}
              aria-label="Emerald Matrix accent theme"
              className={`w-4 h-4 rounded-full bg-emerald-500 transition-transform cursor-pointer ${
                themeAccent === 'emerald' ? 'ring-2 ring-slate-900 dark:ring-white scale-110' : 'opacity-70 hover:opacity-100'
              }`}
              title="Emerald Matrix थीम"
            />
          </div>

          <PWAInstallButton />

          <UserProfileMenu
            onOpenAuthModal={onOpenAuthModal || (() => {})}
            themeAccent={themeAccent}
          />

          <button
            type="button"
            onClick={() => onStartChat()}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-bold text-white shadow-sm transition-all active:scale-95 cursor-pointer ${accentClasses.btn}`}
          >
            शुरू करें
          </button>
        </div>
      </header>

      {/* Main Hero & Capability Content */}
      <main className="flex-1 max-w-md sm:max-w-xl mx-auto w-full px-4 pt-6 pb-12 flex flex-col items-center text-center relative z-10">
        {/* Center Robot Avatar */}
        <div className="my-3 relative">
          <RobotAvatar size="xl" accent={themeAccent} pulse={false} />
        </div>

        {/* Feature Tag Pill */}
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white dark:bg-[#151821] border border-slate-200 dark:border-[#262935] text-xs text-slate-700 dark:text-slate-300 mt-4 mb-3">
          <Sparkles className={`w-3.5 h-3.5 ${accentClasses.text}`} aria-hidden="true" />
          <span className="font-medium text-xs">
            6-Tier Smart AI Engine • हिंदी-फर्स्ट • Auto Failover
          </span>
        </div>

        {/* Bold Headline */}
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight font-display">
          आपका काम। <br />
          <span className={`bg-gradient-to-r ${accentClasses.gradientText} bg-clip-text text-transparent`}>
            {brand.fullName} के साथ।
          </span>
        </h1>

        {/* Subtitle */}
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 max-w-xs sm:max-w-sm hindi-prose">
          सोचने, समझने और बनाने में मदद। Hindi, Hinglish या English में—जैसे आपको पसंद हो।
        </p>

        {/* Primary Action Button */}
        <button
          type="button"
          onClick={() => onStartChat()}
          className={`mt-6 w-full sm:w-auto min-w-[240px] min-h-[48px] px-6 py-3 rounded-[16px] text-sm font-bold text-white flex items-center justify-center gap-2 shadow-lg transition-all active:scale-[0.98] cursor-pointer ${accentClasses.btn}`}
        >
          <span>{brand.fullName} से बात करें</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>

        {/* Privacy Note Link */}
        <button
          type="button"
          onClick={onOpenPrivacy}
          className="mt-3 min-h-[36px] text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors underline underline-offset-4 cursor-pointer"
        >
          जानें कि आपका data कैसे सुरक्षित रहता है
        </button>

        {/* 4 Interactive Capability Cards */}
        <div className="mt-8 w-full space-y-3 text-left">
          <button
            type="button"
            onClick={() => onStartChat('चलो कुछ नया सोचते हैं या प्लान करते हैं! मुझे एक उपयोगी योजना तैयार करके दो।', 'chat')}
            className={`w-full text-left p-4 rounded-[16px] glass-card-interactive cursor-pointer group ${accentClasses.borderGlow}`}
          >
            <div className="flex items-start gap-3.5">
              <div className={`p-2.5 rounded-[12px] border ${accentClasses.cardIconBg} flex-shrink-0`}>
                <MessageSquare className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-teal-300 transition-colors">
                    बात करो
                  </h3>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-900 dark:group-hover:text-white transition-colors" aria-hidden="true" />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 hindi-prose">
                  Questions, writing, planning और ideas पर clear, useful जवाब।
                </p>
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onStartChat('कृपया इस फोटो का गहन विश्लेषण करें और उसमें मौजूद हर महत्वपूर्ण चीज़ को समझाएं।', 'photo')}
            className={`w-full text-left p-4 rounded-[16px] glass-card-interactive cursor-pointer group ${accentClasses.borderGlow}`}
          >
            <div className="flex items-start gap-3.5">
              <div className={`p-2.5 rounded-[12px] border ${accentClasses.cardIconBg} flex-shrink-0`}>
                <ImageIcon className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-teal-300 transition-colors">
                    दिखाओ
                  </h3>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-900 dark:group-hover:text-white transition-colors" aria-hidden="true" />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 hindi-prose">
                  Photo share करो और उसमें मौजूद चीज़ों को समझो (Multimodal Vision)।
                </p>
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onStartChat('कृपया इस दस्तावेज या नोट्स को पढ़कर इसका स्पष्ट सार, मुख्य बिंदु और निष्कर्ष बताएं।', 'doc')}
            className={`w-full text-left p-4 rounded-[16px] glass-card-interactive cursor-pointer group ${accentClasses.borderGlow}`}
          >
            <div className="flex items-start gap-3.5">
              <div className={`p-2.5 rounded-[12px] border ${accentClasses.cardIconBg} flex-shrink-0`}>
                <FileText className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-teal-300 transition-colors">
                    पढ़वाओ
                  </h3>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-900 dark:group-hover:text-white transition-colors" aria-hidden="true" />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 hindi-prose">
                  PDF, notes और वीडियो फ्रेम से summary और answers लो।
                </p>
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onStartChat('कृपया इस प्रोजेक्ट के लिए पूरा कोड, आर्किटेक्चर और चरणबद्ध चेकलिस्ट तैयार करो।', 'code')}
            className={`w-full text-left p-4 rounded-[16px] glass-card-interactive cursor-pointer group ${accentClasses.borderGlow}`}
          >
            <div className="flex items-start gap-3.5">
              <div className={`p-2.5 rounded-[12px] border ${accentClasses.cardIconBg} flex-shrink-0`}>
                <Code2 className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-teal-300 transition-colors">
                    बनाओ
                  </h3>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-900 dark:group-hover:text-white transition-colors" aria-hidden="true" />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 hindi-prose">
                  Coding, drafts, checklists और step-by-step plans तैयार करो।
                </p>
              </div>
            </div>
          </button>
        </div>

        {/* Quick Utility Access Strip */}
        <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
          {onOpenDocs && (
            <button
              type="button"
              onClick={onOpenDocs}
              className="px-3 py-2 min-h-[40px] rounded-[12px] bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#262935] hover:border-indigo-500/60 text-xs font-medium text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>Google Docs</span>
            </button>
          )}
          {onOpenTasks && (
            <button
              type="button"
              onClick={onOpenTasks}
              className="px-3 py-2 min-h-[40px] rounded-[12px] bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#262935] hover:border-teal-500/60 text-xs font-medium text-teal-700 dark:text-teal-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <CheckSquare className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>Google Tasks</span>
            </button>
          )}
          {onOpenForms && (
            <button
              type="button"
              onClick={onOpenForms}
              className="px-3 py-2 min-h-[40px] rounded-[12px] bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#262935] hover:border-indigo-500/60 text-xs font-medium text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>Google Forms</span>
            </button>
          )}
          {onOpenSlides && (
            <button
              type="button"
              onClick={onOpenSlides}
              className="px-3 py-2 min-h-[40px] rounded-[12px] bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#262935] hover:border-amber-500/60 text-xs font-medium text-amber-700 dark:text-amber-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Presentation className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>Google Slides</span>
            </button>
          )}
          {onOpenGmail && (
            <button
              type="button"
              onClick={onOpenGmail}
              className="px-3 py-2 min-h-[40px] rounded-[12px] bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#262935] hover:border-rose-500/60 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              <span>Gmail Workspace</span>
            </button>
          )}
          {onOpenCalendar && (
            <button
              type="button"
              onClick={onOpenCalendar}
              className="px-3 py-2 min-h-[40px] rounded-[12px] bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#262935] hover:border-indigo-500/60 text-xs font-medium text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>Google Calendar</span>
            </button>
          )}
          {onOpenClassroom && (
            <button
              type="button"
              onClick={onOpenClassroom}
              className="px-3 py-2 min-h-[40px] rounded-[12px] bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#262935] hover:border-teal-500/60 text-xs font-medium text-teal-700 dark:text-teal-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>Google Classroom</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSettings}
            className="px-3 py-2 min-h-[40px] rounded-[12px] bg-white dark:bg-[#111318] border border-slate-200 dark:border-[#262935] hover:border-slate-400 dark:hover:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-slate-600 dark:text-amber-400" aria-hidden="true" />
            <span>सेटिंग्स (Settings)</span>
          </button>
          {onOpenDevLab && (
            <button
              type="button"
              onClick={onOpenDevLab}
              className="px-3 py-2 min-h-[40px] rounded-[12px] bg-teal-50 dark:bg-teal-950/60 border border-teal-400/60 hover:border-teal-500 text-xs font-semibold text-teal-800 dark:text-teal-200 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Rocket className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>डेवलपमेंट लैब्स (Development Labs)</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenStudio}
            className="px-3 py-2 min-h-[40px] rounded-[12px] bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-300 dark:border-indigo-500/40 hover:border-indigo-500 text-xs font-semibold text-indigo-800 dark:text-indigo-200 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Cpu className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <span>रीजनिंग स्टूडियो (Studio)</span>
          </button>
        </div>

        {/* Clean Unboxed Footer Metadata */}
        <div className="mt-6 flex flex-col items-center gap-3">
          <div className="flex items-center justify-center gap-3 sm:gap-4 text-xs flex-wrap text-slate-700 dark:text-slate-300">
            <div className="flex items-center gap-1.5">
              <Cpu className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>6-Engine AI Cascade · Sarvam AI · Gemini</span>
            </div>
            <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">·</span>
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>Privacy-First · OWASP Hardened · Made for India</span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenPrivacy}
              className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors underline underline-offset-2 cursor-pointer"
            >
              गोपनीयता नीति (Privacy Policy)
            </button>
            <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors underline underline-offset-2 cursor-pointer"
            >
              सेटिंग्स (Settings)
            </button>
          </div>
        </div>

        {/* Footer */}
        <footer className="mt-6 text-center text-caption">
          6-Engine AI Cascade · Groq · NVIDIA · Gemini · Cloudflare · OpenRouter · Sarvam AI <br />
          {brand.fullName} ({brand.englishName}) · A thoughtful personal AI companion for everyday work
        </footer>
      </main>
    </div>
  );
};
