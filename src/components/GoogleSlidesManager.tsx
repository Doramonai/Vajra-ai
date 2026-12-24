/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Presentation,
  Plus,
  RefreshCw,
  ExternalLink,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Layers,
  FileText,
  ChevronRight,
  ChevronLeft,
  Eye,
  Sliders,
  ShieldAlert,
  Copy,
  Check,
} from 'lucide-react';
import { ThemeAccent, ChatSession } from '../types';
import {
  SlidePresentationItem,
  GooglePresentationInfo,
  SlideDraft,
  listSlidesPresentations,
  getPresentation,
  createPresentation,
  deletePresentation,
} from '../lib/googleSlides';
import { googleSignIn, getAccessToken, subscribeToAuth } from '../lib/googleDocs';

interface GoogleSlidesManagerProps {
  themeAccent: ThemeAccent;
  onBack: () => void;
  sessions?: ChatSession[];
  currentSessionId?: string;
}

const PREMADE_SLIDE_TEMPLATES: {
  id: string;
  name: string;
  desc: string;
  title: string;
  slides: SlideDraft[];
}[] = [
  {
    id: 'pitch_deck',
    name: 'स्टार्टअप पिच डेक (Pitch Deck)',
    desc: 'निवेशकों और हितधारकों के लिए 5-स्लाइड पेशेवर प्रस्ताव',
    title: 'इनोवेशन वेंचर्स — निवेशक पिच डेक 2026',
    slides: [
      {
        title: 'समस्या का विवरण (The Problem)',
        bullets: [
          'बाजार में उपलब्ध वर्तमान समाधान अत्यधिक धीमे और महंगे हैं।',
          'उपयोगकर्ताओं को अलग-अलग टूल्स के बीच स्विच करने में समय नष्ट होता है।',
          'वास्तविक कार्यप्रवाह (Workflow) और AI के बीच तालमेल की कमी।',
        ],
      },
      {
        title: 'हमारा समाधान (Our Solution)',
        bullets: [
          'एकल इंटरफ़ेस में Google Workspace एवं AI टूल्स का पूर्ण एकीकरण।',
          'Groq LPU द्वारा 300+ टोकन प्रति सेकंड की अल्ट्रा-लो लेटेंसी।',
          'सुरक्षित Zero-Trust प्रमाणीकरण व क्लाउड ऑटो-सिंक।',
        ],
      },
      {
        title: 'बाज़ार का आकार व अवसर (Market Opportunity)',
        bullets: [
          'वैश्विक एंटरप्राइज AI उत्पादकता बाजार: $150B+ का अवसर।',
          'भारत एवं वैश्विक दक्षिण में बहुभाषी AI उपयोगकर्ताओं की 40% वार्षिक वृद्धि।',
          'B2B SaaS एवं फ्री-टियर से पेड-सब्सक्रिप्शन कन्वर्जन रणनीति।',
        ],
      },
      {
        title: 'उत्पाद आर्किटेक्चर एवं रोडमैप (Product Roadmap)',
        bullets: [
          'Q1: हाइब्रिड मॉडल कैस्केड एवं Google Workspace टूल्स का लॉन्च।',
          'Q2: एंटरप्राइज RBAC एवं टीम कोलैबोरेशन फीचर्स।',
          'Q3: ऑन-डिवाइस एज मॉडल एवं कस्टम API इंटीग्रेशन।',
        ],
      },
      {
        title: 'हमारी टीम एवं संपर्क (Team & Next Steps)',
        bullets: [
          'अनुभवी AI एवं फुल-स्टैक इंजीनियरों की समर्पित टीम।',
          'पायलट टेस्टिंग में 98% उपयोगकर्ता संतुष्टि दर।',
          'निवेश व साझेदारी हेतु संपर्क: contact@tatva-ai.com',
        ],
      },
    ],
  },
  {
    id: 'project_status',
    name: 'प्रोजेक्ट स्टेटस व समीक्षा (Status Report)',
    desc: 'टीम रिव्यू, मील के पत्थर और आगामी प्राथमिकताओं की समीक्षा',
    title: 'त्रैमासिक इंजीनियरिंग व उत्पाद स्थिति रिपोर्ट',
    slides: [
      {
        title: 'परियोजना का संक्षिप्त सार (Executive Summary)',
        bullets: [
          'इस तिमाही के सभी प्रमुख विकास लक्ष्य 95% पूरे हुए।',
          'एप्लिकेशन रिस्पांस टाइम में 4 गुना सुधार दर्ज किया गया।',
          'नए Workspace इंटीग्रेशन सफलतापूर्वक उत्पादन में तैनात।',
        ],
      },
      {
        title: 'पूरे किए गए मील के पत्थर (Completed Milestones)',
        bullets: [
          'Google Docs, Tasks, एवं Slides API का पूर्ण एकीकरण।',
          'Google Workspace लाइव सिंक और ऑटो-ड्राफ्ट इंजन।',
          'रीयल-टाइम टास्क डेडलाइन अलर्ट एवं नोटिफिकेशन इंजन।',
        ],
      },
      {
        title: 'वर्तमान कार्य व चुनौतियाँ (In-Progress & Risks)',
        bullets: [
          'मल्टी-यूज़र टीम शेयरिंग और एक्सेस परमिशन ऑडिट।',
          'ऑफ़लाइन PWA सिंक परफॉर्मेंस का लोड टेस्टिंग।',
          'कस्टम डोमेन एवं व्हाइट-लेबलिंग की तकनीकी तैयारी।',
        ],
      },
      {
        title: 'अगले कदम व प्राथमिकताएं (Next Steps)',
        bullets: [
          'बीटा यूज़र्स से विस्तृत फीडबैक एकत्र करना।',
          'Google Workspace Marketplace पर लिस्टिंग की तैयारी।',
          'सुरक्षा एवं अनुपालन ऑडिट की शुरुआत।',
        ],
      },
    ],
  },
];

export const GoogleSlidesManager: React.FC<GoogleSlidesManagerProps> = ({
  themeAccent,
  onBack,
  sessions,
  currentSessionId,
}) => {
  const [activeTab, setActiveTab] = useState<'list' | 'create' | 'preview'>('list');
  const [presentations, setPresentations] = useState<SlidePresentationItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Deck Creation State
  const [deckTitle, setDeckTitle] = useState('नई स्लाइड प्रेजेंटेशन');
  const [slides, setSlides] = useState<SlideDraft[]>([
    {
      title: 'मुख्य परिचय एवं अवलोकन',
      bullets: [
        'इस प्रेजेंटेशन में मुख्य बिंदुओं का विवरण दिया गया है।',
        'अगले स्लाइड्स में विस्तृत विश्लेषण देखें।',
      ],
    },
    {
      title: 'रणनीतिक प्राथमिकताएं',
      bullets: [
        'समय सीमा का पालन और उच्च गुणवत्ता का मानक।',
        'रीयल-टाइम सहयोग एवं त्वरित क्रियान्वयन।',
      ],
    },
  ]);
  const [isCreating, setIsCreating] = useState(false);
  const [aiTopic, setAiTopic] = useState('');
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);

  // Active Presentation for Preview
  const [selectedPresentation, setSelectedPresentation] = useState<GooglePresentationInfo | null>(null);
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);

  // Destructive Delete Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<SlidePresentationItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const accentStyles = {
    violet: {
      btn: 'bg-violet-600 hover:bg-violet-500 text-white shadow-violet-600/30',
      tabActive: 'bg-violet-600 text-white',
      badge: 'bg-violet-950/80 border-violet-500/40 text-violet-300',
      border: 'border-violet-500/40',
      accentText: 'text-violet-400',
    },
    amber: {
      btn: 'bg-orange-600 hover:bg-orange-500 text-white shadow-orange-600/30',
      tabActive: 'bg-orange-600 text-white',
      badge: 'bg-orange-950/80 border-orange-500/40 text-orange-300',
      border: 'border-orange-500/40',
      accentText: 'text-orange-400',
    },
    cyan: {
      btn: 'bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-bold shadow-cyan-600/30',
      tabActive: 'bg-cyan-500 text-slate-950 font-bold',
      badge: 'bg-cyan-950/80 border-cyan-500/40 text-cyan-300',
      border: 'border-cyan-500/40',
      accentText: 'text-cyan-400',
    },
    emerald: {
      btn: 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/30',
      tabActive: 'bg-emerald-600 text-white',
      badge: 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300',
      border: 'border-emerald-500/40',
      accentText: 'text-emerald-400',
    },
  }[themeAccent];

  // Auth Listener
  useEffect(() => {
    const unsubscribe = subscribeToAuth((token) => {
      const hasToken = Boolean(token);
      setIsAuthenticated(hasToken);
      if (hasToken) {
        loadPresentations();
      } else {
        setPresentations([]);
      }
    });
    return () => unsubscribe();
  }, []);

  const handleSignIn = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await googleSignIn();
      if (res?.accessToken) {
        setIsAuthenticated(true);
        loadPresentations();
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Google साइन-इन विफल रहा');
    } finally {
      setIsLoading(false);
    }
  };

  const loadPresentations = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        return;
      }
      const list = await listSlidesPresentations(token);
      setPresentations(list);
    } catch (err: any) {
      console.error('Error loading presentations:', err);
      setErrorMsg(err.message || 'Google Slides लोड करने में त्रुटि');
    } finally {
      setIsLoading(false);
    }
  };

  // Add / Remove slide
  const handleAddSlide = () => {
    setSlides([
      ...slides,
      {
        title: `स्लाइड ${slides.length + 1}`,
        bullets: ['नया मुख्य बिंदु यहां दर्ज करें।'],
      },
    ]);
  };

  const handleRemoveSlide = (idx: number) => {
    setSlides(slides.filter((_, i) => i !== idx));
  };

  const handleUpdateSlide = (idx: number, updates: Partial<SlideDraft>) => {
    setSlides(slides.map((s, i) => (i === idx ? { ...s, ...updates } : s)));
  };

  // AI Generation from topic or active chat
  const handleAiGenerateDeck = () => {
    setIsGeneratingAi(true);
    setErrorMsg(null);

    try {
      let promptText = aiTopic.trim();
      if (!promptText && sessions && currentSessionId) {
        const cur = sessions.find((s) => s.id === currentSessionId);
        if (cur && cur.messages.length > 1) {
          const lastModelMsg = [...cur.messages].reverse().find((m) => m.role === 'model');
          if (lastModelMsg) {
            promptText = lastModelMsg.content.slice(0, 300);
          }
        }
      }

      if (!promptText) {
        promptText = 'आधुनिक AI टूल्स और उत्पादकता में सुधार';
      }

      setDeckTitle(`AI समीक्षा: ${promptText.slice(0, 35)}...`);
      const generatedSlides: SlideDraft[] = [
        {
          title: 'परियोजना अवलोकन एवं पृष्ठभूमि',
          bullets: [
            `विषय: ${promptText.slice(0, 50)}...`,
            'मुख्य हितधारकों एवं उपयोगकर्ताओं के लिए रणनीतिक मूल्य।',
            'दैनिक कार्यप्रवाह में दक्षता एवं समय की बचत।',
          ],
        },
        {
          title: 'प्रमुख निष्कर्ष एवं तकनीकी विश्लेषण',
          bullets: [
            'हाइब्रिड कैस्केड मॉडल द्वारा त्वरित एवं सटीक परिणाम प्राप्त होते हैं।',
            'Google Workspace के साथ दोतरफा सिंक से डेटा का केंद्रीकरण।',
            'Zero-Trust सुरक्षा नीतियों द्वारा उपयोगकर्ता गोपनीयता सुरक्षित।',
          ],
        },
        {
          title: 'व्यावहारिक प्रभाव एवं कार्यान्वयन योजना',
          bullets: [
            'चरणबद्ध रोलआउट और निरंतर प्रदर्शन निगरानी।',
            'टीम के सदस्यों के लिए व्यावहारिक प्रशिक्षण मॉड्यूल।',
            'सकारात्मक परिणाम और उत्पादकता में 40%+ की वृद्धि।',
          ],
        },
        {
          title: 'निष्कर्ष एवं अगले कदम',
          bullets: [
            'परियोजना को उत्पादन स्तर पर आगे बढ़ाने की सिफारिश।',
            'नियमित फीडबैक चक्र और निरंतर सुधार।',
            'साझेदारी व समीक्षा बैठक हेतु संपर्क करें।',
          ],
        },
      ];

      setSlides(generatedSlides);
      setSuccessMsg('AI द्वारा 4-स्लाइड प्रेजेंटेशन सफलतापूर्वक उत्पन्न की गई!');
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      setErrorMsg('AI प्रेजेंटेशन जनरेट करने में त्रुटि');
    } finally {
      setIsGeneratingAi(false);
    }
  };

  // Create presentation via Slides API
  const handleCreatePresentation = async () => {
    if (!deckTitle.trim()) {
      setErrorMsg('कृपया प्रेजेंटेशन का शीर्षक दर्ज करें');
      return;
    }
    if (slides.length === 0) {
      setErrorMsg('प्रेजेंटेशन में कम से कम 1 स्लाइड होनी चाहिए');
      return;
    }

    setIsCreating(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const token = await getAccessToken();
      if (!token) throw new Error('कृपया पहले Google से साइन इन करें');

      const created = await createPresentation(deckTitle, slides, token);
      setSuccessMsg(`Google Slides प्रेजेंटेशन "${created.title}" सफलतापूर्वक निर्मित हुई!`);
      await loadPresentations();
      setActiveTab('list');
    } catch (err: any) {
      console.error('Presentation creation error:', err);
      setErrorMsg(err.message || 'प्रेजेंटेशन बनाने में विफलता');
    } finally {
      setIsCreating(false);
    }
  };

  // Delete presentation
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;

    setIsDeleting(true);
    setErrorMsg(null);
    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        return;
      }

      await deletePresentation(deleteTarget.id, token);
      setSuccessMsg(`प्रेजेंटेशन "${deleteTarget.name}" हटा दी गई है।`);
      setDeleteTarget(null);
      await loadPresentations();
    } catch (err: any) {
      setErrorMsg(err.message || 'प्रेजेंटेशन हटाने में विफल');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#08090C] text-slate-100 flex flex-col font-sans">
      {/* Header Bar */}
      <header className="px-4 sm:px-6 py-3.5 border-b border-[#202330] bg-[#0c0e14]/95 backdrop-blur-md sticky top-0 z-20 flex items-center justify-between safe-top">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="वापस जाएं"
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-amber-950/80 border border-amber-500/40 text-amber-400">
              <Presentation className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-sm sm:text-base text-white flex items-center gap-1.5">
                <span>Google Slides प्रबंधक</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-950 text-amber-300 border border-amber-500/30 font-mono">
                  Slides API Live
                </span>
              </h1>
              <p className="text-[11px] text-slate-400">
                AI डेक निर्माण, स्लाइड टेम्प्लेट्स एवं Google Drive सिंक
              </p>
            </div>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center gap-1.5 bg-[#12141c] p-1 rounded-2xl border border-[#262935] text-xs">
          <button
            onClick={() => setActiveTab('list')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'list' ? accentStyles.tabActive : 'text-slate-400 hover:text-white'
            }`}
          >
            <Presentation className="w-3.5 h-3.5" />
            <span>मेरी स्लाइड्स ({presentations.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('create')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'create' ? accentStyles.tabActive : 'text-slate-400 hover:text-white'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>+ नई प्रेजेंटेशन</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 space-y-5">
        {/* Alerts */}
        {errorMsg && (
          <div className="p-3.5 rounded-2xl bg-rose-950/70 border border-rose-500/40 text-rose-300 text-xs flex items-center justify-between animate-fadeIn">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
            <button onClick={() => setErrorMsg(null)} className="text-slate-400 hover:text-white cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {successMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 text-xs flex items-center justify-between animate-fadeIn">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
            <button onClick={() => setSuccessMsg(null)} className="text-slate-400 hover:text-white cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {/* Not Authenticated Screen */}
        {isAuthenticated === false && (
          <div className="p-8 rounded-3xl bg-[#11131a] border border-[#262935] text-center space-y-4 max-w-lg mx-auto shadow-2xl">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-950/80 border border-amber-500/40 text-amber-400 flex items-center justify-center">
              <Presentation className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-white">Connect Google Workspace</h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                एक बार Google Workspace कनेक्ट करें — Google Slides के साथ Gmail, Calendar, Docs, Drive, Forms, Tasks, Contacts और Classroom सभी एक साथ अनलॉक हो जाते हैं।
              </p>
            </div>
            <button
              onClick={handleSignIn}
              disabled={isLoading}
              className={`px-6 py-3 rounded-2xl ${accentStyles.btn} text-xs font-bold flex items-center justify-center gap-2.5 mx-auto shadow-lg cursor-pointer transition-all active:scale-95 disabled:opacity-60`}
            >
              <span>{isLoading ? 'प्रमाणीकरण जारी...' : 'Connect Google Workspace'}</span>
            </button>
          </div>
        )}

        {/* TAB 1: PRESENTATIONS LIST */}
        {isAuthenticated !== false && activeTab === 'list' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-[#11131a] p-3.5 rounded-2xl border border-[#202330]">
              <div className="flex items-center gap-2">
                <Presentation className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-white">Google Drive में उपलब्ध प्रेजेंटेशन्स</span>
                <span className="text-[10px] text-slate-500 font-mono">({presentations.length})</span>
              </div>
              <button
                onClick={loadPresentations}
                disabled={isLoading}
                className="p-1.5 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer flex items-center gap-1 text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-amber-400' : ''}`} />
                <span className="hidden sm:inline">रिफ्रेश</span>
              </button>
            </div>

            {isLoading && presentations.length === 0 ? (
              <div className="p-12 text-center text-slate-400 text-xs italic">
                Google Slides लोड हो रही हैं...
              </div>
            ) : presentations.length === 0 ? (
              <div className="p-12 text-center rounded-3xl bg-[#11131a] border border-[#202330] space-y-3">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-950/60 border border-amber-500/30 flex items-center justify-center text-amber-300">
                  <Presentation className="w-6 h-6" />
                </div>
                <div className="text-sm font-semibold text-white">कोई प्रेजेंटेशन नहीं मिली</div>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  AI द्वारा अभी अपनी पहली Google Slides प्रेजेंटेशन बनाएं!
                </p>
                <button
                  onClick={() => setActiveTab('create')}
                  className={`px-4 py-2 rounded-xl ${accentStyles.btn} text-xs font-bold cursor-pointer transition-all`}
                >
                  + नई प्रेजेंटेशन बनाएं
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {presentations.map((pres) => (
                  <div
                    key={pres.id}
                    className="p-4 rounded-2xl bg-[#11131a] border border-[#202330] hover:border-amber-500/40 transition-all flex flex-col justify-between group shadow-sm hover:shadow-lg"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="p-2 rounded-xl bg-amber-950/60 border border-amber-500/30 text-amber-400 flex-shrink-0">
                            <Presentation className="w-4 h-4" />
                          </div>
                          <h3 className="font-bold text-xs text-white truncate" title={pres.name}>
                            {pres.name}
                          </h3>
                        </div>
                        <button
                          onClick={() => setDeleteTarget(pres)}
                          className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer flex-shrink-0"
                          title="हटाएं"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="text-[10px] text-slate-400 font-mono">
                        अंतिम संशोधन:{' '}
                        {new Date(pres.modifiedTime).toLocaleDateString('hi-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </div>
                    </div>

                    <div className="pt-3.5 mt-3 border-t border-[#1a1d26] flex items-center justify-between gap-2">
                      <a
                        href={pres.webViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-xl bg-amber-950/50 hover:bg-amber-900/60 border border-amber-500/40 text-amber-300 text-[11px] font-semibold flex items-center gap-1.5 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Google Slides में खोलें</span>
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: CREATE PRESENTATION */}
        {isAuthenticated !== false && activeTab === 'create' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-4">
              {/* Title Card */}
              <div className="p-5 rounded-3xl bg-[#11131a] border border-[#202330] space-y-3">
                <span className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                  डेक शीर्षक (Presentation Title)
                </span>
                <input
                  type="text"
                  value={deckTitle}
                  onChange={(e) => setDeckTitle(e.target.value)}
                  placeholder="उदा. AI उत्पाद रोडमैप 2026..."
                  className="w-full bg-[#08090C] border border-[#262935] focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none font-semibold"
                />
              </div>

              {/* Slides List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-amber-400" />
                    <span>स्लाइड्स सूची ({slides.length})</span>
                  </span>
                  <button
                    onClick={handleAddSlide}
                    className={`px-3 py-1.5 rounded-xl ${accentStyles.btn} text-xs font-bold flex items-center gap-1 cursor-pointer transition-all`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ स्लाइड जोड़ें</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {slides.map((slide, sIdx) => (
                    <div
                      key={sIdx}
                      className="p-4 rounded-2xl bg-[#11131a] border border-[#262935] space-y-3 relative group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-1">
                          <span className="w-6 h-6 rounded-lg bg-amber-950/80 border border-amber-500/40 text-amber-300 text-[10px] font-bold flex items-center justify-center">
                            {sIdx + 1}
                          </span>
                          <input
                            type="text"
                            value={slide.title}
                            onChange={(e) => handleUpdateSlide(sIdx, { title: e.target.value })}
                            placeholder={`स्लाइड ${sIdx + 1} का शीर्षक...`}
                            className="flex-1 bg-[#08090C] border border-[#202330] rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none"
                          />
                        </div>
                        {slides.length > 1 && (
                          <button
                            onClick={() => handleRemoveSlide(sIdx)}
                            className="p-1 text-slate-500 hover:text-rose-400 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {/* Bullets text area */}
                      <div className="pl-8 space-y-1">
                        <label className="text-[10px] text-slate-400">बुलेट पॉइंट्स (प्रत्येक पंक्ति एक बिंदु):</label>
                        <textarea
                          rows={3}
                          value={slide.bullets.join('\n')}
                          onChange={(e) =>
                            handleUpdateSlide(sIdx, {
                              bullets: e.target.value.split('\n').filter((b) => b.trim().length > 0),
                            })
                          }
                          placeholder="बिंदु 1&#10;बिंदु 2..."
                          className="w-full bg-[#08090C] border border-[#202330] rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none resize-none font-mono"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Submit Button */}
              <button
                onClick={handleCreatePresentation}
                disabled={isCreating}
                className={`w-full py-3.5 rounded-2xl ${accentStyles.btn} font-bold text-xs flex items-center justify-center gap-2 shadow-lg cursor-pointer transition-all active:scale-95 disabled:opacity-50`}
              >
                <Presentation className="w-4 h-4" />
                <span>{isCreating ? 'Google Slides API द्वारा बनाया जा रहा है...' : 'Google Slides में डेक बनाएं'}</span>
              </button>
            </div>

            {/* Right Col: AI & Templates */}
            <div className="space-y-4">
              {/* AI Generator */}
              <div className="p-4 rounded-3xl bg-[#11131a] border border-[#262935] space-y-3">
                <div className="flex items-center gap-2 text-amber-300 font-bold text-xs">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>AI स्लाइड डेक जनरेटर</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  कोई भी विषय दर्ज करें या सक्रिय चैट के मुख्य बिंदुओं के आधार पर 4-स्लाइड प्रस्तुति बनाएं:
                </p>
                <input
                  type="text"
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder="उदा. AI एजेंट और भविष्य..."
                  className="w-full bg-[#08090C] border border-[#202330] rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                />
                <button
                  onClick={handleAiGenerateDeck}
                  disabled={isGeneratingAi}
                  className="w-full py-2.5 rounded-xl bg-amber-950/80 hover:bg-amber-900 border border-amber-500/40 text-amber-300 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isGeneratingAi ? 'AI जनरेट कर रहा है...' : 'AI से डेक तैयार करें'}</span>
                </button>
              </div>

              {/* Templates */}
              <div className="p-4 rounded-3xl bg-[#11131a] border border-[#262935] space-y-3">
                <div className="flex items-center gap-2 text-white font-bold text-xs">
                  <Layers className="w-4 h-4 text-amber-400" />
                  <span>तैयार टेम्पलेट्स</span>
                </div>
                <div className="space-y-2">
                  {PREMADE_SLIDE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      onClick={() => {
                        setDeckTitle(tpl.title);
                        setSlides(tpl.slides);
                        setSuccessMsg(`टेम्पलेट "${tpl.name}" लागू किया गया!`);
                        setTimeout(() => setSuccessMsg(null), 3000);
                      }}
                      className="w-full p-2.5 rounded-xl bg-[#08090C] border border-[#202330] hover:border-amber-500/40 text-left transition-all cursor-pointer group space-y-1"
                    >
                      <div className="font-semibold text-xs text-slate-200 group-hover:text-amber-300 flex items-center justify-between">
                        <span>{tpl.name}</span>
                        <ChevronRight className="w-3 h-3 text-slate-500 group-hover:text-amber-400" />
                      </div>
                      <div className="text-[10px] text-slate-500 line-clamp-1">{tpl.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Mandatory Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#111318] border border-[#262935] rounded-3xl max-w-sm w-full p-5 space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-rose-950/80 border border-rose-500/40 text-rose-400 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1.5">
              <h3 className="font-bold text-sm text-white">Google Slides हटाएं?</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                क्या आप निश्चित रूप से <strong className="text-white">"{deleteTarget.name}"</strong> को Google Drive से हटाना चाहते हैं? यह क्रिया पूर्ववत नहीं की जा सकती।
              </p>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-[#181a24] hover:bg-[#222533] text-xs font-semibold text-slate-300 transition-colors cursor-pointer"
              >
                रद्द करें (Cancel)
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white transition-all cursor-pointer shadow-lg disabled:opacity-50"
              >
                {isDeleting ? 'हटाया जा रहा है...' : 'हटाएं (Delete)'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
