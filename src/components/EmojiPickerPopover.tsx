import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Search, X, Clock } from 'lucide-react';
import { EMOJI_CATEGORIES, searchEmojiEntries } from '../data/emojis';
import { useI18n } from '../i18n';

const RECENT_EMOJIS_KEY = 'tattva_recent_emojis_v1';

interface EmojiPickerPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectEmoji: (emoji: string) => void;
  mode?: 'composer' | 'reaction';
  activeEmoji?: string;
  align?: 'left' | 'right';
}

export const EmojiPickerPopover: React.FC<EmojiPickerPopoverProps> = ({
  isOpen,
  onClose,
  onSelectEmoji,
  mode = 'composer',
  activeEmoji = '',
  align = 'left',
}) => {
  const { t } = useI18n();
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(RECENT_EMOJIS_KEY);
      const parsed = saved ? JSON.parse(saved) : null;
      return Array.isArray(parsed) && parsed.length > 0
        ? parsed.slice(0, 12)
        : ['👍', '❤️', '🔥', '💡', '🤩', '🙏', '😂', '💪'];
    } catch {
      return ['👍', '❤️', '🔥', '💡', '🤩', '🙏', '😂', '💪'];
    }
  });
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    const focusTimer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  const recordRecent = (emoji: string) => {
    setRecentEmojis((prev) => {
      const next = [emoji, ...prev.filter((e) => e !== emoji)].slice(0, 12);
      try {
        localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const displayedCategories = useMemo(() => {
    if (searchQuery.trim()) {
      const matches = searchEmojiEntries(searchQuery);
      return [
        {
          id: 'search_results',
          icon: '🔍',
          labelHi: t('emojiPicker.searchResults', { count: matches.length }),
          labelEn: t('emojiPicker.searchResults', { count: matches.length }),
          emojis: matches,
        },
      ];
    }
    if (activeCategory === 'all') {
      return EMOJI_CATEGORIES;
    }
    return EMOJI_CATEGORIES.filter((c) => c.id === activeCategory);
  }, [activeCategory, searchQuery, t]);

  if (!isOpen) return null;

  const handlePick = (emoji: string) => {
    recordRecent(emoji);
    onSelectEmoji(emoji);
    if (mode === 'reaction') {
      onClose();
    }
  };

  return (
    <div
      data-testid={mode === 'reaction' ? 'reaction-emoji-section-popover' : 'composer-emoji-section-popover'}
      onClick={(e) => e.stopPropagation()}
      className={`absolute bottom-full mb-2 ${
        align === 'right' ? 'right-0' : 'left-0'
      } w-[min(348px,calc(100vw-1.5rem))] max-h-[min(24rem,60dvh)] flex flex-col rounded-2xl bg-[#11141d] border border-[#2a3042] shadow-2xl overflow-hidden z-50 animate-fadeIn`}
    >
      {/* Top Search & Close Bar */}
      <div className="px-2.5 pt-2.5 pb-2 border-b border-[#222736] bg-[#0d1017] flex items-center gap-1.5 shrink-0">
        <div className="flex-1 min-w-0 flex items-center gap-1.5 bg-[#161a26] border border-[#262c3d] focus-within:border-cyan-500/60 rounded-xl px-2.5 py-1.5">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('emojiPicker.searchPlaceholder')}
            className="w-full min-w-0 bg-transparent text-[16px] sm:text-xs text-slate-100 placeholder-slate-500 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="min-w-[28px] min-h-[28px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer shrink-0"
              aria-label="Clear emoji search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/80 cursor-pointer transition-colors shrink-0"
          title={t('emojiPicker.close')}
          aria-label="Close emoji picker"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Category Switcher Tabs (All Categories Included) */}
      {!searchQuery.trim() && (
        <div className="px-2 py-1.5 border-b border-[#202534] bg-[#0f121b] flex items-center gap-1 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveCategory('all')}
            className={`px-2 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
              activeCategory === 'all'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 border border-transparent'
            }`}
          >
            {t('emojiPicker.allTab')}
          </button>
          {EMOJI_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              title={cat.labelHi}
              className={`min-w-[32px] h-[30px] px-1.5 rounded-lg text-sm flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                activeCategory === cat.id
                  ? 'bg-cyan-500/20 border border-cyan-500/40'
                  : 'hover:bg-slate-800/70 border border-transparent'
              }`}
            >
              <span>{cat.icon}</span>
            </button>
          ))}
        </div>
      )}

      {/* Scrollable Emoji Grid Sections */}
      <div className="flex-1 min-h-0 max-h-64 overflow-y-auto overscroll-contain-y custom-scrollbar p-2.5 space-y-3">
        {/* Recently Used Strip */}
        {!searchQuery.trim() && activeCategory === 'all' && recentEmojis.length > 0 && (
          <div>
            <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5 px-0.5">
              <Clock className="w-3 h-3 text-cyan-400" />
              <span>{t('emojiPicker.recent')}</span>
            </div>
            <div className="grid grid-cols-8 gap-1">
              {recentEmojis.map((em) => (
                <button
                  key={`recent-${em}`}
                  type="button"
                  onClick={() => handlePick(em)}
                  className={`h-9 rounded-xl text-lg flex items-center justify-center transition-transform active:scale-110 cursor-pointer ${
                    activeEmoji === em
                      ? 'bg-cyan-500/25 ring-1 ring-cyan-400/60'
                      : 'hover:bg-slate-800/90'
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Full Categorized Sections */}
        {displayedCategories.map((cat) => (
          <div key={cat.id}>
            <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5 px-0.5 flex items-center justify-between">
              <span>{cat.labelHi}</span>
              <span className="text-[9px] font-mono text-slate-500 tabular-nums">{cat.emojis.length}</span>
            </div>
            {cat.emojis.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">{t('emojiPicker.empty')}</p>
            ) : (
              <div className="grid grid-cols-8 gap-1">
                {cat.emojis.map((item) => (
                  <button
                    key={`${cat.id}-${item.emoji}`}
                    type="button"
                    onClick={() => handlePick(item.emoji)}
                    title={item.label}
                    aria-label={item.label}
                    className={`h-9 rounded-xl text-lg flex items-center justify-center transition-transform hover:scale-110 active:scale-95 cursor-pointer ${
                      activeEmoji === item.emoji
                        ? 'bg-cyan-500/25 ring-1 ring-cyan-400/60'
                        : 'hover:bg-slate-800/90'
                    }`}
                  >
                    {item.emoji}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Subtle Mode Hint Footer */}
      <div className="px-3 py-1.5 border-t border-[#202534] bg-[#0d1017] text-[10px] text-slate-400 flex items-center justify-between">
        <span>
          {mode === 'reaction'
            ? t('emojiPicker.reactionHint')
            : t('emojiPicker.composerHint')}
        </span>
        <span className="font-mono text-slate-500 tabular-nums">
          {EMOJI_CATEGORIES.reduce((sum, c) => sum + c.emojis.length, 0)}+ emojis
        </span>
      </div>
    </div>
  );
};
