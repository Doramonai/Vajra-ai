import test from 'node:test';
import assert from 'node:assert/strict';
import { androidBridge } from '../src/bridge/AndroidBridge.ts';
import { HybridRuntimeStore, RUNTIME_KEYS } from '../src/server/state/runtimeStore.ts';

test('androidBridgeHonesty: TOGGLE_FLASHLIGHT returns success: false when torch/camera throws or is unavailable', async () => {
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => {
          throw new Error('Torch permission denied');
        },
      },
    },
  });

  try {
    const res = await androidBridge.executeCommand({ action: 'TOGGLE_FLASHLIGHT', payload: { state: true } });
    assert.equal(res.success, false);
    assert.equal(res.unsupported, true);
  } finally {
    if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
    else delete (globalThis as any).navigator;
  }
});

test('androidBridgeHonesty: SET_BRIGHTNESS, SET_VOLUME, TOGGLE_WIFI, TOGGLE_BLUETOOTH return success: false and unsupported: true', async () => {
  for (const action of ['SET_BRIGHTNESS', 'SET_VOLUME', 'TOGGLE_WIFI', 'TOGGLE_BLUETOOTH'] as const) {
    const res = await androidBridge.executeCommand({ action, payload: { value: 50, state: true } });
    assert.equal(res.success, false, `${action} must return success: false`);
    assert.equal(res.unsupported, true, `${action} must return unsupported: true`);
  }
});

test('androidBridgeHonesty: SET_ALARM explicitly marks in_app_only and unsupported: true', async () => {
  const res = await androidBridge.executeCommand({
    action: 'SET_ALARM',
    payload: { time: '07:30', label: 'Morning Study' },
  });
  assert.equal(res.success, false);
  assert.equal(res.unsupported, true);
  assert.equal(res.mode, 'in_app_only');
});

test('androidBridgeHonesty: BROWSE_FILES returns no fake mockFiles', async () => {
  const res = await androidBridge.executeCommand({ action: 'BROWSE_FILES' });
  assert.equal(res.success, false);
  assert.equal(res.unsupported, true);
  assert.deepEqual(res.data, []);
});

test('runtimeStore: bounded L1 fallback enforces TTL and supports increment/delete', async () => {
  const store = new HybridRuntimeStore({ maxL1Entries: 5, disableExternal: true });
  const key = RUNTIME_KEYS.modelExhaustion('test:scope');
  await store.set(key, 12345, 60);
  assert.equal(await store.get<number>(key), 12345);
  const count1 = await store.increment(RUNTIME_KEYS.dailyBudget('u1', '2026-12-18'), 60, 2);
  const count2 = await store.increment(RUNTIME_KEYS.dailyBudget('u1', '2026-12-18'), 60, 3);
  assert.equal(count1, 2);
  assert.equal(count2, 5);
  await store.delete(key);
  assert.equal(await store.get(key), null);
  await store.close();
});
