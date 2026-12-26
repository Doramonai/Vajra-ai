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
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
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

interface DeviceSnapshot {
  localStorageKb: number;
  sessionCount: number;
  hasCustomKeys: boolean;
  accountMode: string;
  micPermission: string;
  cameraPermission: string;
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
  let accountMode = 'लोकल गेस्ट मोड (बिना लॉगिन)';

  try {
    if (auth.currentUser?.email) {
      accountMode = `साइन-इन (${auth.currentUser.email})`;
    } else {
      const savedUser = localStorage.getItem('tattva_authenticated_user');
      if (savedUser) {
        const parsedUser = JSON.parse(savedUser);
        if (parsedUser?.email) {
          accountMode = `साइन-इन (${parsedUser.email})`;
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
    accountMode,
    micPermission: 'जाँच जारी...',
    cameraPermission: 'जाँच जारी...',
  };
}

function formatPermissionLabel(state: PermissionState | string): string {
  if (state === 'granted') return 'सक्रिय (अनुमति प्राप्त)';
  if (state === 'denied') return 'बंद (Blocked)';
  if (state === 'prompt') return 'केवल पूछने पर';
  return 'डिफ़ॉल्ट सुरक्षित';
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
  const { t } = useI18n();
  const accent = ACCENT_STYLES[themeAccent] || ACCENT_STYLES.amber;
  const [activeFilter, setActiveFilter] = useState<PolicyFilter>('all');
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearedDone, setClearedDone] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [snapshot, setSnapshot] = useState<DeviceSnapshot>(() => readLocalDeviceSnapshot());

  useEffect(() => {
    let active = true;
    const inspectPermissions = async () => {
      let micState = 'केवल टैप करने पर';
      let camState = 'केवल टैप करने पर';
      if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
        try {
          const micRes = await navigator.permissions.query({ name: 'microphone' as PermissionName });
          micState = formatPermissionLabel(micRes.state);
        } catch {
          micState = 'केवल पूछने पर';
        }
        try {
          const camRes = await navigator.permissions.query({ name: 'camera' as PermissionName });
          camState = formatPermissionLabel(camRes.state);
        } catch {
          camState = 'केवल पूछने पर';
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

  const charterPlainText = useMemo(
    () =>
      [
        `${brand.fullName} (${brand.englishName}) — 2026 आधुनिक गोपनीयता नीति और सुरक्षा चार्टर`,
        `अंतिम अद्यतन: दिसंबर 2026 | TLS 1.3 / HTTPS | Helmet CSP & Clickjacking Protection | Strict Same-Origin CORS | DNS Fail-Closed SSRF Guard`,
        ``,
        `हमारा मूल सिद्धांत: आपकी बातचीत, आपकी फ़ोटो और आपके विचार केवल आपके हैं। ${brand.fullName} को मजबूत "Zero-Retention & Strict Data Isolation" सुरक्षा के साथ सुसज्जित किया गया है।`,
        ``,
        `1. परिवहन और API सुरक्षा (Transport & API Security):`,
        `- सभी इनबाउंड और आउटबाउंड संचार TLS 1.3 / HTTPS, Strict Same-Origin CORS, Helmet CSP & Clickjacking Protection, DNS Fail-Closed SSRF Guard, Honeypot Probe Blocker, और Streaming Secret DLP Redaction के साथ सुरक्षित हैं।`,
        `- खाता और डेटा आइसोलेशन: Firebase Strict Token Verification और सख्त per-user memory isolation (isStrictUserOwner).`,
        `- अपलोड की गई फ़ोटो, PDF और दस्तावेज़ केवल RAM में क्षणिक (ephemeral) रूप से प्रोसेस होते हैं और डेटाबेस में बिना एन्क्रिप्शन के कभी स्टोर नहीं होते।`,
        `- कस्टम API कुंजियाँ केवल क्लाइंट मेमोरी में सुरक्षित रहती हैं और सर्वर लॉग्स में कभी नहीं आतीं।`,
        ``,
        `2. पारदर्शी AI रूटर और 6-इंजन आर्किटेक्चर (6-Tier Smart AI Routing):`,
        `- Gemini, Groq, NVIDIA NIM, Cloudflare Workers AI, OpenRouter और Sarvam AI (हिंदी/Indic) के साथ स्मार्ट रूटिंग।`,
        `- Cloudflare Turnstile: विज्ञापन ट्रैकिंग के बिना केवल दुर्भावनापूर्ण बॉट सत्यापन हेतु अनुरोध जांचे जाते हैं।`,
        `- तत्व Live और Proactive Vision: ऑटो-विज़न डिफ़ॉल्ट रूप से बंद (OFF) रहता है; चालू करने पर केवल लो-फ़्रीक्वेंसी संपीड़ित फ़्रेम प्रोसेस होते हैं और कभी स्टोर नहीं होते। म्यूट/एंड कॉल पर तुरंत बंद।`,
        `- BYOK और रेट-लिमिट: उपयोगकर्ता की कुंजियाँ कभी लॉग या साझा नहीं होतीं; आईपी पते केवल क्षणिक इन-मेमोरी रेट-लिमिटिंग के लिए प्रयुक्त होते हैं।`,
        `- उपयोगकर्ता का वास्तविक प्रॉम्प्ट किसी भी बाहरी विज्ञापन ब्रोकर या थर्ड-पार्टी को नहीं बेचा जाता।`,
        ``,
        `3. यूज़र का पूर्ण नियंत्रण और DPDP अनुपालन (1-Click Deletion & DPDP Compliance):`,
        `- आप जब चाहें एक क्लिक से अपनी संपूर्ण चैट और स्थानीय मेमोरी मिटा सकते हैं (DPDP compliant 1-click erasure).`,
        `- फ़ीडबैक और सपोर्ट संदेश (Feedback Retention & Deletion): वैकल्पिक ईमेल व फ़ीडबैक केवल उत्पाद सुधार व सपोर्ट समाधान के लिए अधिकतम 12 माह तक सुरक्षित (RLS-संरक्षित Supabase डेटाबेस में कॉन्फ़िगर होने पर) रखे जाते हैं; इन्हें ${SUPPORT_EMAIL} पर ईमेल कर किसी भी समय हटवाया जा सकता है।`,
        `- संपर्क / शिकायत निवारण (Contact & Grievance): ${SUPPORT_EMAIL}`,
        `- सभी डेटा आपके निजी खाते और डिवाइस तक सीमित रहता है।`,
      ].join('\n'),
    [brand.fullName, brand.englishName]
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
    { id: 'all', label: 'सभी स्तंभ' },
    { id: 'security', label: 'डेटा सुरक्षा' },
    { id: 'ai_clarity', label: 'AI प्रोसेसिंग स्पष्टता' },
    { id: 'user_control', label: 'यूज़र नियंत्रण' },
  ];

  const aiJourneySteps = [
    {
      step: '01',
      title: 'आपका प्रश्न या मीडिया',
      desc: 'आप चैट, फोटो, PDF या लाइव कैमरे के ज़रिए सवाल पूछते हैं। सेंसिटिव API कुंजियाँ आपके डिवाइस से बाहर उजागर नहीं होतीं।',
    },
    {
      step: '02',
      title: 'TLS 1.3 प्रॉक्सी व सुरक्षा जांच',
      desc: 'सर्वर प्रॉक्सी Prompt-Injection सुरक्षा जांच करता है और केवल ज़रूरी संदर्भ को एन्क्रिप्टेड चैनल से आगे भेजता है।',
    },
    {
      step: '03',
      title: 'पारदर्शी AI व मुफ्त वेब पहचान',
      desc: 'AI केवल अस्थायी मेमोरी में उत्तर तैयार करता है। फोटो/लाइव कैमरे की वेब सर्च में आपकी फोटो नहीं, बल्कि केवल पहचाने गए विषय का नाम खोजा जाता है।',
    },
    {
      step: '04',
      title: 'तुरंत सफाई और आपका नियंत्रण',
      desc: 'उत्तर मिलने के बाद फाइल बाइट्स सर्वर RAM से मिट जाते हैं और चैट का नियंत्रण केवल आपके ब्राउज़र व आपकी सेटिंग्स में रहता है।',
    },
  ];

  const dataLifecycleRows = [
    {
      type: 'चैट बातचीत और सत्र',
      storage: 'मुख्यतः आपका ब्राउज़र (साइन-इन पर सिंक वैकल्पिक)',
      retention: 'जब तक आप स्वयं डिलीट न करें',
      sharing: 'कभी नहीं (Zero-Sale नीति)',
    },
    {
      type: 'अपलोड की गई फ़ोटो, स्क्रीनशॉट व PDF',
      storage: 'तात्कालिक सर्वर मेमोरी (RAM)',
      retention: 'विश्लेषण समाप्त होते ही तुरंत मुक्त',
      sharing: 'केवल अनुरोधित AI मॉडल प्रदाता',
    },
    {
      type: 'लाइव कैमरा फ्रेम और वॉइस ऑडियो',
      storage: 'रीयल-टाइम स्ट्रीम (कोई डिस्क रिकॉर्डिंग नहीं)',
      retention: 'कॉल समाप्त होते ही तुरंत समाप्त',
      sharing: 'कोई स्थायी आर्काइव नहीं',
    },
    {
      type: 'फोटो-टू-सर्च और लाइव कैमरा लुकअप',
      storage: 'केवल विषय का नाम (DuckDuckGo / Wiki)',
      retention: 'स्टेटलेस — कोई यूज़र प्रोफाइलिंग नहीं',
      sharing: 'आपकी तस्वीर सर्च इंजन को कभी नहीं जाती',
    },
    {
      type: 'कस्टम API कुंजियाँ व OAuth टोकन',
      storage: 'आपके डिवाइस की स्थानीय सेटिंग्स',
      retention: 'आपके एक क्लिक में हटाने योग्य',
      sharing: 'केवल आपकी अनुमति से संबंधित API कॉल',
    },
    {
      type: 'फ़ीडबैक और सपोर्ट संदेश (वैकल्पिक ईमेल सहित)',
      storage: 'RLS-संरक्षित Supabase डेटाबेस (कॉन्फ़िगर होने पर) या सपोर्ट वेबहुक',
      retention: 'अधिकतम 12 माह या आपके हटाने के अनुरोध तक',
      sharing: 'कभी नहीं — केवल आंतरिक सपोर्ट टीम',
    },
  ];

  const faqs = [
    {
      q: 'जब मैं कोई फ़ोटो या डॉक्यूमेंट अपलोड करता हूँ, तो AI उसे कैसे प्रोसेस करता है?',
      a: 'आपकी फ़ोटो या PDF को सुरक्षित TLS 1.3 कनेक्शन के ज़रिए केवल आपके प्रश्न का उत्तर निकालने के लिए अस्थायी मेमोरी (RAM) में पढ़ा जाता है। फाइल के बाइट्स सर्वर पर स्थायी रूप से सेव नहीं किए जाते और जवाब तैयार होते ही मेमोरी से साफ़ हो जाते हैं।',
    },
    {
      q: 'अगर मैं लाइव कैमरे में कोई चीज़ दिखाकर दाम या जानकारी पूछूँ, तो क्या मेरी वीडियो सेव होती है?',
      a: 'नहीं। लाइव कैमरा और माइक केवल आपके दबाने पर ही चालू होते हैं और कोई वीडियो या ऑडियो फाइल डिस्क पर रिकॉर्ड नहीं होती। इसके अलावा, वेब से कीमत या जानकारी खोजने के लिए आपकी फ़ोटो नहीं, बल्कि केवल उस वस्तु का पहचाना गया नाम मुफ्त DuckDuckGo या Wikipedia पर खोजा जाता है।',
    },
    {
      q: 'क्या मेरी निजी चैट्स का इस्तेमाल विज्ञापन दिखाने या डेटा बेचने के लिए किया जाता है?',
      a: 'बिल्कुल नहीं। हमारा सीधा सिद्धांत है: आपका डेटा कभी बेचा नहीं जाता (Never Sold)। न तो हम थर्ड-पार्टी विज्ञापन ट्रैकर चलाते हैं और न ही किसी डेटा ब्रोकर को आपकी बातचीत साझा करते हैं।',
    },
    {
      q: 'मेरा इस ऐप पर कितना नियंत्रण है? क्या मैं सब कुछ मिटा सकता हूँ?',
      a: 'आपका नियंत्रण 100% है। आप इसी पेज से देख सकते हैं कि आपके ब्राउज़र में कितना डेटा सेव है, एक क्लिक में पूरी चैट हिस्ट्री मिटा सकते हैं, Settings में अपनी API कुंजियाँ बदल या हटा सकते हैं, और चाहें तो बिना किसी लॉगिन के केवल लोकल मोड में भी उपयोग कर सकते हैं।',
    },
    {
      q: 'Google Workspace (Gmail, Docs, Calendar) जोड़ने पर क्या होता है?',
      a: 'यह पूरी तरह वैकल्पिक है। जब आप स्वयं OAuth अनुमति देते हैं, तभी ऐप आपके चुने हुए दस्तावेज़ या ईमेल को आपके सामने दिखाने या ड्राफ्ट बनाने के लिए पढ़ता है। आप किसी भी समय अनुमति वापस ले सकते हैं।',
    },
    {
      q: 'मेरे द्वारा भेजे गए फ़ीडबैक या संपर्क ईमेल को कितने समय रखा जाता है और कैसे हटाएँ?',
      a: `जब आप 5-स्टार फ़ीडबैक या सपोर्ट संदेश भेजते हैं, तो उसे केवल उत्पाद सुधार और आपकी समस्या के समाधान हेतु अधिकतम 12 माह तक सुरक्षित (कॉन्फ़िगर होने पर सख्त RLS वाले Supabase डेटाबेस में) रखा जाता है। किसी भी समय अपना फ़ीडबैक या संपर्क ईमेल स्थायी रूप से हटवाने के लिए ${SUPPORT_EMAIL} पर अपनी Reference ID के साथ ईमेल करें।`,
    },
  ];

  return (
    <div className="h-[100dvh] bg-[#08090C] text-slate-100 flex flex-col overflow-hidden">
      {/* Top Bar: Clean 3-Zone Editorial Contract */}
      <header className="shrink-0 px-4 sm:px-6 py-3 flex items-center justify-between gap-4 border-b border-[#262935] bg-[#08090C]/95 backdrop-blur-md z-20 safe-top">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBack}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-slate-300 hover:text-white hover:bg-[#151821] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
            aria-label="वापस जाएं"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="font-display font-bold text-sm sm:text-lg leading-tight text-white min-w-0 break-words">
            {brand.fullName} · {t('privacy.title')}
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-400">
          <a href="#ai-journey" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
            AI प्रोसेसिंग फ्लो
          </a>
          <a href="#device-audit" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
            डिवाइस स्थिति
          </a>
          <a href="#privacy-pillars" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
            मुख्य सुरक्षा स्तंभ
          </a>
          <a href="#user-controls" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
            आपके अधिकार
          </a>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            onClick={handleCopyCharter}
            className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 ${accent.button}`}
          >
            {copiedSummary ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedSummary ? 'चार्टर कॉपी हुआ' : 'सारांश कॉपी करें'}</span>
          </button>
        </div>
      </header>

      {/* Main Scrollable Canvas */}
      <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y w-full">
        <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 pt-8 pb-20 space-y-12">
          {/* Hero Trust Commitment */}
          <section className="space-y-5 border-b border-[#262935] pb-9">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className={`font-semibold ${accent.text}`}>पारदर्शी और आधुनिक गोपनीयता चार्टर</span>
              <span aria-hidden="true">·</span>
              <span>अद्यतन: दिसंबर 2026</span>
              <span aria-hidden="true">·</span>
              <span>Zero-Sale गारंटी</span>
              <span aria-hidden="true">·</span>
              <span>TLS 1.3 एंड-टू-एंड परिवहन सुरक्षा</span>
            </div>

            <h1 className="font-display text-2xl sm:text-4xl font-bold text-white tracking-tight leading-tight text-balance">
              आपकी जानकारी आपकी ही अमानत है — न कोई छुपी रिकॉर्डिंग, न डेटा की बिक्री।
            </h1>

            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-3xl">
              हमारा मानना है कि भरोसेमंद AI वही है जो साफ-साफ बताए कि आपके शब्दों, तस्वीरों और आवाज़ के साथ क्या होता है। {brand.fullName} में आपकी निजी बातचीत आपके डिवाइस पर रहती है, अपलोड की गई फाइलें काम पूरा होते ही मेमोरी से मिट जाती हैं, और हर अनुमति का बटन पूरी तरह आपके हाथ में रहता है।
            </p>

            {/* Three Core Trust Commitments */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Lock className={`w-4 h-4 ${accent.text}`} />
                  <span>डेटा सुरक्षा प्रथम</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  TLS 1.3 एन्क्रिप्शन, Prompt-Injection शील्ड और सैंडबॉक्स्ड विजेट आइसोलेशन।
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Cpu className={`w-4 h-4 ${accent.text}`} />
                  <span>स्पष्ट AI प्रोसेसिंग</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  हर फाइल केवल तात्कालिक RAM में पढ़ी जाती है — कोई स्थायी मीडिया आर्काइव नहीं।
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <UserCheck className={`w-4 h-4 ${accent.text}`} />
                  <span>100% यूज़र नियंत्रण</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  1-क्लिक डेटा सफ़ाई, वैकल्पिक लॉगिन और अपनी कुंजियों पर पूरा अधिकार।
                </p>
              </div>
            </div>
          </section>

          {/* Section 01: AI Data Processing Clarity Flow */}
          <section id="ai-journey" className="space-y-5">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-semibold text-white">
                01. AI-आधारित प्रोसेसिंग की स्पष्टता: आपके डेटा की 4-चरणीय यात्रा
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                जब आप कोई सवाल पूछते हैं, फोटो भेजते हैं या लाइव कैमरा चालू करते हैं, तो पर्दे के पीछे ठीक यही होता है:
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {aiJourneySteps.map((item, idx) => (
                <div
                  key={item.step}
                  className="p-4 rounded-xl bg-[#111318] border border-[#262935] flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className={`font-mono text-xs font-semibold tabular-nums ${accent.text}`}>
                        चरण {item.step}
                      </span>
                      {idx < aiJourneySteps.length - 1 && (
                        <ArrowRight className="w-3.5 h-3.5 text-slate-500 hidden lg:block" />
                      )}
                    </div>
                    <h3 className="font-display text-sm font-semibold text-white">{item.title}</h3>
                    <p className="text-xs text-slate-300 leading-relaxed">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 02: Live Device Transparency Snapshot */}
          <section id="device-audit" className="space-y-4">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-semibold text-white">
                02. आपके डिवाइस की लाइव गोपनीयता स्थिति
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                यह जांच सीधे आपके ब्राउज़र में होती है ताकि आप अपनी आँखों से देख सकें कि अभी यहाँ क्या संग्रहीत है।
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>स्थानीय ब्राउज़र डेटा</span>
                  <Database className={`w-4 h-4 ${accent.text}`} />
                </div>
                <div className="font-mono text-xl font-semibold text-white tabular-nums">
                  {snapshot.localStorageKb} KB
                </div>
                <p className="text-xs text-slate-400">{snapshot.accountMode}</p>
              </div>

              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>सहेजे गए चैट सत्र</span>
                  <FileText className={`w-4 h-4 ${accent.text}`} />
                </div>
                <div className="font-mono text-xl font-semibold text-white tabular-nums">
                  {typeof sessionCount === 'number' ? sessionCount : snapshot.sessionCount}
                </div>
                <p className="text-xs text-slate-400">नीचे 1-क्लिक में साफ़ करें</p>
              </div>

              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>माइक्रोफ़ोन स्थिति</span>
                  <Mic className={`w-4 h-4 ${accent.text}`} />
                </div>
                <div className="text-sm font-semibold text-white pt-1">{snapshot.micPermission}</div>
                <p className="text-xs text-slate-400">बिना टैप के रिकॉर्डिंग बंद</p>
              </div>

              <div className="p-4 rounded-xl bg-[#111318] border border-[#262935] space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>कैमरा व API कुंजियाँ</span>
                  <Camera className={`w-4 h-4 ${accent.text}`} />
                </div>
                <div className="text-sm font-semibold text-white pt-1">{snapshot.cameraPermission}</div>
                <p className="text-xs text-slate-400">
                  {snapshot.hasCustomKeys ? 'कस्टम कुंजियाँ स्थानीय रूप से सुरक्षित' : 'सर्वर प्रॉक्सी द्वारा सुरक्षित'}
                </p>
              </div>
            </div>
          </section>

          {/* Section 03: Detailed Privacy & Security Pillars */}
          <section id="privacy-pillars" className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#262935] pb-4">
              <h2 className="font-display text-lg sm:text-xl font-semibold text-white">
                03. डेटा सुरक्षा, AI और आपके नियंत्रण के स्तंभ
              </h2>
              <div
                className="flex items-center gap-1 p-1 rounded-lg bg-[#111318] border border-[#262935] overflow-x-auto no-scrollbar"
                role="tablist"
                aria-label="नीति श्रेणियाँ"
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
                      TLS 1.3 परिवहन सुरक्षा और ज़ीरो-लीक प्रॉक्सी
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    आपके ब्राउज़र और हमारे सर्वर के बीच का सारा डेटा TLS 1.3 एन्क्रिप्शन से सुरक्षित रहता है। सभी AI API अनुरोध सर्वर-साइड प्रॉक्सी से होकर जाते हैं, निजी संदेश सर्वर लॉग्स में प्रिंट नहीं होते, और संदिग्ध Prompt Injection हमलों को सुरक्षा गार्ड स्वतः रोक देता है।
                  </p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">
                    संदेश सामग्री लॉगिंग: बंद · सैंडबॉक्स्ड विजेट आइसोलेशन: सक्रिय
                  </div>
                </article>
              )}

              {showCategory('security') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <KeyRound className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      फाइल, मीडिया और API कुंजी सुरक्षा
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    जब आप फोटो, स्क्रीनशॉट या PDF अपलोड करते हैं, तो उन्हें केवल उत्तर तैयार करने तक सर्वर RAM में पढ़ा जाता है और तुरंत हटा दिया जाता है। यदि आप Settings में अपनी कस्टम API कुंजियाँ जोड़ते हैं, तो वे केवल आपके ब्राउज़र में सहेजी जाती हैं।
                  </p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">
                    स्थायी फोटो/PDF स्टोरेज: शून्य · थर्ड-पार्टी डेटा बिक्री: निषिद्ध
                  </div>
                </article>
              )}

              {showCategory('ai_clarity') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Server className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      मल्टी-मॉडल AI रूटिंग की पूरी पारदर्शिता
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    आपके अनुरोध की प्रकृति (सामान्य चैट, कोडिंग, या फोटो विश्लेषण) के अनुसार केवल आवश्यक प्रॉम्प्ट को Gemini, Groq, NVIDIA NIM, Cloudflare Workers AI, OpenRouter या Sarvam AI (Indic भाषा मॉडल) तक भेजा जाता है। किस चरण पर कौन-सा मॉडल चला, यह चैट के प्रोसेस स्टेप्स में साफ दिखता है।
                  </p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">
                    छुपा डेटा संग्रहण: नहीं · विज्ञापन प्रोफाइलिंग: शून्य · 6-प्राइवेट प्रोवाइडर कैस्केड
                  </div>
                </article>
              )}

              {showCategory('security') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      Cloudflare Turnstile (बॉट सुरक्षा)
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    गेस्ट उपयोगकर्ताओं के लिए स्वचालित स्पैम और डीडीओएस (DDoS) से बचाव हेतु Cloudflare Turnstile बॉट सुरक्षा का उपयोग किया जाता है। यह चैट सबमिट करने से पहले सुरक्षित सत्यापन करता है — बिना किसी विज्ञापन ट्रैकिंग, कुकीज़ या व्यक्तिगत डेटा संग्रहण के।
                  </p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">
                    विज्ञापन ट्रैकिंग: शून्य · कुकी-रहित प्राइवेसी-फर्स्ट बॉट सत्यापन
                  </div>
                </article>
              )}

              {showCategory('ai_clarity') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Lock className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      BYOK (अपनी API कुंजी), Rate-Limit और थर्ड-पार्टी AI
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    उपयोगकर्ता द्वारा जोड़ी गई कस्टम API कुंजियाँ (BYOK) सुरक्षित रूप से रखी जाती हैं, वे कभी सर्वर लॉग में नहीं लिखी जातीं और न ही अन्य उपयोगकर्ताओं के साथ साझा की जाती हैं। स्पैम से बचाव के लिए आईपी पते केवल क्षणिक रूप से इन-मेमोरी रेट-लिमिटिंग के लिए प्रयुक्त होते हैं। फ़्री-टियर थर्ड-पार्टी AI प्रोवाइडर्स अपने संबंधित प्राइवेसी नियमों के तहत प्रॉम्प्ट प्रोसेस करते हैं।
                  </p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">
                    BYOK की-शेयरिंग: शून्य · आईपी संग्रहण: केवल इन-मेमोरी रेट-लिमिट · स्वतंत्र प्राइवेसी नीतियाँ
                  </div>
                </article>
              )}

              {showCategory('ai_clarity') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Search className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      फोटो-टू-सर्च और लाइव कैमरा वेब लुकअप
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    फोटो या लाइव कैमरे से किसी उत्पाद की कीमत या विवरण खोजते समय आपकी असली तस्वीर या चेहरा किसी सर्च इंजन को नहीं भेजा जाता। केवल पहचाने गए उत्पाद या विषय का नाम मुफ्त DuckDuckGo व Wikipedia पर खोजा जाता है — बिना किसी अवांछित पेड क्रेडिट खर्च के।
                  </p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">
                    लाइव कैमरा वेब सर्च: मुफ्त DuckDuckGo + Wikipedia · तस्वीर साझाकरण: बंद
                  </div>
                </article>
              )}

              {showCategory('user_control') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Camera className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      कैमरा, माइक और वैकल्पिक Workspace नियंत्रण
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    माइक्रोफ़ोन, कैमरा और Google Workspace (Gmail, Docs, Calendar, Drive) की अनुमति केवल आपके स्पष्ट क्लिक पर सक्रिय होती है। लाइव कॉल बंद करते ही हार्डवेयर स्ट्रीम तुरंत रुक जाती है और आप किसी भी समय अपनी अनुमति रद्द कर सकते हैं।
                  </p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">
                    बैकग्राउंड निगरानी: असंभव · स्वैच्छिक OAuth जुड़ाव
                  </div>
                </article>
              )}

              {showCategory('user_control') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Camera className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      {brand.liveName} और Proactive Vision
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    ऑटो-विज़न (Auto-Vision) सुविधा डिफ़ॉल्ट रूप से बंद (OFF) रहती है। केवल जब आप इसे स्वयं चालू (ON) करते हैं, तभी लो-फ़्रीक्वेंसी संपीड़ित (compressed) कैमरा फ़्रेम मॉडल को लाइव संदर्भ के लिए भेजे जाते हैं। म्यूट करने या कॉल समाप्त (End Call) करते ही कैमरा तुरंत बंद हो जाता है और ऐप द्वारा किसी भी फ़्रेम को स्थायी रूप से स्टोर नहीं किया जाता।
                  </p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">
                    डिफ़ॉल्ट स्थिति: बंद (OFF) · कैमरा फ़्रेम संग्रहण: शून्य · म्यूट/कॉल कटने पर तुरंत बंद
                  </div>
                </article>
              )}

              {showCategory('user_control') && (
                <article className="p-5 rounded-xl bg-[#111318] border border-[#262935] space-y-3">
                  <div className="flex items-center gap-2.5">
                    <Eye className={`w-4 h-4 shrink-0 ${accent.text}`} />
                    <h3 className="font-display text-base font-semibold text-white">
                      अधिकार: देखें, कॉपी करें या 1 क्लिक में मिटाएँ
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    आप बिना साइन-इन किए भी ऐप का उपयोग कर सकते हैं ताकि सारा इतिहास केवल आपके ब्राउज़र में रहे। आप अपनी चैट हिस्ट्री, सेटिंग्स और कुंजियों को एक क्लिक में पूरी तरह साफ़ करने या ऐप का उपयोग बंद करने के लिए सदैव स्वतंत्र हैं।
                  </p>
                  <div className="pt-2 border-t border-[#262935] text-xs text-slate-400">
                    डेटा स्वामित्व: 100% आपका · लॉक-इन प्रतिबंध: शून्य
                  </div>
                </article>
              )}
            </div>
          </section>

          {/* Section 04: Transparent Data Lifecycle Table */}
          <section className="space-y-4">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-semibold text-white">
                04. डेटा लाइफसाइकिल तालिका: क्या, कहाँ और कितनी देर तक?
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                हर प्रकार के डेटा के साथ हमारा व्यवहार एक नज़र में:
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
                    <span className="text-slate-400">संग्रहण स्थान</span>
                    <span className="text-slate-200 break-words">{row.storage}</span>
                    <span className="text-slate-400">अवधि</span>
                    <span className="text-slate-200 break-words">{row.retention}</span>
                    <span className="text-slate-400">साझाकरण नीति</span>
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
                    <th className="py-3.5 px-4 whitespace-nowrap">डेटा प्रकार</th>
                    <th className="py-3.5 px-4 whitespace-nowrap">संग्रहण स्थान</th>
                    <th className="py-3.5 px-4 whitespace-nowrap">अवधि (Retention)</th>
                    <th className="py-3.5 px-4 whitespace-nowrap">साझाकरण नीति</th>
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

          {/* Section 05: Direct User Control Center & FAQ */}
          <section id="user-controls" className="space-y-6">
            <div
              className={`p-5 sm:p-6 rounded-xl bg-[#111318] border ${accent.border} flex flex-col lg:flex-row lg:items-center justify-between gap-4`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <ShieldCheck className={`w-5 h-5 ${accent.text}`} />
                  <h2 className="font-display text-base sm:text-lg font-semibold text-white">
                    05. आपका त्वरित गोपनीयता नियंत्रण केंद्र
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-slate-300 max-w-xl">
                  केवल पढ़िए मत — यहीं से अपनी गोपनीयता को नियंत्रित कीजिए। आप चार्टर डाउनलोड कर सकते हैं, सेटिंग्स बदल सकते हैं, या स्थानीय इतिहास साफ़ कर सकते हैं।
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  onClick={handleDownloadCharter}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-[#262935] bg-[#151821] hover:bg-[#1c202c] text-xs font-semibold text-slate-200 transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                >
                  <Download className="w-4 h-4" />
                  <span>चार्टर डाउनलोड (.txt)</span>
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
                      हाँ, अभी हटाएँ
                    </button>
                    <button
                      onClick={() => setConfirmClear(false)}
                      className="min-h-[44px] px-3 py-2 rounded-lg border border-[#262935] bg-[#151821] hover:bg-[#1c202c] text-xs font-medium text-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      रद्द करें
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Expandable FAQ Accordion */}
            <div className="space-y-3">
              <h3 className="font-display text-base sm:text-lg font-semibold text-white">
                06. आपके मन के ज़रूरी सवाल (Privacy FAQ)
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
                डेटा, गोपनीयता, या 1-क्लिक डिलीशन से जुड़े किसी भी सवाल या शिकायत के लिए{' '}
                <strong className="text-white font-semibold">{SUPPORT_DISPLAY_NAME}</strong> से संपर्क करें।
              </p>
              <div className="text-xs font-semibold text-slate-200">
                Grievance Desk — तत्व AI Support Team
              </div>
              <div className="text-xs font-mono text-teal-300 break-all">{SUPPORT_EMAIL}</div>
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
                शिकायत अधिकारी (Grievance Officer): {CONFIGURED_GRIEVANCE_OFFICER || 'नियुक्त शिकायत अधिकारी (DPDP अधिनियम 2023 के अंतर्गत कॉन्फ़िगरेबल)'} · प्रतिक्रिया समय: 48 घंटे के भीतर
              </p>
            </div>
          </section>

          {/* Clean Institutional Footer */}
          <footer className="pt-6 border-t border-[#262935] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
            <span>© 2026 {brand.fullName} ({brand.englishName}) · Personal AI Companion</span>
            <span>किसी भी गोपनीयता प्रश्न या डेटा नियंत्रण के लिए Settings देखें या संपर्क करें।</span>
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
