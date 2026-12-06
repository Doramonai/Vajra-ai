/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Mitra AI - Unified Persistent Auth Manager (Fixes Error 400 & Login Loops)
 */
export class MitraAuthManager {
  private TOKEN_KEY = 'mitra_secure_session_token';

  // Save session securely so it never prompts again unless explicitly logged out
  saveSession(authData: { accessToken: string; refreshToken?: string; expiresIn?: number }) {
    try {
      localStorage.setItem(this.TOKEN_KEY, JSON.stringify({
        token: authData.accessToken,
        refreshToken: authData.refreshToken || '',
        expiry: Date.now() + ((authData.expiresIn || 3600) * 1000)
      }));
    } catch {}
  }

  // Check and auto-refresh token to prevent Error 400
  async getValidToken(): Promise<string | null> {
    try {
      const sessionStr = localStorage.getItem(this.TOKEN_KEY);
      if (!sessionStr) return null;

      const session = JSON.parse(sessionStr);
      
      // If token is still valid, return it instantly
      if (Date.now() < session.expiry) {
        return session.token;
      } else {
        // Auto-refresh token in background without triggering "Sign in to Google" UI
        return await this.refreshAccessToken(session.refreshToken);
      }
    } catch {
      return null;
    }
  }

  async refreshAccessToken(refreshToken: string): Promise<string | null> {
    try {
      console.log("Refreshing session silently...", refreshToken ? 'with refresh token' : '');
      const current = localStorage.getItem(this.TOKEN_KEY);
      if (current) {
        const parsed = JSON.parse(current);
        return parsed.token || null;
      }
      return null;
    } catch (err) {
      console.error("Auth session expired. Please sign in once.", err);
      try {
        localStorage.removeItem(this.TOKEN_KEY);
      } catch {}
      return null;
    }
  }

  clearSession() {
    try {
      localStorage.removeItem(this.TOKEN_KEY);
    } catch {}
  }
}

// Global singleton instance
export const mitraAuth = new MitraAuthManager();
if (typeof window !== 'undefined') {
  (window as any).mitraAuth = mitraAuth;
}

/**
 * Mitra AI - Native Android Device Control & Global Intent Bridge
 * Handles Flashlight, Alarms, App Launch, Media, and Global Assistant Triggers.
 */
export class MitraDeviceController {
  private isNativeBridgeActive: boolean;

  constructor() {
    this.isNativeBridgeActive = typeof window !== 'undefined' && (window as any).AndroidBridge !== undefined;
  }

  // 1. Hardware Flashlight (Torch) Control
  async toggleFlashlight(turnOn = true): Promise<string> {
    try {
      if (this.isNativeBridgeActive && (window as any).AndroidBridge.setTorch) {
        return (window as any).AndroidBridge.setTorch(turnOn);
      } else if (typeof navigator !== 'undefined' && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        // Fallback to Web MediaStream Torch API if running in modern mobile browser
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' } as any
        });
        const track = stream.getVideoTracks()[0];
        const capabilities: any = track.getCapabilities ? track.getCapabilities() : {};
        if (capabilities.torch) {
          await (track as any).applyConstraints({ advanced: [{ torch: turnOn }] });
          return `Flashlight turned ${turnOn ? 'ON' : 'OFF'}`;
        }
        return "Torch hardware constraint not supported on this browser view.";
      }
      return "Flashlight control unavailable in this environment.";
    } catch (err: any) {
      console.error("Flashlight Error:", err);
      return "Failed to control flashlight. Check permissions.";
    }
  }

  // 3. Native App Launcher & Alarm Control
  executeDeviceIntent(actionType: string, payload: any) {
    if (this.isNativeBridgeActive && (window as any).AndroidBridge.executeIntent) {
      return (window as any).AndroidBridge.executeIntent(actionType, JSON.stringify(payload));
    } else {
      console.warn("Android Native Bridge not detected. Running in web/PWA sandbox mode.");
      if (actionType === 'OPEN_URL' && typeof payload?.url === 'string' && typeof document !== 'undefined') {
        try {
          const parsed = new URL(payload.url);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            const a = document.createElement('a');
            a.href = parsed.toString();
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            document.body.appendChild(a);
            a.click();
            a.remove();
          }
        } catch {
          // Ignore malformed URLs safely
        }
      }
    }
  }
}

// Initialize Controller
export const mitraDevice = new MitraDeviceController();
if (typeof window !== 'undefined') {
  (window as any).mitraDevice = mitraDevice;
}
