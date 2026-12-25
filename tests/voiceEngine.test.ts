import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cleanTextForSpeech,
  splitTextForSpeechChunks,
  getPreferredVoice,
  setPreferredVoice,
  PREFERRED_VOICE_STORAGE_KEY,
  VOICE_CHANGED_EVENT,
  speakTextSequence,
  stopSpeech,
} from '../src/utils/voiceEngine.ts';

test('cleanTextForSpeech strips markdown symbols, links, URLs, and code blocks cleanly', () => {
  const input = `
# नमस्ते दोस्त!
यहाँ **मित्र AI** का [लिंक](https://example.com) है और https://foo.bar भी।
\`\`\`ts
console.log('hello');
\`\`\`
- पहला बिंदु
`;
  const cleaned = cleanTextForSpeech(input);
  assert.ok(cleaned.includes('नमस्ते दोस्त!'));
  assert.ok(cleaned.includes('मित्र AI'));
  assert.ok(cleaned.includes('लिंक'));
  assert.ok(cleaned.includes('कोड ब्लॉक'));
  assert.ok(!cleaned.includes('https://example.com'));
  assert.ok(!cleaned.includes('https://foo.bar'));
  assert.ok(!cleaned.includes('**'));
  assert.ok(!cleaned.includes('```'));
});

test('splitTextForSpeechChunks groups short sentences up to maxChars and breaks huge sentences safely', () => {
  const shortMulti = 'पहला वाक्य है। दूसरा वाक्य भी यहीं है! तीसरा वाक्य?';
  const grouped = splitTextForSpeechChunks(shortMulti, 750);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0], shortMulti);

  const manySentences = Array.from({ length: 12 }, (_, idx) => `यह वाक्य संख्या ${idx + 1} है जो परीक्षण के लिए लिखा गया है।`).join(' ');
  const multiChunks = splitTextForSpeechChunks(manySentences, 180);
  assert.ok(multiChunks.length >= 3);
  assert.ok(multiChunks.every((c) => c.length <= 180));

  const longRunOn = Array.from({ length: 40 }, () => 'शब्दपरीक्षण').join(' ');
  const wordSplit = splitTextForSpeechChunks(longRunOn, 100);
  assert.ok(wordSplit.length >= 4);
  assert.ok(wordSplit.every((c) => c.length <= 100));
});

test('getPreferredVoice and setPreferredVoice normalize voices and emit VOICE_CHANGED_EVENT', () => {
  const store = new Map<string, string>();
  const dispatched: string[] = [];
  type GlobalWithMocks = { window?: unknown; CustomEvent?: unknown };
  const globals = globalThis as unknown as GlobalWithMocks;

  const prevWindow = globals.window;
  globals.window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    },
    dispatchEvent: (ev: { type?: string; detail?: { voice?: string } }) => {
      if (ev?.type === VOICE_CHANGED_EVENT && ev.detail?.voice) {
        dispatched.push(ev.detail.voice);
      }
      return true;
    },
  };
  globals.CustomEvent =
    globals.CustomEvent ||
    class {
      type: string;
      detail: Record<string, unknown> | undefined;
      constructor(type: string, init?: { detail?: Record<string, unknown> }) {
        this.type = type;
        this.detail = init?.detail;
      }
    };

  try {
    assert.equal(getPreferredVoice(), 'Kore');
    const saved = setPreferredVoice('sulafat');
    assert.equal(saved, 'Sulafat');
    assert.equal(store.get(PREFERRED_VOICE_STORAGE_KEY), 'Sulafat');
    assert.equal(getPreferredVoice(), 'Sulafat');
    assert.deepEqual(dispatched, ['Sulafat']);
  } finally {
    globals.window = prevWindow;
  }
});

test('speakTextSequence calls /api/tts with the chosen Gemini HD voice instead of robotic browser TTS', async () => {
  const fetchedCalls: Array<{ url: string; body: { voice?: string; text?: string } | null }> = [];
  const createdAudioSrcs: string[] = [];
  type GlobalWithMocks = { window?: unknown; Audio?: unknown };
  const globals = globalThis as unknown as GlobalWithMocks;

  const prevWindow = globals.window;
  const prevFetch = globalThis.fetch;
  const prevAudio = globals.Audio;

  globals.window = {
    localStorage: {
      getItem: () => 'Puck',
      setItem: () => {},
    },
    dispatchEvent: () => true,
  };

  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    fetchedCalls.push({
      url: String(url),
      body: init?.body ? (JSON.parse(String(init.body)) as { voice?: string; text?: string }) : null,
    });
    return {
      ok: true,
      json: async () => ({
        ok: true,
        audioBase64: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=',
        mimeType: 'audio/wav',
        voice: 'Sulafat',
      }),
    } as unknown as Response;
  }) as typeof fetch;

  globals.Audio = class {
    src: string;
    playbackRate = 1;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(src: string) {
      this.src = src;
      createdAudioSrcs.push(src);
    }
    pause() {}
    play() {
      setTimeout(() => this.onended?.(), 5);
      return Promise.resolve();
    }
  };

  let ended = false;
  try {
    await speakTextSequence('नमस्ते! यह असली **जेमिनी एचडी** आवाज़ का टेस्ट है।', {
      voice: 'Sulafat',
      rate: 1.05,
      onEnd: () => {
        ended = true;
      },
    });
    stopSpeech();
  } finally {
    globals.window = prevWindow;
    globalThis.fetch = prevFetch;
    globals.Audio = prevAudio;
  }

  assert.equal(fetchedCalls.length, 1);
  assert.equal(fetchedCalls[0].url, '/api/tts');
  assert.equal(fetchedCalls[0].body?.voice, 'Sulafat');
  assert.ok(!fetchedCalls[0].body?.text?.includes('**'));
  assert.equal(createdAudioSrcs.length, 1);
  assert.equal(ended, true);
});
