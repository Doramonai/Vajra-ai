/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ShieldCheck,
  Zap,
  Bell,
  Clipboard,
  Play,
  Sliders,
  Smartphone,
  Clock,
  Radio,
  Battery,
  BatteryCharging,
  Wifi,
  Bluetooth,
  Flashlight,
  Volume2,
  Sun,
  Moon,
  AlarmClock,
  Timer as TimerIcon,
  CheckCircle2,
} from 'lucide-react';

export type AndroidIntentType = 
  | 'OPEN_APP' 
  | 'TOGGLE_HARDWARE' 
  | 'SET_ALARM' 
  | 'SET_TIMER' 
  | 'MEDIA_CONTROL' 
  | 'SYSTEM_NOTIFICATION' 
  | 'CLIPBOARD_ACTION'
  | 'BRIGHTNESS_CONTROL'
  | 'VOLUME_CONTROL'
  | 'GET_BATTERY_STATUS'
  | 'TOGGLE_POWER_SAVER';

export interface BatteryState {
  level: number; // 0 to 100
  charging: boolean;
  chargingTime?: number;
  dischargingTime?: number;
  supported: boolean;
  isLowBattery: boolean; // < 15%
}

export interface DeviceHardwareState {
  flashlight: boolean;
  wifi: boolean;
  bluetooth: boolean;
  doNotDisturb: boolean;
  powerSaverMode: boolean;
  brightness: number; // 0 to 100
  volume: number; // 0 to 100
  camera?: boolean;
  screenShare?: boolean;
}

export interface DeviceAlarm {
  id: string;
  time: string; // HH:MM
  label: string;
  enabled: boolean;
}

export interface DeviceTimer {
  id: string;
  label: string;
  durationSeconds: number;
  remainingSeconds: number;
  isRunning: boolean;
}

export interface DeviceNotification {
  id: string;
  title: string;
  body: string;
  appName: string;
  timestamp: string;
  type: 'battery' | 'alarm' | 'timer' | 'system' | 'message';
  priority?: 'high' | 'normal';
  read?: boolean;
}

// Global Device State Store (persisted to localStorage)
const STORAGE_KEY_HARDWARE = 'tatva_device_hardware_state';
const STORAGE_KEY_ALARMS = 'tatva_device_alarms';
const STORAGE_KEY_NOTIFS = 'tatva_device_notifications';
const STORAGE_KEY_POWER_SAVER = 'tatva_power_saver_mode';

const DEFAULT_HARDWARE_STATE: DeviceHardwareState = {
  flashlight: false,
  wifi: true,
  bluetooth: true,
  doNotDisturb: false,
  powerSaverMode: false,
  brightness: 80,
  volume: 75,
};

const DEFAULT_NOTIFICATIONS: DeviceNotification[] = [
  {
    id: 'notif-1',
    title: 'तत्त्व AI डिवाइस ऑटोमेशन सक्रिय',
    body: 'बैकग्राउंड लिसनर और सिस्टम डिवाइस कंट्रोलर्स तैयार हैं।',
    appName: 'Device Bridge',
    timestamp: 'अभी',
    type: 'system',
  },
  {
    id: 'notif-2',
    title: 'दैनिक अलार्म शेड्यूल',
    body: 'प्रातःकाल 06:30 बजे अलार्म सक्रिय है।',
    appName: 'घड़ी (Clock)',
    timestamp: '10 मिनट पहले',
    type: 'alarm',
  },
];

export const normalizeAlarmTimeTo24H = (rawTime: unknown, fallback: string = '07:00'): string => {
  const input = String(rawTime ?? '').trim();
  if (!input) return fallback;

  // Detect Hindi / English time-of-day context clues
  const lower = input.toLowerCase();
  const hasPmHint = /\bpm\b|शाम|दोपहर|रात/i.test(lower);
  const hasAmHint = /\bam\b|सुबह|प्रातः|सवेरे/i.test(lower);

  const match = lower.match(/(\d{1,2})\s*[:.]\s*(\d{1,2})/) || lower.match(/(\d{1,2})/);
  if (!match) return fallback;

  let hour = Number(match[1]);
  const minute = match[2] !== undefined ? Number(match[2]) : 0;
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) {
    return fallback;
  }

  if (hasPmHint && hour >= 1 && hour <= 11) {
    hour += 12;
  } else if (hasAmHint && hour === 12) {
    hour = 0;
  }

  if (hour < 0 || hour > 23) return fallback;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};

export const normalizePercentageValue = (rawVal: unknown, fallback: number = 70): number => {
  if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
    return Math.max(0, Math.min(100, Math.round(rawVal)));
  }
  const str = String(rawVal ?? '').trim().toLowerCase();
  if (!str) return fallback;
  if (str === 'max' || str === 'full' || str === 'high' || str.includes('ज्यादा') || str.includes('फुल')) return 100;
  if (str === 'min' || str === 'mute' || str === 'low' || str.includes('म्यूट') || str.includes('कम')) return str === 'min' || str === 'mute' || str.includes('म्यूट') ? 0 : 25;
  const numMatch = str.match(/\d{1,3}/);
  if (numMatch) {
    return Math.max(0, Math.min(100, Number(numMatch[0])));
  }
  return fallback;
};

export const getStoredHardwareState = (): DeviceHardwareState => {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_HARDWARE_STATE;
    const raw = localStorage.getItem(STORAGE_KEY_HARDWARE);
    if (raw) return { ...DEFAULT_HARDWARE_STATE, ...JSON.parse(raw) };
  } catch {}
  return DEFAULT_HARDWARE_STATE;
};

export const saveHardwareState = (state: Partial<DeviceHardwareState>): DeviceHardwareState => {
  const current = getStoredHardwareState();
  const updated = { ...current, ...state };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_HARDWARE, JSON.stringify(updated));
      localStorage.setItem(STORAGE_KEY_POWER_SAVER, String(updated.powerSaverMode));
    }
    deviceBridgeListeners.forEach((fn) => fn('hardware', updated));
  } catch {}
  return updated;
};

export const getStoredAlarms = (): DeviceAlarm[] => {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY_ALARMS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    }
  } catch {}
  return [
    { id: 'alarm-1', time: '06:30', label: 'योग व ध्यान (Morning Routine)', enabled: true },
    { id: 'alarm-2', time: '09:00', label: 'दैनिक स्टैंडअप मीटिंग (Standup)', enabled: false },
  ];
};

export const saveAlarms = (alarms: DeviceAlarm[]) => {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_ALARMS, JSON.stringify(alarms));
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tattva:update_alarms', { detail: alarms }));
    }
    deviceBridgeListeners.forEach((fn) => fn('alarms', alarms));
  } catch {}
};

export const upsertDeviceAlarm = (input: {
  id?: string;
  time?: unknown;
  label?: string;
  enabled?: boolean;
}): { alarm: DeviceAlarm; created: boolean; alarms: DeviceAlarm[] } => {
  const normalizedTime = normalizeAlarmTimeTo24H(input.time, '07:00');
  const cleanLabel = (input.label || 'Tattva AI Alarm').trim() || 'Tattva AI Alarm';
  const currentAlarms = getStoredAlarms();

  // Deduplicate if an identical enabled alarm already exists for this exact time & label
  const existingMatch = currentAlarms.find(
    (a) => normalizeAlarmTimeTo24H(a.time, a.time) === normalizedTime && a.label.trim().toLowerCase() === cleanLabel.toLowerCase() && a.enabled
  );
  if (existingMatch) {
    return { alarm: existingMatch, created: false, alarms: currentAlarms };
  }

  const newAlarm: DeviceAlarm = {
    id: input.id || `alarm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time: normalizedTime,
    label: cleanLabel,
    enabled: input.enabled ?? true,
  };
  const updated = [newAlarm, ...currentAlarms].slice(0, 20);
  saveAlarms(updated);

  const notifs = getStoredNotifications();
  saveNotifications([
    {
      id: `notif-alarm-${Date.now()}`,
      title: `⏰ अलार्म सेट: ${normalizedTime}`,
      body: `${cleanLabel} के लिए अलार्म सफलतापूर्वक सेट किया गया।`,
      appName: 'घड़ी (Clock)',
      timestamp: 'अभी',
      type: 'alarm' as const,
    },
    ...notifs,
  ].slice(0, 20));

  return { alarm: newAlarm, created: true, alarms: updated };
};

export const getStoredNotifications = (): DeviceNotification[] => {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_NOTIFICATIONS;
    const raw = localStorage.getItem(STORAGE_KEY_NOTIFS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return DEFAULT_NOTIFICATIONS;
};

export const saveNotifications = (notifs: DeviceNotification[]) => {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_NOTIFS, JSON.stringify(notifs));
    }
    deviceBridgeListeners.forEach((fn) => fn('notifications', notifs));
  } catch {}
};

// Event Dispatcher for Real-Time UI Updates across all screens
interface BatteryManagerLike {
  level: number;
  charging: boolean;
  chargingTime?: number;
  dischargingTime?: number;
  addEventListener: (event: 'levelchange' | 'chargingchange', listener: () => void) => void;
}

type NavigatorWithBattery = Navigator & {
  getBattery?: () => Promise<BatteryManagerLike>;
};

type TorchMediaTrack = Omit<MediaStreamTrack, 'getCapabilities' | 'applyConstraints'> & {
  getCapabilities?: () => MediaTrackCapabilities & { torch?: boolean };
  applyConstraints: (constraints: MediaTrackConstraints & { advanced?: Array<{ torch?: boolean }> }) => Promise<void>;
};

type DeviceEventCallback = (
  type: 'hardware' | 'battery' | 'alarms' | 'notifications' | 'low_battery_alert' | 'alarm_triggered',
  data: unknown
) => void;
const deviceBridgeListeners = new Set<DeviceEventCallback>();

export const subscribeToDeviceBridge = (callback: DeviceEventCallback): (() => void) => {
  deviceBridgeListeners.add(callback);
  return () => {
    deviceBridgeListeners.delete(callback);
  };
};

let currentBatteryState: BatteryState = {
  level: 82,
  charging: true,
  chargingTime: 1200,
  supported: false,
  isLowBattery: false,
};

let lowBatteryNotified = false;

// Query Battery Status using Native Battery API with mock fallback
export const getDeviceBatteryStatus = async (): Promise<BatteryState> => {
  if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
    try {
      const nav = navigator as NavigatorWithBattery;
      if (!nav.getBattery) throw new Error('Battery API unavailable');
      const battery = await nav.getBattery();
      const level = Math.round(battery.level * 100);
      const isLow = level <= 15;
      const state: BatteryState = {
        level,
        charging: Boolean(battery.charging),
        chargingTime: battery.chargingTime,
        dischargingTime: battery.dischargingTime,
        supported: true,
        isLowBattery: isLow,
      };
      currentBatteryState = state;
      checkAndDispatchLowBatteryAlert(state);
      return state;
    } catch (e) {
      console.warn('[AndroidBridge] Battery API query notice:', e);
    }
  }

  // Fallback state
  const isLow = currentBatteryState.level <= 15;
  const state: BatteryState = {
    ...currentBatteryState,
    isLowBattery: isLow,
  };
  checkAndDispatchLowBatteryAlert(state);
  return state;
};

// Low Battery Background Notification Service
function checkAndDispatchLowBatteryAlert(state: BatteryState) {
  if (state.level <= 15 && !state.charging && !lowBatteryNotified) {
    lowBatteryNotified = true;
    const alertNotif: DeviceNotification = {
      id: `low-batt-${Date.now()}`,
      title: '⚠️ कम बैटरी चेतावनी (Battery Below 15%)',
      body: `आपके फोन की बैटरी केवल ${state.level}% बची है। बैटरी बचाने हेतु 'Low Battery Power Saver' मोड तुरंत चालू करें!`,
      appName: 'Battery Manager',
      timestamp: 'अभी',
      type: 'battery',
      priority: 'high',
    };
    const currentNotifs = getStoredNotifications();
    const updated = [alertNotif, ...currentNotifs.filter(n => n.id !== alertNotif.id)].slice(0, 15);
    saveNotifications(updated);
    deviceBridgeListeners.forEach((fn) => fn('low_battery_alert', alertNotif));

    // Also trigger Web Notification API if permitted
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(alertNotif.title, { body: alertNotif.body });
      } catch {}
    }
  } else if (state.level > 15 || state.charging) {
    lowBatteryNotified = false;
  }
}

export const playGentleAlarmChime = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    const win = window as Window & {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AudioCtx = win.AudioContext || win.webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99]; // C5, E5, G5 warm chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + idx * 0.22;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.48);
    });
    setTimeout(() => {
      try {
        ctx.close();
      } catch {}
    }, 1800);
    return true;
  } catch {
    return false;
  }
};

// Background Listener Loop for Battery & Alarm Schedule
let batteryListenerInterval: ReturnType<typeof setInterval> | null = null;
let alarmWatcherInterval: ReturnType<typeof setInterval> | null = null;
const firedAlarmMinuteKeys = new Map<string, string>();

export const checkScheduledAlarmsNow = (now: Date = new Date()): DeviceAlarm[] => {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const currentHHMM = `${hh}:${mm}`;
  const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${currentHHMM}`;

  const alarms = getStoredAlarms();
  const triggered: DeviceAlarm[] = [];

  for (const alarm of alarms) {
    if (!alarm.enabled) continue;
    const alarmHHMM = normalizeAlarmTimeTo24H(alarm.time, '');
    if (!alarmHHMM || alarmHHMM !== currentHHMM) continue;
    if (firedAlarmMinuteKeys.get(alarm.id) === dateKey) continue;

    firedAlarmMinuteKeys.set(alarm.id, dateKey);
    triggered.push(alarm);

    playGentleAlarmChime();

    const alarmNotif: DeviceNotification = {
      id: `alarm-ring-${alarm.id}-${Date.now()}`,
      title: `⏰ अलार्म बज रहा है (${alarmHHMM})`,
      body: alarm.label || 'आपका निर्धारित अलार्म सक्रिय हो गया है!',
      appName: 'घड़ी (Alarm Clock)',
      timestamp: currentHHMM,
      type: 'alarm',
      priority: 'high',
    };
    const currentNotifs = getStoredNotifications();
    saveNotifications([alarmNotif, ...currentNotifs].slice(0, 20));
    deviceBridgeListeners.forEach((fn) => fn('alarm_triggered', alarm));

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('mitra:proactive_alert', {
          detail: {
            id: `alarm-alert-${alarm.id}-${dateKey}`,
            category: 'memory_nudge',
            title: alarmNotif.title,
            message: alarmNotif.body,
            spokenText: `आपका ${alarmHHMM} बजे का अलार्म बज रहा है। ${alarm.label || ''}`,
            timestamp: currentHHMM,
          },
        })
      );
      if ('Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification(alarmNotif.title, { body: alarmNotif.body });
        } catch {}
      }
    }
  }

  return triggered;
};

export const startAlarmBackgroundWatcher = () => {
  if (alarmWatcherInterval) return;
  checkScheduledAlarmsNow();
  alarmWatcherInterval = setInterval(() => {
    checkScheduledAlarmsNow();
  }, 15000);
};

export const stopAlarmBackgroundWatcher = () => {
  if (alarmWatcherInterval) {
    clearInterval(alarmWatcherInterval);
    alarmWatcherInterval = null;
  }
};

export const startBatteryBackgroundListener = () => {
  startAlarmBackgroundWatcher();
  if (batteryListenerInterval) return;

  // Initial read
  getDeviceBatteryStatus().then((state) => {
    deviceBridgeListeners.forEach((fn) => fn('battery', state));
  });

  // Native Battery Event Listeners if supported
  if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
    const nav = navigator as NavigatorWithBattery;
    nav.getBattery?.().then((battery) => {
      const handleBatteryUpdate = () => {
        const level = Math.round(battery.level * 100);
        const state: BatteryState = {
          level,
          charging: Boolean(battery.charging),
          chargingTime: battery.chargingTime,
          dischargingTime: battery.dischargingTime,
          supported: true,
          isLowBattery: level <= 15,
        };
        currentBatteryState = state;
        checkAndDispatchLowBatteryAlert(state);
        deviceBridgeListeners.forEach((fn) => fn('battery', state));
      };

      battery.addEventListener('levelchange', handleBatteryUpdate);
      battery.addEventListener('chargingchange', handleBatteryUpdate);
    }).catch(() => {});
  }

  // Periodic polling every 12 seconds
  batteryListenerInterval = setInterval(async () => {
    const batt = await getDeviceBatteryStatus();
    deviceBridgeListeners.forEach((fn) => fn('battery', batt));
  }, 12000);
};

export const stopBatteryBackgroundListener = () => {
  stopAlarmBackgroundWatcher();
  if (batteryListenerInterval) {
    clearInterval(batteryListenerInterval);
    batteryListenerInterval = null;
  }
};

// Simulation testing: Force set battery level (for UI testing <15% trigger)
export const simulateBatteryLevel = (mockLevel: number, charging: boolean = false): BatteryState => {
  const isLow = mockLevel <= 15;
  const state: BatteryState = {
    level: Math.max(1, Math.min(100, mockLevel)),
    charging,
    supported: false,
    isLowBattery: isLow,
  };
  currentBatteryState = state;
  lowBatteryNotified = false;
  checkAndDispatchLowBatteryAlert(state);
  deviceBridgeListeners.forEach((fn) => fn('battery', state));
  return state;
};

export interface AndroidIntent {
  id: string;
  type: AndroidIntentType;
  action: string;
  target?: string;
  value?: unknown;
  timestamp: string;
  status: 'pending' | 'executing' | 'completed' | 'failed' | 'denied';
}

let activeTorchStream: MediaStream | null = null;

export const stopActiveTorchStream = async () => {
  if (!activeTorchStream) return;
  try {
    const track = activeTorchStream.getVideoTracks()[0] as TorchMediaTrack | undefined;
    if (track) {
      const capabilities = track.getCapabilities?.();
      if (capabilities && capabilities.torch) {
        await track.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
      }
    }
    activeTorchStream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {}
    });
  } catch {
    // ignore torch cleanup errors
  } finally {
    activeTorchStream = null;
  }
};

function resolveExplicitToggleState(
  explicitValue: unknown,
  actionStr: string,
  currentState: boolean
): boolean {
  if (explicitValue !== undefined && explicitValue !== null && explicitValue !== '') {
    if (typeof explicitValue === 'string') {
      const s = explicitValue.trim().toLowerCase();
      if (s === 'false' || s === 'off' || s === 'disable' || s === '0') return false;
      if (s === 'true' || s === 'on' || s === 'enable' || s === '1') return true;
    }
    return Boolean(explicitValue);
  }
  const act = String(actionStr || '').trim().toUpperCase();
  if (act === 'ENABLE' || act === 'ON' || act === 'TRUE' || act === 'START') return true;
  if (act === 'DISABLE' || act === 'OFF' || act === 'FALSE' || act === 'STOP') return false;
  return !currentState;
}

export const executeAndroidBridgeIntent = async (
  intent: Omit<AndroidIntent, 'id' | 'timestamp' | 'status'>
): Promise<AndroidIntent> => {
  const fullIntent: AndroidIntent = {
    id: `intent-${Date.now()}`,
    ...intent,
    timestamp: new Date().toISOString(),
    status: 'executing',
  };

  await new Promise((r) => setTimeout(r, 120));

  try {
    switch (intent.type) {
      case 'GET_BATTERY_STATUS': {
        const batt = await getDeviceBatteryStatus();
        fullIntent.value = batt;
        fullIntent.target = 'Battery Manager';
        break;
      }
      case 'TOGGLE_POWER_SAVER': {
        const current = getStoredHardwareState();
        const nextState = resolveExplicitToggleState(intent.value, intent.action, current.powerSaverMode);
        const updated = saveHardwareState({ powerSaverMode: nextState });
        fullIntent.value = updated.powerSaverMode;
        fullIntent.target = 'Low Battery Power Saver';

        const notifs = getStoredNotifications();
        saveNotifications([
          {
            id: `notif-${Date.now()}`,
            title: updated.powerSaverMode ? '⚡ पावर सेवर मोड सक्रिय (ON)' : 'पावर सेवर मोड निष्क्रिय (OFF)',
            body: updated.powerSaverMode
              ? 'बैकग्राउंड ऐप्स व स्क्रीन ब्राइटनेस ऑप्टिमाइज़ कर दी गई है।'
              : 'सामान्य प्रदर्शन मोड बहाल कर दिया गया है।',
            appName: 'Device Battery Manager',
            timestamp: 'अभी',
            type: 'battery' as const,
          },
          ...notifs,
        ].slice(0, 20));
        break;
      }
      case 'TOGGLE_HARDWARE': {
        const current = getStoredHardwareState();
        const target = (intent.target || '').toLowerCase();
        let updatedVal = false;

        if (target.includes('flash') || target.includes('torch') || target.includes('टॉर्च') || target.includes('लाइट')) {
          updatedVal = resolveExplicitToggleState(intent.value, intent.action, current.flashlight);

          if (!updatedVal) {
            // Turn OFF cleanly & stop any owned torch stream without opening a new camera stream
            await stopActiveTorchStream();
          } else if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
            try {
              if (!activeTorchStream || activeTorchStream.getVideoTracks().every((t) => t.readyState !== 'live')) {
                activeTorchStream = await navigator.mediaDevices
                  .getUserMedia({ video: { facingMode: 'environment' } })
                  .catch(() => null);
              }
              if (activeTorchStream) {
                const track = activeTorchStream.getVideoTracks()[0] as TorchMediaTrack | undefined;
                const capabilities = track?.getCapabilities?.();
                if (track && capabilities && capabilities.torch) {
                  await track.applyConstraints({
                    advanced: [{ torch: true }],
                  });
                } else {
                  // No hardware LED torch exposed on this device; release camera immediately so camera light doesn't stay stuck
                  await stopActiveTorchStream();
                }
              }
            } catch (torchErr) {
              console.warn('[AndroidBridge] Hardware Flashlight toggle note:', torchErr);
              await stopActiveTorchStream();
            }
          }

          saveHardwareState({ flashlight: updatedVal });
        } else if (target.includes('wifi') || target.includes('wi-fi') || target.includes('वाई-फाई') || target.includes('वाईफाई')) {
          updatedVal = resolveExplicitToggleState(intent.value, intent.action, current.wifi);
          saveHardwareState({ wifi: updatedVal });
        } else if (target.includes('blue') || target.includes('ब्लूटूथ')) {
          updatedVal = resolveExplicitToggleState(intent.value, intent.action, current.bluetooth);
          saveHardwareState({ bluetooth: updatedVal });
        } else if (target.includes('dnd') || target.includes('शांत') || target.includes('disturb')) {
          updatedVal = resolveExplicitToggleState(intent.value, intent.action, current.doNotDisturb);
          saveHardwareState({ doNotDisturb: updatedVal });
        } else if (target.includes('camera') || target.includes('कैमरा')) {
          updatedVal = resolveExplicitToggleState(intent.value, intent.action, Boolean(current.camera));
          saveHardwareState({ camera: updatedVal });
        } else if (target.includes('screen') || target.includes('स्क्रीन')) {
          updatedVal = resolveExplicitToggleState(intent.value, intent.action, Boolean(current.screenShare));
          saveHardwareState({ screenShare: updatedVal });
        }
        fullIntent.value = updatedVal;
        break;
      }
      case 'SET_ALARM': {
        const alarmObj =
          typeof intent.value === 'object' && intent.value !== null
            ? (intent.value as { time?: unknown; label?: unknown })
            : null;
        const rawTime = alarmObj ? alarmObj.time : intent.value;
        const labelVal = alarmObj && typeof alarmObj.label === 'string' ? alarmObj.label : 'नया अलार्म';
        const { alarm } = upsertDeviceAlarm({ time: rawTime, label: labelVal, enabled: true });
        fullIntent.value = alarm;
        break;
      }
      case 'SET_TIMER': {
        const sec = Math.max(1, Number(intent.value) || 300);
        const mins = Math.floor(sec / 60);
        const remSecs = sec % 60;
        const label = mins > 0 ? `${mins} मिनट${remSecs > 0 ? ` ${remSecs} सेकंड` : ''}` : `${sec} सेकंड`;
        const notifs = getStoredNotifications();
        saveNotifications([
          {
            id: `notif-timer-${Date.now()}`,
            title: `⏱️ टाइमर शुरू: ${label}`,
            body: 'बैकग्राउंड काउंटडाउन टाइमर सक्रिय है।',
            appName: 'टाइमर (Timer)',
            timestamp: 'अभी',
            type: 'timer' as const,
          },
          ...notifs,
        ].slice(0, 20));
        fullIntent.value = { seconds: sec };
        break;
      }
      case 'BRIGHTNESS_CONTROL': {
        const b = normalizePercentageValue(intent.value, 50);
        saveHardwareState({ brightness: b });
        fullIntent.value = b;
        break;
      }
      case 'VOLUME_CONTROL': {
        const v = normalizePercentageValue(intent.value, 70);
        saveHardwareState({ volume: v });
        fullIntent.value = v;
        break;
      }
      case 'CLIPBOARD_ACTION': {
        if (intent.action === 'READ') {
          const text = await navigator.clipboard.readText();
          fullIntent.value = text;
        } else if (intent.action === 'WRITE') {
          await navigator.clipboard.writeText(String(intent.value ?? ''));
        }
        break;
      }
      case 'SYSTEM_NOTIFICATION': {
        if (intent.action === 'READ_ALL') {
          fullIntent.value = getStoredNotifications();
        } else if (intent.action === 'CLEAR_ALL') {
          saveNotifications([]);
          fullIntent.value = [];
        }
        break;
      }
      case 'MEDIA_CONTROL': {
        if ('mediaSession' in navigator) {
          if (intent.action === 'PLAY') navigator.mediaSession.playbackState = 'playing';
          if (intent.action === 'PAUSE') navigator.mediaSession.playbackState = 'paused';
        }
        break;
      }
    }

    return { ...fullIntent, status: 'completed' };
  } catch (err) {
    return { ...fullIntent, status: 'failed' };
  }
};

export const getBridgeIcon = (type: AndroidIntentType) => {
  switch (type) {
    case 'OPEN_APP': return Smartphone;
    case 'TOGGLE_HARDWARE': return Sliders;
    case 'SET_ALARM': return AlarmClock;
    case 'SET_TIMER': return TimerIcon;
    case 'MEDIA_CONTROL': return Play;
    case 'SYSTEM_NOTIFICATION': return Bell;
    case 'CLIPBOARD_ACTION': return Clipboard;
    case 'BRIGHTNESS_CONTROL': return Sun;
    case 'VOLUME_CONTROL': return Volume2;
    case 'GET_BATTERY_STATUS': return BatteryCharging;
    case 'TOGGLE_POWER_SAVER': return Zap;
    default: return Zap;
  }
};
