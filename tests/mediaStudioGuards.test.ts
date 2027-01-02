/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit Tests for Client-Side Media Studio Guards & Pure Helpers
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MOBILE_RAM_WARN_BYTES,
  MOBILE_RAM_MAX_BYTES,
  DESKTOP_MAX_BYTES,
  evaluateMobileRamGuard,
  sanitizeMediaFilename,
  buildOutputFilename,
  isValidMediaMode,
  clampTimeRange,
  getOutputMimeAndExt,
  computeSizeDelta,
  formatBytes,
  formatTimeSec,
} from '../src/lib/mediaConverter.ts';

test('evaluateMobileRamGuard enforces 50 MB warning and 120 MB cap on mobile, 500 MB cap on desktop', () => {
  const safeMobile = evaluateMobileRamGuard(20 * 1024 * 1024, true);
  assert.equal(safeMobile.allowed, true);
  assert.equal(safeMobile.warn, false);
  assert.equal(safeMobile.level, 'ok');

  const warnMobile = evaluateMobileRamGuard(MOBILE_RAM_WARN_BYTES + 1024, true);
  assert.equal(warnMobile.allowed, true);
  assert.equal(warnMobile.warn, true);
  assert.equal(warnMobile.level, 'warn');
  assert.ok(warnMobile.reason && warnMobile.reason.includes('memory'));

  const blockedMobile = evaluateMobileRamGuard(MOBILE_RAM_MAX_BYTES + 1, true);
  assert.equal(blockedMobile.allowed, false);
  assert.equal(blockedMobile.warn, true);
  assert.equal(blockedMobile.level, 'blocked');

  const desktopLarge = evaluateMobileRamGuard(250 * 1024 * 1024, false);
  assert.equal(desktopLarge.allowed, true);
  assert.equal(desktopLarge.warn, false);

  const desktopBlocked = evaluateMobileRamGuard(DESKTOP_MAX_BYTES + 1024, false);
  assert.equal(desktopBlocked.allowed, false);
  assert.equal(desktopBlocked.level, 'blocked');
});

test('sanitizeMediaFilename and buildOutputFilename strip traversal, control chars, and unsafe symbols', () => {
  assert.equal(sanitizeMediaFilename('../../secret\\clip?.mp4'), 'clip.mp4');
  assert.equal(sanitizeMediaFilename('my holiday   video\u0000:2027.mov'), 'my_holiday_video_2027.mov');
  assert.equal(sanitizeMediaFilename('...'), 'media.mp4');
  assert.equal(sanitizeMediaFilename('', 'webm'), 'media.webm');
  assert.equal(sanitizeMediaFilename('noextfile', 'wav'), 'noextfile.wav');

  assert.equal(buildOutputFilename('../My Clip!.mp4', 'to_audio', 'mp3'), 'My_Clip!_audio.mp3');
  assert.equal(buildOutputFilename('demo.mov', 'trim', 'mp4'), 'demo_trimmed.mp4');
  assert.equal(buildOutputFilename('funny cat.mp4', 'to_gif', 'gif'), 'funny_cat_clip.gif');
  assert.equal(buildOutputFilename('big video.mp4', 'compress', 'webm'), 'big_video_compressed.webm');
  assert.equal(buildOutputFilename('lecture.mp4', 'snapshot', 'png'), 'lecture_snapshot.png');
});

test('isValidMediaMode validates all supported modes and rejects invalid inputs', () => {
  for (const mode of ['to_audio', 'trim', 'to_gif', 'compress', 'snapshot']) {
    assert.equal(isValidMediaMode(mode), true);
  }
  for (const bad of ['youtube_dl', 'rip_url', '', null, undefined, 42, 'TRIM']) {
    assert.equal(isValidMediaMode(bad), false);
  }
});

test('clampTimeRange bounds invalid, inverted, negative, and over-duration ranges safely', () => {
  assert.deepEqual(clampTimeRange(-5, 999, 30), { startSec: 0, endSec: 30, durationSec: 30 });
  assert.deepEqual(clampTimeRange(15, 10, 30), { startSec: 15, endSec: 15.25, durationSec: 0.25 });
  assert.deepEqual(clampTimeRange(NaN, Infinity, 12), { startSec: 0, endSec: 12, durationSec: 12 });
  assert.deepEqual(clampTimeRange(29.9, 30, 30), { startSec: 29.75, endSec: 30, durationSec: 0.25 });
  assert.deepEqual(clampTimeRange(0, 10, 0), { startSec: 0, endSec: 0, durationSec: 0 });
});

test('getOutputMimeAndExt returns exact MIME types and extensions per mode', () => {
  assert.deepEqual(getOutputMimeAndExt('to_audio', 'mp3'), { mimeType: 'audio/mpeg', ext: 'mp3' });
  assert.deepEqual(getOutputMimeAndExt('to_audio', 'wav'), { mimeType: 'audio/wav', ext: 'wav' });
  assert.deepEqual(getOutputMimeAndExt('to_gif'), { mimeType: 'image/gif', ext: 'gif' });
  assert.deepEqual(getOutputMimeAndExt('snapshot'), { mimeType: 'image/png', ext: 'png' });
  assert.deepEqual(getOutputMimeAndExt('trim', 'mp3', 'mp4'), { mimeType: 'video/mp4', ext: 'mp4' });
  assert.deepEqual(getOutputMimeAndExt('compress', 'mp3', 'webm'), { mimeType: 'video/webm', ext: 'webm' });
});

test('computeSizeDelta, formatBytes, and formatTimeSec format metrics accurately', () => {
  assert.deepEqual(computeSizeDelta(1000, 400), { deltaBytes: 600, percentSaved: 60, isSmaller: true });
  assert.deepEqual(computeSizeDelta(1000, 1250), { deltaBytes: -250, percentSaved: -25, isSmaller: false });
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatTimeSec(65), '1:05');
  assert.equal(formatTimeSec(3661), '1:01:01');
});

test('Media Studio config does NOT add COOP/COEP headers or multi-threaded ffmpeg core', () => {
  const viteSrc = fs.readFileSync('vite.config.ts', 'utf8');
  const convSrc = fs.readFileSync('src/lib/mediaConverter.ts', 'utf8');
  const pkgJson = JSON.parse(fs.readFileSync('package.json', 'utf8'));

  assert.equal(/Cross-Origin-Opener-Policy/i.test(viteSrc), false);
  assert.equal(/Cross-Origin-Embedder-Policy/i.test(viteSrc), false);
  assert.equal(convSrc.includes('core-mt'), false, 'Must use single-threaded @ffmpeg/core, never -mt');
  assert.equal(pkgJson.dependencies['@ffmpeg/core'], undefined, '@ffmpeg/core must NOT be in dependencies (loaded lazily from CDN)');
  assert.ok(convSrc.includes('https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.13.0/dist/esm'), 'Includes primary CDN');
  assert.ok(convSrc.includes('https://unpkg.com/@ffmpeg/core@0.13.0/dist/esm'), 'Includes secondary CDN');
});
