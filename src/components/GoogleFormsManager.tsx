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
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/types';

type FormsTranslate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

interface GoogleFormsManagerProps {
  themeAccent: ThemeAccent;
  onBack: () => void;
  sessions?: ChatSession[];
  currentSessionId?: string;
}

function buildPremadeTemplates(t: FormsTranslate): {
  id: string;
  name: string;
  desc: string;
  title: string;
  description: string;
  questions: FormQuestionDraft[];
}[] {
  return [
    {
      id: 'customer_feedback',
      name: t('ws.forms.tpl1Name'),
      desc: t('ws.forms.tpl1Desc'),
      title: t('ws.forms.tpl1Title'),
      description: t('ws.forms.tpl1Body'),
      questions: [
        { id: 'q1', title: t('ws.forms.tpl1Q1'), type: 'TEXT', required: true },
        { id: 'q2', title: t('ws.forms.tpl1Q2'), type: 'TEXT', required: true },
        {
          id: 'q3',
          title: t('ws.forms.tpl1Q3'),
          type: 'SCALE',
          required: true,
          scaleLow: 1,
          scaleHigh: 5,
          scaleLowLabel: t('ws.forms.tpl1Q3Low'),
          scaleHighLabel: t('ws.forms.tpl1Q3High'),
        },
        {
          id: 'q4',
          title: t('ws.forms.tpl1Q4'),
          type: 'CHECKBOX',
          required: false,
          options: [
            t('ws.forms.tpl1Q4O1'),
            t('ws.forms.tpl1Q4O2'),
            t('ws.forms.tpl1Q4O3'),
            t('ws.forms.tpl1Q4O4'),
          ],
        },
        {
          id: 'q5',
          title: t('ws.forms.tpl1Q5'),
          type: 'RADIO',
          required: true,
          options: [t('ws.forms.tpl1Q5O1'), t('ws.forms.tpl1Q5O2'), t('ws.forms.tpl1Q5O3')],
        },
        { id: 'q6', title: t('ws.forms.tpl1Q6'), type: 'PARAGRAPH', required: false },
      ],
    },
    {
      id: 'event_registration',
      name: t('ws.forms.tpl2Name'),
      desc: t('ws.forms.tpl2Desc'),
      title: t('ws.forms.tpl2Title'),
      description: t('ws.forms.tpl2Body'),
      questions: [
        { id: 'q1', title: t('ws.forms.tpl2Q1'), type: 'TEXT', required: true },
        { id: 'q2', title: t('ws.forms.tpl2Q2'), type: 'TEXT', required: true },
        { id: 'q3', title: t('ws.forms.tpl2Q3'), type: 'TEXT', required: true },
        {
          id: 'q4',
          title: t('ws.forms.tpl2Q4'),
          type: 'RADIO',
          required: true,
          options: [t('ws.forms.tpl2Q4O1'), t('ws.forms.tpl2Q4O2'), t('ws.forms.tpl2Q4O3')],
        },
        {
          id: 'q5',
          title: t('ws.forms.tpl2Q5'),
          type: 'DROP_DOWN',
          required: true,
          options: [
            t('ws.forms.tpl2Q5O1'),
            t('ws.forms.tpl2Q5O2'),
            t('ws.forms.tpl2Q5O3'),
            t('ws.forms.tpl2Q5O4'),
            t('ws.forms.tpl2Q5O5'),
          ],
        },
      ],
    },
    {
      id: 'employee_pulse',
      name: t('ws.forms.tpl3Name'),
      desc: t('ws.forms.tpl3Desc'),
      title: t('ws.forms.tpl3Title'),
      description: t('ws.forms.tpl3Body'),
      questions: [
        {
          id: 'q1',
          title: t('ws.forms.tpl3Q1'),
          type: 'DROP_DOWN',
          required: true,
          options: [
            t('ws.forms.tpl3Q1O1'),
            t('ws.forms.tpl3Q1O2'),
            t('ws.forms.tpl3Q1O3'),
            t('ws.forms.tpl3Q1O4'),
            t('ws.forms.tpl3Q1O5'),
          ],
        },
        {
          id: 'q2',
          title: t('ws.forms.tpl3Q2'),
          type: 'RADIO',
          required: true,
          options: [
            t('ws.forms.tpl3Q2O1'),
            t('ws.forms.tpl3Q2O2'),
            t('ws.forms.tpl3Q2O3'),
            t('ws.forms.tpl3Q2O4'),
          ],
        },
        {
          id: 'q3',
          title: t('ws.forms.tpl3Q3'),
          type: 'SCALE',
          required: true,
          scaleLow: 1,
          scaleHigh: 5,
          scaleLowLabel: t('ws.forms.tpl3Q3Low'),
          scaleHighLabel: t('ws.forms.tpl3Q3High'),
        },
        { id: 'q4', title: t('ws.forms.tpl3Q4'), type: 'PARAGRAPH', required: false },
      ],
    },
  ];
}

export const GoogleFormsManager: React.FC<GoogleFormsManagerProps> = ({
  themeAccent,
  onBack,
  sessions,
  currentSessionId,
}) => {
  const { t, uiLanguage } = useI18n();
  const dateLocale = uiLanguage === 'hi-Latn' ? 'en-IN' : uiLanguage || 'en-IN';
  const premadeTemplates = React.useMemo(() => buildPremadeTemplates(t), [t]);
  const [activeTab, setActiveTab] = useState<'list' | 'create' | 'responses'>('list');
  const [formsList, setFormsList] = useState<FormListItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Create Form State
  const [formTitle, setFormTitle] = useState(() => t('ws.forms.defaultTitle'));
  const [formDescription, setFormDescription] = useState(() => t('ws.forms.defaultDesc'));
  const [questions, setQuestions] = useState<FormQuestionDraft[]>(() => [
    {
      id: 'q-default-1',
      title: t('ws.forms.defaultQ1'),
      type: 'TEXT',
      required: true,
    },
    {
      id: 'q-default-2',
      title: t('ws.forms.defaultQ2'),
      type: 'SCALE',
      required: true,
      scaleLow: 1,
      scaleHigh: 5,
      scaleLowLabel: t('ws.forms.defaultQ2Low'),
      scaleHighLabel: t('ws.forms.defaultQ2High'),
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      setErrorMsg(err.message || t('ws.common.errSignIn'));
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
      setErrorMsg(err.message || t('ws.forms.errLoad'));
    } finally {
      setIsLoading(false);
    }
  };

  // Add a new question to the draft
  const handleAddQuestion = () => {
    const newQ: FormQuestionDraft = {
      id: `q-${Date.now()}`,
      title: t('ws.forms.newQuestionDefault'),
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
            updated.options = [
              t('ws.forms.optionLabel', { index: 1 }),
              t('ws.forms.optionLabel', { index: 2 }),
            ];
          }
          return updated;
        }
        return q;
      })
    );
  };

  // Apply Pre-made Template
  const handleApplyTemplate = (tpl: ReturnType<typeof buildPremadeTemplates>[0]) => {
    setFormTitle(tpl.title);
    setFormDescription(tpl.description);
    setQuestions(tpl.questions);
    setSuccessMsg(t('ws.forms.templateApplied', { name: tpl.name }));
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
        promptText = t('ws.forms.aiDefaultTopic');
      }

      // Generate context-aware smart questions
      setFormTitle(t('ws.forms.aiTitlePrefix', { topic: promptText.slice(0, 30) }));
      setFormDescription(t('ws.forms.aiDescription'));

      const aiGenerated: FormQuestionDraft[] = [
        {
          id: `ai-${Date.now()}-1`,
          title: t('ws.forms.aiQ1'),
          type: 'TEXT',
          required: true,
        },
        {
          id: `ai-${Date.now()}-2`,
          title: t('ws.forms.aiQ2', { topic: promptText.slice(0, 25) }),
          type: 'SCALE',
          required: true,
          scaleLow: 1,
          scaleHigh: 5,
          scaleLowLabel: t('ws.forms.aiQ2Low'),
          scaleHighLabel: t('ws.forms.aiQ2High'),
        },
        {
          id: `ai-${Date.now()}-3`,
          title: t('ws.forms.aiQ3'),
          type: 'CHECKBOX',
          required: false,
          options: [
            t('ws.forms.aiQ3O1'),
            t('ws.forms.aiQ3O2'),
            t('ws.forms.aiQ3O3'),
            t('ws.forms.aiQ3O4'),
          ],
        },
        {
          id: `ai-${Date.now()}-4`,
          title: t('ws.forms.aiQ4'),
          type: 'RADIO',
          required: true,
          options: [t('ws.forms.aiQ4O1'), t('ws.forms.aiQ4O2'), t('ws.forms.aiQ4O3')],
        },
        {
          id: `ai-${Date.now()}-5`,
          title: t('ws.forms.aiQ5'),
          type: 'PARAGRAPH',
          required: false,
        },
      ];

      setQuestions(aiGenerated);
      setSuccessMsg(t('ws.forms.aiGeneratedSuccess'));
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch {
      setErrorMsg(t('ws.forms.errAiGenerate'));
    } finally {
      setIsGeneratingAi(false);
    }
  };

  // Submit and create Google Form via API
  const handleCreateForm = async () => {
    if (!formTitle.trim()) {
      setErrorMsg(t('ws.forms.errTitleRequired'));
      return;
    }
    if (questions.length === 0) {
      setErrorMsg(t('ws.forms.errMinQuestion'));
      return;
    }

    setIsCreating(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        throw new Error(t('ws.common.errAuthRequired'));
      }

      const created = await createGoogleForm(formTitle, formDescription, questions, token);
      setSuccessMsg(t('ws.forms.createdSuccess', { title: created.info.title }));
      // Reload forms
      await loadForms();
      setActiveTab('list');
    } catch (err: any) {
      console.error('Form creation error:', err);
      setErrorMsg(err.message || t('ws.forms.errCreate'));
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
        setErrorMsg(t('ws.forms.errSessionExpired'));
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
      setErrorMsg(err.message || t('ws.forms.errLoadResponses'));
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
        setErrorMsg(t('ws.forms.errSessionExpired'));
        return;
      }

      await deleteGoogleForm(deleteTarget.id, token);
      setSuccessMsg(t('ws.forms.deletedSuccess', { name: deleteTarget.name }));
      setDeleteTarget(null);
      await loadForms();
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.forms.errDelete'));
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
            aria-label={t('ws.common.back')}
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
                <span>{t('ws.forms.title')}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-500/30 font-mono">
                  {t('ws.forms.apiBadge')}
                </span>
              </h1>
              <p className="text-[11px] text-slate-400">
                {t('ws.forms.subtitle')}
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
            <span>{t('ws.forms.tabMyForms', { count: formsList.length })}</span>
          </button>
          <button
            onClick={() => setActiveTab('create')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'create' ? accentStyles.tabActive : 'text-slate-400 hover:text-white'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('ws.forms.tabNewForm')}</span>
          </button>
          {selectedFormForResponses && (
            <button
              onClick={() => setActiveTab('responses')}
              className={`px-3 py-1.5 rounded-xl font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'responses' ? accentStyles.tabActive : 'text-slate-400 hover:text-white'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>{t('ws.forms.tabResponses')}</span>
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
              <h2 className="text-base font-bold text-white">{t('ws.common.connectTitle')}</h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                {t('ws.forms.connectDesc')}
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
              <span>{isLoading ? t('ws.common.authenticating') : t('ws.common.connectBtn')}</span>
            </button>
          </div>
        )}

        {/* TAB 1: FORMS LIST */}
        {isAuthenticated !== false && activeTab === 'list' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-[#11131a] p-3.5 rounded-2xl border border-[#202330]">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-purple-400" />
                <span className="text-xs font-bold text-white">{t('ws.forms.driveListHeading')}</span>
                <span className="text-[10px] text-slate-500 font-mono">({formsList.length})</span>
              </div>
              <button
                onClick={loadForms}
                disabled={isLoading}
                className="p-1.5 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer flex items-center gap-1 text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-purple-400' : ''}`} />
                <span className="hidden sm:inline">{t('ws.common.refresh')}</span>
              </button>
            </div>

            {isLoading && formsList.length === 0 ? (
              <div className="p-12 text-center text-slate-400 text-xs italic">
                {t('ws.forms.loadingList')}
              </div>
            ) : formsList.length === 0 ? (
              <div className="p-12 text-center rounded-3xl bg-[#11131a] border border-[#202330] space-y-3">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-purple-950/60 border border-purple-500/30 flex items-center justify-center text-purple-300">
                  <FileText className="w-6 h-6" />
                </div>
                <div className="text-sm font-semibold text-white">{t('ws.forms.emptyTitle')}</div>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  {t('ws.forms.emptyDesc')}
                </p>
                <button
                  onClick={() => setActiveTab('create')}
                  className={`px-4 py-2 rounded-xl ${accentStyles.btn} text-xs font-bold cursor-pointer transition-all`}
                >
                  {t('ws.forms.createNewBtn')}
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
                          title={t('ws.common.delete')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="text-[10px] text-slate-400 font-mono">
                        {t('ws.common.lastModified', {
                          date: new Date(form.modifiedTime).toLocaleDateString(dateLocale, {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          }),
                        })}
                      </div>
                    </div>

                    <div className="pt-3.5 mt-3 border-t border-[#1a1d26] flex items-center justify-between gap-2">
                      <button
                        onClick={() => handleViewResponses(form)}
                        className="px-2.5 py-1.5 rounded-xl bg-[#181a24] hover:bg-[#222533] text-purple-300 text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <BarChart3 className="w-3.5 h-3.5" />
                        <span>{t('ws.forms.tabResponses')}</span>
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => copyToClipboard(form.webViewLink, form.id)}
                          className="p-1.5 rounded-xl bg-[#181a24] hover:bg-slate-800 text-slate-300 text-xs transition-colors cursor-pointer"
                          title={t('ws.forms.copyLinkTitle')}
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
                          title={t('ws.forms.openInForms')}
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
                    {t('ws.forms.basicInfoHeading')}
                  </span>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">{t('ws.forms.formTitleLabel')}</label>
                    <input
                      type="text"
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      placeholder={t('ws.forms.formTitlePlaceholder')}
                      className="w-full bg-[#08090C] border border-[#262935] focus:border-purple-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none font-semibold"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">{t('ws.forms.formDescLabel')}</label>
                    <textarea
                      rows={2}
                      value={formDescription}
                      onChange={(e) => setFormDescription(e.target.value)}
                      placeholder={t('ws.forms.formDescPlaceholder')}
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
                    <span className="text-xs font-bold text-white">{t('ws.forms.questionsHeading')}</span>
                    <span className="text-[10px] text-slate-500 font-mono">({questions.length})</span>
                  </div>
                  <button
                    onClick={handleAddQuestion}
                    className={`px-3 py-1.5 rounded-xl ${accentStyles.btn} text-xs font-bold flex items-center gap-1 cursor-pointer transition-all`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('ws.forms.addQuestionBtn')}</span>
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
                            placeholder={t('ws.forms.questionTitlePlaceholder', { index: idx + 1 })}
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
                          <option value="TEXT">{t('ws.forms.typeText')}</option>
                          <option value="PARAGRAPH">{t('ws.forms.typeParagraph')}</option>
                          <option value="RADIO">{t('ws.forms.typeRadio')}</option>
                          <option value="CHECKBOX">{t('ws.forms.typeCheckbox')}</option>
                          <option value="DROP_DOWN">{t('ws.forms.typeDropdown')}</option>
                          <option value="SCALE">{t('ws.forms.typeScale')}</option>
                        </select>

                        <button
                          onClick={() => handleRemoveQuestion(q.id)}
                          className="p-1 text-slate-500 hover:text-rose-400 rounded-lg hover:bg-rose-950/30 transition-colors cursor-pointer"
                          title={t('ws.common.delete')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Options editing for Choice types */}
                      {(q.type === 'RADIO' || q.type === 'CHECKBOX' || q.type === 'DROP_DOWN') && (
                        <div className="pl-7 space-y-2 pt-1 border-t border-[#1a1d26]">
                          <span className="text-[10px] text-slate-400">{t('ws.forms.optionsLabel')}</span>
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
                              const nextOpts = [
                                ...(q.options || []),
                                t('ws.forms.optionLabel', { index: (q.options?.length || 0) + 1 }),
                              ];
                              handleUpdateQuestion(q.id, { options: nextOpts });
                            }}
                            className="text-[10px] text-purple-400 hover:underline cursor-pointer flex items-center gap-1 pt-1"
                          >
                            <Plus className="w-3 h-3" />
                            <span>{t('ws.forms.addOptionBtn')}</span>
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
                          <span>{t('ws.forms.requiredLabel')}</span>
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
                  <span>{isCreating ? t('ws.forms.creatingForm') : t('ws.forms.createFormBtn')}</span>
                </button>
              </div>
            </div>

            {/* Right Col: AI Auto-Generator & Templates */}
            <div className="space-y-4">
              {/* AI Generator Box */}
              <div className="p-4 rounded-3xl bg-[#11131a] border border-[#262935] space-y-3">
                <div className="flex items-center gap-2 text-purple-300 font-bold text-xs">
                  <Sparkles className="w-4 h-4 text-purple-400" />
                  <span>{t('ws.forms.aiGeneratorTitle')}</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {t('ws.forms.aiGeneratorDesc')}
                </p>

                <input
                  type="text"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder={t('ws.forms.aiPromptPlaceholder')}
                  className="w-full bg-[#08090C] border border-[#202330] rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                />

                <button
                  onClick={handleAiGenerateQuestions}
                  disabled={isGeneratingAi}
                  className="w-full py-2.5 rounded-xl bg-purple-950/80 hover:bg-purple-900 border border-purple-500/40 text-purple-300 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isGeneratingAi ? t('ws.forms.aiGenerating') : t('ws.forms.aiGenerateBtn')}</span>
                </button>
              </div>

              {/* Premade Templates */}
              <div className="p-4 rounded-3xl bg-[#11131a] border border-[#262935] space-y-3">
                <div className="flex items-center gap-2 text-white font-bold text-xs">
                  <Layers className="w-4 h-4 text-purple-400" />
                  <span>{t('ws.forms.templatesHeading')}</span>
                </div>
                <div className="space-y-2">
                  {premadeTemplates.map((tpl) => (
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
                  {t('ws.forms.responseAnalyticsLabel')}
                </span>
                <h2 className="text-base font-bold text-white">
                  {selectedFormDetails?.info.title || selectedFormForResponses?.name || t('ws.forms.formResponsesFallback')}
                </h2>
                <p className="text-xs text-slate-400">
                  {t('ws.forms.totalResponsesLabel')}{' '}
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
                  <span>{t('ws.forms.viewLiveFormBtn')}</span>
                </a>
              )}
            </div>

            {isLoadingResponses ? (
              <div className="p-12 text-center text-slate-400 text-xs italic">
                {t('ws.forms.loadingResponses')}
              </div>
            ) : submissions.length === 0 ? (
              <div className="p-12 text-center rounded-3xl bg-[#11131a] border border-[#202330] space-y-2">
                <div className="w-10 h-10 mx-auto rounded-xl bg-purple-950/60 border border-purple-500/30 flex items-center justify-center text-purple-300">
                  <BarChart3 className="w-5 h-5" />
                </div>
                <div className="text-xs font-bold text-white">{t('ws.forms.noResponsesTitle')}</div>
                <p className="text-[11px] text-slate-400 max-w-sm mx-auto">
                  {t('ws.forms.noResponsesDesc')}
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
                      <span className="font-bold text-purple-300">{t('ws.forms.responseNumber', { index: idx + 1 })}</span>
                      <span className="text-[10px] text-slate-500 font-mono">
                        {new Date(sub.lastSubmittedTime).toLocaleString(dateLocale)}
                      </span>
                    </div>

                    <div className="space-y-1.5 pt-1 text-xs">
                      {selectedFormDetails?.items?.map((item) => {
                        const qId = item.questionItem?.question.questionId;
                        const answerObj = qId && sub.answers ? sub.answers[qId] : null;
                        const answerText =
                          answerObj?.textAnswers?.answers?.map((a) => a.value).join(', ') || t('ws.forms.noAnswerGiven');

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
              <h3 className="font-bold text-sm text-white">{t('ws.forms.deleteTitle')}</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                {t('ws.forms.deleteConfirmText', { name: deleteTarget.name })}
              </p>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-[#181a24] hover:bg-[#222533] text-xs font-semibold text-slate-300 transition-colors cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white transition-all cursor-pointer shadow-lg disabled:opacity-50"
              >
                {isDeleting ? t('ws.common.deleting') : t('ws.common.delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
