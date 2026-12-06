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
  payload?: any;
}

export interface AndroidBridgeResponse {
  success: boolean;
  message: string;
  data?: any;
}

class AndroidBridgeManager {
  private state: AndroidDeviceState = {
    connected: true,
    model: 'Android Virtual Bridge Device (Pixel / Galaxy)',
    osVersion: 'Android 15.0 (API 35)',
    batteryLevel: 88,
    isCharging: true,
    flashlightOn: false,
    brightness: 80,
    volume: 75,
    wifiEnabled: true,
    bluetoothEnabled: true,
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
      (navigator as any)
        .getBattery()
        .then((battery: any) => {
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
    console.info('[AndroidBridge] Executing low-level command:', cmd);
    switch (cmd.action) {
      case 'GET_DEVICE_STATE':
        return { success: true, message: 'Device state retrieved', data: this.getState() };

      case 'GET_BATTERY':
        return {
          success: true,
          message: 'Battery status fetched',
          data: { level: this.state.batteryLevel, charging: this.state.isCharging },
        };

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
        this.state.flashlightOn = target;

        const stopTorchStream = async () => {
          if (!this.activeTorchStream) return;
          try {
            const tr = this.activeTorchStream.getVideoTracks()[0];
            const caps = (tr as any)?.getCapabilities?.();
            if (tr && caps && caps.torch) {
              await (tr as any).applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
            }
            this.activeTorchStream.getTracks().forEach((t) => t.stop());
          } catch {}
          this.activeTorchStream = null;
        };

        // Apply torch directly to active camera stream if present
        if (this.activeCameraStream) {
          const track = this.activeCameraStream.getVideoTracks()[0];
          if (track) {
            try {
              const caps = (track as any).getCapabilities?.();
              if (caps && caps.torch) {
                await (track as any).applyConstraints({ advanced: [{ torch: target }] });
              }
            } catch (e) {
              console.warn('[AndroidBridge] Active stream torch apply note:', e);
            }
          }
        } else if (!target) {
          await stopTorchStream();
        } else if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
          try {
            if (!this.activeTorchStream || this.activeTorchStream.getVideoTracks().every((t) => t.readyState !== 'live')) {
              this.activeTorchStream = await navigator.mediaDevices
                .getUserMedia({ video: { facingMode: 'environment' } })
                .catch(() => null);
            }
            if (this.activeTorchStream) {
              const track = this.activeTorchStream.getVideoTracks()[0];
              const caps = (track as any)?.getCapabilities?.();
              if (track && caps && caps.torch) {
                await (track as any).applyConstraints({ advanced: [{ torch: true }] });
              } else {
                await stopTorchStream();
              }
            }
          } catch (e) {
            console.warn('[AndroidBridge] Flashlight hardware constraint note:', e);
            await stopTorchStream();
          }
        }

        // Sync with persistent hardware store for UI widgets
        try {
          if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem('tatva_device_hardware_state');
            const parsed = raw ? JSON.parse(raw) : {};
            localStorage.setItem('tatva_device_hardware_state', JSON.stringify({ ...parsed, flashlight: target }));
          }
        } catch {}

        this.notifyListeners();
        return { success: true, message: `Flashlight set to ${target ? 'ON' : 'OFF'}`, data: target };
      }

      case 'SET_BRIGHTNESS': {
        const level = Math.max(0, Math.min(100, Number(cmd.payload?.level ?? 80)));
        this.state.brightness = level;
        try {
          if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem('tatva_device_hardware_state');
            const parsed = raw ? JSON.parse(raw) : {};
            localStorage.setItem('tatva_device_hardware_state', JSON.stringify({ ...parsed, brightness: level }));
          }
        } catch {}
        this.notifyListeners();
        return { success: true, message: `Screen brightness set to ${level}%`, data: level };
      }

      case 'SET_VOLUME': {
        const vol = Math.max(0, Math.min(100, Number(cmd.payload?.volume ?? 75)));
        this.state.volume = vol;
        try {
          if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem('tatva_device_hardware_state');
            const parsed = raw ? JSON.parse(raw) : {};
            localStorage.setItem('tatva_device_hardware_state', JSON.stringify({ ...parsed, volume: vol }));
          }
        } catch {}
        this.notifyListeners();
        return { success: true, message: `Device volume set to ${vol}%`, data: vol };
      }

      case 'OPEN_CAMERA': {
        if (!navigator.mediaDevices?.getUserMedia) {
          return { success: false, message: 'Camera media devices not supported' };
        }
        try {
          const facing: 'user' | 'environment' = cmd.payload?.facingMode === 'user' ? 'user' : 'environment';
          // Stop any existing stream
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

          return { success: true, message: 'Camera stream opened successfully', data: stream };
        } catch (err: any) {
          return { success: false, message: err?.message || 'Camera permission denied or unavailable' };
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
        return { success: true, message: 'Camera stream closed' };
      }

      case 'SWITCH_CAMERA': {
        const nextFacing: 'user' | 'environment' = this.state.cameraFacing === 'user' ? 'environment' : 'user';
        return await this.executeCommand({ action: 'OPEN_CAMERA', payload: { facingMode: nextFacing } });
      }

      case 'SET_STREAM_TYPE': {
        const nextType = cmd.payload?.streamType || 'none';
        this.state.streamType = nextType;
        this.notifyListeners();
        return { success: true, message: `Stream type set to ${nextType}` };
      }

      case 'CAPTURE_FRAME': {
        // Capture frame from active video element or active stream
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
          return { success: true, message: 'Frame captured successfully', data: { dataUrl, width: targetW, height: targetH } };
        } catch (captureErr: any) {
          return { success: false, message: captureErr?.message || 'Frame capture failed' };
        }
      }

      case 'SET_ALARM': {
        const { upsertDeviceAlarm } = await import('../lib/androidBridge.ts');
        const { alarm } = upsertDeviceAlarm({
          time: cmd.payload?.time || '07:00',
          label: cmd.payload?.label || 'Tattva AI Alarm',
          enabled: true,
        });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('tattva:open_phone_controls'));
        }
        return { success: true, message: `अलार्म ${alarm.time} (${alarm.label}) पर सफलतापूर्वक सेट कर दिया गया है।`, data: alarm };
      }

      case 'GET_ALARMS': {
        let alarms = [];
        try {
          const raw = localStorage.getItem('tattva_device_alarms');
          alarms = raw ? JSON.parse(raw) : [];
        } catch {}
        return { success: true, message: 'Alarms retrieved', data: alarms };
      }

      case 'DELETE_ALARM': {
        const id = cmd.payload?.id;
        try {
          const raw = localStorage.getItem('tattva_device_alarms');
          let list = raw ? JSON.parse(raw) : [];
          list = list.filter((a: any) => a.id !== id);
          localStorage.setItem('tattva_device_alarms', JSON.stringify(list));
          window.dispatchEvent(new CustomEvent('tattva:update_alarms', { detail: list }));
        } catch {}
        return { success: true, message: 'Alarm deleted' };
      }

      case 'BROWSE_FILES': {
        const mockFiles = [
          { name: 'DCIM/Camera/IMG_20261125_0751.jpg', size: '3.4 MB', type: 'image', date: 'Today' },
          { name: 'DCIM/Camera/VID_20261125_0740.mp4', size: '24.8 MB', type: 'video', date: 'Today' },
          { name: 'Download/Tattva_Report.pdf', size: '1.2 MB', type: 'document', date: 'Yesterday' },
          { name: 'Music/VoiceNote_Meeting.m4a', size: '4.1 MB', type: 'audio', date: '2 days ago' },
          { name: 'Documents/Project_Backup.zip', size: '14.6 MB', type: 'archive', date: '3 days ago' },
        ];
        return { success: true, message: 'Device storage files retrieved', data: mockFiles };
      }

      case 'TOGGLE_WIFI': {
        this.state.wifiEnabled = cmd.payload?.state !== undefined ? Boolean(cmd.payload.state) : !this.state.wifiEnabled;
        this.notifyListeners();
        return { success: true, message: `WiFi set to ${this.state.wifiEnabled ? 'ON' : 'OFF'}`, data: this.state.wifiEnabled };
      }

      case 'TOGGLE_BLUETOOTH': {
        this.state.bluetoothEnabled = cmd.payload?.state !== undefined ? Boolean(cmd.payload.state) : !this.state.bluetoothEnabled;
        this.notifyListeners();
        return { success: true, message: `Bluetooth set to ${this.state.bluetoothEnabled ? 'ON' : 'OFF'}`, data: this.state.bluetoothEnabled };
      }

      case 'TOGGLE_POWER_SAVER': {
        this.state.powerSaver = cmd.payload?.state !== undefined ? Boolean(cmd.payload.state) : !this.state.powerSaver;
        this.notifyListeners();
        return { success: true, message: `Power Saver set to ${this.state.powerSaver ? 'ON' : 'OFF'}`, data: this.state.powerSaver };
      }

      case 'LOG_AUDIO_TELEMETRY': {
        const { eventType, latencyMs, bufferQueueSize, sampleRate, timestamp } = cmd.payload || {};
        console.info(
          `[AndroidBridge Audio Telemetry] type=${eventType}, latencyMs=${latencyMs}, queueSize=${bufferQueueSize}, sampleRate=${sampleRate}, t=${timestamp}`
        );
        return { success: true, message: 'Audio telemetry logged successfully', data: cmd.payload };
      }

      default:
        return { success: false, message: `Unknown Android bridge action: ${cmd.action}` };
    }
  }
}

export const androidBridge = new AndroidBridgeManager();
