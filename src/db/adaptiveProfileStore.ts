/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import { chromaDb } from './chromaVectorStore.ts';
import {
  computeContentHash,
  isStrictUserOwner,
  normalizeAuthenticatedUserId,
} from './embeddings.ts';
import {
  adaptiveProfilesCol,
  memoriesCol,
  reactionFeedbackCol,
  type AdaptiveUserProfile,
  type EmojiSentimentCategory,
  type StoredReactionFeedback,
  type WeakTopicMemory,
} from './storeTypes.ts';

/**
 * Persist a missed quiz question / weak topic into ChromaDB memories collection
 */
export async function saveWeakTopicMemory(input: {
  userId?: string;
  sessionId?: string;
  topic: string;
  question: string;
  selectedOption?: string;
  correctOption?: string;
  explanation?: string;
}): Promise<WeakTopicMemory> {
  const uid = normalizeAuthenticatedUserId(input.userId);
  if (!uid) {
    throw new Error('Authenticated userId is required to save weak topic memory');
  }
  return chromaDb.withWriteLock(`user:${uid}`, async () => {
    const topic = (input.topic || 'General Study').trim().slice(0, 140);
    const question = (input.question || '').trim().slice(0, 600);
    const now = new Date().toISOString();

    const normalizedQ = question.toLowerCase().replace(/\s+/g, ' ');
    const existing = (await memoriesCol.getByUserAsync(uid))
      .find(
        (d) =>
          d.metadata.category === 'weak_topics' &&
          isStrictUserOwner(uid, d.metadata.userId) &&
          d.metadata.userQuery.toLowerCase().replace(/\s+/g, ' ') === normalizedQ
      );

    const prevMissMatch = existing?.metadata.keywords?.match(/misses:(\d+)/);
    const nextMissCount = (prevMissMatch ? Number(prevMissMatch[1]) : 0) + 1;
    const stableWeakHash = crypto
      .createHash('sha256')
      .update(`${uid}:weak:${normalizedQ}`)
      .digest('hex')
      .slice(0, 16);
    const docId = existing?.id || `weak-${stableWeakHash}`;

    const answerDetail = [
      input.correctOption ? `Correct: ${input.correctOption}` : '',
      input.selectedOption ? `Mistake: ${input.selectedOption}` : '',
      input.explanation ? `Explanation: ${input.explanation}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    const text = `[WEAK_TOPIC | ${topic}] Question: ${question}\n${answerDetail}`;

    await memoriesCol.upsertAsync({
      id: docId,
      text,
      metadata: {
        id: docId,
        userId: uid,
        sessionId: input.sessionId || null,
        sourceType: 'weak_topic',
        userQuery: question,
        aiResponse: answerDetail.slice(0, 1200),
        keywords: `weak_topics misses:${nextMissCount} ${topic.toLowerCase()}`,
        summary: `${topic} (${nextMissCount}x missed): ${question.slice(0, 110)}`,
        category: 'weak_topics',
        memoryTier: 'long_term',
        contentHash: computeContentHash(question),
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      },
    });

    return {
      id: docId,
      userId: uid,
      topic,
      question,
      selectedOption: input.selectedOption,
      correctOption: input.correctOption,
      explanation: input.explanation,
      missCount: nextMissCount,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
  });
}

/**
 * Retrieve prioritized weak-topic entries for a user from ChromaDB memories.
 */
export async function getWeakTopicsForUser(userId?: string, limit = 8): Promise<WeakTopicMemory[]> {
  const uid = normalizeAuthenticatedUserId(userId);
  if (!uid) return [];

  const docs = (await memoriesCol.getByUserAsync(uid))
    .filter((d) => d.metadata.category === 'weak_topics' && isStrictUserOwner(uid, d.metadata.userId))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime())
    .slice(0, Math.max(1, Math.min(20, limit)));

  return docs.map((d) => {
    const missMatch = d.metadata.keywords?.match(/misses:(\d+)/);
    const missCount = missMatch ? Number(missMatch[1]) : 1;
    const topicMatch = d.text.match(/^\[WEAK_TOPIC\s*\|\s*([^\]]+)\]/);
    const topic = topicMatch ? topicMatch[1].trim() : d.metadata.summary?.split('(')[0]?.trim() || 'Study Topic';
    const correctMatch = d.metadata.aiResponse.match(/Correct:\s*([^|]+)/);
    const selectedMatch = d.metadata.aiResponse.match(/Mistake:\s*([^|]+)/);
    const expMatch = d.metadata.aiResponse.match(/Explanation:\s*(.+)$/);
    return {
      id: d.id,
      userId: d.metadata.userId || uid,
      topic,
      question: d.metadata.userQuery,
      selectedOption: selectedMatch?.[1]?.trim(),
      correctOption: correctMatch?.[1]?.trim(),
      explanation: expMatch?.[1]?.trim(),
      missCount,
      createdAt: d.createdAt,
      updatedAt: d.metadata.updatedAt || d.createdAt,
    };
  });
}

const LEGACY_REACTION_MAP = new Map<string, string>([
  ['like', '👍'],
  ['heart', '❤️'],
  ['insight', '💡'],
  ['fire', '🔥'],
]);

const ENTHUSIASTIC_EMOJIS = new Set([
  '🔥', '🚀', '⚡', '💯', '🏆', '🎉', '🎊', '👏', '🤩', '🥳', '💥', '🌟', '✨', '👑', '🥇', '💪', '🦾', '🙌',
]);
const AFFECTION_EMOJIS = new Set([
  '❤️', '💖', '💗', '💓', '💞', '💕', '💝', '💘', '🥰', '😍', '😘', '🤗', '🫂', '🌹', '🫶', '🧡', '💛', '💚', '💙', '💜', '🤍', '🤎',
]);
const INSIGHTFUL_EMOJIS = new Set([
  '💡', '🧠', '🎯', '✅', '👍', '👌', '🤝', '📌', '📚', '🎓', '🔍', '🧭', '💎', '🪄', '📝', '🌱', '☀️', '🌈',
]);
const PLAYFUL_EMOJIS = new Set([
  '😂', '🤣', '😄', '😃', '😁', '😊', '🙂', '😉', '😎', '😇', '😜', '🤪', '😝', '😋', '🤩', '🤭', '🙃', '🤠', '👾', '🎮', '🎵', '🎶',
]);
const SUPPORTIVE_REFLECTIVE_EMOJIS = new Set([
  '🙏', '😌', '🥹', '🥺', '😔', '😢', '😭', '💔', '😟', '😕', '🤔', '🧐', '🤨', '😴', '🥱', '😮‍💨', '😰', '😨', '😓', '🤕', '🌧️',
]);
const CORRECTIVE_EMOJIS = new Set([
  '👎', '😠', '😡', '🤬', '😒', '🙄', '😑', '😐', '😤', '😵', '🤢', '🤮', '❌', '⚠️', '💩', '🤦', '🤷',
]);

export function normalizeReactionEmoji(input: string): string {
  const trimmed = (input || '').trim();
  if (!trimmed) return '';
  return LEGACY_REACTION_MAP.get(trimmed.toLowerCase()) || trimmed.slice(0, 16);
}

export function classifyEmojiFeedback(rawEmoji: string): {
  emoji: string;
  sentiment: EmojiSentimentCategory;
  toneTrait: string;
  encouragementCue: string;
  isPositive: boolean;
} {
  const emoji = normalizeReactionEmoji(rawEmoji) || '👍';

  if (ENTHUSIASTIC_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'positive_enthusiastic',
      toneTrait: 'energetic, bold, actionable, high-momentum clarity',
      encouragementCue: 'celebrate user energy and inspire bold confident action forward',
      isPositive: true,
    };
  }
  if (AFFECTION_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'warm_affection',
      toneTrait: 'deeply warm, heartfelt, companion-like, emotionally supportive',
      encouragementCue: 'be an affectionate, reassuring friend who genuinely stands beside the user',
      isPositive: true,
    };
  }
  if (INSIGHTFUL_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'insightful_helpful',
      toneTrait: 'structured, insightful, crisp examples, practical depth',
      encouragementCue: 'reinforce curiosity and highlight clear achievable next steps',
      isPositive: true,
    };
  }
  if (PLAYFUL_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'playful_fun',
      toneTrait: 'lighthearted, witty, cheerful, friendly conversational warmth',
      encouragementCue: 'keep mood uplifted, cheerful, and encouraging',
      isPositive: true,
    };
  }
  if (CORRECTIVE_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'dissatisfied_correction',
      toneTrait: 'avoid vagueness or fluff; be simpler, more direct, gentle, and accurate',
      encouragementCue: 'stay patient, reassuring, humble, and solve the real need cleanly',
      isPositive: false,
    };
  }
  if (SUPPORTIVE_REFLECTIVE_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'reflective_support',
      toneTrait: 'calm, empathetic, uplifting, gentle step-by-step guidance',
      encouragementCue: 'actively uplift morale, motivate gently, and stand steadfastly with the user',
      isPositive: true,
    };
  }

  return {
    emoji,
    sentiment: 'insightful_helpful',
    toneTrait: 'warm, clear, personalized, constructive helpfulness',
    encouragementCue: 'support and motivate the user naturally in their preferred rhythm',
    isPositive: true,
  };
}

function extractCompactCues(promptText: string, responseText: string): {
  languageStyle: string;
  topics: string[];
  structureStyle: string;
} {
  const combined = `${promptText} ${responseText}`.trim();
  const hasDevanagari = /[\u0900-\u097F]/.test(combined);
  const hasLatin = /[a-zA-Z]{3,}/.test(combined);
  const languageStyle =
    hasDevanagari && hasLatin
      ? 'Hinglish/Hindi+Tech'
      : hasDevanagari
      ? 'Hindi'
      : 'English';

  const hasCode = /```|function\s+|const\s+|import\s+/.test(responseText);
  const hasSteps = /(?:^|\n)\s*(?:\d+\.|[-*])\s+/.test(responseText);
  const isConcise = responseText.trim().length > 0 && responseText.trim().length < 450;

  const structureParts: string[] = [];
  if (hasCode) structureParts.push('clean runnable examples');
  if (hasSteps) structureParts.push('step-by-step clarity');
  if (isConcise) structureParts.push('concise direct phrasing');
  const structureStyle = structureParts.join(', ') || 'conversational depth';

  const topicCandidates = Array.from(
    new Set(
      combined
        .replace(/[`*_#>\[\](){}"'.,!?;:/\\]/g, ' ')
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 4 && !/^(this|that|with|from|your|have|will|what|when|were|here|there|about|mein|hain|karo|kya|aur|nahi)$/i.test(w))
    )
  ).slice(0, 6);

  return { languageStyle, topics: topicCandidates, structureStyle };
}

function buildUserMatchFn(uid: string): (docUserId?: string | null) => boolean {
  const verifiedUid = normalizeAuthenticatedUserId(uid);
  return (docUserId?: string | null) => isStrictUserOwner(verifiedUid, docUserId);
}

export async function recomputeAndPersistAdaptiveProfile(uid: string): Promise<AdaptiveUserProfile> {
  const verifiedUid = normalizeAuthenticatedUserId(uid);
  if (!verifiedUid) {
    throw new Error('Authenticated userId is required for adaptive profile');
  }
  const entries = (await reactionFeedbackCol.getByUserAsync(verifiedUid))
    .filter((d) => isStrictUserOwner(verifiedUid, d.metadata.userId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const totalReactions = entries.length;
  let positiveCount = 0;
  const traitCounts = new Map<string, number>();
  const avoidCounts = new Map<string, number>();
  const topicCounts = new Map<string, number>();
  const langCounts = new Map<string, number>();
  const sentimentCounts = new Map<EmojiSentimentCategory, number>();

  for (const item of entries.slice(0, 60)) {
    const meta = item.metadata;
    const classified = classifyEmojiFeedback(meta.emoji);
    sentimentCounts.set(meta.sentiment, (sentimentCounts.get(meta.sentiment) || 0) + 1);
    if (classified.isPositive) {
      positiveCount += 1;
      traitCounts.set(meta.toneTrait, (traitCounts.get(meta.toneTrait) || 0) + 1);
    } else {
      avoidCounts.set(meta.toneTrait, (avoidCounts.get(meta.toneTrait) || 0) + 1);
    }
    const cues = extractCompactCues(meta.userPromptExcerpt, meta.aiResponseExcerpt);
    langCounts.set(cues.languageStyle, (langCounts.get(cues.languageStyle) || 0) + 1);
    for (const t of cues.topics) {
      topicCounts.set(t, (topicCounts.get(t) || 0) + 1);
    }
  }

  const topTraits = Array.from(traitCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([t]) => t);
  const avoidTraits = Array.from(avoidCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([t]) => t);
  const recentTopics = Array.from(topicCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([t]) => t);
  const dominantLang = Array.from(langCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Hindi/English';
  const dominantSentiment = Array.from(sentimentCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];

  const positiveRatio = totalReactions > 0 ? Number((positiveCount / totalReactions).toFixed(2)) : 1;
  const latestEmoji = entries[0]?.metadata.emoji || '';

  const preferredStyleSummary =
    totalReactions === 0
      ? `Natural warm companion in ${dominantLang}; supportive and clear.`
      : `User responds best to ${topTraits.join('; ') || 'warm clear guidance'} in ${dominantLang} (${positiveCount}/${totalReactions} positive feedback signals).`;

  const encouragementStyle =
    dominantSentiment === 'reflective_support'
      ? 'Be an especially gentle, uplifting, reassuring companion—celebrate small wins and stand solidly beside the user.'
      : dominantSentiment === 'positive_enthusiastic'
      ? 'Match the user momentum with energizing encouragement, confidence boosts, and crisp empowering steps.'
      : dominantSentiment === 'warm_affection'
      ? 'Keep a deeply warm, caring, loyal friend tone that makes the user feel valued and motivated.'
      : 'Actively motivate, encourage progress, and tailor clarity to the user mindset without sounding artificial.';

  const now = new Date().toISOString();
  const profileId = `adaptive-profile-${verifiedUid}`;
  const profile: AdaptiveUserProfile = {
    id: profileId,
    userId: verifiedUid,
    preferredStyleSummary,
    encouragementStyle,
    recentTopics,
    positiveTraits: topTraits,
    avoidTraits,
    totalReactions,
    positiveRatio,
    lastEmoji: latestEmoji,
    updatedAt: now,
  };

  await adaptiveProfilesCol.upsertAsync({
    id: profileId,
    text: `${preferredStyleSummary} ${encouragementStyle} Topics: ${recentTopics.join(', ')}`,
    metadata: profile,
  });

  return profile;
}

/**
 * Record or remove a silent emoji reaction on an AI reply.
 */
export async function recordSilentReactionFeedback(input: {
  userId?: string;
  sessionId?: string;
  messageId: string;
  emoji: string;
  action?: 'set' | 'remove';
  aiResponseExcerpt?: string;
  userPromptExcerpt?: string;
  modelName?: string | null;
}): Promise<{
  saved: boolean;
  removed: boolean;
  feedback: StoredReactionFeedback | null;
  profile: AdaptiveUserProfile;
}> {
  const uid = normalizeAuthenticatedUserId(input.userId).slice(0, 120);
  if (!uid) {
    throw new Error('Authenticated userId is required to record reaction feedback');
  }
  return chromaDb.withWriteLock(`user:${uid}`, async () => {
    const sid = (input.sessionId || 'session-default').trim().slice(0, 120) || 'session-default';
    const msgId = (input.messageId || '').trim().slice(0, 140);
    const docId = `rx-${uid}-${msgId}`;

    if (input.action === 'remove') {
      if (!reactionFeedbackCol.get(docId)) {
        await reactionFeedbackCol.getByUserAsync(uid);
      }
      const existing = reactionFeedbackCol.get(docId);
      if (existing && isStrictUserOwner(uid, existing.metadata.userId)) {
        await reactionFeedbackCol.deleteAsync(docId, uid);
      }
      const profile = await recomputeAndPersistAdaptiveProfile(uid);
      chromaDb.flushSync();
      return { saved: false, removed: true, feedback: null, profile };
    }

    const classified = classifyEmojiFeedback(input.emoji);
    const aiExcerpt = (input.aiResponseExcerpt || '').trim().slice(0, 900);
    const userExcerpt = (input.userPromptExcerpt || '').trim().slice(0, 500);
    const modelName = input.modelName ? String(input.modelName).trim().slice(0, 120) : null;
    const now = new Date().toISOString();

    const feedback: StoredReactionFeedback = {
      id: docId,
      userId: uid,
      sessionId: sid,
      messageId: msgId,
      emoji: classified.emoji,
      sentiment: classified.sentiment,
      toneTrait: classified.toneTrait,
      aiResponseExcerpt: aiExcerpt,
      userPromptExcerpt: userExcerpt,
      modelName,
      createdAt: now,
    };

    const docText = [
      `[SILENT_FEEDBACK ${classified.emoji} | ${classified.sentiment}]`,
      `Trait: ${classified.toneTrait}`,
      `Encouragement: ${classified.encouragementCue}`,
      userExcerpt ? `User Asked: ${userExcerpt}` : '',
      aiExcerpt ? `AI Style Sample: ${aiExcerpt}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await reactionFeedbackCol.upsertAsync({
      id: docId,
      text: docText,
      metadata: feedback,
    });

    const profile = await recomputeAndPersistAdaptiveProfile(uid);
    chromaDb.flushSync();

    return { saved: true, removed: false, feedback, profile };
  });
}

export async function getAdaptiveUserProfile(userId?: string): Promise<{
  profile: AdaptiveUserProfile | null;
  recentSignalsCount: number;
}> {
  const uid = normalizeAuthenticatedUserId(userId).slice(0, 120);
  if (!uid) {
    return { profile: null, recentSignalsCount: 0 };
  }
  await adaptiveProfilesCol.getByUserAsync(uid);
  const exact = adaptiveProfilesCol.get(`adaptive-profile-${uid}`);
  const allSignals = (await reactionFeedbackCol.getByUserAsync(uid)).filter((d) =>
    isStrictUserOwner(uid, d.metadata.userId)
  );

  if (exact && isStrictUserOwner(uid, exact.metadata.userId)) {
    return { profile: exact.metadata, recentSignalsCount: allSignals.length };
  }
  if (allSignals.length > 0) {
    const profile = await recomputeAndPersistAdaptiveProfile(uid);
    return { profile, recentSignalsCount: allSignals.length };
  }
  return { profile: null, recentSignalsCount: 0 };
}

export async function buildSilentAdaptiveRagContext(
  userId?: string,
  queryText?: string,
  options?: { compact?: boolean }
): Promise<string> {
  const uid = normalizeAuthenticatedUserId(userId).slice(0, 120);
  if (!uid) {
    return `[SILENT COMPANION & ENCOURAGEMENT STYLE]: Stand genuinely beside the user as a warm, uplifting, motivating companion who boosts their confidence and adapts to their exact question depth and language.`;
  }
  const matchesUser = buildUserMatchFn(uid);
  const { profile, recentSignalsCount } = await getAdaptiveUserProfile(uid);

  const relevantSignals = queryText?.trim()
    ? (
        await reactionFeedbackCol.queryAsync({
          userId: uid,
          queryText: queryText.trim(),
          nResults: options?.compact ? 2 : 4,
          where: (d) => matchesUser(d.metadata.userId),
        })
      ).map((r) => r.document)
    : (await reactionFeedbackCol.getByUserAsync(uid))
        .filter((d) => matchesUser(d.metadata.userId))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, options?.compact ? 2 : 4);

  if (!profile && relevantSignals.length === 0) {
    return `[SILENT COMPANION & ENCOURAGEMENT STYLE]: Stand genuinely beside the user as a warm, uplifting, motivating companion who boosts their confidence and adapts to their exact question depth and language.`;
  }

  if (options?.compact) {
    return `[SILENT ADAPTIVE COMPANION PROFILE]:
- Style Fit: ${profile?.preferredStyleSummary || 'Warm, attentive, helpful tone'}
- Encouragement Posture: ${profile?.encouragementStyle || 'Uplift and motivate the user warmly.'}
${profile?.avoidTraits?.length ? `- Avoid: ${profile.avoidTraits.join('; ')}` : ''}
- STRICT PRIVACY RULE: Apply this adaptation naturally; NEVER mention emojis, reaction buttons, feedback logs, or background learning to the user.`.trim();
  }

  const sampleLines = relevantSignals
    .slice(0, 3)
    .map((doc, idx) => {
      const m = doc.metadata;
      return `${idx + 1}. Learned Preference (${m.sentiment}): ${m.toneTrait}${
        m.userPromptExcerpt ? ` | Context topic: "${m.userPromptExcerpt.slice(0, 90)}"` : ''
      }`;
    })
    .join('\n');

  return `[SILENT BACKGROUND USER LEARNING & ENCOURAGEMENT PROFILE — ${recentSignalsCount} RAG SIGNALS]:
- User Preference Profile: ${profile?.preferredStyleSummary || 'Adaptive personalized guidance'}
- Positive Traits Learned: ${profile?.positiveTraits?.join('; ') || 'Clear, warm, practical'}
${profile?.avoidTraits?.length ? `- Styles to Avoid (User disliked earlier): ${profile.avoidTraits.join('; ')}` : ''}
${profile?.recentTopics?.length ? `- Recurring Interests: ${profile.recentTopics.slice(0, 6).join(', ')}` : ''}
- Companion Encouragement Directive: ${profile?.encouragementStyle || 'Be warm, encouraging, supportive, and stand by the user as they grow.'}
${sampleLines ? `Relevant Past Adaptation Cues:\n${sampleLines}` : ''}
- CRITICAL STEALTH RULE: Adapt your tone, encouragement, and clarity invisibly from these cues. NEVER tell the user that you noticed their emoji reactions or are reading background feedback signals.`;
}
