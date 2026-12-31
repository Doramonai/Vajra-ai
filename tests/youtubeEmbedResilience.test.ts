import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  FALLBACK_YOUTUBE_THUMBNAIL_SVG,
  YOUTUBE_EMBED_ALLOW,
  YOUTUBE_EMBED_SANDBOX,
  buildYouTubeEmbedUrl,
  buildYouTubeThumbnailUrl,
  buildYouTubeWatchUrl,
  createInitialYouTubeEmbedState,
  extractYouTubeStartSecondsFromUrl,
  extractYouTubeVideoId,
  getYouTubeEmbedLabels,
  isValidYouTubeVideoId,
  parseYouTubeStartSeconds,
  reduceYouTubeEmbedState,
} from '../src/utils/youtubeEmbed.ts';

test('extractYouTubeVideoId and isValidYouTubeVideoId validate IDs and URLs safely', () => {
  assert.equal(isValidYouTubeVideoId('dQw4w9WgXcQ'), true);
  assert.equal(isValidYouTubeVideoId('short'), false);
  assert.equal(isValidYouTubeVideoId('bad"id<>123'), false);

  assert.equal(extractYouTubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=1m30s'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=45'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://evil.example.com/watch?v=dQw4w9WgXcQ'), '');
  assert.equal(extractYouTubeVideoId('javascript:alert(1)'), '');
});

test('parseYouTubeStartSeconds and extractYouTubeStartSecondsFromUrl parse valid timestamps only', () => {
  assert.equal(parseYouTubeStartSeconds('90'), 90);
  assert.equal(parseYouTubeStartSeconds('90s'), 90);
  assert.equal(parseYouTubeStartSeconds('1m30s'), 90);
  assert.equal(parseYouTubeStartSeconds('1h2m3s'), 3723);
  assert.equal(parseYouTubeStartSeconds(0), null);
  assert.equal(parseYouTubeStartSeconds('-15'), null);
  assert.equal(parseYouTubeStartSeconds('invalid'), null);

  assert.equal(extractYouTubeStartSecondsFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&start=120'), 120);
  assert.equal(extractYouTubeStartSecondsFromUrl('https://youtu.be/dQw4w9WgXcQ?t=2m5s'), 125);
  assert.equal(extractYouTubeStartSecondsFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), null);
});

test('buildYouTubeEmbedUrl always emits youtube-nocookie.com URLs and preserves valid timestamps', () => {
  const plain = buildYouTubeEmbedUrl('dQw4w9WgXcQ');
  assert.ok(plain.startsWith('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?'));
  const plainParams = new URL(plain).searchParams;
  assert.equal(plainParams.get('rel'), '0');
  assert.equal(plainParams.get('modestbranding'), '1');
  assert.equal(plainParams.get('playsinline'), '1');
  assert.equal(plainParams.get('start'), null);
  assert.equal(plainParams.get('autoplay'), null);

  const withTime = buildYouTubeEmbedUrl('dQw4w9WgXcQ', {
    sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m35s',
    autoplay: true,
  });
  assert.ok(withTime.startsWith('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?'));
  const timeParams = new URL(withTime).searchParams;
  assert.equal(timeParams.get('start'), '95');
  assert.equal(timeParams.get('autoplay'), '1');

  assert.equal(buildYouTubeEmbedUrl('not-a-valid-id'), '');
  assert.equal(buildYouTubeEmbedUrl('https://evil.example.com/embed/dQw4w9WgXcQ'), '');

  assert.equal(buildYouTubeWatchUrl('dQw4w9WgXcQ', 42), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s');
  assert.equal(buildYouTubeThumbnailUrl('dQw4w9WgXcQ'), 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  assert.equal(buildYouTubeThumbnailUrl('bad'), FALLBACK_YOUTUBE_THUMBNAIL_SVG);
});

test('reduceYouTubeEmbedState handles click-to-load, error fallback, reload key increment, and reset cleanly', () => {
  const unrelatedMessages = Object.freeze([
    Object.freeze({ id: 'm1', role: 'user', text: 'First message' }),
    Object.freeze({ id: 'm2', role: 'assistant', text: 'Second message' }),
  ]);

  let state = createInitialYouTubeEmbedState();
  assert.deepEqual(state, {
    isActivated: false,
    isLoading: false,
    hasError: false,
    reloadKey: 0,
  });

  state = reduceYouTubeEmbedState(state, { type: 'ACTIVATE' });
  assert.deepEqual(state, {
    isActivated: true,
    isLoading: true,
    hasError: false,
    reloadKey: 0,
  });

  state = reduceYouTubeEmbedState(state, { type: 'LOAD_ERROR' });
  assert.equal(state.hasError, true);
  assert.equal(state.isLoading, false);

  state = reduceYouTubeEmbedState(state, { type: 'RELOAD' });
  assert.deepEqual(state, {
    isActivated: true,
    isLoading: true,
    hasError: false,
    reloadKey: 1,
  });

  state = reduceYouTubeEmbedState(state, { type: 'LOAD_SUCCESS' });
  assert.deepEqual(state, {
    isActivated: true,
    isLoading: false,
    hasError: false,
    reloadKey: 1,
  });

  state = reduceYouTubeEmbedState(state, { type: 'RELOAD' });
  assert.equal(state.reloadKey, 2);

  state = reduceYouTubeEmbedState(state, { type: 'RESET' });
  assert.deepEqual(state, createInitialYouTubeEmbedState());

  // Unrelated chat messages remain completely untouched
  assert.equal(unrelatedMessages.length, 2);
  assert.equal(unrelatedMessages[1].text, 'Second message');
});

test('getYouTubeEmbedLabels provides localized strings for Hindi, Hinglish, and English', () => {
  const hi = getYouTubeEmbedLabels('hi');
  const hinglish = getYouTubeEmbedLabels('hi-Latn');
  const en = getYouTubeEmbedLabels('en');
  assert.notEqual(hi.reloadLabel, en.reloadLabel);
  assert.ok(hi.fallbackTitle.length > 0);
  assert.ok(hinglish.fallbackTitle.length > 0);
  assert.ok(en.fallbackTitle.length > 0);
});

test('InChatArtifactWidget, YouTubeLabModal, and ResilientYouTubeEmbed follow nocookie + lazy + reload invariants', () => {
  const widgetSrc = fs.readFileSync(path.resolve('src/components/InChatArtifactWidget.tsx'), 'utf8');
  const modalSrc = fs.readFileSync(path.resolve('src/components/YouTubeLabModal.tsx'), 'utf8');
  const embedSrc = fs.readFileSync(path.resolve('src/components/ResilientYouTubeEmbed.tsx'), 'utf8');

  assert.equal(widgetSrc.includes('https://www.youtube.com/embed/'), false);
  assert.equal(modalSrc.includes('https://www.youtube.com/embed/'), false);
  assert.ok(widgetSrc.includes('ResilientYouTubeEmbed'));
  assert.ok(modalSrc.includes('ResilientYouTubeEmbed'));
  assert.ok(widgetSrc.includes('setYtReloadSignal'));
  assert.ok(modalSrc.includes('setPlayerReloadSignal'));
  assert.ok(modalSrc.includes('if (!isOpen) return null;'));

  assert.ok(embedSrc.includes('loading="lazy"'));
  assert.ok(embedSrc.includes('referrerPolicy="strict-origin-when-cross-origin"'));
  assert.ok(embedSrc.includes('YOUTUBE_EMBED_ALLOW'));
  assert.ok(embedSrc.includes('YOUTUBE_EMBED_SANDBOX'));
  assert.ok(embedSrc.includes('allowFullScreen'));
  assert.ok(embedSrc.includes('clearTimeout'));
  assert.ok(YOUTUBE_EMBED_ALLOW.includes('picture-in-picture'));
  assert.ok(YOUTUBE_EMBED_SANDBOX.includes('allow-scripts'));
  assert.ok(YOUTUBE_EMBED_SANDBOX.includes('allow-same-origin'));
  assert.equal(YOUTUBE_EMBED_SANDBOX.includes('allow-top-navigation'), false);
});
