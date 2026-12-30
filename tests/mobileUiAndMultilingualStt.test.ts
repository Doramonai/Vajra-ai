import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  STT_LANGUAGE_OPTIONS,
  normalizeSttLanguageCode,
  isSupportedSttLanguage,
  isIndianSttLanguage,
} from '../src/lib/sttLanguages.ts';
import { detectSpokenLanguage } from '../src/utils/voiceEngine.ts';
import {
  MAX_SYNC_STT_AUDIO_BYTES,
  MAX_SYNC_STT_DURATION_SECONDS,
  GoogleCloudSttError,
  buildGoogleCloudSttEndpoint,
  resolveGoogleCloudSttConfig,
  validateSttAudioRequest,
  transcribeWithGoogleCloudSttV2,
} from '../src/server/services/googleCloudStt.ts';

const readSource = (relPath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

test('Part A — App.tsx removes FloatingMitraWidget & FloatingVoiceWidget while preserving Mitra Live & Sidebar relocation', () => {
  const appSrc = readSource('src/App.tsx');
  assert.ok(!appSrc.includes('FloatingMitraWidget'), 'FloatingMitraWidget should be removed from App.tsx');
  assert.ok(!appSrc.includes('FloatingVoiceWidget'), 'FloatingVoiceWidget (extra mic) should be removed from App.tsx');
  assert.ok(appSrc.includes('tattva:open_mitra_live'), 'Mitra Live navigation trigger must remain preserved');
  assert.ok(appSrc.includes('isCrossVerifyEnabled={isCrossVerifyEnabled}'), 'App.tsx must lift isCrossVerifyEnabled state');
  assert.ok(appSrc.includes('onToggleCrossVerify='), 'App.tsx must wire onToggleCrossVerify to SidebarDrawer');
  assert.ok(appSrc.includes('onOpenArena='), 'App.tsx must pass onOpenArena to SidebarDrawer');
  assert.ok(appSrc.includes('onExportMarkdown='), 'App.tsx must pass onExportMarkdown to SidebarDrawer');
  assert.ok(appSrc.includes('onExportHtml='), 'App.tsx must pass onExportHtml to SidebarDrawer');
});

test('Part A — ChatView.tsx header keeps only Account, Live & Settings and removes duplicate controls', () => {
  const chatSrc = readSource('src/components/ChatView.tsx');

  // Extract header JSX block
  const headerMatch = chatSrc.match(/<header[\s\S]*?<\/header>/);
  assert.ok(headerMatch, 'ChatView.tsx should contain a <header> block');
  const header = headerMatch[0];

  assert.ok(!header.includes('onOpenQuickSwitcher'), 'Header must not render Quick Search button');
  assert.ok(!header.includes('<Search'), 'Header must not contain Search icon button');
  assert.ok(!header.includes('onOpenArena'), 'Header must not render Model Arena button');
  assert.ok(!header.includes('<Swords'), 'Header must not contain Swords icon button');
  assert.ok(!header.includes('showExportMenu'), 'Header must not contain top-level Export dropdown');
  assert.ok(!header.includes('exportChatAsMarkdown'), 'Header must not directly expose top-level Markdown export');

  // Essential controls preserved
  assert.ok(header.includes('UserProfileMenu'), 'Header must preserve Account/UserProfileMenu');
  assert.ok(header.includes('localizedBrand.liveName'), 'Header must preserve Live button');
  assert.ok(header.includes('onOpenSettings'), 'Header must preserve Settings button');

  // Per-message PDF download preserved
  assert.ok(chatSrc.includes('const handleExportPdf'), 'Per-message PDF download handler must remain preserved');

  // Duplicate Auto Smart cycler & Satya Check button removed from ChatView toolbar
  assert.ok(!chatSrc.includes('CONSUMER_ENGINE_TIERS'), 'Duplicate Auto Smart cycler must be removed from ChatView');
  assert.ok(!chatSrc.includes('<span>सत्य चेक</span>'), 'Duplicate Satya Check button must be removed from ChatView');

  // Exactly ONE standalone <Mic icon inside ChatView (bottom Input Bar)
  const micMatches = chatSrc.match(/<Mic\s/g) || [];
  assert.equal(micMatches.length, 1, `Expected exactly 1 <Mic> button in ChatView, found ${micMatches.length}`);
});

test('Part A — SidebarDrawer.tsx contains Satya Check, Model Arena, and Chat Export controls', () => {
  const sidebarSrc = readSource('src/components/SidebarDrawer.tsx');
  const hiLocale = JSON.parse(readSource('src/i18n/locales/hi.json')) as Record<string, string>;
  assert.ok(sidebarSrc.includes("t('sidebar.crossVerifyLabel')"), 'Sidebar must contain labelled Satya Check toggle');
  assert.ok(sidebarSrc.includes('onToggleCrossVerify'), 'Sidebar Satya Check must wire to real onToggleCrossVerify');
  assert.ok(sidebarSrc.includes("t('sidebar.modelArena')"), 'Sidebar must contain relocated Model Arena action');
  assert.ok(sidebarSrc.includes("t('sidebar.exportMarkdown')"), 'Sidebar must contain relocated Markdown export');
  assert.ok(sidebarSrc.includes("t('sidebar.exportHtml')"), 'Sidebar must contain relocated HTML export');
  assert.ok(hiLocale['sidebar.crossVerifyLabel']?.includes('सत्य'));
  assert.ok(hiLocale['sidebar.modelArena']?.includes('मॉडल'));
  assert.ok(hiLocale['sidebar.exportMarkdown']?.includes('Markdown'));
  assert.ok(hiLocale['sidebar.exportHtml']?.includes('HTML'));
});

test('Part B — Multilingual STT language catalog includes official Indian & major international languages', () => {
  const requiredCodes = [
    'auto',
    'hi-IN',
    'en-IN',
    'bn-IN',
    'ta-IN',
    'te-IN',
    'mr-IN',
    'gu-IN',
    'pa-IN',
    'en-US',
    'es-ES',
    'fr-FR',
  ];
  for (const code of requiredCodes) {
    assert.ok(isSupportedSttLanguage(code), `Missing required STT language code: ${code}`);
  }
  assert.equal(normalizeSttLanguageCode('hi_in'), 'hi-IN');
  assert.equal(normalizeSttLanguageCode('bn'), 'bn-IN');
  assert.equal(normalizeSttLanguageCode('unknown-ZZ'), 'auto');
  assert.equal(isIndianSttLanguage('ta-IN'), true);
  assert.equal(isIndianSttLanguage('fr-FR'), false);
  assert.ok(STT_LANGUAGE_OPTIONS.length >= 20, 'Catalog should include Indian and international languages');
});

test('Part B — detectSpokenLanguage accurately detects Indian scripts, Hinglish, English & international scripts', () => {
  assert.equal(detectSpokenLanguage('नमस्ते, आज का मौसम कैसा है?'), 'hi-IN');
  assert.equal(detectSpokenLanguage('तुम्ही कसे आहात? मला माहिती हवी आहे'), 'mr-IN');
  assert.equal(detectSpokenLanguage('Aaj kya kaam karna hai batao'), 'hi-IN');
  assert.equal(detectSpokenLanguage('Please summarize this architecture document'), 'en-IN');
  assert.equal(detectSpokenLanguage('নমস্কার, আপনি কেমন আছেন?'), 'bn-IN');
  assert.equal(detectSpokenLanguage('வணக்கம், நீங்கள் எப்படி இருக்கிறீர்கள்?'), 'ta-IN');
  assert.equal(detectSpokenLanguage('నమస్కారం, మీరు ఎలా ఉన్నారు?'), 'te-IN');
  assert.equal(detectSpokenLanguage('નમસ્તે, તમે કેમ છો?'), 'gu-IN');
  assert.equal(detectSpokenLanguage('ਸਤ ਸ੍ਰੀ ਅਕਾਲ, ਤੁਸੀਂ ਕਿਵੇਂ ਹੋ?'), 'pa-IN');
  assert.equal(detectSpokenLanguage('こんにちは、お元気ですか'), 'ja-JP');
  assert.equal(detectSpokenLanguage('안녕하세요 반갑습니다'), 'ko-KR');
});

test('Part B — Google Cloud STT V2 config & validation checks enforce security bounds', () => {
  const unconfigured = resolveGoogleCloudSttConfig({} as NodeJS.ProcessEnv);
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.model, 'chirp_3');

  assert.equal(
    buildGoogleCloudSttEndpoint('demo-proj', 'us'),
    'https://us-speech.googleapis.com/v2/projects/demo-proj/locations/us/recognizers/_:recognize'
  );
  assert.equal(
    buildGoogleCloudSttEndpoint('demo-proj', 'global'),
    'https://speech.googleapis.com/v2/projects/demo-proj/locations/global/recognizers/_:recognize'
  );

  // Empty buffer rejected
  assert.equal(validateSttAudioRequest({ audioBuffer: Buffer.alloc(0), audioMime: 'audio/webm' }).ok, false);
  // Too large rejected
  assert.equal(
    validateSttAudioRequest({
      audioBuffer: Buffer.alloc(MAX_SYNC_STT_AUDIO_BYTES + 1),
      audioMime: 'audio/webm',
    }).ok,
    false
  );
  // Unsupported MIME rejected
  assert.equal(
    validateSttAudioRequest({ audioBuffer: Buffer.from('abc'), audioMime: 'video/x-msvideo' }).ok,
    false
  );
  // Duration too long rejected
  assert.equal(
    validateSttAudioRequest({
      audioBuffer: Buffer.from('abc'),
      audioMime: 'audio/webm',
      durationSec: MAX_SYNC_STT_DURATION_SECONDS + 5,
    }).ok,
    false
  );
  // Codec parameter normalized
  const okCheck = validateSttAudioRequest({
    audioBuffer: Buffer.from('audio-bytes'),
    audioMime: 'audio/webm;codecs=opus',
    durationSec: 4.2,
  });
  assert.equal(okCheck.ok, true);
  if (okCheck.ok) {
    assert.equal(okCheck.normalizedMime, 'audio/webm');
  }
});

test('Part B — transcribeWithGoogleCloudSttV2 uses chirp_3 V2 schema and handles errors/fallbacks cleanly', async () => {
  const fakeConfig = {
    configured: true,
    projectId: 'my-gcp-project',
    location: 'us',
    model: 'chirp_3',
    authMode: 'api_key' as const,
    apiKey: 'secret-test-key-never-logged',
  };
  const fakeAudio = Buffer.from('mock-audio-binary-data');

  // 1. Success path with auto-detection and confidence
  let capturedUrl = '';
  let capturedBody: { config?: { model?: string; languageCodes?: string[]; features?: { enableAutomaticPunctuation?: boolean } } } | null = null;
  let capturedKeyHeader = '';
  const okResult = await transcribeWithGoogleCloudSttV2(
    { audioBuffer: fakeAudio, audioMime: 'audio/webm', language: 'auto', durationSec: 3.5 },
    {
      configOverride: fakeConfig,
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedBody = JSON.parse(String(init?.body || '{}')) as typeof capturedBody;
        capturedKeyHeader = (init?.headers as Record<string, string>)['x-goog-api-key'] || '';
        return new Response(
          JSON.stringify({
            results: [
              {
                languageCode: 'hi-IN',
                alternatives: [{ transcript: 'नमस्ते, कल meeting 10 बजे है।', confidence: 0.94 }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    }
  );
  assert.equal(capturedUrl, 'https://us-speech.googleapis.com/v2/projects/my-gcp-project/locations/us/recognizers/_:recognize');
  assert.equal(capturedBody?.config?.model, 'chirp_3');
  assert.deepEqual(capturedBody?.config?.languageCodes, ['auto']);
  assert.equal(capturedBody?.config?.features?.enableAutomaticPunctuation, true);
  assert.equal(capturedKeyHeader, 'secret-test-key-never-logged');
  assert.equal(okResult.text, 'नमस्ते, कल meeting 10 बजे है।');
  assert.equal(okResult.detectedLanguageCode, 'hi-IN');
  assert.equal(okResult.lowConfidence, false);
  assert.equal(okResult.provider, 'google-cloud-stt-v2');

  // 2. Low confidence warning flagged
  const lowConf = await transcribeWithGoogleCloudSttV2(
    { audioBuffer: fakeAudio, audioMime: 'audio/webm', language: 'bn-IN' },
    {
      configOverride: fakeConfig,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            results: [{ languageCode: 'bn-IN', alternatives: [{ transcript: 'হ্যালো', confidence: 0.51 }] }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    }
  );
  assert.equal(lowConf.lowConfidence, true);

  // 3. Empty transcript throws EMPTY_TRANSCRIPT (never silently returns "")
  await assert.rejects(
    () =>
      transcribeWithGoogleCloudSttV2(
        { audioBuffer: fakeAudio, audioMime: 'audio/webm' },
        {
          configOverride: fakeConfig,
          fetchImpl: async () => new Response(JSON.stringify({ results: [] }), { status: 200 }),
        }
      ),
    (err: unknown) => err instanceof GoogleCloudSttError && err.code === 'EMPTY_TRANSCRIPT' && err.retryable
  );

  // 4. Rate limit (429) -> retryable RATE_LIMITED
  await assert.rejects(
    () =>
      transcribeWithGoogleCloudSttV2(
        { audioBuffer: fakeAudio, audioMime: 'audio/webm' },
        {
          configOverride: fakeConfig,
          fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'quota' } }), { status: 429 }),
        }
      ),
    (err: unknown) => err instanceof GoogleCloudSttError && err.code === 'RATE_LIMITED' && err.retryable
  );

  // 5. Unsupported language -> retryable UNSUPPORTED_LANGUAGE
  await assert.rejects(
    () =>
      transcribeWithGoogleCloudSttV2(
        { audioBuffer: fakeAudio, audioMime: 'audio/webm', language: 'or-IN' },
        {
          configOverride: fakeConfig,
          fetchImpl: async () =>
            new Response(
              JSON.stringify({ error: { message: 'Unsupported language locale requested' } }),
              { status: 400 }
            ),
        }
      ),
    (err: unknown) => err instanceof GoogleCloudSttError && err.code === 'UNSUPPORTED_LANGUAGE' && err.retryable
  );

  // 6. Auth failure (403) -> non-retryable AUTH_FAILED (does not leak API key)
  await assert.rejects(
    () =>
      transcribeWithGoogleCloudSttV2(
        { audioBuffer: fakeAudio, audioMime: 'audio/webm' },
        {
          configOverride: fakeConfig,
          fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'denied' } }), { status: 403 }),
        }
      ),
    (err: unknown) =>
      err instanceof GoogleCloudSttError &&
      err.code === 'AUTH_FAILED' &&
      !err.retryable &&
      !String(err.message).includes('secret-test-key-never-logged')
  );

  // 7. Missing credentials -> NOT_CONFIGURED
  await assert.rejects(
    () =>
      transcribeWithGoogleCloudSttV2(
        { audioBuffer: fakeAudio, audioMime: 'audio/webm' },
        { env: {} as NodeJS.ProcessEnv }
      ),
    (err: unknown) => err instanceof GoogleCloudSttError && err.code === 'NOT_CONFIGURED'
  );
});
