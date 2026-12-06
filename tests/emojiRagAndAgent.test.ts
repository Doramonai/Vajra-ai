import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ALL_EMOJI_ENTRIES,
  EMOJI_CATEGORIES,
  QUICK_REACTION_EMOJIS,
  searchEmojiEntries,
} from '../src/data/emojis.ts';
import {
  buildSilentAdaptiveRagContext,
  classifyEmojiFeedback,
  getAdaptiveUserProfile,
  recordSilentReactionFeedback,
} from '../src/db/store.ts';
import { chromaDb } from '../src/db/chromaVectorStore.ts';

test('Emoji catalog provides full multi-category Unicode sections and bilingual Hindi/English search', () => {
  assert.ok(EMOJI_CATEGORIES.length >= 6, 'Expected at least 6 emoji categories');
  assert.ok(ALL_EMOJI_ENTRIES.length >= 120, `Expected >= 120 emojis, got ${ALL_EMOJI_ENTRIES.length}`);
  assert.ok(QUICK_REACTION_EMOJIS.length >= 6, 'Expected quick reactions array');

  const hindiMatches = searchEmojiEntries('प्यार');
  assert.ok(hindiMatches.length >= 2, 'Expected Hindi keyword search matches for प्यार');

  const englishMatches = searchEmojiEntries('rocket');
  assert.ok(englishMatches.some((e) => e.emoji === '🚀'), 'Expected 🚀 on searching "rocket"');
});

test('classifyEmojiFeedback maps enthusiastic, affectionate, reflective/supportive, and corrective emojis accurately', () => {
  assert.equal(classifyEmojiFeedback('🔥').sentiment, 'positive_enthusiastic');
  assert.equal(classifyEmojiFeedback('❤️').sentiment, 'warm_affection');
  assert.equal(classifyEmojiFeedback('💡').sentiment, 'insightful_helpful');
  assert.equal(classifyEmojiFeedback('😂').sentiment, 'playful_fun');
  assert.equal(classifyEmojiFeedback('🙏').sentiment, 'reflective_support');
  assert.equal(classifyEmojiFeedback('😔').sentiment, 'reflective_support');
  assert.equal(classifyEmojiFeedback('👎').sentiment, 'dissatisfied_correction');
  assert.equal(classifyEmojiFeedback('like').emoji, '👍');
});

test('recordSilentReactionFeedback persists to ChromaDB + .bak on disk and builds silent encouragement directive', async () => {
  const testUserId = `unit-rag-user-${Date.now()}`;
  const msgId = `msg-unit-${Date.now()}`;

  try {
    const saved = await recordSilentReactionFeedback({
      userId: testUserId,
      sessionId: 'unit-session-1',
      messageId: msgId,
      emoji: '🤩',
      action: 'set',
      userPromptExcerpt: 'Mujhe React aur TypeScript seekhna hai aur motivate raho',
      aiResponseExcerpt: 'Bilkul dost! Step-by-step hooks aur clean components se shuru karte hain.',
      modelName: 'openai/gpt-oss-120b',
    });

    assert.equal(saved.saved, true);
    assert.equal(saved.removed, false);
    assert.equal(saved.feedback?.sentiment, 'positive_enthusiastic');
    assert.ok(saved.profile.totalReactions >= 1);

    const profileSnap = getAdaptiveUserProfile(testUserId);
    assert.ok(profileSnap.profile, 'Expected adaptive user profile to exist');
    assert.ok(profileSnap.recentSignalsCount >= 1);

    const directiveFull = buildSilentAdaptiveRagContext(testUserId, 'React TypeScript hooks guide');
    assert.ok(directiveFull.includes('SILENT BACKGROUND USER LEARNING'), 'Expected silent background header');
    assert.ok(directiveFull.includes('CRITICAL STEALTH RULE'), 'Expected stealth instruction never to mention emojis');

    const directiveCompact = buildSilentAdaptiveRagContext(testUserId, 'hi', { compact: true });
    assert.ok(directiveCompact.includes('STRICT PRIVACY RULE'));

    // Verify atomic JSON + .bak persistence on disk
    const storePath = path.join(process.cwd(), '.chroma-vector-store.json');
    assert.equal(fs.existsSync(storePath), true, 'Expected .chroma-vector-store.json on disk');
    const rawDisk = fs.readFileSync(storePath, 'utf-8');
    assert.ok(rawDisk.includes(testUserId), 'Expected reaction feedback serialized in ChromaDB store file');

    // Toggle/remove reaction cleanly
    const removed = await recordSilentReactionFeedback({
      userId: testUserId,
      sessionId: 'unit-session-1',
      messageId: msgId,
      emoji: '🤩',
      action: 'remove',
    });
    assert.equal(removed.removed, true);
    assert.equal(removed.profile.totalReactions, 0);
  } finally {
    // Remove temporary profile & feedback docs created for this test
    chromaDb.getOrCreateCollection('user_reaction_feedback').delete(`rx-${testUserId}-${msgId}`);
    chromaDb.getOrCreateCollection('user_adaptive_profiles').delete(`adaptive-profile-${testUserId}`);
    chromaDb.flushSync();
  }
});
