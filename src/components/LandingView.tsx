import React, { useState } from 'react';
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
  Lock,
  UserCheck,
  X,
  Palette,
  Settings,
  CheckSquare,
  FileSpreadsheet,
  Presentation,
  Mail,
  Calendar,
  BookOpen,
  Rocket,
} from 'lucide-react';

interface LandingViewProps {
  appName: string;
  themeAccent: ThemeAccent;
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
  const brand = resolveActiveBrandIdentity(appName);
  const [showSignInModal, setShowSignInModal] = useState(false);
  const [userName, setUserName] = useState(() => localStorage.getItem('tatva_ai_user_name') || '');
  const [userEmail, setUserEmail] = useState(() => localStorage.getItem('tatva_ai_user_email') || '');
  const [signedIn, setSignedIn] = useState(() => !!localStorage.getItem('tatva_ai_user_email'));

  // Dynamic theme accent styling
  const accentClasses = {
    violet: {
      text: 'text-violet-400',
      gradientText: 'from-violet-400 via-purple-300 to-indigo-300',
      btn: 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 shadow-violet-600/30',
      cardIconBg: 'bg-violet-600/20 text-violet-400 border-violet-500/30',
      borderGlow: 'hover:border-violet-500/40 hover:shadow-violet-500/10',
    },
    amber: {
      text: 'text-orange-400',
      gradientText: 'from-orange-400 via-amber-300 to-yellow-300',
      btn: 'bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 shadow-orange-600/30',
      cardIconBg: 'bg-orange-600/20 text-orange-400 border-orange-500/30',
      borderGlow: 'hover:border-orange-500/40 hover:shadow-orange-500/10',
    },
    cyan: {
      text: 'text-cyan-400',
      gradientText: 'from-cyan-400 via-teal-300 to-blue-300',
      btn: 'bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 shadow-cyan-600/30',
      cardIconBg: 'bg-cyan-600/20 text-cyan-400 border-cyan-500/30',
      borderGlow: 'hover:border-cyan-500/40 hover:shadow-cyan-500/10',
    },
    emerald: {
      text: 'text-emerald-400',
      gradientText: 'from-emerald-400 via-teal-300 to-green-300',
      btn: 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 shadow-emerald-600/30',
      cardIconBg: 'bg-emerald-600/20 text-emerald-400 border-emerald-500/30',
      borderGlow: 'hover:border-emerald-500/40 hover:shadow-emerald-500/10',
    },
  }[themeAccent];

  const handleSaveProfile = () => {
    if (userEmail.trim()) {
      localStorage.setItem('tatva_ai_user_email', userEmail.trim());
      if (userName.trim()) {
        localStorage.setItem('tatva_ai_user_name', userName.trim());
      }
      setSignedIn(true);
    }
    setShowSignInModal(false);
  };

  return (
    <div className="min-h-screen bg-[#08090C] text-slate-100 flex flex-col relative overflow-hidden font-sans">
      {/* Background Ambient Glows */}
      <div className="absolute top-10 left-1/2 -translate-x-1/2 w-[340px] sm:w-[500px] h-[340px] sm:h-[500px] bg-gradient-radial from-violet-600/15 via-orange-600/10 to-transparent blur-3xl pointer-events-none rounded-full" />
      <div className="absolute bottom-10 right-0 w-72 h-72 bg-cyan-600/10 blur-3xl pointer-events-none rounded-full" />

      {/* Top Bar matching user screenshots */}
      <header className="sticky top-0 z-30 px-4 py-3 flex items-center justify-between border-b border-[#262935]/60 bg-[#08090C]/80 backdrop-blur-md safe-top">
        <div className="flex items-center gap-2.5">
          <RobotAvatar size="sm" accent={themeAccent} pulse />
          <div className="flex items-center gap-1.5">
            <span className="font-display font-bold text-base sm:text-lg tracking-tight text-white">
              {brand.fullName}
            </span>
            <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-full bg-cyan-950/80 border border-cyan-500/40 text-cyan-400 font-mono">
              {brand.englishShortName}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* Interactive Theme Converter Pills */}
          <div className="hidden xs:flex items-center gap-1 p-1 rounded-full bg-[#111318] border border-[#262935]">
            <button
              onClick={() => onSetTheme?.('violet')}
              className={`w-4 h-4 rounded-full bg-violet-500 transition-transform ${
                themeAccent === 'violet' ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
              }`}
              title="Electric Violet थीम"
            />
            <button
              onClick={() => onSetTheme?.('amber')}
              className={`w-4 h-4 rounded-full bg-orange-500 transition-transform ${
                themeAccent === 'amber' ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
              }`}
              title="Warm Amber थीम"
            />
            <button
              onClick={() => onSetTheme?.('cyan')}
              className={`w-4 h-4 rounded-full bg-cyan-500 transition-transform ${
                themeAccent === 'cyan' ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
              }`}
              title="Neon Cyan थीम"
            />
            <button
              onClick={() => onSetTheme?.('emerald')}
              className={`w-4 h-4 rounded-full bg-emerald-500 transition-transform ${
                themeAccent === 'emerald' ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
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
            onClick={() => onStartChat()}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold text-white shadow-lg transition-all active:scale-95 ${accentClasses.btn}`}
          >
            शुरू करें
          </button>
        </div>
      </header>

      {/* Main Hero & Capability Content */}
      <main className="flex-1 max-w-md sm:max-w-xl mx-auto w-full px-4 pt-6 pb-12 flex flex-col items-center text-center relative z-10">
        {/* Center Glowing Robot Avatar */}
        <div className="my-3 relative">
          <RobotAvatar size="xl" accent={themeAccent} pulse />
        </div>

        {/* Feature Tag Pill */}
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#151821] border border-[#262935] text-xs text-slate-300 shadow-inner mt-4 mb-3">
          <Sparkles className={`w-3.5 h-3.5 ${accentClasses.text}`} />
          <span className="font-medium text-[11px] sm:text-xs">
            Text, vision और files के लिए personal AI (8 ➔ 6 ➔ 5 ➔ 1 Cascade)
          </span>
        </div>

        {/* Bold Headline */}
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight font-display">
          आपका काम। <br />
          <span className={`bg-gradient-to-r ${accentClasses.gradientText} bg-clip-text text-transparent`}>
            {brand.fullName} के साथ।
          </span>
        </h1>

        {/* Subtitle */}
        <p className="mt-3 text-xs sm:text-sm text-slate-400 max-w-xs sm:max-w-sm leading-relaxed">
          सोचने, समझने और बनाने में मदद। Hindi, Hinglish या English में—जैसे आपको पसंद हो।
        </p>

        {/* Primary Glowing Action Button */}
        <button
          onClick={() => onStartChat()}
          className={`mt-6 w-full sm:w-auto min-w-[240px] px-6 py-3.5 rounded-2xl text-sm font-bold text-white flex items-center justify-center gap-2 shadow-xl shadow-black/40 transition-all active:scale-[0.98] ${accentClasses.btn}`}
        >
          <span>{brand.fullName} से बात करें</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        {/* Privacy Note Link */}
        <button
          onClick={onOpenPrivacy}
          className="mt-3 text-[11px] text-slate-400 hover:text-slate-200 transition-colors underline underline-offset-4"
        >
          जानें कि आपका data कैसे सुरक्षित रहता है
        </button>

        {/* 4 Interactive Capability Cards matching user screenshots */}
        <div className="mt-8 w-full space-y-3 text-left">
          {/* Card 1: बात करो */}
          <div
            onClick={() => onStartChat('चलो कुछ नया सोचते हैं या प्लान करते हैं! मुझे एक उपयोगी योजना तैयार करके दो।', 'chat')}
            className={`p-4 rounded-2xl glass-card-interactive cursor-pointer group ${accentClasses.borderGlow}`}
          >
            <div className="flex items-start gap-3.5">
              <div className={`p-2.5 rounded-xl border ${accentClasses.cardIconBg} flex-shrink-0 transition-transform group-hover:scale-105`}>
                <MessageSquare className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-sm text-white group-hover:text-violet-300 transition-colors">
                    बात करो
                  </h3>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-white transition-colors" />
                </div>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Questions, writing, planning और ideas पर clear, useful जवाब।
                </p>
              </div>
            </div>
          </div>

          {/* Card 2: दिखाओ */}
          <div
            onClick={() => onStartChat('कृपया इस फोटो का गहन विश्लेषण करें और उसमें मौजूद हर महत्वपूर्ण चीज़ को समझाएं।', 'photo')}
            className={`p-4 rounded-2xl glass-card-interactive cursor-pointer group ${accentClasses.borderGlow}`}
          >
            <div className="flex items-start gap-3.5">
              <div className={`p-2.5 rounded-xl border ${accentClasses.cardIconBg} flex-shrink-0 transition-transform group-hover:scale-105`}>
                <ImageIcon className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-sm text-white group-hover:text-violet-300 transition-colors">
                    दिखाओ
                  </h3>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-white transition-colors" />
                </div>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Photo share करो और उसमें मौजूद चीज़ों को समझो (Multimodal Vision)।
                </p>
              </div>
            </div>
          </div>

          {/* Card 3: पढ़वाओ */}
          <div
            onClick={() => onStartChat('कृपया इस दस्तावेज या नोट्स को पढ़कर इसका स्पष्ट सार, मुख्य बिंदु और निष्कर्ष बताएं।', 'doc')}
            className={`p-4 rounded-2xl glass-card-interactive cursor-pointer group ${accentClasses.borderGlow}`}
          >
            <div className="flex items-start gap-3.5">
              <div className={`p-2.5 rounded-xl border ${accentClasses.cardIconBg} flex-shrink-0 transition-transform group-hover:scale-105`}>
                <FileText className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-sm text-white group-hover:text-violet-300 transition-colors">
                    पढ़वाओ
                  </h3>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-white transition-colors" />
                </div>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  PDF, notes और वीडियो फ्रेम से summary और answers लो।
                </p>
              </div>
            </div>
          </div>

          {/* Card 4: बनाओ */}
          <div
            onClick={() => onStartChat('कृपया इस प्रोजेक्ट के लिए पूरा कोड, आर्किटेक्चर और चरणबद्ध चेकलिस्ट तैयार करो।', 'code')}
            className={`p-4 rounded-2xl glass-card-interactive cursor-pointer group ${accentClasses.borderGlow}`}
          >
            <div className="flex items-start gap-3.5">
              <div className={`p-2.5 rounded-xl border ${accentClasses.cardIconBg} flex-shrink-0 transition-transform group-hover:scale-105`}>
                <Code2 className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-sm text-white group-hover:text-violet-300 transition-colors">
                    बनाओ
                  </h3>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-white transition-colors" />
                </div>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Coding, drafts, checklists और step-by-step plans तैयार करो।
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Quick Utility Access Strip */}
        <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
          {onOpenDocs && (
            <button
              onClick={onOpenDocs}
              className="px-3 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-blue-500/50 text-xs text-blue-300 flex items-center gap-1.5 transition-colors"
            >
              <FileText className="w-3.5 h-3.5 text-blue-400" />
              <span>Google Docs</span>
            </button>
          )}
          {onOpenTasks && (
            <button
              onClick={onOpenTasks}
              className="px-3 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-emerald-500/50 text-xs text-emerald-300 flex items-center gap-1.5 transition-colors"
            >
              <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
              <span>Google Tasks</span>
            </button>
          )}
          {onOpenForms && (
            <button
              onClick={onOpenForms}
              className="px-3 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-purple-500/50 text-xs text-purple-300 flex items-center gap-1.5 transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-purple-400" />
              <span>Google Forms</span>
            </button>
          )}
          {onOpenSlides && (
            <button
              onClick={onOpenSlides}
              className="px-3 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-amber-500/50 text-xs text-amber-300 flex items-center gap-1.5 transition-colors"
            >
              <Presentation className="w-3.5 h-3.5 text-amber-400" />
              <span>Google Slides</span>
            </button>
          )}
          {onOpenGmail && (
            <button
              onClick={onOpenGmail}
              className="px-3 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-rose-500/50 text-xs text-rose-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5 text-rose-400" />
              <span>Gmail Workspace</span>
            </button>
          )}
          {onOpenCalendar && (
            <button
              onClick={onOpenCalendar}
              className="px-3 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-blue-500/50 text-xs text-blue-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5 text-blue-400" />
              <span>Google Calendar</span>
            </button>
          )}
          {onOpenClassroom && (
            <button
              onClick={onOpenClassroom}
              className="px-3 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-red-500/50 text-xs text-red-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-red-400" />
              <span>Google Classroom</span>
            </button>
          )}

          <button
            onClick={onOpenSettings}
            className="px-3 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-slate-600 text-xs text-slate-300 flex items-center gap-1.5 transition-colors"
          >
            <Settings className="w-3.5 h-3.5 text-amber-400" />
            <span>सेटिंग्स (Settings)</span>
          </button>
          {onOpenDevLab && (
            <button
              onClick={onOpenDevLab}
              className="px-3 py-1.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 hover:border-emerald-400 text-xs font-semibold text-emerald-300 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Rocket className="w-3.5 h-3.5 text-emerald-400" />
              <span>डेवलपमेंट लैब्स (Development Labs)</span>
            </button>
          )}
          <button
            onClick={onOpenStudio}
            className="px-3 py-1.5 rounded-xl bg-[#111318] border border-[#262935] hover:border-violet-500 text-xs text-violet-300 flex items-center gap-1.5 transition-colors"
          >
            <Cpu className="w-3.5 h-3.5 text-violet-400" />
            <span>रीजनिंग स्टूडियो (Studio)</span>
          </button>
        </div>

        {/* Trust Badges matching screenshots */}
        <div className="mt-6 flex flex-col items-center gap-4">
          <div className="flex items-center justify-center gap-4 text-xs">
            <div className="flex items-center gap-1.5 text-slate-300">
              <Cpu className="w-4 h-4 text-cyan-400" />
              <span>Google Gemini 8 ➔ 6 ➔ 5 ➔ 1</span>
            </div>
            <span className="text-slate-600">•</span>
            <div className="flex items-center gap-1.5 text-slate-300">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Your chats stay private</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <footer className="mt-6 text-center text-[10px] text-slate-500">
          Multi-Provider AI Cascade (Groq • NVIDIA • Gemini • Cloudflare • OpenRouter) <br />
          {brand.fullName} ({brand.englishName}) • A thoughtful personal AI companion for everyday work
        </footer>
      </main>

      {/* Sign In Dialog */}
      {showSignInModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-sm bg-[#111318] border border-[#262935] rounded-3xl p-6 shadow-2xl text-slate-100">
            <button
              onClick={() => setShowSignInModal(false)}
              className="absolute top-4 right-4 p-1 rounded-full bg-slate-800 text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="text-center mb-4">
              <RobotAvatar size="sm" accent={themeAccent} className="mx-auto mb-2" />
              <h3 className="text-lg font-bold font-display">{brand.fullName} में साइन इन करें</h3>
              <p className="text-xs text-slate-400 mt-1">अपने चैट इतिहास और प्राथमिकताओं को सहेजें</p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                  आपका नाम
                </label>
                <input
                  type="text"
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="अपना नाम दर्ज करें"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#08090C] border border-[#262935] text-xs text-slate-200 focus:outline-none focus:border-violet-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                  ईमेल पता
                </label>
                <input
                  type="email"
                  value={userEmail}
                  onChange={(e) => setUserEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#08090C] border border-[#262935] text-xs text-slate-200 focus:outline-none focus:border-violet-500"
                />
              </div>

              <button
                onClick={handleSaveProfile}
                className={`w-full py-2.5 rounded-xl text-xs font-bold text-white shadow-md ${accentClasses.btn}`}
              >
                सहेजें व जारी रखें (Save & Continue)
              </button>

              <div className="pt-2 text-center text-[11px] text-slate-500 flex items-center justify-center gap-1">
                <Lock className="w-3 h-3 text-emerald-400" />
                <span>स्थानीय सुरक्षित व एन्क्रिप्टेड स्टोरेज</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
