import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ShieldCheck,
  Lock,
  Eye,
  Camera,
  Mic,
  Search,
  Database,
  Trash2,
  Copy,
  Check,
  Settings,
  ChevronDown,
  FileText,
  Server,
  Download,
  Cpu,
  UserCheck,
  KeyRound,
  ArrowRight,
  Mail,
  MessageSquareHeart,
} from 'lucide-react';
import { ThemeAccent } from '../types';
import { auth } from '../lib/firebase';
import { resolveActiveBrandIdentity, getLocalizedBrandNames } from '../lib/brandIdentity';
import {
  SUPPORT_EMAIL,
  SUPPORT_DISPLAY_NAME,
  GRIEVANCE_OFFICER_NAME,
  buildSupportMailtoUrl,
} from '../lib/supportConfig';
import { FeedbackModal } from './FeedbackCard';
import { useI18n } from '../i18n';

export { SUPPORT_EMAIL, SUPPORT_DISPLAY_NAME };
export const CONFIGURED_SUPPORT_EMAIL = SUPPORT_EMAIL;
const CONFIGURED_GRIEVANCE_OFFICER = GRIEVANCE_OFFICER_NAME;

interface PrivacyPolicyViewProps {
  appName: string;
  onBack: () => void;
  themeAccent?: ThemeAccent;
  onOpenSettings?: () => void;
  onClearHistory?: () => void;
  sessionCount?: number;
}

type PolicyFilter = 'all' | 'security' | 'ai_clarity' | 'user_control';

type RawPermissionState = PermissionState | 'prompt_on_tap' | 'checking' | 'default';

interface DeviceSnapshot {
  localStorageKb: number;
  sessionCount: number;
  hasCustomKeys: boolean;
  signedInEmail: string | null;
  micPermission: RawPermissionState;
  cameraPermission: RawPermissionState;
}

const ACCENT_STYLES: Record<
  ThemeAccent,
  {
    text: string;
    border: string;
    softBg: string;
    button: string;
    activeTab: string;
  }
> = {
  violet: {
    text: 'text-violet-400',
    border: 'border-violet-500/35',
    softBg: 'bg-violet-500/10',
    button: 'bg-violet-600 hover:bg-violet-500 text-white',
    activeTab: 'bg-violet-600 text-white',
  },
  amber: {
    text: 'text-orange-400',
    border: 'border-orange-500/35',
    softBg: 'bg-orange-500/10',
    button: 'bg-orange-600 hover:bg-orange-500 text-white',
    activeTab: 'bg-orange-600 text-white',
  },
  cyan: {
    text: 'text-cyan-400',
    border: 'border-cyan-500/35',
    softBg: 'bg-cyan-500/10',
    button: 'bg-cyan-600 hover:bg-cyan-500 text-white',
    activeTab: 'bg-cyan-600 text-white',
  },
  emerald: {
    text: 'text-emerald-400',
    border: 'border-emerald-500/35',
    softBg: 'bg-emerald-500/10',
    button: 'bg-emerald-600 hover:bg-emerald-500 text-white',
    activeTab: 'bg-emerald-600 text-white',
  },
};

function readLocalDeviceSnapshot(): DeviceSnapshot {
  let totalBytes = 0;
  let sessionCount = 0;
  let hasCustomKeys = false;
  let signedInEmail: string | null = null;

  try {
    if (auth.currentUser?.email) {
      signedInEmail = auth.currentUser.email;
    } else {
      const savedUser = localStorage.getItem('tattva_authenticated_user');
      if (savedUser) {
        const parsedUser = JSON.parse(savedUser);
        if (parsedUser?.email) {
          signedInEmail = String(parsedUser.email);
        }
      }
    }
  } catch {
    // fallback to guest mode label
  }

  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      const val = localStorage.getItem(key) || '';
      totalBytes += (key.length + val.length) * 2;
      if (key.includes('sessions') || key.includes('history')) {
        try {
          const parsed = JSON.parse(val);
          if (Array.isArray(parsed)) {
            sessionCount = Math.max(sessionCount, parsed.length);
          }
        } catch {
          // ignore malformed storage item
        }
      }
      if (key.includes('settings')) {
        try {
          const parsed = JSON.parse(val);
          if (
            parsed &&
            typeof parsed === 'object' &&
            (parsed.geminiApiKey ||
              parsed.groqApiKey ||
              parsed.openrouterApiKey ||
              parsed.cloudflareApiToken ||
              parsed.sarvamApiKey)
          ) {
            hasCustomKeys = true;
          }
        } catch {
          // ignore malformed settings item
        }
      }
    }
  } catch {
    // localStorage restricted
  }

  return {
    localStorageKb: Math.max(0.1, Number((totalBytes / 1024).toFixed(1))),
    sessionCount,
    hasCustomKeys,
    signedInEmail,
    micPermission: 'checking',
    cameraPermission: 'checking',
  };
}

export const PrivacyPolicyView: React.FC<PrivacyPolicyViewProps> = ({
  appName,
  onBack,
  themeAccent = 'amber',
  onOpenSettings,
  onClearHistory,
  sessionCount,
}) => {
  const brand = resolveActiveBrandIdentity(appName);
  const { t, uiLanguage } = useI18n();
  const localizedBrand = getLocalizedBrandNames(brand, uiLanguage);
  const accent =
    themeAccent === 'cyan'
      ? ACCENT_STYLES.cyan
      : themeAccent === 'violet'
      ? ACCENT_STYLES.violet
      : themeAccent === 'emerald'
      ? ACCENT_STYLES.emerald
      : ACCENT_STYLES.amber;
  const [activeFilter, setActiveFilter] = useState<PolicyFilter>('all');
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearedDone, setClearedDone] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [openSections, setOpenSections] = useState<{ s1: boolean; s2: boolean; s3: boolean }>({
    s1: true,
    s2: true,
    s3: true,
  });
  const toggleSection = (key: 's1' | 's2' | 's3') =>
    setOpenSections((prev) => ({
      s1: key === 's1' ? !prev.s1 : prev.s1,
      s2: key === 's2' ? !prev.s2 : prev.s2,
      s3: key === 's3' ? !prev.s3 : prev.s3,
    }));
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [snapshot, setSnapshot] = useState<DeviceSnapshot>(() => readLocalDeviceSnapshot());

  useEffect(() => {
    let active = true;
    const inspectPermissions = async () => {
      let micState: RawPermissionState = 'prompt_on_tap';
      let camState: RawPermissionState = 'prompt_on_tap';
      if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
        try {
          const micRes = await navigator.permissions.query({ name: 'microphone' as PermissionName });
          micState = micRes.state;
        } catch {
          micState = 'prompt';
        }
        try {
          const camRes = await navigator.permissions.query({ name: 'camera' as PermissionName });
          camState = camRes.state;
        } catch {
          camState = 'prompt';
        }
      }
      if (active) {
        setSnapshot((prev) => ({
          ...prev,
          micPermission: micState,
          cameraPermission: camState,
        }));
      }
    };
    inspectPermissions();
    return () => {
      active = false;
    };
  }, []);

  const formatPermissionText = (state: RawPermissionState): string => {
    if (state === 'checking') return t('privacy.snapChecking');
    if (state === 'granted') return t('privacy.snapPermGranted');
    if (state === 'denied') return t('privacy.snapPermDenied');
    if (state === 'prompt' || state === 'prompt_on_tap') return t('privacy.snapPermPrompt');
    return t('privacy.snapPermDefault');
  };

  const verbatimRetentionNotice = t('privacy.feedbackRetentionNotice', {
    email: SUPPORT_EMAIL,
  });

  const thirdPartyServiceDisclosures = useMemo(
    () => [
      {
        id: 'nvidia-nim',
        name: t('privacy.svcNvidiaName'),
        purpose: t('privacy.svcNvidiaPurpose'),
        dataSent: t('privacy.svcNvidiaData'),
      },
      {
        id: 'exa-ai',
        name: t('privacy.svcExaName'),
        purpose: t('privacy.svcExaPurpose'),
        dataSent: t('privacy.svcExaData'),
      },
      {
        id: 'bright-data-serp',
        name: t('privacy.svcBrightDataName'),
        purpose: t('privacy.svcBrightDataPurpose'),
        dataSent: t('privacy.svcBrightDataData'),
      },
      {
        id: 'firecrawl-v2',
        name: t('privacy.svcFirecrawlName'),
        purpose: t('privacy.svcFirecrawlPurpose'),
        dataSent: t('privacy.svcFirecrawlData'),
      },
      {
        id: 'tavily',
        name: t('privacy.svcTavilyName'),
        purpose: t('privacy.svcTavilyPurpose'),
        dataSent: t('privacy.svcTavilyData'),
      },
      {
        id: 'prompt-guard-2',
        name: t('privacy.svcPromptGuardName'),
        purpose: t('privacy.svcPromptGuardPurpose'),
        dataSent: t('privacy.svcPromptGuardData'),
      },
      {
        id: 'llama-guard-3',
        name: t('privacy.svcLlamaGuardName'),
        purpose: t('privacy.svcLlamaGuardPurpose'),
        dataSent: t('privacy.svcLlamaGuardData'),
      },
      {
        id: 'youtube-nocookie',
        name: t('privacy.svcYoutubeName'),
        purpose: t('privacy.svcYoutubePurpose'),
        dataSent: t('privacy.svcYoutubeData'),
      },
      {
        id: 'openstreetmap',
        name: t('privacy.svcOsmName'),
        purpose: t('privacy.svcOsmPurpose'),
        dataSent: t('privacy.svcOsmData'),
      },
      {
        id: 'carto',
        name: t('privacy.svcCartoName'),
        purpose: t('privacy.svcCartoPurpose'),
        dataSent: t('privacy.svcCartoData'),
      },
      {
        id: 'gemini-live-duplex',
        name: t('privacy.svcLiveDuplexName'),
        purpose: t('privacy.svcLiveDuplexPurpose'),
        dataSent: t('privacy.svcLiveDuplexData'),
      },
    ],
    [t]
  );

  const charterPlainText = useMemo(
    () =>
      [
        localizedBrand.isDevanagari
          ? `${localizedBrand.fullName} (${brand.englishName}) — ${t('privacy.title')}`
          : `${localizedBrand.fullName} — ${t('privacy.title')}`,
        `${t('privacy.badgeUpdated')} | ${t('privacy.badgeTls')} | ${t('privacy.badgeZeroSale')}`,
        '',
        t('privacy.heroSubtitle', { brand: localizedBrand.fullName }),
        '',
        `1. ${t('privacy.p1Title')}: ${t('privacy.p1Body')}`,
        `2. ${t('privacy.p2Title')}: ${t('privacy.p2Body')}`,
        `3. ${t('privacy.p3Title')}: ${t('privacy.p3Body')}`,
        `4. ${t('privacy.p4Title')}: ${t('privacy.p4Body')}`,
        `5. ${t('privacy.p5Title')}: ${t('privacy.p5Body')}`,
        `6. ${t('privacy.p6Title')}: ${t('privacy.p6Body')}`,
        `7. ${t('privacy.p7Title')}: ${t('privacy.p7Body')}`,
        `8. ${t('privacy.p8Title', { liveName: localizedBrand.liveName })}: ${t('privacy.p8Body')}`,
        `9. ${t('privacy.p9Title')}: ${t('privacy.p9Body')}`,
        `10. ${t('privacy.p10Title')}: ${t('privacy.p10Body')}`,
        `11. ${t('privacy.p11Title')}: ${t('privacy.p11Body')}`,
        `12. ${t('privacy.p12Title')}: ${t('privacy.p12Body', { email: SUPPORT_EMAIL })}`,
        '',
        t('privacy.servicesHeading'),
        ...thirdPartyServiceDisclosures.map(
          (svc, idx) => `${idx + 1}. ${svc.name} — ${svc.purpose}: ${svc.dataSent}`
        ),
        '',
        `${t('privacy.retentionNoticeLabel')}: ${t('privacy.faq6A', { email: SUPPORT_EMAIL })}`,
        verbatimRetentionNotice,
        `${t('privacy.contactHeading')}: ${SUPPORT_EMAIL}`,
      ].join('\n'),
    [
      localizedBrand.fullName,
      localizedBrand.isDevanagari,
      localizedBrand.liveName,
      brand.englishName,
      t,
      thirdPartyServiceDisclosures,
      verbatimRetentionNotice,
    ]
  );

  const handleCopyCharter = async () => {
    try {
      await navigator.clipboard.writeText(charterPlainText);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2200);
    } catch {
      // Clipboard API unavailable in restricted iframe
    }
  };

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2200);
    } catch {
      // Clipboard API unavailable in restricted iframe
    }
  };

  const handleDownloadCharter = () => {
    try {
      const blob = new Blob([charterPlainText], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${brand.englishName.replace(/\s+/g, '_')}_Privacy_Charter.txt`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
    } catch {
      // ignore download error in locked preview
    }
  };

  const handleConfirmClearHistory = () => {
    if (onClearHistory) {
      onClearHistory();
    }
    setConfirmClear(false);
    setClearedDone(true);
    setSnapshot((prev) => ({
      ...readLocalDeviceSnapshot(),
      micPermission: prev.micPermission,
      cameraPermission: prev.cameraPermission,
    }));
    setTimeout(() => setClearedDone(false), 2800);
  };

  const showCategory = (cat: Exclude<PolicyFilter, 'all'>) =>
    activeFilter === 'all' || activeFilter === cat;

  const filterTabs: Array<{ id: PolicyFilter; label: string }> = [
    { id: 'all', label: t('privacy.filterAll') },
    { id: 'security', label: t('privacy.filterSecurity') },
    { id: 'ai_clarity', label: t('privacy.filterAiClarity') },
    { id: 'user_control', label: t('privacy.filterUserControl') },
  ];

  const aiJourneySteps = [
    { step: '01', title: t('privacy.step1Title'), desc: t('privacy.step1Desc') },
    { step: '02', title: t('privacy.step2Title'), desc: t('privacy.step2Desc') },
    { step: '03', title: t('privacy.step3Title'), desc: t('privacy.step3Desc') },
    { step: '04', title: t('privacy.step4Title'), desc: t('privacy.step4Desc') },
  ];

  const dataLifecycleRows = [
    {
      type: t('privacy.row1Type'),
      storage: t('privacy.row1Storage'),
      retention: t('privacy.row1Retention'),
      sharing: t('privacy.row1Sharing'),
    },
    {
      type: t('privacy.row2Type'),
      storage: t('privacy.row2Storage'),
      retention: t('privacy.row2Retention'),
      sharing: t('privacy.row2Sharing'),
    },
    {
      type: t('privacy.row3Type'),
      storage: t('privacy.row3Storage'),
      retention: t('privacy.row3Retention'),
      sharing: t('privacy.row3Sharing'),
    },
    {
      type: t('privacy.row4Type'),
      storage: t('privacy.row4Storage'),
      retention: t('privacy.row4Retention'),
      sharing: t('privacy.row4Sharing'),
    },
    {
      type: t('privacy.row5Type'),
      storage: t('privacy.row5Storage'),
      retention: t('privacy.row5Retention'),
      sharing: t('privacy.row5Sharing'),
    },
    {
      type: t('privacy.row6Type'),
      storage: t('privacy.row6Storage'),
      retention: t('privacy.row6Retention'),
      sharing: t('privacy.row6Sharing'),
    },
  ];

  const faqs = [
    { q: t('privacy.faq1Q'), a: t('privacy.faq1A') },
    { q: t('privacy.faq2Q'), a: t('privacy.faq2A') },
    { q: t('privacy.faq3Q'), a: t('privacy.faq3A') },
    { q: t('privacy.faq4Q'), a: t('privacy.faq4A') },
    { q: t('privacy.faq5Q'), a: t('privacy.faq5A') },
    { q: t('privacy.faq6Q'), a: t('privacy.faq6A', { email: SUPPORT_EMAIL }) },
  ];

  const accountModeText = snapshot.signedInEmail
    ? t('privacy.snapSignedIn', { email: snapshot.signedInEmail })
    : t('privacy.snapGuestMode');

  return (
    <div className="h-[100dvh] bg-[#08090C] text-slate-100 flex flex-col overflow-hidden">
      {/* Top Bar: Clean 3-Zone Editorial Contract */}
      <header className="shrink-0 px-4 sm:px-6 py-3 flex items-center justify-between gap-4 border-b border-[#262935] bg-[#08090C]/95 backdrop-blur-md z-20 safe-top">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBack}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-slate-300 hover:text-white hover:bg-[#151821] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
            aria-label={t('app.back')}
          >
            <ArrowLeft className="w-5 h-5 rtl:rotate-180" />
          </button>
          <span className="font-display font-bold text-sm sm:text-lg leading-tight text-white min-w-0 break-words">
            {localizedBrand.fullName} · {t('privacy.title')}
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-400">
          <a href="#ai-journey" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
            {t('privacy.navAiFlow')}
          </a>
          <a href="#device-audit" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
            {t('privacy.navDeviceStatus')}
          </a>
          <a href="#privacy-pillars" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
            {t('privacy.navPillars')}
          </a>
          <a href="#user-controls" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
            {t('privacy.navYourRights')}
          </a>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            onClick={handleCopyCharter}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 ${accent.button}`}
          >
            {copiedSummary ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedSummary ? t('privacy.charterCopied') : t('privacy.copySummary')}</span>
          </button>
        </div>
      </header>

      {/* Main Scrollable Canvas */}
      <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y w-full">
        <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 pt-8 pb-20 space-y-12">
          {/* Hero Trust Commitment */}
          <section className="space-y-5 border-b border-[#262935] pb-9">
            {/* Compact Top Summary Strip */}
            <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-[#111318] border border-[#262935] text-xs">
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#151821] border border-[#262935] font-semibold ${accent.text}`}>
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t('privacy.stripZeroRetention')}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#151821] border border-[#262935] text-slate-200 font-medium">
                <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>{t('privacy.badgeTls')}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#151821] border border-[#262935] text-slate-200 font-medium">
                <UserCheck className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
                <span>{t('privacy.stripDpdpControls')}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#151821] border border-[#262935] text-slate-300 font-medium">
                <span>{t('privacy.badgeUpdated')}</span>
              </span>
              {onClearHistory && (
                <a
                  href="#user-controls"
                  className="ms-auto min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 font-semibold transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('privacy.clearHistory')}</span>
                </a>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className={`font-semibold ${accent.text}`}>{t('privacy.badgeCharter')}</span>
              <span aria-hidden="true">·</span>
              <span>{t('privacy.badgeZeroSale')}</span>
            </div>

            <h1 className="font-display text-2xl sm:text-4xl font-bold text-white tracking-tight leading-tight text-balance">
              {t('privacy.heroTitle')}
            </h1>

            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-3xl">
              {t('privacy.heroSubtitle', { brand: localizedBrand.fullName })}
            </p>

            {/* Three Core Trust Commitments */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Lock className={`w-4 h-4 ${accent.text}`} />
                  <span>{t('privacy.commitSecurityTitle')}</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {t('privacy.commitSecurityDesc')}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Cpu className={`w-4 h-4 ${accent.text}`} />
                  <span>{t('privacy.commitAiTitle')}</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {t('privacy.commitAiDesc')}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <UserCheck className={`w-4 h-4 ${accent.text}`} />
                  <span>{t('privacy.commitControlTitle')}</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {t('privacy.commitControlDesc')}
                </p>
              </div>
            </div>
          </section>

          {/* Section 01: AI Data Processing Clarity Flow */}
          <section id="ai-journey" className="rounded-xl bg-[#0d1016]/60 border border-[#262935] overflow-hidden">
            <button
              type="button"
              onClick={() => toggleSection('s1')}
              aria-expanded={openSections.s1}
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-start hover:bg-[#151821] transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-xl font-semibold text-white">
                  {t('privacy.sec1Heading')}
                </h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                  {t('privacy.sec1Sub')}
                </p>
              </div>
              <ChevronDown
                className={`w-5 h-5 text-slate-400 shrink-0 transition-transform duration-200 ${openSections.s1 ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            {openSections.s1 && (
            <div className="p-4 pt-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {aiJourneySteps.map((item, idx) => (
                <div
                  key={item.step}
                  className="p-4 rounded-xl bg-[#111318] border border-[#262935] flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className={`font-mono text-xs font-semibold tabular-nums ${accent.text}`}>
                        {t('privacy.stepLabel', { step: item.step })}
                      </span>
                      {idx < aiJourneySteps.length - 1 && (
                        <ArrowRight className="w-3.5 h-3.5 text-slate-500 hidden lg:block rtl:rotate-180" />
                      )}
                    </div>
                    <h3 className="font-display text-sm font-semibold text-white">{item.title}</h3>
                    <p className="text-xs text-slate-300 leading-relaxed">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
            )}
          </section>

          {/* Section 02: Live Device Transparency Snapshot */}
          <section id="device-audit" className="rounded-xl bg-[#0d1016]/60 border border-[#262935] overflow-hidden">
            <button
              type="button"
              onClick={() => toggleSection('s2')}
              aria-expanded={openSections.s2}
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-start hover:bg-[#151821] transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-xl font-semibold text-white">
                  {t('privacy.sec2Heading')}
                </h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                  {t('privacy.sec2Sub')}
                </p>
              </div>
              <ChevronDown
                className={`w-5 h-5 text-slate-400 shrink-0 transition-transform duration-200 ${openSections.s2 ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            {openSections.s2 && (
            <div className="p-4 pt-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{t('privacy.snapLocalData')}</span>
                  <Database className={`w-4 h-4 ${accent.text}`} />
                </div>
                <div className="font-mono text-xl font-semibold text-white tabular-nums">
                  {snapshot.localStorageKb} KB
                </div>
                <p className="text-xs text-slate-400 break-words">{accountModeText}</p>
              </div>

              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{t('privacy.snapSavedSessions')}</span>
                  <FileText className={`w-4 h-4 ${accent.text}`} />
                </div>
                <div className="font-mono text-xl font-semibold text-white tabular-nums">
                  {typeof sessionCount === 'number' ? sessionCount : snapshot.sessionCount}
                </div>
                <p className="text-xs text-slate-400">{t('privacy.snapClearBelow')}</p>
              </div>

              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{t('privacy.snapMicStatus')}</span>
                  <Mic className={`w-4 h-4 ${accent.text}`} />
                </div>
                <div className="text-sm font-semibold text-white pt-1">
                  {formatPermissionText(snapshot.micPermission)}
                </div>
                <p className="text-xs text-slate-400">{t('privacy.snapMicNote')}</p>
              </div>

              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{t('privacy.snapCamKeys')}</span>
                  <Camera className={`w-4 h-4 ${accent.text}`} />
                </div>
                <div className="text-sm font-semibold text-white pt-1">
                  {formatPermissionText(snapshot.cameraPermission)}
                </div>
                <p className="text-xs text-slate-400">
                  {snapshot.hasCustomKeys ? t('privacy.snapKeysCustom') : t('privacy.snapKeysProxy')}
                </p>
              </div>
            </div>
            )}
          </section>

          {/* Section 03: Detailed Privacy & Security Pillars */}
          <section id="privacy-pillars" className="rounded-xl bg-[#0d1016]/60 border border-[#262935] overflow-hidden">
            <button
              type="button"
              onClick={() => toggleSection('s3')}
              aria-expanded={openSections.s3}
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-start hover:bg-[#151821] transition-colors cursor-pointer"
            >
              <h2 className="font-display text-base sm:text-xl font-semibold text-white">
                {t('privacy.sec3Heading')}
              </h2>
              <ChevronDown
                className={`w-5 h-5 text-slate-400 shrink-0 transition-transform duration-200 ${openSections.s3 ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            {openSections.s3 && (
            <div className="p-4 pt-1 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#262935] pb-4">
              <div
                className="flex items-center gap-1 p-1 rounded-lg bg-[#111318] border border-[#262935] overflow-x-auto no-scrollbar"
                role="tablist"
                aria-label={t('privacy.filterLabel')}
              >
                {filterTabs.map((tab) => {
                  const isActive = activeFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveFilter(tab.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 ${
                        isActive
                          ? accent.activeTab
                          : 'text-slate-400 hover:text-white hover:bg-[#151821]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {showCategory('security') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Lock className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p1Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p1Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p1Meta')}</div>
                </article>
              )}

              {showCategory('security') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <KeyRound className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p2Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p2Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p2Meta')}</div>
                </article>
              )}

              {showCategory('ai_clarity') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Server className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p3Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p3Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p3Meta')}</div>
                </article>
              )}

              {showCategory('security') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p4Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p4Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p4Meta')}</div>
                </article>
              )}

              {showCategory('ai_clarity') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Lock className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p5Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p5Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p5Meta')}</div>
                </article>
              )}

              {showCategory('ai_clarity') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Search className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p6Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p6Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p6Meta')}</div>
                </article>
              )}

              {showCategory('user_control') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Camera className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p7Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p7Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p7Meta')}</div>
                </article>
              )}

              {showCategory('user_control') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Camera className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p8Title', { liveName: localizedBrand.liveName })}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p8Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p8Meta')}</div>
                </article>
              )}

              {showCategory('user_control') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Eye className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p9Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p9Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p9Meta')}</div>
                </article>
              )}

              {showCategory('security') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p10Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p10Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p10Meta')}</div>
                </article>
              )}

              {showCategory('ai_clarity') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Cpu className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p11Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p11Body')}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p11Meta')}</div>
                </article>
              )}

              {showCategory('user_control') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <UserCheck className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {t('privacy.p12Title')}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{t('privacy.p12Body', { email: SUPPORT_EMAIL })}</p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">{t('privacy.p12Meta')}</div>
                </article>
              )}
            </div>
            </div>
            )}
          </section>

          {/* Section 04: Transparent Data Lifecycle Table */}
          <section className="space-y-4">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-semibold text-white">
                {t('privacy.sec4Heading')}
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                {t('privacy.sec4Sub')}
              </p>
            </div>

            {/* Mobile (<640px): Clean stacked cards so zero horizontal overflow occurs */}
            <div className="sm:hidden space-y-2.5">
              {dataLifecycleRows.map((row) => (
                <div
                  key={row.type}
                  className="p-3.5 rounded-xl border border-[#262935] bg-[#111318] space-y-2 text-xs"
                >
                  <div className="font-semibold text-white">{row.type}</div>
                  <div className="grid grid-cols-[110px_1fr] gap-y-1.5 gap-x-2">
                    <span className="text-slate-400">{t('privacy.colStorage')}</span>
                    <span className="text-slate-200 break-words">{row.storage}</span>
                    <span className="text-slate-400">{t('privacy.colRetention')}</span>
                    <span className="text-slate-200 break-words">{row.retention}</span>
                    <span className="text-slate-400">{t('privacy.colSharing')}</span>
                    <span className={`font-medium break-words ${accent.text}`}>{row.sharing}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop (>=640px): Full structured table inside horizontal scroll wrapper */}
            <div className="hidden sm:block w-full overflow-x-auto rounded-xl border border-[#262935] bg-[#111318]">
              <table className="w-full min-w-[600px] text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-[#262935] text-slate-400 font-medium">
                    <th className="py-3.5 px-4 whitespace-nowrap">{t('privacy.colType')}</th>
                    <th className="py-3.5 px-4 whitespace-nowrap">{t('privacy.colStorage')}</th>
                    <th className="py-3.5 px-4 whitespace-nowrap">{t('privacy.colRetention')}</th>
                    <th className="py-3.5 px-4 whitespace-nowrap">{t('privacy.colSharing')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#262935] text-slate-200">
                  {dataLifecycleRows.map((row) => (
                    <tr key={row.type} className="hover:bg-[#151821] transition-colors">
                      <td className="py-3.5 px-4 font-medium text-white">{row.type}</td>
                      <td className="py-3.5 px-4 text-slate-300">{row.storage}</td>
                      <td className="py-3.5 px-4 text-slate-300">{row.retention}</td>
                      <td className={`py-3.5 px-4 font-medium ${accent.text}`}>{row.sharing}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Active Third-Party Services & Opt-In Disclosures */}
          <section
            id="third-party-services"
            data-testid="privacy-third-party-services"
            className="rounded-xl bg-[#0d1016]/60 border border-[#262935] p-4 sm:p-5 space-y-4"
          >
            <div>
              <h2 className="font-display text-base sm:text-xl font-semibold text-white">
                {t('privacy.servicesHeading')}
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                {t('privacy.servicesSub')}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {thirdPartyServiceDisclosures.map((svc) => (
                <article
                  key={svc.id}
                  data-testid={`privacy-service-${svc.id}`}
                  className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-semibold text-white">
                      {svc.name}
                    </h3>
                    <span className={`text-xs font-medium ${accent.text}`}>
                      {svc.purpose}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {svc.dataSent}
                  </p>
                </article>
              ))}
            </div>

            <div
              data-testid="privacy-runtime-notes"
              className="rounded-xl bg-[#111318] border border-[#262935] p-4 space-y-2 text-xs text-slate-300 leading-relaxed"
            >
              <h3 className="font-display text-sm font-semibold text-white">
                {t('privacy.runtimeHeading')}
              </h3>
              <ul className="list-disc pl-5 space-y-1.5 text-slate-300">
                <li>{t('privacy.runtimeStoreFalseNote')}</li>
                <li>{t('privacy.runtimeLiveDuplexNote')}</li>
                <li>{t('privacy.runtimeFreeTierNote')}</li>
                <li>{t('privacy.runtimeOembedNote')}</li>
              </ul>
            </div>
          </section>

          {/* Section 05: Direct User Control Center & FAQ */}
          <section id="user-controls" className="space-y-6">
            <div
              className={`p-5 sm:p-6 rounded-xl bg-[#111318] border ${accent.border} flex flex-col lg:flex-row lg:items-center justify-between gap-4`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <ShieldCheck className={`w-5 h-5 ${accent.text}`} />
                  <h2 className="font-display text-base sm:text-lg font-semibold text-white">
                    {t('privacy.sec5Heading')}
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-slate-300 max-w-xl">
                  {t('privacy.sec5Sub')}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  onClick={handleDownloadCharter}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-[#262935] bg-[#151821] hover:bg-[#1c202c] text-xs font-semibold text-slate-200 transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                >
                  <Download className="w-4 h-4" />
                  <span>{t('privacy.downloadCharter')}</span>
                </button>

                {onOpenSettings && (
                  <button
                    onClick={onOpenSettings}
                    className="min-h-[44px] px-4 py-2 rounded-lg border border-[#262935] bg-[#151821] hover:bg-[#1c202c] text-xs font-semibold text-slate-200 transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                  >
                    <Settings className="w-4 h-4" />
                    <span>{t('app.settings')}</span>
                  </button>
                )}

                {onClearHistory && !confirmClear && (
                  <button
                    onClick={() => setConfirmClear(true)}
                    className="min-h-[44px] px-4 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-300 transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>{clearedDone ? '✓' : t('privacy.clearHistory')}</span>
                  </button>
                )}

                {onClearHistory && confirmClear && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleConfirmClearHistory}
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {t('app.confirmYesDelete')}
                    </button>
                    <button
                      onClick={() => setConfirmClear(false)}
                      className="min-h-[44px] px-3 py-2 rounded-lg border border-[#262935] bg-[#151821] hover:bg-[#1c202c] text-xs font-medium text-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {t('app.cancel')}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Expandable FAQ Accordion */}
            <div className="space-y-3">
              <h3 className="font-display text-base sm:text-lg font-semibold text-white">
                {t('privacy.sec6Heading')}
              </h3>
              <div className="divide-y divide-[#262935] rounded-xl border border-[#262935] bg-[#111318] overflow-hidden">
                {faqs.map((item, idx) => {
                  const isOpen = openFaqIndex === idx;
                  return (
                    <div key={item.q}>
                      <button
                        type="button"
                        onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                        aria-expanded={isOpen}
                        className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-[#151821] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-400"
                      >
                        <span className="text-sm font-medium text-white">{item.q}</span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <div className="px-5 pb-4 text-xs sm:text-sm text-slate-300 leading-relaxed">
                          {item.a}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Section 07: Contact & Grievance Redressal (DPDP 2023) */}
            <div className="p-5 sm:p-6 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
              <div className="flex items-center gap-2.5">
                <Mail className={`w-5 h-5 shrink-0 ${accent.text}`} />
                <h3 className="font-display text-base sm:text-lg font-semibold text-white">
                  {t('privacy.contactHeading')}
                </h3>
              </div>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl">
                {t('privacy.contactSub', { name: SUPPORT_DISPLAY_NAME })}
              </p>
              <div className="text-xs font-semibold text-slate-200">
                {t('privacy.grievanceDesk', { brand: localizedBrand.fullName })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="text-xs font-mono text-teal-300 break-all">{SUPPORT_EMAIL}</div>
                <button
                  type="button"
                  data-testid="privacy-copy-email-btn"
                  onClick={handleCopyEmail}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#151821] hover:bg-[#1c202c] border border-[#262935] text-xs font-semibold text-slate-200 transition-colors cursor-pointer shrink-0"
                >
                  {copiedEmail ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-teal-400 shrink-0" aria-hidden="true" />
                  )}
                  <span>{copiedEmail ? t('privacy.emailCopied') : t('privacy.copyEmail')}</span>
                </button>
              </div>
              <div className="p-3 rounded-lg bg-[#0d1016] border border-[#222634] space-y-1">
                <div className="text-[11px] font-semibold text-teal-300">
                  {t('privacy.retentionNoticeLabel')}
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {verbatimRetentionNotice}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={buildSupportMailtoUrl({
                    subject: `[${brand.englishName}] Privacy & Grievance Inquiry`,
                  })}
                  className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#151821] hover:bg-[#1c202c] border border-[#262935] text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
                >
                  <Mail className="w-4 h-4 text-teal-400 shrink-0" aria-hidden="true" />
                  <span>{t('privacy.sendEmail')}</span>
                </a>
                <button
                  type="button"
                  data-testid="privacy-feedback-btn"
                  onClick={() => setShowFeedbackModal(true)}
                  className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-xs font-bold text-white transition-colors cursor-pointer"
                >
                  <MessageSquareHeart className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('privacy.giveFeedback')}</span>
                </button>
              </div>
              <p className="text-xs text-slate-300">
                {t('privacy.grievanceOfficerLabel', {
                  officer: CONFIGURED_GRIEVANCE_OFFICER || t('privacy.grievanceOfficerDefault'),
                })}
              </p>
            </div>
          </section>

          {/* Clean Institutional Footer */}
          <footer className="pt-6 border-t border-[#262935] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
            <span>{t('privacy.footerBrandLine', { brand: localizedBrand.fullName, englishName: brand.englishName })}</span>
            <span>{t('privacy.footerRight')}</span>
          </footer>
        </div>
      </main>

      <FeedbackModal
        isOpen={showFeedbackModal}
        onClose={() => setShowFeedbackModal(false)}
        source="privacy_policy"
        appName={brand.fullName}
      />
    </div>
  );
};
