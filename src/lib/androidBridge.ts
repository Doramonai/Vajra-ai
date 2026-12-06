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

export const getStoredHardwareState = (): DeviceHardwareState => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_HARDWARE);
    if (raw) return { ...DEFAULT_HARDWARE_STATE, ...JSON.parse(raw) };
  } catch {}
  return DEFAULT_HARDWARE_STATE;
};

export const saveHardwareState = (state: Partial<DeviceHardwareState>): DeviceHardwareState => {
  const current = getStoredHardwareState();
  const updated = { ...current, ...state };
  try {
    localStorage.setItem(STORAGE_KEY_HARDWARE, JSON.stringify(updated));
    localStorage.setItem(STORAGE_KEY_POWER_SAVER, String(updated.powerSaverMode));
    deviceBridgeListeners.forEach((fn) => fn('hardware', updated));
  } catch {}
  return updated;
};

export const getStoredAlarms = (): DeviceAlarm[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ALARMS);
    if (raw) return JSON.parse(raw);
  } catch {}
  return [
    { id: 'alarm-1', time: '06:30', label: 'योग व ध्यान (Morning Routine)', enabled: true },
    { id: 'alarm-2', time: '09:00', label: 'दैनिक स्टैंडअप मीटिंग (Standup)', enabled: false },
  ];
};

export const saveAlarms = (alarms: DeviceAlarm[]) => {
  try {
    localStorage.setItem(STORAGE_KEY_ALARMS, JSON.stringify(alarms));
    deviceBridgeListeners.forEach((fn) => fn('alarms', alarms));
  } catch {}
};

export const getStoredNotifications = (): DeviceNotification[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_NOTIFS);
    if (raw) return JSON.parse(raw);
  } catch {}
  return DEFAULT_NOTIFICATIONS;
};

export const saveNotifications = (notifs: DeviceNotification[]) => {
  try {
    localStorage.setItem(STORAGE_KEY_NOTIFS, JSON.stringify(notifs));
    deviceBridgeListeners.forEach((fn) => fn('notifications', notifs));
  } catch {}
};

// Event Dispatcher for Real-Time UI Updates across all screens
type DeviceEventCallback = (type: 'hardware' | 'battery' | 'alarms' | 'notifications' | 'low_battery_alert', data: any) => void;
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
      const battery: any = await (navigator as any).getBattery();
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

// Background Listener Loop for Battery & Hardware
let batteryListenerInterval: any = null;

export const startBatteryBackgroundListener = () => {
  if (batteryListenerInterval) return;

  // Initial read
  getDeviceBatteryStatus().then((state) => {
    deviceBridgeListeners.forEach((fn) => fn('battery', state));
  });

  // Native Battery Event Listeners if supported
  if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
    (navigator as any).getBattery().then((battery: any) => {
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
  value?: any;
  timestamp: string;
  status: 'pending' | 'executing' | 'completed' | 'failed' | 'denied';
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

  await new Promise((r) => setTimeout(r, 450));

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
        const nextState = intent.value !== undefined ? Boolean(intent.value) : !current.powerSaverMode;
        const updated = saveHardwareState({ powerSaverMode: nextState });
        fullIntent.value = updated.powerSaverMode;
        fullIntent.target = 'Low Battery Power Saver';

        // Add confirmation notification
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
            type: 'battery',
          },
          ...notifs,
        ]);
        break;
      }
      case 'TOGGLE_HARDWARE': {
        const current = getStoredHardwareState();
        const target = (intent.target || '').toLowerCase();
        let updatedVal = false;
        
        if (target.includes('flash') || target.includes('torch') || target.includes('टॉर्च')) {
          updatedVal = intent.value !== undefined ? Boolean(intent.value) : !current.flashlight;
          
          // Attempt real Flashlight/Torch control via Web MediaStream API
          if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
            try {
              // Note: Torch requires active stream. For simplicity, we toggle it once.
              // In a real device, this often needs the stream to stay open.
              const stream = await navigator.mediaDevices.getUserMedia({ 
                video: { facingMode: 'environment' } 
              }).catch(() => null);
              
              if (stream) {
                const track = stream.getVideoTracks()[0];
                if (track) {
                  const capabilities = (track as any).getCapabilities?.();
                  if (capabilities && capabilities.torch) {
                    await (track as any).applyConstraints({
                      advanced: [{ torch: updatedVal }]
                    });
                  }
                  // If turning off, we stop the tracks to release camera
                  if (!updatedVal) {
                    stream.getTracks().forEach(t => t.stop());
                  }
                }
              }
            } catch (torchErr) {
              console.warn('[AndroidBridge] Hardware Flashlight toggle note:', torchErr);
            }
          }
          
          saveHardwareState({ flashlight: updatedVal });
        } else if (target.includes('wifi') || target.includes('वाई-फाई')) {
          updatedVal = intent.value !== undefined ? Boolean(intent.value) : !current.wifi;
          saveHardwareState({ wifi: updatedVal });
        } else if (target.includes('blue') || target.includes('ब्लूटूथ')) {
          updatedVal = intent.value !== undefined ? Boolean(intent.value) : !current.bluetooth;
          saveHardwareState({ bluetooth: updatedVal });
        } else if (target.includes('dnd') || target.includes('शांत') || target.includes('disturb')) {
          updatedVal = intent.value !== undefined ? Boolean(intent.value) : !current.doNotDisturb;
          saveHardwareState({ doNotDisturb: updatedVal });
        } else if (target.includes('camera') || target.includes('कैमरा')) {
          updatedVal = intent.value !== undefined ? Boolean(intent.value) : !current.camera;
          saveHardwareState({ camera: updatedVal });
        } else if (target.includes('screen') || target.includes('स्क्रीन')) {
          updatedVal = intent.value !== undefined ? Boolean(intent.value) : !current.screenShare;
          saveHardwareState({ screenShare: updatedVal });
        }
        fullIntent.value = updatedVal;
        break;
      }
      case 'SET_ALARM': {
        const timeVal = intent.value?.time || intent.value || '07:00';
        const labelVal = intent.value?.label || 'नया अलार्म';
        const currentAlarms = getStoredAlarms();
        const newAlarm: DeviceAlarm = {
          id: `alarm-${Date.now()}`,
          time: timeVal,
          label: labelVal,
          enabled: true,
        };
        saveAlarms([...currentAlarms, newAlarm]);

        const notifs = getStoredNotifications();
        saveNotifications([
          {
            id: `notif-alarm-${Date.now()}`,
            title: `⏰ अलार्म सेट: ${timeVal}`,
            body: `${labelVal} के लिए अलार्म सफलतापूर्वक सेट किया गया।`,
            appName: 'घड़ी (Clock)',
            timestamp: 'अभी',
            type: 'alarm',
          },
          ...notifs,
        ]);
        fullIntent.value = newAlarm;
        break;
      }
      case 'SET_TIMER': {
        const sec = Number(intent.value) || 300;
        const notifs = getStoredNotifications();
        saveNotifications([
          {
            id: `notif-timer-${Date.now()}`,
            title: `⏱️ टाइमर शुरू: ${Math.floor(sec / 60)} मिनट`,
            body: 'बैकग्राउंड काउंटडाउन टाइमर सक्रिय है।',
            appName: 'टाइमर (Timer)',
            timestamp: 'अभी',
            type: 'timer',
          },
          ...notifs,
        ]);
        fullIntent.value = { seconds: sec };
        break;
      }
      case 'BRIGHTNESS_CONTROL': {
        const b = Math.max(0, Math.min(100, Number(intent.value) || 50));
        saveHardwareState({ brightness: b });
        fullIntent.value = b;
        break;
      }
      case 'VOLUME_CONTROL': {
        const v = Math.max(0, Math.min(100, Number(intent.value) || 70));
        saveHardwareState({ volume: v });
        fullIntent.value = v;
        break;
      }
      case 'CLIPBOARD_ACTION': {
        if (intent.action === 'READ') {
          const text = await navigator.clipboard.readText();
          fullIntent.value = text;
        } else if (intent.action === 'WRITE') {
          await navigator.clipboard.writeText(intent.value);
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
