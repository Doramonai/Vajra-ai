export type AgentMode =
  | 'autonomous'
  | 'council'
  | 'research'
  | 'code'
  | 'prompt_optimizer';

export type Language = 'hi' | 'en';

declare global {
  interface Window {
    ENV?: {
      [key: string]: unknown;
    };
  }
}


export interface AgentStep {
  step: number;
  title: string;
  detail: string;
  status: 'completed' | 'in_progress' | 'pending';
  time: number;
}

export interface GroundingSource {
  title: string;
  url: string;
}

export type UrlPreviewStage = 'validating' | 'safety_check' | 'fetching' | 'extracting' | 'complete';

export interface UrlPreviewMeta {
  url: string;
  finalUrl?: string;
  domain: string;
  title: string;
  description?: string;
  canonicalUrl?: string;
  status: 'reading' | 'read' | 'js_required' | 'blocked' | 'timeout' | 'unsupported_type' | 'too_large' | 'error';
  stage?: UrlPreviewStage;
  stageHistory?: UrlPreviewStage[];
  charCount: number;
  cached: boolean;
  truncated: boolean;
  note?: string;
  durationMs?: number;
  reason?: string;
}

export interface AgentResponse {
  text: string;
  mode: AgentMode;
  executionTimeMs: number;
  confidenceScore: string;
  steps: AgentStep[];
  sources: GroundingSource[];
  extractedCode?: string | null;
  modelName: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent';
  content: string;
  timestamp: string;
  mode?: AgentMode;
  responseMeta?: AgentResponse;
}

export interface CodeSimulationResult {
  output: string;
  status: 'success' | 'error';
  complexity: {
    time: string;
    space: string;
  };
  securityScore: 'Safe' | 'Warning' | 'Critical';
  analysis: string;
}

export type AppViewMode = 'foundational_preview' | 'chat_workstation';

export interface AtomicTask {
  id: string;
  instruction: string;
  category: string;
  priority: 'High' | 'Medium' | 'Critical';
  prerequisites: string[];
  status: string;
}

export interface ExtractedEntity {
  name: string;
  type: string;
  role: string;
  constraintRule: string;
}

export interface ExecutionPlanStep {
  step: number;
  phase: string;
  title: string;
  reasoning: string;
  expectedOutcome: string;
}

export interface LogicalAudit {
  consistencyCheck: string;
  edgeCases: string[];
  validityScore: string;
  reasoningParadigm: string;
}

export interface ModelDiagnostics {
  architecture: string;
  latencyMs: number;
  tokenEntropy: string;
  entitiesExtracted: number;
  subTasksResolved: number;
  timestamp: string;
}

export interface SecondaryModelPerspective {
  name: string;
  role: string;
  perspective: string;
}

export interface SelfHealingStatus {
  diagnosticEngine: string;
  commanderEngine: string;
  health: string;
  recentFixes: string[];
}

export interface DecompositionResult {
  planId?: string;
  trace?: {
    id: string;
    verificationVerdict?: string;
    waves?: Array<{ waveIndex: number; subtaskIds: string[] }>;
    subtasks?: Array<{
      id: string;
      title: string;
      assignedRole: string;
      requiredTool?: string;
      dependencies: string[];
      status: string;
      error?: string;
    }>;
    steps?: Array<{
      stepNumber: number;
      subtaskId: string;
      title: string;
      agentRole: string;
      status: string;
      evaluation: string;
      toolName?: string;
      observation: string;
      durationMs: number;
      timestamp: string;
      waveIndex?: number;
    }>;
  };
  summary: string;
  mode?: AgentMode;
  sources?: GroundingSource[];
  primaryModel?: string;
  secondaryModels?: SecondaryModelPerspective[];
  atomicTasks: AtomicTask[];
  entities: ExtractedEntity[];
  executionPlan: ExecutionPlanStep[];
  logicalAudit: LogicalAudit;
  selfHealingStatus?: SelfHealingStatus;
  finalFulfillment: string;
  diagnostics: ModelDiagnostics;
}

export type AppScreen =
  | 'landing'
  | 'login'
  | 'chat'
  | 'library'
  | 'settings'
  | 'privacy'
  | 'studio'
  | 'docs'
  | 'tasks'
  | 'forms'
  | 'slides'
  | 'gmail'
  | 'calendar'
  | 'self_healing'
  | 'gesture_diagnostic'
  | 'contacts'
  | 'classroom'
  | 'dev_lab'
  | 'benchmark';

export interface ProviderBenchmarkMetric {
  providerId: 'groq' | 'nvidia' | 'gemini' | 'cloudflare' | 'openrouter' | 'sarvam';
  providerName: string;
  modelId: string;
  modelName: string;
  status: 'idle' | 'running' | 'success' | 'error';
  ttftMs: number;
  totalLatencyMs: number;
  promptTokens: number;
  completionTokens: number;
  tokensPerSec: number;
  charsPerSec: number;
  outputSnippet?: string;
  fullOutput?: string;
  error?: string;
  circuitState?: 'CLOSED' | 'HALF_OPEN' | 'OPEN';
  timestamp?: number;
}


export type ThemeAccent = 'violet' | 'amber' | 'cyan' | 'emerald';

export type PersonaMode = 'mitra' | 'engineer' | 'guru' | 'rapid';

export type InChatArtifactType = 'slides' | 'pdf' | 'gmail' | 'code' | 'doc' | 'widget' | 'youtube' | 'quiz' | 'csv' | 'audio_notes';

export interface InChatQuizQuestion {
  id: number;
  question: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
}

export interface InChatFlashcard {
  front: string;
  back: string;
}

export interface InChatQuizData {
  title: string;
  topic?: string;
  difficulty?: 'easy' | 'medium' | 'hard';
  timeLimitSec?: number;
  questions: InChatQuizQuestion[];
  cards?: InChatFlashcard[];
}

export interface InChatSlide {
  title: string;
  bullets: string[];
  notes?: string;
  accent?: string;
}

export interface InChatGmailDraft {
  to?: string;
  subject?: string;
  body: string;
  cc?: string;
  bcc?: string;
}

export interface InChatArtifact {
  id: string;
  type: InChatArtifactType;
  title: string;
  rawContent: string;
  language?: string; // e.g. python, html, ts
  widgetCategory?: 'calculator' | 'chart' | 'simulation' | 'game' | 'map' | 'productivity' | 'general';
  slides?: InChatSlide[];
  email?: InChatGmailDraft;
  quiz?: InChatQuizData;
  csvHeaders?: string[];
  csvRows?: string[][];
  pageCount?: number;
  previewHtml?: string;
  summary?: string;
  youtubeVideoId?: string;
  youtubeUrl?: string;
}

export interface ChatProcessStep {
  id: string;
  phase: 'security' | 'memory' | 'weather' | 'search' | 'media' | 'model' | 'thinking' | 'coding';
  label: string;
  detail?: string;
  status: 'running' | 'done' | 'fallback';
  latencyMs?: number;
  errorSource?:
    | 'UPSTREAM_GOVERNOR'
    | 'PROVIDER'
    | 'INTERNAL'
    | 'provider'
    | 'search'
    | 'scrape'
    | 'governor'
    | 'safety'
    | 'network'
    | 'client';
  httpStatus?: number;
  provider?: string;
  model?: string;
  governorReason?: string;
  retryAfterMs?: number;
  operation?: 'search' | 'scrape';
  engine?: string;
  billingTier?: 'free' | 'opt-in';
}

export interface CrossVerifyConsensus {
  agreementPercent: number | null;
  status: string;
  consensusStatus?: string;
  providers: Array<{
    provider: string;
    model: string;
    summary: string;
  }>;
  keyDifferences?: string;
  latencyMs?: number;
}

export interface ChatAttachmentItem {
  id?: string;
  data: string;
  fileUri?: string;
  mimeType: string;
  name: string;
  size?: number;
  previewUrl?: string;
  status?: 'uploading' | 'ready' | 'error';
  progress?: number;
  errorMessage?: string;
}

export interface MobileChatMessage {
  id: string;
  role: 'user' | 'model';
  content: string;
  timestamp: string;
  imageUri?: string;
  documentName?: string;
  attachments?: Array<{
    name: string;
    mimeType: string;
    data?: string;
    previewUrl?: string;
    fileUri?: string;
    size?: number;
  }>;
  requestOptions?: {
    councilMode?: boolean;
    crossVerify?: boolean;
  };
  generatedImageUrl?: string;
  sources?: Array<{ title: string; url: string }>;
  urlPreviews?: UrlPreviewMeta[];
  modelName?: string;
  provider?: string;
  modelId?: string;
  friendlyName?: string;
  isFallback?: boolean;
  fallbackFrom?: string;
  fallbackReason?: string;
  latencyMs?: number;
  isStreaming?: boolean;
  error?: string;
  personaUsed?: PersonaMode;
  artifacts?: InChatArtifact[];
  thinkingLevel?: string;
  thought?: string;
  processSteps?: ChatProcessStep[];
  crossVerify?: CrossVerifyConsensus;
}

export interface AppSettings {
  geminiApiKey: string;
  groqApiKey?: string;
  nvidiaApiKey?: string;
  openrouterApiKey?: string;
  sarvamApiKey?: string;
  cloudflareAccountId?: string;
  cloudflareApiToken?: string;
  themeAccent: ThemeAccent;
  colorMode?: 'dark' | 'light';
  primaryModel: string;
  autoSpeak: boolean;
  speechRate: number;
  searchGrounding: boolean;
  exaSearchEnabled?: boolean;
  firecrawlSearchEnabled?: boolean;
  brightDataSearchEnabled?: boolean;
  appName: 'तत्व AI' | 'मित्र AI' | 'वज्र AI' | string;
  thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';
  preferredLanguage?: string;
  uiLanguage?: import('./i18n/types').UiLanguageCode;
  sttLanguage?: string;
  userName?: string;
  userEmail?: string;
  personaMode?: PersonaMode;
  preferredVoice?: string;
  writingStyleCard?: string;
}

export interface ImageDebugInfo {
  timestamp: string;
  prompt: string;
  status: 'success' | 'error' | 'idle';
  httpStatus?: number;
  corsPassed?: boolean;
  payloadSize?: number;
  responseSizeBytes?: number;
  engine?: string;
  imageUrl?: string;
  rawResponse?: unknown;
  rawError?: string;
  latencyMs?: number;
  diagnosticNote?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  isPinned?: boolean;
  messages: MobileChatMessage[];
  uploadedFiles?: Array<{
    fileName: string;
    fileType: string;
    summary: string;
    uploadedAt: string;
  }>;
}

export interface ProxyLogEntry {
  id: string;
  timestamp: string;
  provider: 'gemini' | 'groq' | 'nvidia' | 'system';
  endpoint: string;
  model: string;
  statusCode: number;
  providerErrorCode?: number | string;
  latencyMs: number;
  payloadSummary: string;
  sanitizedHeaders: Record<string, string>;
  error?: string;
}

export interface VoiceProfile {
  id: string;
  name: string;
  gender: 'female' | 'male';
  description: string;
  tone: string;
  provider?: 'gemini' | 'sarvam';
}

export const MITRA_VOICE_PROFILES: VoiceProfile[] = [
  { id: 'Kore', name: 'Kore', gender: 'female', description: 'Firm & Clear', tone: 'Firm Female', provider: 'gemini' },
  { id: 'Puck', name: 'Puck', gender: 'male', description: 'Upbeat & Energetic', tone: 'Upbeat Male', provider: 'gemini' },
  { id: 'Charon', name: 'Charon', gender: 'male', description: 'Deep & Informative', tone: 'Informative Male', provider: 'gemini' },
  { id: 'Fenrir', name: 'Fenrir', gender: 'male', description: 'Excitable & Dynamic', tone: 'Excitable Male', provider: 'gemini' },
  { id: 'Aoede', name: 'Aoede', gender: 'female', description: 'Breezy & Expressive', tone: 'Breezy Female', provider: 'gemini' },
  { id: 'Zephyr', name: 'Zephyr', gender: 'female', description: 'Bright & Crisp', tone: 'Bright Female', provider: 'gemini' },
  { id: 'Leda', name: 'Leda', gender: 'female', description: 'Youthful & Light', tone: 'Youthful Female', provider: 'gemini' },
  { id: 'Orus', name: 'Orus', gender: 'male', description: 'Firm & Steady', tone: 'Firm Male', provider: 'gemini' },
  { id: 'Callirrhoe', name: 'Callirrhoe', gender: 'female', description: 'Easy-going & Calm', tone: 'Easy-going Female', provider: 'gemini' },
  { id: 'Autonoe', name: 'Autonoe', gender: 'female', description: 'Bright & Uplifting', tone: 'Bright Female', provider: 'gemini' },
  { id: 'Enceladus', name: 'Enceladus', gender: 'male', description: 'Breathy & Soft', tone: 'Breathy Male', provider: 'gemini' },
  { id: 'Iapetus', name: 'Iapetus', gender: 'male', description: 'Clear & Articulate', tone: 'Clear Male', provider: 'gemini' },
  { id: 'Umbriel', name: 'Umbriel', gender: 'male', description: 'Easy-going & Relaxed', tone: 'Easy-going Male', provider: 'gemini' },
  { id: 'Algieba', name: 'Algieba', gender: 'male', description: 'Smooth & Polished', tone: 'Smooth Male', provider: 'gemini' },
  { id: 'Despina', name: 'Despina', gender: 'female', description: 'Smooth & Melodic', tone: 'Smooth Female', provider: 'gemini' },
  { id: 'Erinome', name: 'Erinome', gender: 'female', description: 'Clear & Crisp', tone: 'Clear Female', provider: 'gemini' },
  { id: 'Algenib', name: 'Algenib', gender: 'male', description: 'Gravelly & Textured', tone: 'Gravelly Male', provider: 'gemini' },
  { id: 'Rasalgethi', name: 'Rasalgethi', gender: 'male', description: 'Informative & Calm', tone: 'Informative Male', provider: 'gemini' },
  { id: 'Laomedeia', name: 'Laomedeia', gender: 'female', description: 'Upbeat & Cheerful', tone: 'Upbeat Female', provider: 'gemini' },
  { id: 'Achernar', name: 'Achernar', gender: 'female', description: 'Soft & Gentle', tone: 'Soft Female', provider: 'gemini' },
  { id: 'Alnilam', name: 'Alnilam', gender: 'male', description: 'Firm & Confident', tone: 'Firm Male', provider: 'gemini' },
  { id: 'Schedar', name: 'Schedar', gender: 'male', description: 'Even & Balanced', tone: 'Even Male', provider: 'gemini' },
  { id: 'Gacrux', name: 'Gacrux', gender: 'female', description: 'Mature & Poised', tone: 'Mature Female', provider: 'gemini' },
  { id: 'Pulcherrima', name: 'Pulcherrima', gender: 'female', description: 'Forward & Expressive', tone: 'Forward Female', provider: 'gemini' },
  { id: 'Achird', name: 'Achird', gender: 'male', description: 'Friendly & Approachable', tone: 'Friendly Male', provider: 'gemini' },
  { id: 'Zubenelgenubi', name: 'Zubenelgenubi', gender: 'male', description: 'Casual & Natural', tone: 'Casual Male', provider: 'gemini' },
  { id: 'Vindemiatrix', name: 'Vindemiatrix', gender: 'female', description: 'Gentle & Soothing', tone: 'Gentle Female', provider: 'gemini' },
  { id: 'Sadachbia', name: 'Sadachbia', gender: 'male', description: 'Lively & Spirited', tone: 'Lively Male', provider: 'gemini' },
  { id: 'Sadaltager', name: 'Sadaltager', gender: 'male', description: 'Knowledgeable & Poised', tone: 'Knowledgeable Male', provider: 'gemini' },
  { id: 'Sulafat', name: 'Sulafat', gender: 'female', description: 'Warm & Caring', tone: 'Warm Female', provider: 'gemini' },
];

/**
 * Curated official Sarvam AI Bulbul v3 Indian TTS voices (verified from docs.sarvam.ai).
 * IDs use `sarvam:<speaker>` so UI selectors cleanly route them to Sarvam Bulbul v3 TTS.
 */
export const SARVAM_VOICE_PROFILES: VoiceProfile[] = [
  { id: 'sarvam:aditya', name: 'Aditya', gender: 'male', description: 'Clear & natural Hindi/Indian voice (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:shubh', name: 'Shubh (Default)', gender: 'male', description: 'Balanced default voice on Sarvam Bulbul v3', tone: 'Sarvam Default', provider: 'sarvam' },
  { id: 'sarvam:simran', name: 'Simran', gender: 'female', description: 'Warm & natural Indian female voice (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:priya', name: 'Priya', gender: 'female', description: 'Clear & friendly conversational tone (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:ritu', name: 'Ritu', gender: 'female', description: 'Calm & gentle articulation (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:pooja', name: 'Pooja', gender: 'female', description: 'Warm Indian voice (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:neha', name: 'Neha', gender: 'female', description: 'Youthful & fresh voice (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:kavya', name: 'Kavya', gender: 'female', description: 'Expressive & clear delivery (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:shreya', name: 'Shreya', gender: 'female', description: 'Suited for news & study narration (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:ishita', name: 'Ishita', gender: 'female', description: 'Soft & fluent voice (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:roopa', name: 'Roopa', gender: 'female', description: 'Mature & poised voice (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:shruti', name: 'Shruti', gender: 'female', description: 'Light & engaging voice (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:kavitha', name: 'Kavitha', gender: 'female', description: 'South Indian & multilingual accent (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:tanya', name: 'Tanya', gender: 'female', description: 'Modern & lively style (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:rahul', name: 'Rahul', gender: 'male', description: 'Friendly & practical tone (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:rohan', name: 'Rohan', gender: 'male', description: 'Crisp & energetic young voice (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:amit', name: 'Amit', gender: 'male', description: 'Steady & trustworthy voice (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:dev', name: 'Dev', gender: 'male', description: 'Deep & commanding articulation (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:kabir', name: 'Kabir', gender: 'male', description: 'Storytelling & informative style (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:ratan', name: 'Ratan', gender: 'male', description: 'Seasoned & steady voice (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:varun', name: 'Varun', gender: 'male', description: 'Energetic conversational style (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:manan', name: 'Manan', gender: 'male', description: 'Clear & natural tone (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:tarun', name: 'Tarun', gender: 'male', description: 'Light & easy-going voice (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:mohit', name: 'Mohit', gender: 'male', description: 'Confident & articulate (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:rehan', name: 'Rehan', gender: 'male', description: 'Soft & conversational voice (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:soham', name: 'Soham', gender: 'male', description: 'Gentle & clear Hindi voice (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
];

export const ALL_TTS_VOICE_PROFILES: VoiceProfile[] = [
  ...MITRA_VOICE_PROFILES,
  ...SARVAM_VOICE_PROFILES,
];

export function isSarvamTtsVoiceId(voiceId: unknown): boolean {
  return typeof voiceId === 'string' && voiceId.trim().toLowerCase().startsWith('sarvam:');
}

export interface ProactiveAlert {
  id: string;
  title: string;
  message: string;
  type: 'warning' | 'info' | 'success' | 'nudge';
  category: 'sleep_reminder' | 'daily_wrapup' | 'memory_nudge' | 'system';
  timestamp: string;
  spokenText?: string;
  actionUrl?: string;
}

export type DevLabBuildTarget = 'mobile_apk' | 'web_app' | 'fullstack' | 'game_3d' | 'slides' | 'widget';

export interface DevLabFile {
  path: string;
  language: string;
  content: string;
}

export interface DevLabProject {
  projectTitle: string;
  summary: string;
  target: DevLabBuildTarget;
  files: DevLabFile[];
  previewHtml: string;
  slides?: InChatSlide[];
  modelUsed?: string;
  providerUsed?: string;
  latencyMs?: number;
}

export interface DevLabDraftPayload {
  title: string;
  prompt?: string;
  target: DevLabBuildTarget;
  previewHtml?: string;
  rawContent?: string;
  language?: string;
  files?: DevLabFile[];
  slides?: InChatSlide[];
}

export type LibraryItemType = 'image' | 'code_app' | 'file' | 'answer';

export interface LibraryItem {
  id: string;
  type: LibraryItemType;
  title: string;
  prompt: string;
  inputSummary?: string;
  sourceImageUri?: string;
  fileName?: string;
  fileMimeType?: string;
  outputText?: string;
  imageUrl?: string;
  previewHtml?: string;
  rawCode?: string;
  language?: string;
  target?: DevLabBuildTarget;
  files?: DevLabFile[];
  slides?: InChatSlide[];
  modelName?: string;
  provider?: string;
  sessionId?: string;
  isEditedImage?: boolean;
  createdAt: string;
}
