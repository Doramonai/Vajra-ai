/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface AndroidDeviceState {
  connected: boolean;
  model: string;
  osVersion: string;
  batteryLevel: number;
  isCharging: boolean;
  flashlightOn: boolean;
  brightness: number;
  volume: number;
  wifiEnabled: boolean;
  bluetoothEnabled: boolean;
  powerSaver: boolean;
  cameraActive: boolean;
  cameraFacing: 'user' | 'environment';
  cameraResolution: string;
  streamType: 'camera' | 'screen' | 'none';
  fps: number;
}

export interface AndroidBridgeCommandPayload {
  action?: string;
  state?: boolean;
  target?: unknown;
  facingMode?: 'user' | 'environment';
  width?: number;
  height?: number;
  streamType?: AndroidDeviceState['streamType'];
  videoElement?: HTMLVideoElement;
  time?: string;
  label?: string;
  id?: string;
  eventType?: string;
  latencyMs?: number;
  bufferQueueSize?: number;
  sampleRate?: number;
  timestamp?: number;
  level?: number;
  volume?: number;
}

export interface AndroidBridgeCommand {
  action:
    | 'TOGGLE_FLASHLIGHT'
    | 'SET_BRIGHTNESS'
    | 'SET_VOLUME'
    | 'GET_BATTERY'
    | 'OPEN_CAMERA'
    | 'CLOSE_CAMERA'
    | 'SWITCH_CAMERA'
    | 'CAPTURE_FRAME'
    | 'SET_STREAM_TYPE'
    | 'GET_DEVICE_STATE'
    | 'LOG_AUDIO_TELEMETRY'
    | 'SET_ALARM'
    | 'GET_ALARMS'
    | 'DELETE_ALARM'
    | 'BROWSE_FILES'
    | 'TOGGLE_WIFI'
    | 'TOGGLE_BLUETOOTH'
    | 'TOGGLE_POWER_SAVER';
  payload?: AndroidBridgeCommandPayload;
}

export interface AndroidBridgeResponse {
  success: boolean;
  message: string;
  unsupported?: boolean;
  mode?: 'hardware' | 'in_app_only' | 'unsupported';
  data?: unknown;
}

interface BatteryManagerLike {
  level: number;
  charging: boolean;
  addEventListener: (event: 'levelchange' | 'chargingchange', listener: () => void) => void;
}

type NavigatorWithBattery = Navigator & {
  getBattery?: () => Promise<BatteryManagerLike>;
};

interface TorchCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
}

interface TorchCapableTrack {
  getCapabilities?: () => TorchCapabilities;
  applyConstraints: (constraints: MediaTrackConstraints & { advanced?: Array<{ torch?: boolean }> }) => Promise<void>;
}

class AndroidBridgeManager {
  private state: AndroidDeviceState = {
    connected: typeof navigator !== 'undefined',
    model: 'Browser / WebView Runtime',
    osVersion: typeof navigator !== 'undefined' ? navigator.platform || 'Web' : 'Server',
    batteryLevel: 0,
    isCharging: false,
    flashlightOn: false,
    brightness: 0,
    volume: 0,
    wifiEnabled: typeof navigator !== 'undefined' ? navigator.onLine : false,
    bluetoothEnabled: false,
    powerSaver: false,
    cameraActive: false,
    cameraFacing: 'environment',
    cameraResolution: '1280x720',
    streamType: 'none',
    fps: 30,
  };

  private activeCameraStream: MediaStream | null = null;
  private activeTorchStream: MediaStream | null = null;
  private listeners = new Set<(state: AndroidDeviceState) => void>();

  constructor() {
    this.initBatterySync();
  }

  private initBatterySync() {
    if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
      const nav = navigator as NavigatorWithBattery;
      nav
        .getBattery?.()
        .then((battery) => {
          const update = () => {
            this.state.batteryLevel = Math.round(battery.level * 100);
            this.state.isCharging = Boolean(battery.charging);
            this.notifyListeners();
          };
          update();
          battery.addEventListener('levelchange', update);
          battery.addEventListener('chargingchange', update);
        })
        .catch(() => {});
    }
  }

  public subscribe(listener: (state: AndroidDeviceState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners() {
    this.listeners.forEach((fn) => fn(this.state));
  }

  public getState(): AndroidDeviceState {
    return { ...this.state };
  }

  public getActiveStream(): MediaStream | null {
    return this.activeCameraStream;
  }

  public async executeCommand(cmd: AndroidBridgeCommand): Promise<AndroidBridgeResponse> {
    console.info('[AndroidBridge] Executing command:', {
      action: cmd.action,
      hasTarget: Boolean((cmd as { target?: unknown }).target ?? cmd.payload?.target),
    });

    switch (cmd.action) {
      case 'GET_DEVICE_STATE':
        return {
          success: true,
          mode: 'in_app_only',
          message: 'Runtime state retrieved (OS hardware values require a native Android plugin).',
          data: this.getState(),
        };

      case 'GET_BATTERY': {
        if (typeof navigator === 'undefined' || !('getBattery' in navigator)) {
          return {
            success: false,
            unsupported: true,
            mode: 'unsupported',
            message: 'Web Battery API is not supported in this browser/WebView.',
          };
        }
        return {
          success: true,
          mode: 'hardware',
          message: 'Battery status fetched',
          data: { level: this.state.batteryLevel, charging: this.state.isCharging },
        };
      }

      case 'TOGGLE_FLASHLIGHT': {
        const rawAction = String(cmd.payload?.action || '').trim().toLowerCase();
        const target =
          cmd.payload?.state !== undefined
            ? Boolean(cmd.payload.state)
            : rawAction === 'on' || rawAction === 'enable'
            ? true
            : rawAction === 'off' || rawAction === 'disable'
            ? false
            : !this.state.flashlightOn;

        const stopTorchStream = async () => {
          if (!this.activeTorchStream) return;
          try {
            const tr = this.activeTorchStream.getVideoTracks()[0];
            const caps = tr?.getCapabilities?.() as { torch?: boolean } | undefined;
            if (tr && caps?.torch) {
              await tr.applyConstraints({ advanced: [{ torch: false } as MediaTrackConstraintSet] });
            }
          } catch {
            // ignore cleanup errors
          } finally {
            try {
              this.activeTorchStream?.getTracks().forEach((t) => t.stop());
            } catch {
              // ignore
            }
            this.activeTorchStream = null;
          }
        };

        let hardwareApplied = false;

        // 1. Try active camera stream if present
        if (this.activeCameraStream) {
          const track = this.activeCameraStream.getVideoTracks()[0];
          if (track) {
            try {
              const caps = track.getCapabilities?.() as { torch?: boolean } | undefined;
              if (caps?.torch) {
                await track.applyConstraints({ advanced: [{ torch: target } as MediaTrackConstraintSet] });
                hardwareApplied = true;
              }
            } catch {
              hardwareApplied = false;
            }
          }
        } else if (!target) {
          if (this.activeTorchStream) {
            await stopTorchStream();
            hardwareApplied = true;
          }
        } else if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
          try {
            if (
              !this.activeTorchStream ||
              this.activeTorchStream.getVideoTracks().every((t) => t.readyState !== 'live')
            ) {
              this.activeTorchStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'environment' },
              });
            }
            const track = this.activeTorchStream?.getVideoTracks?.()[0];
            const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
            if (track && caps?.torch) {
              await track.applyConstraints({ advanced: [{ torch: true } as MediaTrackConstraintSet] });
              hardwareApplied = true;
            } else {
              await stopTorchStream();
              hardwareApplied = false;
            }
          } catch {
            await stopTorchStream();
            hardwareApplied = false;
          }
        }

        if (!hardwareApplied) {
          return {
            success: false,
            unsupported: true,
            mode: 'unsupported',
            message:
              'Hardware flashlight/torch control is not supported or permission was denied in this browser/WebView.',
          };
        }

        this.state.flashlightOn = target;
        this.notifyListeners();
        return {
          success: true,
          mode: 'hardware',
          message: `Hardware flashlight turned ${target ? 'ON' : 'OFF'}.`,
          data: target,
        };
      }

      case 'SET_BRIGHTNESS':
        return {
          success: false,
          unsupported: true,
          mode: 'unsupported',
          message: 'Not supported in browser/WebView without a native Android plugin.',
        };

      case 'SET_VOLUME':
        return {
          success: false,
          unsupported: true,
          mode: 'unsupported',
          message: 'Not supported in browser/WebView without a native Android plugin.',
        };

      case 'OPEN_CAMERA': {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          return {
            success: false,
            unsupported: true,
            mode: 'unsupported',
            message: 'Camera media devices not supported in this browser/WebView.',
          };
        }
        try {
          const facing: 'user' | 'environment' = cmd.payload?.facingMode === 'user' ? 'user' : 'environment';
          if (this.activeCameraStream) {
            this.activeCameraStream.getTracks().forEach((t) => t.stop());
            this.activeCameraStream = null;
          }

          const stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: facing,
              width: { ideal: cmd.payload?.width || 1280 },
              height: { ideal: cmd.payload?.height || 720 },
            },
            audio: false,
          });

          this.activeCameraStream = stream;
          this.state.cameraActive = true;
          this.state.cameraFacing = facing;
          this.state.streamType = 'camera';
          this.state.cameraResolution = '1280x720';
          this.notifyListeners();

          return { success: true, mode: 'hardware', message: 'Camera stream opened successfully', data: stream };
        } catch (err: unknown) {
          return {
            success: false,
            message: err instanceof Error ? err.message : 'Camera permission denied or unavailable',
          };
        }
      }

      case 'CLOSE_CAMERA': {
        if (this.activeCameraStream) {
          try {
            this.activeCameraStream.getTracks().forEach((t) => t.stop());
          } catch {}
          this.activeCameraStream = null;
        }
        this.state.cameraActive = false;
        if (this.state.streamType === 'camera') {
          this.state.streamType = 'none';
        }
        this.notifyListeners();
        return { success: true, mode: 'hardware', message: 'Camera stream closed' };
      }

      case 'SWITCH_CAMERA': {
        const nextFacing: 'user' | 'environment' = this.state.cameraFacing === 'user' ? 'environment' : 'user';
        return await this.executeCommand({ action: 'OPEN_CAMERA', payload: { facingMode: nextFacing } });
      }

      case 'SET_STREAM_TYPE': {
        const nextType = cmd.payload?.streamType || 'none';
        this.state.streamType = nextType;
        this.notifyListeners();
        return { success: true, mode: 'in_app_only', message: `Stream type set to ${nextType}` };
      }

      case 'CAPTURE_FRAME': {
        try {
          const videoEl = cmd.payload?.videoElement as HTMLVideoElement | undefined;
          if (!videoEl || videoEl.videoWidth === 0) {
            return { success: false, message: 'No active video element with valid frame dimensions' };
          }
          const canvas = document.createElement('canvas');
          const targetW = Math.min(1280, videoEl.videoWidth);
          const targetH = Math.round((videoEl.videoHeight / videoEl.videoWidth) * targetW);
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) return { success: false, message: 'Canvas 2d context unavailable' };
          ctx.drawImage(videoEl, 0, 0, targetW, targetH);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          return {
            success: true,
            mode: 'hardware',
            message: 'Frame captured successfully',
            data: { dataUrl, width: targetW, height: targetH },
          };
        } catch (captureErr: unknown) {
          return {
            success: false,
            message: captureErr instanceof Error ? captureErr.message : 'Frame capture failed',
          };
        }
      }

      case 'SET_ALARM': {
        const { upsertDeviceAlarm } = await import('../lib/androidBridge.ts');
        const { alarm } = upsertDeviceAlarm({
          time: cmd.payload?.time || '07:00',
          label: cmd.payload?.label || 'Tattva AI Reminder',
          enabled: true,
        });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('tattva:open_phone_controls'));
        }
        return {
          success: false,
          unsupported: true,
          mode: 'in_app_only',
          message: `Saved as an in-app reminder only for ${alarm.time} (${alarm.label}) — cannot create a native Android Clock alarm from WebView.`,
          data: { ...alarm, mode: 'in_app_only' },
        };
      }

      case 'GET_ALARMS': {
        let alarms: unknown[] = [];
        try {
          const raw = localStorage.getItem('tattva_device_alarms');
          alarms = raw ? JSON.parse(raw) : [];
        } catch {}
        return { success: true, mode: 'in_app_only', message: 'In-app reminders retrieved', data: alarms };
      }

      case 'DELETE_ALARM': {
        const id = cmd.payload?.id;
        try {
          const raw = localStorage.getItem('tattva_device_alarms');
          const parsed: unknown = raw ? JSON.parse(raw) : [];
          const list = Array.isArray(parsed)
            ? parsed.filter((a) => !a || typeof a !== 'object' || (a as { id?: unknown }).id !== id)
            : [];
          localStorage.setItem('tattva_device_alarms', JSON.stringify(list));
          window.dispatchEvent(new CustomEvent('tattva:update_alarms', { detail: list }));
        } catch {}
        return { success: true, mode: 'in_app_only', message: 'In-app reminder deleted' };
      }

      case 'BROWSE_FILES':
        return {
          success: false,
          unsupported: true,
          mode: 'unsupported',
          message:
            'Direct device storage browsing is not supported in browser/WebView without explicit user file selection or a native Android plugin.',
          data: [],
        };

      case 'TOGGLE_WIFI':
        return {
          success: false,
          unsupported: true,
          mode: 'unsupported',
          message: 'Not supported in browser/WebView without a native Android plugin.',
        };

      case 'TOGGLE_BLUETOOTH':
        return {
          success: false,
          unsupported: true,
          mode: 'unsupported',
          message: 'Not supported in browser/WebView without a native Android plugin.',
        };

      case 'TOGGLE_POWER_SAVER':
        return {
          success: false,
          unsupported: true,
          mode: 'unsupported',
          message: 'Not supported in browser/WebView without a native Android plugin.',
        };

      case 'LOG_AUDIO_TELEMETRY': {
        const { eventType, latencyMs, bufferQueueSize, sampleRate, timestamp } = cmd.payload || {};
        console.info(
          `[AndroidBridge Audio Telemetry] type=${eventType}, latencyMs=${latencyMs}, queueSize=${bufferQueueSize}, sampleRate=${sampleRate}, t=${timestamp}`
        );
        return { success: true, mode: 'in_app_only', message: 'Audio telemetry logged', data: cmd.payload };
      }

      default:
        return {
          success: false,
          unsupported: true,
          mode: 'unsupported',
          message: `Unknown Android bridge action: ${cmd.action}`,
        };
    }
  }
}

export const androidBridge = new AndroidBridgeManager();
