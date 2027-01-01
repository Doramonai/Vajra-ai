import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  advanceRunElapsedSeconds,
  anchorStepStartMs,
  createMonotonicTimerState,
  resolveMonotonicStepLatencyMs,
  syncMonotonicTimerRun,
} from '../src/utils/monotonicTimer.ts';

test('advanceRunElapsedSeconds is strictly monotonic (11s -> 3s stays >= 11s)', () => {
  const state = createMonotonicTimerState('turn-1', 1000);

  assert.equal(advanceRunElapsedSeconds(state, 1), 1);
  assert.equal(advanceRunElapsedSeconds(state, 5), 5);
  assert.equal(advanceRunElapsedSeconds(state, 11), 11);
  // Shorter subsequent duration must never pull displayed elapsed time backwards
  assert.equal(advanceRunElapsedSeconds(state, 3), 11);
  assert.equal(advanceRunElapsedSeconds(state, 0), 11);
  assert.equal(advanceRunElapsedSeconds(state, Number.NaN), 11);
  // Larger subsequent duration still advances forward
  assert.equal(advanceRunElapsedSeconds(state, 14), 14);
  assert.equal(advanceRunElapsedSeconds(state, 7), 14);
});

test('anchorStepStartMs anchors once and never overwrites with later timestamps', () => {
  const state = createMonotonicTimerState('turn-1', 1000);

  assert.equal(anchorStepStartMs(state, 'search-1', 2000), 2000);
  // Subsequent partial/progress updates must keep original start anchor
  assert.equal(anchorStepStartMs(state, 'search-1', 9000), 2000);
  assert.equal(anchorStepStartMs(state, 'search-1', 1500), 2000);
  // Different step gets its own independent anchor
  assert.equal(anchorStepStartMs(state, 'model-1', 5000), 5000);
});

test('resolveMonotonicStepLatencyMs never drops on running -> done with shorter latencyMs', () => {
  const state = createMonotonicTimerState('turn-1', 0);

  // Step starts running at t=1000ms (anchored once, no elapsed/reported duration yet)
  assert.equal(resolveMonotonicStepLatencyMs(state, 'model-gemini', undefined, 'running', 1000), undefined);
  assert.equal(state.stepStartMs.get('model-gemini'), 1000);
  // Still running at t=12000ms -> 11s elapsed
  assert.equal(resolveMonotonicStepLatencyMs(state, 'model-gemini', undefined, 'running', 12000), 11000);
  // Transitions to done with shorter server-reported 3000ms -> stays >= 11000ms
  assert.equal(resolveMonotonicStepLatencyMs(state, 'model-gemini', 3000, 'done', 12500), 11000);
  // Static/reloaded step never seen running keeps exact reported latency
  assert.equal(resolveMonotonicStepLatencyMs(state, 'static-step', 420, 'done', 12500), 420);
  // Later update with higher latency advances upward
  assert.equal(resolveMonotonicStepLatencyMs(state, 'model-gemini', 13200, 'done', 13200), 13200);
  assert.equal(resolveMonotonicStepLatencyMs(state, 'model-gemini', 2100, 'done', 13500), 13200);
});

test('syncMonotonicTimerRun preserves same run and resets cleanly for a new run/turn ID', () => {
  const initial = createMonotonicTimerState('turn-1', 1000);
  advanceRunElapsedSeconds(initial, 11);
  anchorStepStartMs(initial, 'search-1', 1500);
  resolveMonotonicStepLatencyMs(initial, 'search-1', 11000, 'done', 12500);

  // Same runId keeps floor and anchors intact
  const sameRun = syncMonotonicTimerRun(initial, 'turn-1', 20000);
  assert.equal(sameRun, initial);
  assert.equal(sameRun.runStartMs, 1000);
  assert.equal(sameRun.maxRunElapsedSec, 11);
  assert.equal(sameRun.stepStartMs.get('search-1'), 1500);
  assert.equal(sameRun.maxStepLatencyMs.get('search-1'), 11000);

  // New runId cleanly resets elapsed floor, start anchor, and step maps
  const nextRun = syncMonotonicTimerRun(sameRun, 'turn-2', 25000);
  assert.notEqual(nextRun, sameRun);
  assert.equal(nextRun.runId, 'turn-2');
  assert.equal(nextRun.runStartMs, 25000);
  assert.equal(nextRun.maxRunElapsedSec, 0);
  assert.equal(nextRun.stepStartMs.size, 0);
  assert.equal(nextRun.maxStepLatencyMs.size, 0);
  assert.equal(advanceRunElapsedSeconds(nextRun, 2), 2);
});

test('ProcessStepsIndicator applies full-width mobile flex-col layout and monotonic timer wiring', () => {
  const componentPath = path.resolve(process.cwd(), 'src/components/ProcessStepsIndicator.tsx');
  const chatViewPath = path.resolve(process.cwd(), 'src/components/ChatView.tsx');
  const src = fs.readFileSync(componentPath, 'utf8');
  const chatSrc = fs.readFileSync(chatViewPath, 'utf8');

  // Outer container and rows must prevent narrow vertical-column collapse on mobile
  assert.ok(src.includes('w-full min-w-0 mb-3 select-none'));
  assert.ok(src.includes('flex-col sm:flex-row sm:items-start sm:justify-between'));
  assert.ok(src.includes('min-w-0 flex-1 break-words'));
  assert.ok(src.includes('shrink-0'));

  // Monotonic timer helpers and runId prop wired cleanly
  assert.ok(src.includes('advanceRunElapsedSeconds'));
  assert.ok(src.includes('resolveMonotonicStepLatencyMs'));
  assert.ok(src.includes('syncMonotonicTimerRun'));
  assert.ok(src.includes('runId?: string;'));
  assert.ok(chatSrc.includes('runId={msg.id}'));
});
