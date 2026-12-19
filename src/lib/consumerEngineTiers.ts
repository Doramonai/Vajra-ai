import { AVAILABLE_MODELS } from './models.ts';

export type ConsumerEngineTierId =
  | 'auto_smart'
  | 'gemini_helium'
  | 'sarvam_105b'
  | 'sarvam_conversations'
  | 'sarvam_gemma4'
  | 'gemini_4_hydrogen';

export interface ConsumerEngineTier {
  id: ConsumerEngineTierId;
  label: string;
  subtitle: string;
  primaryModel: string;
  thinkingLevel: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';
}

export const CONSUMER_ENGINE_TIERS: ConsumerEngineTier[] = [
  {
    id: 'auto_smart',
    label: 'Auto Smart',
    subtitle: 'Multi-provider cascade',
    primaryModel: 'auto',
    thinkingLevel: 'MEDIUM',
  },
  {
    id: 'gemini_helium',
    label: 'Gemini Helium',
    subtitle: 'Fast & Smart • 1M context • Google primary',
    primaryModel: 'gemini-helium',
    thinkingLevel: 'HIGH',
  },
  {
    id: 'sarvam_105b',
    label: 'Sarvam 105B',
    subtitle: 'Flagship Hindi/English reasoning & chat',
    primaryModel: 'sarvam-105b',
    thinkingLevel: 'MEDIUM',
  },
  {
    id: 'sarvam_conversations',
    label: 'Sarvam Conversations',
    subtitle: 'Conversational Hindi/Hinglish model',
    primaryModel: 'sarvam-105b-conversations',
    thinkingLevel: 'MEDIUM',
  },
  {
    id: 'sarvam_gemma4',
    label: 'Sarvam Gemma 4 (31B)',
    subtitle: '256K context, coding + reasoning + vision',
    primaryModel: 'gemma4',
    thinkingLevel: 'MEDIUM',
  },
  {
    id: 'gemini_4_hydrogen',
    label: 'Gemini 4 Hydrogen',
    subtitle: 'Google backup multimodal & reasoning',
    primaryModel: 'gemini-4-hydrogen',
    thinkingLevel: 'HIGH',
  },
];

export function resolveConsumerEngineTier(
  primaryModel?: string,
  _thinkingLevel?: string
): ConsumerEngineTierId {
  const m = String(primaryModel || 'auto').toLowerCase().trim();
  if (m === 'gemini-helium') return 'gemini_helium';
  if (m === 'sarvam-105b') return 'sarvam_105b';
  if (m === 'sarvam-105b-conversations') return 'sarvam_conversations';
  if (m === 'gemma4') return 'sarvam_gemma4';
  if (m === 'gemini-4-hydrogen') return 'gemini_4_hydrogen';
  return 'auto_smart';
}

export function getConsumerEngineDisplayLabel(
  primaryModel?: string,
  thinkingLevel?: string
): string {
  const raw = String(primaryModel || 'auto').trim();
  const normalized = raw.toLowerCase();
  const tierMatch = CONSUMER_ENGINE_TIERS.find(
    (t) => t.primaryModel.toLowerCase() === normalized
  );
  if (tierMatch) {
    return tierMatch.label;
  }
  const catalogMatch = AVAILABLE_MODELS.find(
    (m) => m.id.toLowerCase() === normalized
  );
  if (catalogMatch) {
    return catalogMatch.name;
  }
  const id = resolveConsumerEngineTier(primaryModel, thinkingLevel);
  return CONSUMER_ENGINE_TIERS.find((t) => t.id === id)?.label || 'Auto Smart';
}
