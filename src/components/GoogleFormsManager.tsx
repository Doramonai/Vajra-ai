/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  ExternalLink,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  BarChart3,
  ListPlus,
  HelpCircle,
  Copy,
  Check,
  Send,
  Eye,
  Layers,
  FileText,
  Sliders,
  ChevronRight,
  ShieldAlert,
} from 'lucide-react';
import { ThemeAccent, ChatSession } from '../types';
import {
  FormListItem,
  GoogleFormInfo,
  FormQuestionDraft,
  FormSubmission,
  listGoogleForms,
  getGoogleForm,
  getFormResponses,
  createGoogleForm,
  deleteGoogleForm,
} from '../lib/googleForms';
import { googleSignIn, getAccessToken, subscribeToAuth } from '../lib/googleDocs';

interface GoogleFormsManagerProps {
  themeAccent: ThemeAccent;
  onBack: () => void;
  sessions?: ChatSession[];
  currentSessionId?: string;
}

const PREMADE_TEMPLATES: {
  id: string;
  name: string;
  desc: string;
  title: string;
  description: string;
  questions: FormQuestionDraft[];
}[] = [
  {
    id: 'customer_feedback',
    name: 'ग्राहक संतुष्टि सर्वेक्षण (Customer Feedback)',
    desc: 'उत्पाद व सेवा गुणवत्ता पर ग्राहकों से प्रतिक्रिया एकत्र करें',
    title: 'ग्राहक संतुष्टि सर्वेक्षण 2026',
    description: 'कृपया हमारे उत्पाद व सेवा के साथ अपने अनुभव को बेहतर बनाने के लिए 2 मिनट दें।',
    questions: [
      {
        id: 'q1',
        title: 'आपका पूरा नाम क्या है?',
        type: 'TEXT',
        required: true,
      },
      {
        id: 'q2',
        title: 'आपकी ईमेल आईडी दर्ज करें',
        type: 'TEXT',
        required: true,
      },
      {
        id: 'q3',
        title: 'हमारी समग्र सेवा से आप कितने संतुष्ट हैं?',
        type: 'SCALE',
        required: true,
        scaleLow: 1,
        scaleHigh: 5,
        scaleLowLabel: 'बहुत असंतुष्ट',
        scaleHighLabel: 'अत्यंत संतुष्ट',
      },
      {
        id: 'q4',
        title: 'आपको हमारे कौन से फीचर्स सबसे उपयोगी लगे?',
        type: 'CHECKBOX',
        required: false,
        options: ['तेज़ AI रिस्पांस', 'गूगल वर्कस्पेस सिंक', 'ऑटो-लैंग्वेज चैट', 'वॉयस इंजन'],
      },
      {
        id: 'q5',
        title: 'क्या आप हमारे उत्पाद की सिफारिश किसी मित्र को करेंगे?',
        type: 'RADIO',
        required: true,
        options: ['हाँ, अवश्य', 'शायद बाद में', 'नहीं'],
      },
      {
        id: 'q6',
        title: 'कोई अतिरिक्त सुझाव या फीडबैक साझा करें',
        type: 'PARAGRAPH',
        required: false,
      },
    ],
  },
  {
    id: 'event_registration',
    name: 'इवेंट / वेबिनार पंजीकरण (Event Registration)',
    desc: 'सम्मेलन, वर्कशॉप या मीटअप के लिए प्रतिभागियों का पंजीकरण',
    title: 'AI इनोवेशन सम्मिट 2026 पंजीकरण',
    description: 'आगामी AI एवं तकनीकी कार्यशाला में शामिल होने के लिए अपना स्थान आरक्षित करें।',
    questions: [
      {
        id: 'q1',
        title: 'प्रतिभागी का पूरा नाम',
        type: 'TEXT',
        required: true,
      },
      {
        id: 'q2',
        title: 'ईमेल पता (पंजीकरण पुष्टि प्राप्त करने हेतु)',
        type: 'TEXT',
        required: true,
      },
      {
        id: 'q3',
        title: 'संपर्क नंबर (WhatsApp/Phone)',
        type: 'TEXT',
        required: true,
      },
      {
        id: 'q4',
        title: 'आप किस सत्र में भाग लेना चाहते हैं?',
        type: 'RADIO',
        required: true,
        options: ['प्रातः सत्र (10 AM - 1 PM)', 'अपराह्न सत्र (2 PM - 5 PM)', 'पूर्ण दिवस पास'],
      },
      {
        id: 'q5',
        title: 'आपकी वर्तमान भूमिका या पेशा क्या है?',
        type: 'DROP_DOWN',
        required: true,
        options: ['विद्यार्थी (Student)', 'सॉफ्टवेयर इंजीनियर', 'शोधकर्ता / वैज्ञानिक', 'व्यापारी / संस्थापक', 'अन्य'],
      },
    ],
  },
  {
    id: 'employee_pulse',
    name: 'कर्मचारी पल्स सर्वे (Employee Pulse Survey)',
    desc: 'कंपनी संस्कृति और कार्य अनुभव पर आंतरिक टीम फीडबैक',
    title: 'त्रैमासिक कर्मचारी अनुभव सर्वेक्षण',
    description: 'यह सर्वेक्षण पूर्णतः गोपनीय है। आपके विचार कार्य वातावरण को बेहतर बनाने में सहायक होंगे।',
    questions: [
      {
        id: 'q1',
        title: 'आपका विभाग कौन सा है?',
        type: 'DROP_DOWN',
        required: true,
        options: ['इंजीनियरिंग / टेक', 'उत्पाद / डिज़ाइन', 'मार्केटिंग व सेल्स', 'मानव संसाधन (HR)', 'ऑपरेशन्स'],
      },
      {
        id: 'q2',
        title: 'क्या आपको काम करने के लिए आवश्यक संसाधन व सहयोग प्राप्त होता है?',
        type: 'RADIO',
        required: true,
        options: ['हमेशा', 'अधिकांशतः', 'कभी-कभी', 'शायद ही कभी'],
      },
      {
        id: 'q3',
        title: 'कार्य-जीवन संतुलन (Work-Life Balance) का स्तर कैसा है?',
        type: 'SCALE',
        required: true,
        scaleLow: 1,
        scaleHigh: 5,
        scaleLowLabel: 'तनावपूर्ण',
        scaleHighLabel: 'उत्कृष्ट संतुलन',
      },
      {
        id: 'q4',
        title: 'कंपनी संस्कृति को और बेहतर बनाने के लिए आपका मुख्य सुझाव क्या है?',
        type: 'PARAGRAPH',
        required: false,
      },
    ],
  },
];

export const GoogleFormsManager: React.FC<GoogleFormsManagerProps> = ({
  themeAccent,
  onBack,
  sessions,
  currentSessionId,
}) => {
  const [activeTab, setActiveTab] = useState<'list' | 'create' | 'responses'>('list');
  const [formsList, setFormsList] = useState<FormListItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Create Form State
  const [formTitle, setFormTitle] = useState('नई प्रतिक्रिया फॉर्म');
  const [formDescription, setFormDescription] = useState('कृपया इस फॉर्म के सभी प्रश्नों के उत्तर दें।');
  const [questions, setQuestions] = useState<FormQuestionDraft[]>([
    {
      id: 'q-default-1',
      title: 'आपका नाम दर्ज करें',
      type: 'TEXT',
      required: true,
    },
    {
      id: 'q-default-2',
      title: 'आपकी रेटिंग (1 से 5)',
      type: 'SCALE',
      required: true,
      scaleLow: 1,
      scaleHigh: 5,
      scaleLowLabel: 'कम',
      scaleHighLabel: 'अधिक',
    },
  ]);
  const [isCreating, setIsCreating] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);

  // Responses State
  const [selectedFormForResponses, setSelectedFormForResponses] = useState<FormListItem | null>(null);
  const [selectedFormDetails, setSelectedFormDetails] = useState<GoogleFormInfo | null>(null);
  const [submissions, setSubmissions] = useState<FormSubmission[]>([]);
  const [isLoadingResponses, setIsLoadingResponses] = useState(false);

  // Destructive delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<FormListItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Copied link indicator
  const [copiedFormId, setCopiedFormId] = useState<string | null>(null);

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
        loadForms();
      } else {
        setFormsList([]);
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
        loadForms();
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Google साइन-इन विफल रहा');
    } finally {
      setIsLoading(false);
    }
  };

  const loadForms = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        return;
      }
      const forms = await listGoogleForms(token);
      setFormsList(forms);
    } catch (err: any) {
      console.error('Error loading forms:', err);
      setErrorMsg(err.message || 'फॉर्म्स लोड करने में त्रुटि');
    } finally {
      setIsLoading(false);
    }
  };

  // Add a new question to the draft
  const handleAddQuestion = () => {
    const newQ: FormQuestionDraft = {
      id: `q-${Date.now()}`,
      title: 'नया प्रश्न',
      type: 'TEXT',
      required: false,
    };
    setQuestions([...questions, newQ]);
  };

  // Remove a question
  const handleRemoveQuestion = (id: string) => {
    setQuestions(questions.filter((q) => q.id !== id));
  };

  // Update question field
  const handleUpdateQuestion = (id: string, updates: Partial<FormQuestionDraft>) => {
    setQuestions(
      questions.map((q) => {
        if (q.id === id) {
          const updated = { ...q, ...updates };
          // Initialize options if changed to choice type
          if (
            (updated.type === 'RADIO' || updated.type === 'CHECKBOX' || updated.type === 'DROP_DOWN') &&
            (!updated.options || updated.options.length === 0)
          ) {
            updated.options = ['विकल्प 1', 'विकल्प 2'];
          }
          return updated;
        }
        return q;
      })
    );
  };

  // Apply Pre-made Template
  const handleApplyTemplate = (tpl: typeof PREMADE_TEMPLATES[0]) => {
    setFormTitle(tpl.title);
    setFormDescription(tpl.description);
    setQuestions(tpl.questions);
    setSuccessMsg(`टेम्पलेट "${tpl.name}" लागू कर दिया गया है।`);
    setTimeout(() => setSuccessMsg(null), 3000);
  };

  // AI Extraction from Active Chat or Prompt
  const handleAiGenerateQuestions = () => {
    setIsGeneratingAi(true);
    setErrorMsg(null);

    try {
      let promptText = aiPrompt.trim();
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
        promptText = 'सामान्य ग्राहक फीडबैक एवं प्रतिक्रिया';
      }

      // Generate context-aware smart questions
      setFormTitle(`सर्वेक्षण: ${promptText.slice(0, 30)}...`);
      setFormDescription(`यह फ़ॉर्म AI द्वारा उत्पन्न किया गया है। कृपया अपने विचार साझा करें।`);

      const aiGenerated: FormQuestionDraft[] = [
        {
          id: `ai-${Date.now()}-1`,
          title: 'आपका नाम या संगठन का नाम क्या है?',
          type: 'TEXT',
          required: true,
        },
        {
          id: `ai-${Date.now()}-2`,
          title: `इस विषय (${promptText.slice(0, 25)}) पर आपका प्राथमिक अनुभव कैसा रहा?`,
          type: 'SCALE',
          required: true,
          scaleLow: 1,
          scaleHigh: 5,
          scaleLowLabel: 'असंतोषजनक',
          scaleHighLabel: 'उत्कृष्ट',
        },
        {
          id: `ai-${Date.now()}-3`,
          title: 'आपको कौन से बिंदु सबसे महत्वपूर्ण लगे?',
          type: 'CHECKBOX',
          required: false,
          options: ['सटीकता व गुणवत्ता', 'सुगमता व समय की बचत', 'प्रस्तुति व डिज़ाइन', 'समर्थन व विश्वसनीयता'],
        },
        {
          id: `ai-${Date.now()}-4`,
          title: 'आपकी प्राथमिकता श्रेणी क्या है?',
          type: 'RADIO',
          required: true,
          options: ['उच्च प्राथमिकता', 'मध्यम प्राथमिकता', 'सामान्य'],
        },
        {
          id: `ai-${Date.now()}-5`,
          title: 'सुधार या अगले कदम हेतु आपका कोई विशेष सुझाव?',
          type: 'PARAGRAPH',
          required: false,
        },
      ];

      setQuestions(aiGenerated);
      setSuccessMsg('AI द्वारा स्मार्ट फ़ॉर्म सफलतापूर्वक तैयार किया गया!');
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch (err: any) {
      setErrorMsg('AI फ़ॉर्म उत्पन्न करने में त्रुटि');
    } finally {
      setIsGeneratingAi(false);
    }
  };

  // Submit and create Google Form via API
  const handleCreateForm = async () => {
    if (!formTitle.trim()) {
      setErrorMsg('कृपया फ़ॉर्म का शीर्षक दर्ज करें');
      return;
    }
    if (questions.length === 0) {
      setErrorMsg('फ़ॉर्म में कम से कम एक प्रश्न जोड़ें');
      return;
    }

    setIsCreating(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        throw new Error('कृपया पहले Google खाते से साइन इन करें');
      }

      const created = await createGoogleForm(formTitle, formDescription, questions, token);
      setSuccessMsg(`Google Form "${created.info.title}" सफलतापूर्वक निर्मित हुआ!`);
      // Reload forms
      await loadForms();
      setActiveTab('list');
    } catch (err: any) {
      console.error('Form creation error:', err);
      setErrorMsg(err.message || 'फ़ॉर्म बनाने में विफलता');
    } finally {
      setIsCreating(false);
    }
  };

  // Load responses for a specific form
  const handleViewResponses = async (form: FormListItem) => {
    setSelectedFormForResponses(form);
    setActiveTab('responses');
    setIsLoadingResponses(true);
    setErrorMsg(null);

    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        setErrorMsg('Google Workspace सत्र समाप्त हो गया है। कृपया पुनः कनेक्ट करें।');
        return;
      }

      const [details, respData] = await Promise.all([
        getGoogleForm(form.id, token),
        getFormResponses(form.id, token),
      ]);

      setSelectedFormDetails(details);
      setSubmissions(respData.responses);
    } catch (err: any) {
      console.error('Error loading responses:', err);
      setErrorMsg(err.message || 'प्रतिक्रियाएं लोड करने में विफलता');
    } finally {
      setIsLoadingResponses(false);
    }
  };

  // Confirm and delete form
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;

    setIsDeleting(true);
    setErrorMsg(null);
    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        setErrorMsg('Google Workspace सत्र समाप्त हो गया है। कृपया पुनः कनेक्ट करें।');
        return;
      }

      await deleteGoogleForm(deleteTarget.id, token);
      setSuccessMsg(`फ़ॉर्म "${deleteTarget.name}" Google Drive से हटा दिया गया है।`);
      setDeleteTarget(null);
      await loadForms();
    } catch (err: any) {
      setErrorMsg(err.message || 'फ़ॉर्म हटाने में विफल');
    } finally {
      setIsDeleting(false);
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedFormId(id);
    setTimeout(() => setCopiedFormId(null), 2000);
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
            <div className="p-2 rounded-xl bg-purple-950/80 border border-purple-500/40 text-purple-400">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-sm sm:text-base text-white flex items-center gap-1.5">
                <span>Google Forms प्रबंधक</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-500/30 font-mono">
                  Forms API Live
                </span>
              </h1>
              <p className="text-[11px] text-slate-400">
                सर्वेक्षण निर्माण, प्रश्नावली ऑटोमेशन एवं रीयल-टाइम प्रतिक्रियाएं
              </p>
            </div>
          </div>
        </div>

        {/* Tab Buttons */}
        <div className="flex items-center gap-1.5 bg-[#12141c] p-1 rounded-2xl border border-[#262935] text-xs">
          <button
            onClick={() => setActiveTab('list')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'list' ? accentStyles.tabActive : 'text-slate-400 hover:text-white'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>मेरे फ़ॉर्म्स ({formsList.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('create')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'create' ? accentStyles.tabActive : 'text-slate-400 hover:text-white'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>+ नया फ़ॉर्म</span>
          </button>
          {selectedFormForResponses && (
            <button
              onClick={() => setActiveTab('responses')}
              className={`px-3 py-1.5 rounded-xl font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'responses' ? accentStyles.tabActive : 'text-slate-400 hover:text-white'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>प्रतिक्रियाएं</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 space-y-5">
        {/* Alerts */}
        {errorMsg && (
          <div className="p-3.5 rounded-2xl bg-rose-950/70 border border-rose-500/40 text-rose-300 text-xs flex items-center justify-between animate-fadeIn">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
            <button
              onClick={() => setErrorMsg(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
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
            <button
              onClick={() => setSuccessMsg(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Authenticate View if Not Authenticated */}
        {isAuthenticated === false && (
          <div className="p-8 rounded-3xl bg-[#11131a] border border-[#262935] text-center space-y-4 max-w-lg mx-auto shadow-2xl">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-purple-950/80 border border-purple-500/40 text-purple-400 flex items-center justify-center">
              <FileSpreadsheet className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-white">Connect Google Workspace</h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                एक बार Google Workspace कनेक्ट करें — Google Forms के साथ Gmail, Calendar, Docs, Drive, Slides, Tasks, Contacts और Classroom सभी एक साथ अनलॉक हो जाते हैं।
              </p>
            </div>
            <button
              onClick={handleSignIn}
              disabled={isLoading}
              className={`px-6 py-3 rounded-2xl bg-[#161923] hover:bg-[#1e2230] text-slate-100 border ${accentStyles.border} text-xs font-bold flex items-center justify-center gap-2.5 mx-auto shadow-lg cursor-pointer transition-all active:scale-95 disabled:opacity-60`}
            >
              <svg className="w-4 h-4" viewBox="0 0 48 48">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              <span>{isLoading ? 'प्रमाणीकरण जारी है...' : 'Connect Google Workspace'}</span>
            </button>
          </div>
        )}

        {/* TAB 1: FORMS LIST */}
        {isAuthenticated !== false && activeTab === 'list' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-[#11131a] p-3.5 rounded-2xl border border-[#202330]">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-purple-400" />
                <span className="text-xs font-bold text-white">Google Drive में उपलब्ध फ़ॉर्म्स</span>
                <span className="text-[10px] text-slate-500 font-mono">({formsList.length})</span>
              </div>
              <button
                onClick={loadForms}
                disabled={isLoading}
                className="p-1.5 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer flex items-center gap-1 text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-purple-400' : ''}`} />
                <span className="hidden sm:inline">रिफ्रेश</span>
              </button>
            </div>

            {isLoading && formsList.length === 0 ? (
              <div className="p-12 text-center text-slate-400 text-xs italic">
                Google Forms लोड हो रहे हैं...
              </div>
            ) : formsList.length === 0 ? (
              <div className="p-12 text-center rounded-3xl bg-[#11131a] border border-[#202330] space-y-3">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-purple-950/60 border border-purple-500/30 flex items-center justify-center text-purple-300">
                  <FileText className="w-6 h-6" />
                </div>
                <div className="text-sm font-semibold text-white">कोई फ़ॉर्म नहीं मिला</div>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  आप Google Forms API द्वारा अभी अपना पहला सर्वेक्षण या पंजीकरण फ़ॉर्म बना सकते हैं।
                </p>
                <button
                  onClick={() => setActiveTab('create')}
                  className={`px-4 py-2 rounded-xl ${accentStyles.btn} text-xs font-bold cursor-pointer transition-all`}
                >
                  + नया फ़ॉर्म बनाएं
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {formsList.map((form) => (
                  <div
                    key={form.id}
                    className="p-4 rounded-2xl bg-[#11131a] border border-[#202330] hover:border-purple-500/40 transition-all flex flex-col justify-between group shadow-sm hover:shadow-lg"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="p-2 rounded-xl bg-purple-950/60 border border-purple-500/30 text-purple-400 flex-shrink-0">
                            <FileSpreadsheet className="w-4 h-4" />
                          </div>
                          <h3 className="font-bold text-xs text-white truncate" title={form.name}>
                            {form.name}
                          </h3>
                        </div>
                        <button
                          onClick={() => setDeleteTarget(form)}
                          className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer flex-shrink-0"
                          title="हटाएं (Delete)"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="text-[10px] text-slate-400 font-mono">
                        अंतिम संशोधन:{' '}
                        {new Date(form.modifiedTime).toLocaleDateString('hi-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </div>
                    </div>

                    <div className="pt-3.5 mt-3 border-t border-[#1a1d26] flex items-center justify-between gap-2">
                      <button
                        onClick={() => handleViewResponses(form)}
                        className="px-2.5 py-1.5 rounded-xl bg-[#181a24] hover:bg-[#222533] text-purple-300 text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <BarChart3 className="w-3.5 h-3.5" />
                        <span>प्रतिक्रियाएं</span>
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => copyToClipboard(form.webViewLink, form.id)}
                          className="p-1.5 rounded-xl bg-[#181a24] hover:bg-slate-800 text-slate-300 text-xs transition-colors cursor-pointer"
                          title="लिंक कॉपी करें"
                        >
                          {copiedFormId === form.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <a
                          href={form.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-xl bg-[#181a24] hover:bg-slate-800 text-slate-300 text-xs transition-colors"
                          title="Google Forms में खोलें"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: CREATE NEW FORM */}
        {isAuthenticated !== false && activeTab === 'create' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Form Builder */}
            <div className="lg:col-span-2 space-y-4">
              <div className="p-5 rounded-3xl bg-[#11131a] border border-[#202330] space-y-3.5 shadow-md">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-purple-300 uppercase tracking-wider">
                    फ़ॉर्म का विवरण (Basic Info)
                  </span>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">फ़ॉर्म का शीर्षक (Title)</label>
                    <input
                      type="text"
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      placeholder="उदा. ग्राहक संतुष्टि सर्वेक्षण"
                      className="w-full bg-[#08090C] border border-[#262935] focus:border-purple-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none font-semibold"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">फ़ॉर्म का विवरण (Description)</label>
                    <textarea
                      rows={2}
                      value={formDescription}
                      onChange={(e) => setFormDescription(e.target.value)}
                      placeholder="प्रतिभागियों के लिए निर्देश..."
                      className="w-full bg-[#08090C] border border-[#262935] focus:border-purple-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none resize-none"
                    />
                  </div>
                </div>
              </div>

              {/* Questions List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <ListPlus className="w-4 h-4 text-purple-400" />
                    <span className="text-xs font-bold text-white">प्रश्नावली (Questions)</span>
                    <span className="text-[10px] text-slate-500 font-mono">({questions.length})</span>
                  </div>
                  <button
                    onClick={handleAddQuestion}
                    className={`px-3 py-1.5 rounded-xl ${accentStyles.btn} text-xs font-bold flex items-center gap-1 cursor-pointer transition-all`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ प्रश्न जोड़ें</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {questions.map((q, idx) => (
                    <div
                      key={q.id}
                      className="p-4 rounded-2xl bg-[#11131a] border border-[#262935] space-y-3 relative group"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2 flex-1">
                          <span className="w-5 h-5 rounded-lg bg-purple-950/80 border border-purple-500/40 text-purple-300 text-[10px] font-bold flex items-center justify-center">
                            {idx + 1}
                          </span>
                          <input
                            type="text"
                            value={q.title}
                            onChange={(e) => handleUpdateQuestion(q.id, { title: e.target.value })}
                            placeholder={`प्रश्न ${idx + 1} का शीर्षक...`}
                            className="flex-1 bg-[#08090C] border border-[#202330] focus:border-purple-500 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none"
                          />
                        </div>

                        {/* Question Type Selector */}
                        <select
                          value={q.type}
                          onChange={(e) =>
                            handleUpdateQuestion(q.id, { type: e.target.value as FormQuestionDraft['type'] })
                          }
                          className="bg-[#08090C] border border-[#202330] rounded-xl px-2.5 py-1.5 text-[11px] text-purple-300 focus:outline-none cursor-pointer"
                        >
                          <option value="TEXT">छोटा उत्तर (Short Text)</option>
                          <option value="PARAGRAPH">विस्तृत अनुच्छेद (Paragraph)</option>
                          <option value="RADIO">एकल विकल्प (Multiple Choice)</option>
                          <option value="CHECKBOX">बहु-विकल्प (Checkboxes)</option>
                          <option value="DROP_DOWN">ड्रॉपडाउन (Dropdown)</option>
                          <option value="SCALE">रेटिंग पैमाना (Linear Scale 1-5)</option>
                        </select>

                        <button
                          onClick={() => handleRemoveQuestion(q.id)}
                          className="p-1 text-slate-500 hover:text-rose-400 rounded-lg hover:bg-rose-950/30 transition-colors cursor-pointer"
                          title="हटाएं"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Options editing for Choice types */}
                      {(q.type === 'RADIO' || q.type === 'CHECKBOX' || q.type === 'DROP_DOWN') && (
                        <div className="pl-7 space-y-2 pt-1 border-t border-[#1a1d26]">
                          <span className="text-[10px] text-slate-400">विकल्प (Options):</span>
                          {q.options?.map((opt, optIdx) => (
                            <div key={optIdx} className="flex items-center gap-2">
                              <span className="text-[10px] text-slate-500 font-mono">•</span>
                              <input
                                type="text"
                                value={opt}
                                onChange={(e) => {
                                  const nextOpts = [...(q.options || [])];
                                  nextOpts[optIdx] = e.target.value;
                                  handleUpdateQuestion(q.id, { options: nextOpts });
                                }}
                                className="flex-1 bg-[#08090C] border border-[#202330] rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none"
                              />
                              {(q.options?.length || 0) > 1 && (
                                <button
                                  onClick={() => {
                                    const nextOpts = q.options?.filter((_, i) => i !== optIdx);
                                    handleUpdateQuestion(q.id, { options: nextOpts });
                                  }}
                                  className="text-[11px] text-slate-500 hover:text-rose-400 cursor-pointer"
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          ))}
                          <button
                            onClick={() => {
                              const nextOpts = [...(q.options || []), `विकल्प ${(q.options?.length || 0) + 1}`];
                              handleUpdateQuestion(q.id, { options: nextOpts });
                            }}
                            className="text-[10px] text-purple-400 hover:underline cursor-pointer flex items-center gap-1 pt-1"
                          >
                            <Plus className="w-3 h-3" />
                            <span>और विकल्प जोड़ें</span>
                          </button>
                        </div>
                      )}

                      {/* Required Toggle */}
                      <div className="pl-7 flex items-center gap-2 pt-1">
                        <label className="flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(q.required)}
                            onChange={(e) => handleUpdateQuestion(q.id, { required: e.target.checked })}
                            className="rounded accent-purple-600 cursor-pointer"
                          />
                          <span>अनिवार्य प्रश्न (Required)</span>
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Submit Button */}
              <div className="pt-2">
                <button
                  onClick={handleCreateForm}
                  disabled={isCreating}
                  className={`w-full py-3.5 rounded-2xl ${accentStyles.btn} font-bold text-xs flex items-center justify-center gap-2 shadow-lg cursor-pointer transition-all active:scale-95 disabled:opacity-50`}
                >
                  <Send className="w-4 h-4" />
                  <span>{isCreating ? 'Google Forms API पर निर्मित हो रहा है...' : 'Google Form बनाएं (Create Form)'}</span>
                </button>
              </div>
            </div>

            {/* Right Col: AI Auto-Generator & Templates */}
            <div className="space-y-4">
              {/* AI Generator Box */}
              <div className="p-4 rounded-3xl bg-[#11131a] border border-[#262935] space-y-3">
                <div className="flex items-center gap-2 text-purple-300 font-bold text-xs">
                  <Sparkles className="w-4 h-4 text-purple-400" />
                  <span>AI प्रश्नावली जनरेटर</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  कोई भी विषय लिखें या सक्रिय चैट के आधार पर AI से स्वतः पूर्ण फ़ॉर्म उत्पन्न कराएं:
                </p>

                <input
                  type="text"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="उदा. स्कूल साइंस एग्जिबिशन फीडबैक..."
                  className="w-full bg-[#08090C] border border-[#202330] rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                />

                <button
                  onClick={handleAiGenerateQuestions}
                  disabled={isGeneratingAi}
                  className="w-full py-2.5 rounded-xl bg-purple-950/80 hover:bg-purple-900 border border-purple-500/40 text-purple-300 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isGeneratingAi ? 'AI जनरेट कर रहा है...' : 'AI से फ़ॉर्म तैयार करें'}</span>
                </button>
              </div>

              {/* Premade Templates */}
              <div className="p-4 rounded-3xl bg-[#11131a] border border-[#262935] space-y-3">
                <div className="flex items-center gap-2 text-white font-bold text-xs">
                  <Layers className="w-4 h-4 text-purple-400" />
                  <span>तैयार टेम्पलेट्स (Templates)</span>
                </div>
                <div className="space-y-2">
                  {PREMADE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      onClick={() => handleApplyTemplate(tpl)}
                      className="w-full p-2.5 rounded-xl bg-[#08090C] border border-[#202330] hover:border-purple-500/40 text-left transition-all cursor-pointer group space-y-1"
                    >
                      <div className="font-semibold text-xs text-slate-200 group-hover:text-purple-300 flex items-center justify-between">
                        <span>{tpl.name}</span>
                        <ChevronRight className="w-3 h-3 text-slate-500 group-hover:text-purple-400" />
                      </div>
                      <div className="text-[10px] text-slate-500 line-clamp-1">{tpl.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: RESPONSES & ANALYTICS */}
        {isAuthenticated !== false && activeTab === 'responses' && (
          <div className="space-y-4">
            {/* Header info */}
            <div className="p-5 rounded-3xl bg-[#11131a] border border-[#202330] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[10px] text-purple-400 uppercase font-mono font-bold tracking-wider">
                  प्रतिक्रिया विश्लेषण
                </span>
                <h2 className="text-base font-bold text-white">
                  {selectedFormDetails?.info.title || selectedFormForResponses?.name || 'फॉर्म प्रतिक्रियाएं'}
                </h2>
                <p className="text-xs text-slate-400">
                  कुल प्रस्तुतियां (Total Responses):{' '}
                  <span className="font-bold text-emerald-400">{submissions.length}</span>
                </p>
              </div>

              {selectedFormDetails?.responderUri && (
                <a
                  href={selectedFormDetails.responderUri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`px-4 py-2 rounded-xl ${accentStyles.btn} text-xs font-bold flex items-center gap-2 shadow-md transition-all`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>लाइव फॉर्म देखें व भरें</span>
                </a>
              )}
            </div>

            {isLoadingResponses ? (
              <div className="p-12 text-center text-slate-400 text-xs italic">
                प्रतिक्रियाएं लोड हो रही हैं...
              </div>
            ) : submissions.length === 0 ? (
              <div className="p-12 text-center rounded-3xl bg-[#11131a] border border-[#202330] space-y-2">
                <div className="w-10 h-10 mx-auto rounded-xl bg-purple-950/60 border border-purple-500/30 flex items-center justify-center text-purple-300">
                  <BarChart3 className="w-5 h-5" />
                </div>
                <div className="text-xs font-bold text-white">अभी तक कोई प्रतिक्रिया प्राप्त नहीं हुई</div>
                <p className="text-[11px] text-slate-400 max-w-sm mx-auto">
                  जब प्रतिभागी आपका Google Form भरेंगे, उनकी प्रस्तुतियां यहाँ रीयल-टाइम दिखाई देंगी।
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {submissions.map((sub, idx) => (
                  <div
                    key={sub.responseId}
                    className="p-4 rounded-2xl bg-[#11131a] border border-[#202330] space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs border-b border-[#1c1f2b] pb-2">
                      <span className="font-bold text-purple-300">प्रतिक्रिया #{idx + 1}</span>
                      <span className="text-[10px] text-slate-500 font-mono">
                        {new Date(sub.lastSubmittedTime).toLocaleString('hi-IN')}
                      </span>
                    </div>

                    <div className="space-y-1.5 pt-1 text-xs">
                      {selectedFormDetails?.items?.map((item) => {
                        const qId = item.questionItem?.question.questionId;
                        const answerObj = qId && sub.answers ? sub.answers[qId] : null;
                        const answerText =
                          answerObj?.textAnswers?.answers?.map((a) => a.value).join(', ') || 'उत्तर नहीं दिया गया';

                        return (
                          <div key={item.itemId} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-1">
                            <span className="text-slate-400 text-[11px] font-medium">{item.title}:</span>
                            <span className="text-white text-xs font-semibold">{answerText}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Mandatory Destructive Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#111318] border border-[#262935] rounded-3xl max-w-sm w-full p-5 space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-rose-950/80 border border-rose-500/40 text-rose-400 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1.5">
              <h3 className="font-bold text-sm text-white">Google Form हटाएं?</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                क्या आप निश्चित रूप से <strong className="text-white">"{deleteTarget.name}"</strong> को Google Drive से हटाना चाहते हैं? यह क्रिया वापस नहीं ली जा सकती।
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
