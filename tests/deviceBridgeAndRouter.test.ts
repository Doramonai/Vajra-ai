import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeAlarmTimeTo24H,
  normalizePercentageValue,
  upsertDeviceAlarm,
  getStoredAlarms,
  saveAlarms,
  getStoredHardwareState,
  saveHardwareState,
  executeAndroidBridgeIntent,
  checkScheduledAlarmsNow,
  simulateBatteryLevel,
  subscribeToDeviceBridge,
} from '../src/lib/androidBridge';
import { executeChatToolCall } from '../src/lib/liveTools';
import { liteLLMRouter } from '../src/lib/litellmRouter';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const g = globalThis as unknown as Record<string, unknown>;
  const prevStorage = g.localStorage;
  g.localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  return () => {
    if (prevStorage === undefined) {
      delete g.localStorage;
    } else {
      g.localStorage = prevStorage;
    }
  };
}

describe('Device Bridge — Light, Alarm, Battery & Settings Hardening', () => {
  let restoreStorage: () => void;

  before(() => {
    restoreStorage = installMemoryLocalStorage();
  });

  after(() => {
    restoreStorage();
  });

  it('normalizes 12h, 24h, English, and Hindi/Hinglish alarm times strictly to HH:MM', () => {
    assert.equal(normalizeAlarmTimeTo24H('6:30'), '06:30');
    assert.equal(normalizeAlarmTimeTo24H('7 am'), '07:00');
    assert.equal(normalizeAlarmTimeTo24H('6:30 pm'), '18:30');
    assert.equal(normalizeAlarmTimeTo24H('12 am'), '00:00');
    assert.equal(normalizeAlarmTimeTo24H('12 pm'), '12:00');
    assert.equal(normalizeAlarmTimeTo24H('शाम 7 बजे'), '19:00');
    assert.equal(normalizeAlarmTimeTo24H('सुबह 6:15 बजे'), '06:15');
    assert.equal(normalizeAlarmTimeTo24H('रात 9:45 बजे'), '21:45');
    assert.equal(normalizeAlarmTimeTo24H('invalid text', '07:00'), '07:00');
  });

  it('normalizes brightness and volume strings and numbers safely within [0, 100]', () => {
    assert.equal(normalizePercentageValue(85), 85);
    assert.equal(normalizePercentageValue(150), 100);
    assert.equal(normalizePercentageValue(-10), 0);
    assert.equal(normalizePercentageValue('45%'), 45);
    assert.equal(normalizePercentageValue('max'), 100);
    assert.equal(normalizePercentageValue('mute'), 0);
    assert.equal(normalizePercentageValue('low'), 25);
  });

  it('keeps Flashlight, Wi-Fi, Bluetooth, and Power Saver idempotent on repeated ENABLE/DISABLE', async () => {
    saveHardwareState({ flashlight: false, wifi: false, bluetooth: false, powerSaverMode: false });

    // Calling ENABLE twice must remain true (never flip off!)
    await executeAndroidBridgeIntent({ type: 'TOGGLE_HARDWARE', action: 'ENABLE', target: 'Flashlight' });
    assert.equal(getStoredHardwareState().flashlight, true);

    await executeAndroidBridgeIntent({ type: 'TOGGLE_HARDWARE', action: 'ENABLE', target: 'Flashlight' });
    assert.equal(getStoredHardwareState().flashlight, true);

    // Calling DISABLE cleanly sets false
    await executeAndroidBridgeIntent({ type: 'TOGGLE_HARDWARE', action: 'DISABLE', target: 'Flashlight' });
    assert.equal(getStoredHardwareState().flashlight, false);

    await executeAndroidBridgeIntent({ type: 'TOGGLE_HARDWARE', action: 'ENABLE', target: 'Wi-Fi' });
    assert.equal(getStoredHardwareState().wifi, true);

    await executeAndroidBridgeIntent({ type: 'TOGGLE_POWER_SAVER', action: 'ENABLE', target: 'Power Saver' });
    await executeAndroidBridgeIntent({ type: 'TOGGLE_POWER_SAVER', action: 'ENABLE', target: 'Power Saver' });
    assert.equal(getStoredHardwareState().powerSaverMode, true);
  });

  it('deduplicates identical alarms and triggers scheduled alarm alerts once per minute', () => {
    saveAlarms([]);
    const first = upsertDeviceAlarm({ time: '7:45 pm', label: 'Evening Walk' });
    assert.equal(first.created, true);
    assert.equal(first.alarm.time, '19:45');

    // Duplicate same time + label must not duplicate
    const second = upsertDeviceAlarm({ time: '19:45', label: 'Evening Walk' });
    assert.equal(second.created, false);
    assert.equal(getStoredAlarms().length, 1);

    // Disabled alarm must not fire
    upsertDeviceAlarm({ time: '20:15', label: 'Disabled One', enabled: false });

    let firedEventCount = 0;
    const unsub = subscribeToDeviceBridge((type) => {
      if (type === 'alarm_triggered') firedEventCount++;
    });

    const matchDate = new Date(2026, 11, 5, 19, 45, 0);
    const firedFirstCheck = checkScheduledAlarmsNow(matchDate);
    assert.equal(firedFirstCheck.length, 1);
    assert.equal(firedFirstCheck[0].id, first.alarm.id);

    // Repeating check within same minute must NOT re-fire
    const firedSecondCheck = checkScheduledAlarmsNow(matchDate);
    assert.equal(firedSecondCheck.length, 0);
    assert.equal(firedEventCount, 1);

    // Non-matching minute fires nothing
    const disabledTimeDate = new Date(2026, 11, 5, 20, 15, 0);
    assert.equal(checkScheduledAlarmsNow(disabledTimeDate).length, 0);

    unsub();
  });

  it('dispatches low_battery_alert event when simulated battery drops below 15%', () => {
    let lowBatteryEventReceived = false;
    const unsub = subscribeToDeviceBridge((type) => {
      if (type === 'low_battery_alert') lowBatteryEventReceived = true;
    });

    const batt = simulateBatteryLevel(12, false);
    assert.equal(batt.isLowBattery, true);
    assert.equal(lowBatteryEventReceived, true);

    unsub();
  });
});

describe('Server Tool Execution — Device Controls & Parameter Normalization', () => {
  it('executes set_device_alarm with 24h normalization and honest in_app_only status', async () => {
    const out = await executeChatToolCall(
      'set_device_alarm',
      {
        time: '6:45 pm',
        label: 'Study Session',
      },
      { requireConfirmation: false }
    );
    assert.equal(out.status, 'in_app_only');
    assert.equal(out.mode, 'in_app_only');
    assert.equal(out.alarm.time, '18:45');
    assert.equal(out.deviceBridgeCommand.args.time, '18:45');
  });

  it('executes control_device_flashlight truthfully reporting unsupported without hardware torch while normalizing command args', async () => {
    const onRes = await executeChatToolCall('control_device_flashlight', { state: true }, { requireConfirmation: false });
    assert.equal(onRes.status, 'unsupported');
    assert.equal(onRes.flashlightOn, false);
    assert.equal(onRes.deviceBridgeCommand.args.state, true);
    assert.equal(onRes.deviceBridgeCommand.args.action, 'on');

    const offRes = await executeChatToolCall('control_device_flashlight', { state: false }, { requireConfirmation: false });
    assert.equal(offRes.status, 'unsupported');
    assert.equal(offRes.flashlightOn, false);
    assert.equal(offRes.deviceBridgeCommand.args.state, false);
    assert.equal(offRes.deviceBridgeCommand.args.action, 'off');
  });

  it('clamps brightness and volume cleanly in adjust_device_settings while reporting unsupported in Node/browser', async () => {
    const res = await executeChatToolCall(
      'adjust_device_settings',
      {
        brightness: 150,
        volume: -20,
      },
      { requireConfirmation: false }
    );
    assert.equal(res.status, 'unsupported');
    assert.equal(res.unsupported, true);
    assert.equal(res.deviceBridgeCommand.args.brightness, 100);
    assert.equal(res.deviceBridgeCommand.args.volume, 0);
  });
});

describe('LiteLLM Smart Router — Circuit Breaker Recovery & Tier Guard', () => {
  it('transitions expired OPEN circuit breaker to HALF_OPEN even for explicitly selected model', () => {
    liteLLMRouter.resetCircuitBreakers();

    const targetId = 'gemini-4-hydrogen';
    // Force 503 failure to trip OPEN
    liteLLMRouter.recordFailure(targetId, '503 Overloaded', 503);
    const report1 = liteLLMRouter.getStatusReport();
    const entry1 = report1.models.find((m) => m.modelId === targetId);
    assert.equal(entry1?.circuitState, 'OPEN');

    // With future cooldown active, requested model is bypassed in general-chat
    const listDuringCooldown = liteLLMRouter.getEligibleModels('general-chat', targetId);
    assert.notEqual(listDuringCooldown[0], targetId);

    // Simulate cooldown expiry directly via router telemetry map
    const mapEntry = (liteLLMRouter as unknown as { telemetryMap: Map<string, { cooldownUntil: number; circuitState: string }> }).telemetryMap.get(targetId)!;
    mapEntry.cooldownUntil = Date.now() - 1000;

    // Now getEligibleModels should probe it immediately as HALF_OPEN first
    const listAfterExpiry = liteLLMRouter.getEligibleModels('general-chat', targetId);
    assert.equal(listAfterExpiry[0], targetId);
    assert.equal(mapEntry.circuitState, 'HALF_OPEN');

    // Recording success restores CLOSED
    liteLLMRouter.recordSuccess(targetId, 420);
    assert.equal(mapEntry.circuitState, 'CLOSED');
    liteLLMRouter.resetCircuitBreakers();
  });
});
