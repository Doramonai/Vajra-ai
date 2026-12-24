/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  Users,
  Search,
  Plus,
  Trash2,
  Mail,
  Phone,
  Building,
  Star,
  Sparkles,
  ArrowLeft,
  X,
  Check,
  UserPlus,
  Send,
  FileText,
} from 'lucide-react';
import {
  GoogleContact,
  listGoogleContacts,
  createGoogleContact,
  deleteGoogleContact,
} from '../lib/googleContacts';
import { googleSignIn, subscribeToAuth } from '../lib/googleDocs';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { ThemeAccent, ChatSession } from '../types';
import { ProgressBar } from './ProgressBar';

import { apiUrl } from '../lib/apiBase';

interface GoogleContactsManagerProps {
  onBack: () => void;
  themeAccent?: ThemeAccent;
  appName?: string;
  sessions?: ChatSession[];
  currentSessionId?: string;
  onStartChatWithPrompt?: (prompt: string) => void;
}

export const GoogleContactsManager: React.FC<GoogleContactsManagerProps> = ({
  onBack,
  themeAccent = 'violet',
  appName,
  sessions,
  currentSessionId,
  onStartChatWithPrompt,
}) => {
  const [contacts, setContacts] = useState<GoogleContact[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'favorites'>('all');
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  // New Contact Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactOrg, setContactOrg] = useState('');
  const [contactTitle, setContactTitle] = useState('');
  const [isFavoriteInput, setIsFavoriteInput] = useState(false);

  // Delete Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<GoogleContact | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // AI Draft Modal
  const [showAiDraftModal, setShowAiDraftModal] = useState(false);
  const [aiDraftTarget, setAiDraftTarget] = useState<GoogleContact | null>(null);
  const [aiDraftTopic, setAiDraftTopic] = useState('');
  const [aiDraftResult, setAiDraftResult] = useState('');
  const [isDrafting, setIsDrafting] = useState(false);

  useEffect(() => {
    const unsub = subscribeToAuth((token) => {
      const hasToken = Boolean(token);
      setIsAuthenticated(hasToken);
      loadContacts();
    });
    return () => unsub();
  }, []);

  const loadContacts = async () => {
    setIsLoading(true);
    try {
      const items = await listGoogleContacts();
      setContacts(items);
    } catch (err) {
      console.error('Failed to load Google Contacts:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignIn = async () => {
    try {
      await googleSignIn();
      setIsAuthenticated(true);
      loadContacts();
    } catch (err) {
      console.error('Sign in error:', err);
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactName.trim()) return;

    setIsLoading(true);
    try {
      const created = await createGoogleContact({
        name: contactName.trim(),
        email: contactEmail.trim(),
        phoneNumber: contactPhone.trim(),
        organization: contactOrg.trim(),
        jobTitle: contactTitle.trim(),
        isFavorite: isFavoriteInput,
      });

      setContacts((prev) => [created, ...prev]);
      setShowAddModal(false);
      resetForm();
    } catch (err) {
      console.error('Add contact error:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const resetForm = () => {
    setContactName('');
    setContactEmail('');
    setContactPhone('');
    setContactOrg('');
    setContactTitle('');
    setIsFavoriteInput(false);
  };

  const handleToggleFavorite = (contact: GoogleContact) => {
    setContacts((prev) =>
      prev.map((c) =>
        c.resourceName === contact.resourceName ? { ...c, isFavorite: !c.isFavorite } : c
      )
    );
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await deleteGoogleContact(deleteTarget.resourceName);
      setContacts((prev) => prev.filter((c) => c.resourceName !== deleteTarget.resourceName));
      setDeleteTarget(null);
    } catch (err) {
      console.error('Delete contact error:', err);
    } finally {
      setIsDeleting(false);
    }
  };

  // AI Smart Email Draft generator for contact
  const handleGenerateAiDraft = async () => {
    if (!aiDraftTarget || !aiDraftTopic.trim()) return;
    setIsDrafting(true);
    try {
      const prompt = `Write a professional email/message to ${aiDraftTarget.name} (${aiDraftTarget.jobTitle || 'Team Member'} at ${aiDraftTarget.organization || 'Workspace'}). Subject/Topic: ${aiDraftTopic.trim()}. Produce a polite, crisp, actionable email draft in clean Hindi/English with clear greeting and signature.`;

      const res = await fetch(apiUrl('/api/chat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          primaryModel: 'auto',
        }),
      });
      const data = await res.json();
      setAiDraftResult(data.text || 'ईमेल ड्राफ्ट सफलतापूर्वक तैयार किया गया।');
    } catch (err) {
      console.error('AI Draft error:', err);
    } finally {
      setIsDrafting(false);
    }
  };

  const filteredContacts = useMemo(() => {
    return contacts.filter((c) => {
      const q = searchQuery.toLowerCase().trim();
      const matchQuery =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.email?.toLowerCase().includes(q) ||
        c.phoneNumber?.toLowerCase().includes(q) ||
        c.organization?.toLowerCase().includes(q) ||
        c.jobTitle?.toLowerCase().includes(q);

      const matchFilter = selectedFilter === 'all' || (selectedFilter === 'favorites' && c.isFavorite);

      return matchQuery && matchFilter;
    });
  }, [contacts, searchQuery, selectedFilter]);

  return (
    <div className="min-h-screen bg-[#08090C] text-slate-100 flex flex-col font-sans">
      <ProgressBar isLoading={isLoading} label="Google Contacts Syncing..." />

      {/* Header */}
      <header className="px-4 py-3 border-b border-[#262935] bg-[#0c0e14]/95 backdrop-blur-md sticky top-0 z-20 flex items-center justify-between safe-top">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="वापस जाएं"
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 hover:bg-slate-800 text-slate-300 transition-colors"
            title="Go Back"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold bg-gradient-to-r from-blue-300 via-white to-cyan-400 bg-clip-text text-transparent">
                Google Contacts (संपर्क सूची)
              </h1>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-950 text-blue-300 border border-blue-500/40">
                Workspace Suite
              </span>
            </div>
            <p className="text-xs text-slate-400">
              संपर्कों को प्रबंधित करें, खोजें और AI द्वारा सीधे संदेश व ईमेल ड्राफ्ट करें
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!isAuthenticated && (
            <button
              onClick={handleSignIn}
              className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-blue-500 to-cyan-600 text-slate-950 font-bold text-xs shadow-md transition-all active:scale-95 cursor-pointer"
            >
              Connect Google Workspace
            </button>
          )}

          <button
            onClick={() => setShowAddModal(true)}
            className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-blue-500 to-cyan-600 hover:from-blue-400 hover:to-cyan-500 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-blue-500/20 transition-all active:scale-95"
          >
            <Plus className="w-4 h-4" />
            <span>नया संपर्क</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 max-w-6xl w-full mx-auto p-4 space-y-4">
        {!isAuthenticated && (
          <div className="p-4 rounded-2xl bg-gradient-to-r from-blue-950/60 via-[#111522] to-cyan-950/50 border border-cyan-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0">
                <Users className="w-5 h-5 text-cyan-400" />
              </div>
              <div>
                <h3 className="text-xs sm:text-sm font-bold text-white">Connect Google Workspace</h3>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  अपने लाइव Google संपर्कों को सिंक करने के लिए एक बार कनेक्ट करें — यही कनेक्शन Gmail, Calendar, Docs, Drive, Slides, Forms, Tasks और Classroom को भी अनलॉक करता है।
                </p>
              </div>
            </div>
            <button
              onClick={handleSignIn}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-500 to-cyan-500 hover:from-blue-400 hover:to-cyan-400 text-slate-950 font-bold text-xs shadow-lg whitespace-nowrap cursor-pointer active:scale-95 transition-all"
            >
              Connect Google Workspace
            </button>
          </div>
        )}

        {/* Search & Filter Bar */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="relative flex-1 w-full bg-[#111318] border border-[#262935] focus-within:border-cyan-500/60 rounded-2xl px-3 py-2 flex items-center transition-colors">
            <Search className="w-4 h-4 text-slate-500 mr-2 flex-shrink-0" />
            <input
              type="text"
              placeholder="संपर्क खोजें (Search by name, email, phone, or company)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-transparent text-xs sm:text-sm text-white placeholder-slate-500 outline-none"
            />
            {searchQuery && (
              <button onClick={() => setSearchQuery('')} className="p-1 text-slate-500 hover:text-white">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto">
            <button
              onClick={() => setSelectedFilter('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                selectedFilter === 'all'
                  ? 'bg-cyan-500 text-slate-950 font-bold shadow-sm'
                  : 'bg-[#111318] border border-[#262935] text-slate-400 hover:text-slate-200'
              }`}
            >
              सभी संपर्क ({contacts.length})
            </button>
            <button
              onClick={() => setSelectedFilter('favorites')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 transition-all ${
                selectedFilter === 'favorites'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-sm'
                  : 'bg-[#111318] border border-[#262935] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Star className="w-3.5 h-3.5 fill-current" />
              <span>पसंदीदा ({contacts.filter((c) => c.isFavorite).length})</span>
            </button>
          </div>
        </div>

        {/* Contacts Grid */}
        {filteredContacts.length === 0 ? (
          <div className="p-12 text-center rounded-2xl bg-[#111318] border border-[#262935] space-y-3">
            <Users className="w-12 h-12 text-slate-600 mx-auto" />
            <h3 className="text-sm font-bold text-slate-300">कोई संपर्क नहीं मिला</h3>
            <p className="text-xs text-slate-500">
              {searchQuery ? `"${searchQuery}" से मेल खाता कोई संपर्क नहीं मिला` : 'नया संपर्क जोड़ने के लिए "नया संपर्क" बटन पर क्लिक करें।'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredContacts.map((contact) => (
              <div
                key={contact.resourceName}
                className="p-4 rounded-2xl bg-[#111318] border border-[#262935] hover:border-cyan-500/40 transition-all flex flex-col justify-between group shadow-lg"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-cyan-600 flex items-center justify-center font-bold text-white text-sm shadow-md">
                        {contact.photoUrl ? (
                          <img src={contact.photoUrl} alt={contact.name} className="w-full h-full rounded-xl object-cover" />
                        ) : (
                          contact.name.slice(0, 2).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-bold text-sm text-white truncate">{contact.name}</h3>
                        {(contact.jobTitle || contact.organization) && (
                          <p className="text-[11px] text-slate-400 truncate">
                            {contact.jobTitle}{contact.jobTitle && contact.organization ? ' • ' : ''}{contact.organization}
                          </p>
                        )}
                      </div>
                    </div>

                    <button
                      onClick={() => handleToggleFavorite(contact)}
                      className={`p-1.5 rounded-lg transition-colors ${
                        contact.isFavorite ? 'text-amber-400 hover:bg-amber-500/20' : 'text-slate-600 hover:text-slate-300'
                      }`}
                      title={contact.isFavorite ? 'Unstar' : 'Star contact'}
                    >
                      <Star className={`w-4 h-4 ${contact.isFavorite ? 'fill-amber-400' : ''}`} />
                    </button>
                  </div>

                  <div className="mt-3 space-y-1.5 text-xs text-slate-300 font-mono">
                    {contact.email && (
                      <div className="flex items-center gap-2 truncate">
                        <Mail className="w-3.5 h-3.5 text-blue-400 flex-shrink-0" />
                        <span className="truncate">{contact.email}</span>
                      </div>
                    )}
                    {contact.phoneNumber && (
                      <div className="flex items-center gap-2">
                        <Phone className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                        <span>{contact.phoneNumber}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-[#262935] flex items-center justify-between">
                  <button
                    onClick={() => {
                      setAiDraftTarget(contact);
                      setAiDraftTopic('');
                      setAiDraftResult('');
                      setShowAiDraftModal(true);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-blue-950/80 border border-blue-500/40 text-blue-300 hover:bg-blue-900/60 font-semibold text-[11px] flex items-center gap-1.5 transition-all"
                    title="AI ईमेल ड्राफ्ट करें"
                  >
                    <Sparkles className="w-3 h-3 text-blue-400" />
                    <span>AI ड्राफ्ट</span>
                  </button>

                  <button
                    onClick={() => setDeleteTarget(contact)}
                    className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-500 hover:text-rose-400 transition-colors"
                    title="Delete Contact"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add Contact Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-md bg-[#111318] border border-[#262935] rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#262935] pb-3">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-cyan-400" />
                <h3 className="font-bold text-sm text-white">नया संपर्क जोड़ें</h3>
              </div>
              <button onClick={() => setShowAddModal(false)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddContact} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">नाम (Full Name) *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. सुजीत सिंह"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  className="w-full bg-[#08090C] border border-[#262935] rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">ईमेल (Email Address)</label>
                <input
                  type="email"
                  placeholder="e.g. sujit@example.com"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  className="w-full bg-[#08090C] border border-[#262935] rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">फोन नंबर (Phone Number)</label>
                <input
                  type="tel"
                  placeholder="e.g. +91 98765 43210"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  className="w-full bg-[#08090C] border border-[#262935] rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">कंपनी/संस्था (Company)</label>
                  <input
                    type="text"
                    placeholder={`e.g. ${resolveActiveBrandIdentity(appName).englishName}`}
                    value={contactOrg}
                    onChange={(e) => setContactOrg(e.target.value)}
                    className="w-full bg-[#08090C] border border-[#262935] rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">पद (Designation)</label>
                  <input
                    type="text"
                    placeholder="e.g. Lead Engineer"
                    value={contactTitle}
                    onChange={(e) => setContactTitle(e.target.value)}
                    className="w-full bg-[#08090C] border border-[#262935] rounded-xl px-3 py-2 text-white outline-none focus:border-cyan-500"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="favCheck"
                  checked={isFavoriteInput}
                  onChange={(e) => setIsFavoriteInput(e.target.checked)}
                  className="rounded bg-[#08090C] border-[#262935] text-cyan-500 focus:ring-0"
                />
                <label htmlFor="favCheck" className="text-slate-300 cursor-pointer">
                  पसंदीदा संपर्क की तरह मार्क करें (Add to Favorites)
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#262935]">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 font-bold"
                >
                  रद्द करें
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-500 to-cyan-600 text-slate-950 font-bold shadow-lg shadow-cyan-500/20"
                >
                  सहेजें (Save)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AI Draft Email Modal */}
      {showAiDraftModal && aiDraftTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-lg bg-[#111318] border border-[#262935] rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#262935] pb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-blue-400" />
                <h3 className="font-bold text-sm text-white">AI स्मार्ट ईमेल ड्राफ्ट: {aiDraftTarget.name}</h3>
              </div>
              <button onClick={() => setShowAiDraftModal(false)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">विषय या मुख्य बिंदु (Topic or Purpose)</label>
                <input
                  type="text"
                  placeholder="e.g. प्रोजेक्ट स्टेटस मीटिंग का आमंत्रण या कोड रिव्यू"
                  value={aiDraftTopic}
                  onChange={(e) => setAiDraftTopic(e.target.value)}
                  className="w-full bg-[#08090C] border border-[#262935] rounded-xl px-3 py-2 text-white outline-none focus:border-blue-500"
                />
              </div>

              <button
                type="button"
                onClick={handleGenerateAiDraft}
                disabled={isDrafting || !aiDraftTopic.trim()}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-blue-500 to-cyan-600 text-slate-950 font-bold flex items-center justify-center gap-2 disabled:opacity-50 shadow-lg"
              >
                <Sparkles className={`w-4 h-4 ${isDrafting ? 'animate-spin' : ''}`} />
                <span>{isDrafting ? 'AI ड्राफ्ट तैयार किया जा रहा है...' : 'AI द्वारा ड्राफ्ट करें'}</span>
              </button>

              {aiDraftResult && (
                <div className="p-3 rounded-2xl bg-[#08090C] border border-[#262935] space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-blue-300">
                    <span>तैयार ईमेल ड्राफ्ट:</span>
                    <button
                      onClick={() => navigator.clipboard.writeText(aiDraftResult)}
                      className="text-slate-400 hover:text-white text-[10px]"
                    >
                      कॉपी करें
                    </button>
                  </div>
                  <pre className="text-slate-200 text-xs font-sans whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto custom-scrollbar">
                    {aiDraftResult}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-sm bg-[#111318] border border-rose-500/40 rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-400 font-bold text-sm">
              <Trash2 className="w-5 h-5" />
              <span>संपर्क हटाएं (Confirm Delete)</span>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              क्या आप वाकई <strong className="text-white">"{deleteTarget.name}"</strong> को संपर्क सूची से हटाना चाहते हैं?
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 text-xs font-bold"
              >
                रद्द करें
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-lg shadow-rose-600/30"
              >
                {isDeleting ? 'हटाया जा रहा है...' : 'हां, हटाएं'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
