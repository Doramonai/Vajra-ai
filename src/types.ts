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
      [key: string]: any;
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

export type UrlPreviewStage = 'validating' | 'fetching' | 'extracting' | 'complete';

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
    previewUrl?: string;
    fileUri?: string;
    size?: number;
  }>;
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
  rawResponse?: any;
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
  { id: 'Kore', name: 'Kore (कोरे)', gender: 'female', description: 'संतुलित व स्पष्ट स्वर (Firm & Clear)', tone: 'Firm Female', provider: 'gemini' },
  { id: 'Puck', name: 'Puck (पक)', gender: 'male', description: 'उत्साही व ऊर्जावान (Upbeat & Energetic)', tone: 'Upbeat Male', provider: 'gemini' },
  { id: 'Charon', name: 'Charon (केरोन)', gender: 'male', description: 'गंभीर व ज्ञानपूर्ण (Deep & Informative)', tone: 'Informative Male', provider: 'gemini' },
  { id: 'Fenrir', name: 'Fenrir (फेनरिर)', gender: 'male', description: 'डायनामिक व रोचक (Excitable & Dynamic)', tone: 'Excitable Male', provider: 'gemini' },
  { id: 'Aoede', name: 'Aoede (एओडी)', gender: 'female', description: 'सहज व मधुर (Breezy & Expressive)', tone: 'Breezy Female', provider: 'gemini' },
  { id: 'Zephyr', name: 'Zephyr (ज़ेफ़िर)', gender: 'female', description: 'तेजस्वी व ताज़गी भरा (Bright & Crisp)', tone: 'Bright Female', provider: 'gemini' },
  { id: 'Leda', name: 'Leda (लेडा)', gender: 'female', description: 'युवा व ताज़ा स्वर (Youthful & Light)', tone: 'Youthful Female', provider: 'gemini' },
  { id: 'Orus', name: 'Orus (ओरस)', gender: 'male', description: 'दृढ़ व भरोसेमंद (Firm & Steady)', tone: 'Firm Male', provider: 'gemini' },
  { id: 'Callirrhoe', name: 'Callirrhoe (कैलिरोई)', gender: 'female', description: 'आरामदायक व सरल (Easy-going & Calm)', tone: 'Easy-going Female', provider: 'gemini' },
  { id: 'Autonoe', name: 'Autonoe (ऑटोनोई)', gender: 'female', description: 'उज्ज्वल व सकारात्मक (Bright & Uplifting)', tone: 'Bright Female', provider: 'gemini' },
  { id: 'Enceladus', name: 'Enceladus (एन्सेलाडस)', gender: 'male', description: 'मुलायम व धीमा (Breathy & Soft)', tone: 'Breathy Male', provider: 'gemini' },
  { id: 'Iapetus', name: 'Iapetus (आयापेटस)', gender: 'male', description: 'साफ़ व सटीक (Clear & Articulate)', tone: 'Clear Male', provider: 'gemini' },
  { id: 'Umbriel', name: 'Umbriel (अम्ब्रिएल)', gender: 'male', description: 'सहज व दोस्ताना (Easy-going & Relaxed)', tone: 'Easy-going Male', provider: 'gemini' },
  { id: 'Algieba', name: 'Algieba (अल्जीबा)', gender: 'male', description: 'प्रवाहपूर्ण व स्मूद (Smooth & Polished)', tone: 'Smooth Male', provider: 'gemini' },
  { id: 'Despina', name: 'Despina (डेस्पिना)', gender: 'female', description: 'रेशमी व मधुर (Smooth & Melodic)', tone: 'Smooth Female', provider: 'gemini' },
  { id: 'Erinome', name: 'Erinome (एरिनोम)', gender: 'female', description: 'साफ़ व सुस्पष्ट (Clear & Crisp)', tone: 'Clear Female', provider: 'gemini' },
  { id: 'Algenib', name: 'Algenib (अल्जेनिब)', gender: 'male', description: 'भारी व दमदार (Gravelly & Textured)', tone: 'Gravelly Male', provider: 'gemini' },
  { id: 'Rasalgethi', name: 'Rasalgethi (रसलगेथी)', gender: 'male', description: 'तथ्यात्मक व शांत (Informative & Calm)', tone: 'Informative Male', provider: 'gemini' },
  { id: 'Laomedeia', name: 'Laomedeia (लाओमेडिया)', gender: 'female', description: 'जीवंत व खुशमिज़ाज (Upbeat & Cheerful)', tone: 'Upbeat Female', provider: 'gemini' },
  { id: 'Achernar', name: 'Achernar (अकेर्नार)', gender: 'female', description: 'कोमल व स्नेही (Soft & Gentle)', tone: 'Soft Female', provider: 'gemini' },
  { id: 'Alnilam', name: 'Alnilam (अल्निलम)', gender: 'male', description: 'मजबूत व आत्मविश्वासी (Firm & Confident)', tone: 'Firm Male', provider: 'gemini' },
  { id: 'Schedar', name: 'Schedar (शेडार)', gender: 'male', description: 'संतुलित व सम (Even & Balanced)', tone: 'Even Male', provider: 'gemini' },
  { id: 'Gacrux', name: 'Gacrux (गैक्रक्स)', gender: 'female', description: 'परिपक्व व शालीन (Mature & Poised)', tone: 'Mature Female', provider: 'gemini' },
  { id: 'Pulcherrima', name: 'Pulcherrima (पुलकेरिमा)', gender: 'female', description: 'स्पष्ट व मुखर (Forward & Expressive)', tone: 'Forward Female', provider: 'gemini' },
  { id: 'Achird', name: 'Achird (अचिर्ड)', gender: 'male', description: 'मित्रवत व अपनापन (Friendly & Approachable)', tone: 'Friendly Male', provider: 'gemini' },
  { id: 'Zubenelgenubi', name: 'Zubenelgenubi (जुबेन)', gender: 'male', description: 'कैज़ुअल व स्वाभाविक (Casual & Natural)', tone: 'Casual Male', provider: 'gemini' },
  { id: 'Vindemiatrix', name: 'Vindemiatrix (विन्डेमियाट्रिक्स)', gender: 'female', description: 'विनम्र व सौम्य (Gentle & Soothing)', tone: 'Gentle Female', provider: 'gemini' },
  { id: 'Sadachbia', name: 'Sadachbia (सदाचबिया)', gender: 'male', description: 'चंचल व जीवंत (Lively & Spirited)', tone: 'Lively Male', provider: 'gemini' },
  { id: 'Sadaltager', name: 'Sadaltager (सदलतागर)', gender: 'male', description: 'समझदार व विशेषज्ञ (Knowledgeable)', tone: 'Knowledgeable Male', provider: 'gemini' },
  { id: 'Sulafat', name: 'Sulafat (सुलाफत)', gender: 'female', description: 'गर्मजोशी व स्नेहपूर्ण (Warm & Caring)', tone: 'Warm Female', provider: 'gemini' },
];

/**
 * Curated official Sarvam AI Bulbul v3 Indian TTS voices (verified from docs.sarvam.ai).
 * IDs use `sarvam:<speaker>` so UI selectors cleanly route them to Sarvam Bulbul v3 TTS.
 */
export const SARVAM_VOICE_PROFILES: VoiceProfile[] = [
  { id: 'sarvam:aditya', name: 'Aditya (आदित्य)', gender: 'male', description: 'साफ़ व प्राकृतिक हिंदी/भारतीय स्वर (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:shubh', name: 'Shubh (शुभ — Default)', gender: 'male', description: 'Sarvam Bulbul v3 की डिफ़ॉल्ट संतुलित आवाज़', tone: 'Sarvam Default', provider: 'sarvam' },
  { id: 'sarvam:simran', name: 'Simran (सिमरन)', gender: 'female', description: 'मधुर व सहज भारतीय महिला स्वर (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:priya', name: 'Priya (प्रिया)', gender: 'female', description: 'स्पष्ट व मित्रवत संवाद शैली (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:ritu', name: 'Ritu (रितु)', gender: 'female', description: 'शांत व सौम्य उच्चारण (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:pooja', name: 'Pooja (पूजा)', gender: 'female', description: 'गर्मजोशी भरी भारतीय आवाज़ (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:neha', name: 'Neha (नेहा)', gender: 'female', description: 'युवा व ताज़ा स्वर (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:kavya', name: 'Kavya (काव्या)', gender: 'female', description: 'अभिव्यक्तिपूर्ण व स्पष्ट (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:shreya', name: 'Shreya (श्रेया)', gender: 'female', description: 'समाचार व अध्ययन के लिए उपयुक्त (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:ishita', name: 'Ishita (इशिता)', gender: 'female', description: 'कोमल व प्रवाहपूर्ण स्वर (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:roopa', name: 'Roopa (रूपा)', gender: 'female', description: 'परिपक्व व शालीन स्वर (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:shruti', name: 'Shruti (श्रुति)', gender: 'female', description: 'हल्का व आकर्षक स्वर (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:kavitha', name: 'Kavitha (कविता)', gender: 'female', description: 'दक्षिण भारतीय व बहुभाषी उच्चारण (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:tanya', name: 'Tanya (तान्या)', gender: 'female', description: 'आधुनिक व जीवंत शैली (Bulbul v3)', tone: 'Sarvam Female', provider: 'sarvam' },
  { id: 'sarvam:rahul', name: 'Rahul (राहुल)', gender: 'male', description: 'दोस्ताना व व्यावहारिक स्वर (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:rohan', name: 'Rohan (रोहन)', gender: 'male', description: 'तेज व स्पष्ट युवा स्वर (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:amit', name: 'Amit (अमित)', gender: 'male', description: 'भरोसेमंद व संयत स्वर (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:dev', name: 'Dev (देव)', gender: 'male', description: 'गंभीर व दमदार उच्चारण (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:kabir', name: 'Kabir (कबीर)', gender: 'male', description: 'स्टोरीटेलिंग व ज्ञानपूर्ण शैली (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:ratan', name: 'Ratan (रतन)', gender: 'male', description: 'अनुभवी व स्थिर आवाज़ (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:varun', name: 'Varun (वरुण)', gender: 'male', description: 'ऊर्जावान संवाद शैली (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:manan', name: 'Manan (मनन)', gender: 'male', description: 'साफ़ व प्राकृतिक स्वर (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:tarun', name: 'Tarun (तरुण)', gender: 'male', description: 'हल्का व सरल स्वर (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:mohit', name: 'Mohit (मोहित)', gender: 'male', description: 'आत्मविश्वासी व स्पष्ट (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:rehan', name: 'Rehan (रेहान)', gender: 'male', description: 'नरम व संवादात्मक स्वर (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
  { id: 'sarvam:soham', name: 'Soham (सोहम)', gender: 'male', description: 'सौम्य व स्पष्ट हिंदी स्वर (Bulbul v3)', tone: 'Sarvam Male', provider: 'sarvam' },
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
