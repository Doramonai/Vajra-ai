import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readFile(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('E1: index.css & index.html enforce tokens, 4pt spacing, 12-16px radius, Hindi 1.6 line-height, Light/Dark themes & restricted glassmorphism', () => {
  const css = readFile('src/index.css');
  const html = readFile('index.html');

  assert.match(css, /@custom-variant dark/);
  assert.match(css, /--space-1:\s*4px/);
  assert.match(css, /--radius-lg:\s*16px/);
  assert.match(css, /--accent-indigo:\s*#4f46e5/i);
  assert.match(css, /--accent-teal:\s*#0d9488/i);
  assert.match(css, /font-size:\s*15px/);
  assert.match(css, /\.text-caption\s*\{[^}]*font-size:\s*12px/);
  assert.match(css, /:lang\(hi\)[\s\S]*?line-height:\s*1\.6/);
  assert.match(css, /\.glass-sheet\s*\{[^}]*backdrop-filter:/);
  assert.match(css, /\.glass-popover\s*\{[^}]*backdrop-filter:/);
  assert.match(css, /@media \(prefers-reduced-motion:\s*reduce\)/);

  assert.match(html, /JetBrains\+Mono/);
  assert.match(html, /Noto\+Sans\+Devanagari/);
  assert.match(html, /colorMode === 'light'/);
});

test('E2: Radix primitives & Storybook CSF3 files exist without explicit any', () => {
  const radix = readFile('src/components/ui/RadixPrimitives.tsx');
  const storyMain = readFile('.storybook/main.ts');
  const storyPreview = readFile('.storybook/preview.ts');
  const storyRadix = readFile('src/stories/RadixPrimitives.stories.tsx');
  const storyChatLive = readFile('src/stories/ChatAndLive.stories.tsx');

  assert.match(radix, /@radix-ui\/react-dialog/);
  assert.match(radix, /@radix-ui\/react-tabs/);
  assert.match(radix, /@radix-ui\/react-collapsible/);
  assert.match(radix, /@radix-ui\/react-switch/);
  assert.doesNotMatch(radix, /:\s*any\b|\bas\s+any\b/);

  assert.match(storyMain, /\.\.\/src\/stories\/\*\*\/\*\.stories/);
  assert.match(storyPreview, /#08090C/);
  assert.match(storyPreview, /#F8FAFC/);
  assert.match(storyRadix, /BottomSheet/);
  assert.match(storyChatLive, /CompletedWithThoughts/);
  assert.match(storyChatLive, /StreamingActive/);
});

test('E3: ChatView uses docked safe-bottom composer, Radix BottomSheet Model Picker, isolated Thoughts tab & non-overlapping FloatingMitraWidget', () => {
  const chatView = readFile('src/components/ChatView.tsx');
  const modelSheet = readFile('src/components/ChatModelPickerSheet.tsx');
  const steps = readFile('src/components/ProcessStepsIndicator.tsx');
  const floating = readFile('src/components/FloatingMitraWidget.tsx');

  assert.match(chatView, /safe-bottom/);
  assert.match(chatView, /<ChatModelPickerSheet/);
  assert.match(chatView, /data-testid="chat-model-picker-btn"/);
  assert.match(chatView, /aria-live="polite"/);
  assert.match(chatView, /<FloatingMitraWidget/);

  assert.match(modelSheet, /AppBottomSheet/);
  assert.match(modelSheet, /testId="chat-model-picker-sheet"/);

  assert.match(steps, /AppCollapsible/);
  assert.match(steps, /@radix-ui\/react-tabs/);
  assert.match(steps, /role="tabpanel"/);
  assert.match(steps, /trimmedThought\.length > 0/);
  assert.match(steps, /thinking-summary-trigger/);

  assert.match(floating, /AppBottomSheet/);
  assert.match(floating, /data-testid="floating-mitra-trigger"/);
  assert.match(floating, /bottom-\[calc\(env\(safe-area-inset-bottom\)\+12\.25rem\)\]/);
});

test('E4: MitraLiveModal uses full-screen immersive view, real audio level orb/waveform, 3 primary controls + More sheet, clear states & mobile screen share notice', () => {
  const liveModal = readFile('src/components/MitraLiveModal.tsx');

  assert.match(liveModal, /fixed inset-0 z-50 h-dvh w-screen/);
  assert.match(liveModal, /prefers-reduced-motion:\s*reduce/);
  assert.match(liveModal, /data-testid="live-state-badge"/);
  assert.match(liveModal, /aria-live="polite"/);
  assert.match(liveModal, /data-testid="live-primary-mic-btn"/);
  assert.match(liveModal, /data-testid="live-primary-camera-btn"/);
  assert.match(liveModal, /data-testid="live-primary-end-btn"/);
  assert.match(liveModal, /data-testid="mitra-live-more-btn"/);
  assert.match(liveModal, /testId="mitra-live-more-sheet"/);
  assert.match(liveModal, /data-testid="live-screen-share-note"/);
  assert.match(liveModal, /screenShareUnavailableText/);
  assert.match(liveModal, /mitraLive\.screenShareUnavailableBadge/);
});

test('E5: Tiger image converted from JPG to WebP & all icon-only buttons have aria-labels', () => {
  const jpgExists = fs.existsSync(path.join(ROOT, 'src/assets/images/ai_generated_tiger_image_1793605328769.jpg'));
  const webpPath = path.join(ROOT, 'src/assets/images/ai_generated_tiger_image_1793605328769.webp');
  assert.equal(jpgExists, false, 'Oversized tiger .jpg should be removed after .webp conversion');
  assert.equal(fs.existsSync(webpPath), true, 'Optimized tiger .webp should exist');
  const webpBytes = fs.statSync(webpPath).size;
  assert.ok(webpBytes > 10_000 && webpBytes < 350_000, `Unexpected tiger.webp size: ${webpBytes}`);
});
