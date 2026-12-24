/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getDeviceBatteryStatus } from '../lib/androidBridge';
import { getFirebaseAuthHeaders } from '../lib/firebase';
import type { SelfHealingOutcome } from '../lib/selfHealingLoop';

import { apiUrl } from '../lib/apiBase';

export interface AppHealingResult {
  timestamp: string;
  success: boolean;
  overallOutcome: SelfHealingOutcome;
  measuredRecoveryTimeMs: number | null;
  healedComponents: Array<{
    name: string;
    actionTaken: string;
    status: SelfHealingOutcome;
    rolledBack?: boolean;
    recoveryTimeMs?: number;
  }>;
  overallHealthScore: number;
  message: string;
}

/**
 * Universal Self-Healing Engine for Full App Bug Operations
 * Computes real outcomes (acted / no_effect / escalated) across client and server subsystems.
 */
export async function executeFullAppHealing(): Promise<AppHealingResult> {
  const healedComponents: AppHealingResult['healedComponents'] = [];
  const t0 = Date.now();

  // 1. Audio Pipeline Recovery (only act if speech synthesis was actively stuck/speaking/paused)
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const synth = window.speechSynthesis;
      const wasActiveOrPaused = Boolean(synth.speaking || synth.pending || synth.paused);
      if (wasActiveOrPaused) {
        synth.cancel();
        healedComponents.push({
          name: 'Web Speech Synthesis Engine',
          actionTaken: 'Cancelled active/paused TTS audio queue and verified synthesis idle state',
          status: synth.speaking || synth.pending ? 'escalated' : 'acted',
        });
      } else {
        healedComponents.push({
          name: 'Web Speech Synthesis Engine',
          actionTaken: 'Speech queue already idle — no intervention required',
          status: 'no_effect',
        });
      }
    }
  } catch (err: unknown) {
    healedComponents.push({
      name: 'Web Speech Engine',
      actionTaken: `Voice recovery probe error: ${err instanceof Error ? err.message : String(err)}`,
      status: 'escalated',
    });
  }

  // 2. Storage & State Integrity Recovery
  try {
    if (typeof localStorage !== 'undefined') {
      const hwRaw = localStorage.getItem('tatva_device_hardware_state');
      if (hwRaw) {
        try {
          JSON.parse(hwRaw);
          healedComponents.push({
            name: 'Device Hardware State Store',
            actionTaken: 'Verified hardware state JSON integrity — no purge needed',
            status: 'no_effect',
          });
        } catch {
          localStorage.removeItem('tatva_device_hardware_state');
          healedComponents.push({
            name: 'Device Hardware State Store',
            actionTaken: 'Purged corrupted JSON hardware state cache and re-verified removal',
            status: localStorage.getItem('tatva_device_hardware_state') === null ? 'acted' : 'escalated',
          });
        }
      }
    }
  } catch (err: unknown) {
    console.warn('[Healing] Storage validation notice:', err);
  }

  // 3. Android Automation Bridge & Battery Status Probe
  try {
    await getDeviceBatteryStatus();
    healedComponents.push({
      name: 'Device Automation Battery Sensor',
      actionTaken: 'Probed native Battery telemetry; sensor responsive without intervention',
      status: 'no_effect',
    });
  } catch {
    healedComponents.push({
      name: 'Device Automation Sensor',
      actionTaken: 'Battery telemetry probe failed — escalated for manual hardware check',
      status: 'escalated',
    });
  }

  // 4. Server-Side Closed-Loop Self-Healing Execution & Real Diagnostics Verification
  let serverOk = false;
  let realHealthScore = 100;
  let realIssuesCount = 0;
  let serverMeasuredRecoveryMs: number | null = null;
  let serverOutcome: SelfHealingOutcome | null = null;

  try {
    const authHeaders = await getFirebaseAuthHeaders();
    const res = await fetch(apiUrl('/api/self-healing/execute-app-heal'), {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trigger: 'real_diagnostics_recovery', timestamp: Date.now() }),
    });

    if (res.ok) {
      serverOk = true;
      const serverReport = (await res.json()) as {
        overallOutcome?: SelfHealingOutcome;
        measuredRecoveryTimeMs?: number | null;
        serverActions?: Array<{
          name?: string;
          action?: string;
          status?: SelfHealingOutcome;
          rolledBack?: boolean;
          recoveryTimeMs?: number;
        }>;
      };
      if (
        serverReport.overallOutcome === 'acted' ||
        serverReport.overallOutcome === 'no_effect' ||
        serverReport.overallOutcome === 'escalated'
      ) {
        serverOutcome = serverReport.overallOutcome;
      }
      if (typeof serverReport.measuredRecoveryTimeMs === 'number') {
        serverMeasuredRecoveryMs = serverReport.measuredRecoveryTimeMs;
      }
      if (serverReport.serverActions && Array.isArray(serverReport.serverActions)) {
        serverReport.serverActions.forEach((item) => {
          const itemStatus: SelfHealingOutcome =
            item.status === 'acted' || item.status === 'no_effect' || item.status === 'escalated'
              ? item.status
              : 'no_effect';
          healedComponents.push({
            name: item.name || 'Backend Core',
            actionTaken: item.action || 'Diagnostics verified',
            status: itemStatus,
            rolledBack: item.rolledBack,
            recoveryTimeMs: item.recoveryTimeMs,
          });
        });
      }
    } else {
      healedComponents.push({
        name: 'Backend API Gateway Probe',
        actionTaken: `Server closed-loop recovery returned HTTP ${res.status}`,
        status: 'escalated',
      });
    }

    const scanRes = await fetch(apiUrl('/api/diagnostics/scan'), {
      headers: authHeaders,
    });
    if (scanRes.ok) {
      const scanData = (await scanRes.json()) as { healthScore?: number; issues?: unknown[] };
      if (typeof scanData.healthScore === 'number') {
        realHealthScore = scanData.healthScore;
      }
      realIssuesCount = Array.isArray(scanData.issues) ? scanData.issues.length : 0;
    }
  } catch (err: unknown) {
    healedComponents.push({
      name: 'Backend Gateway Connectivity',
      actionTaken: `Server unreachable: ${err instanceof Error ? err.message : 'network error'}`,
      status: 'escalated',
    });
    realHealthScore = 40;
  }

  const duration = Date.now() - t0;
  const anyEscalated = healedComponents.some((c) => c.status === 'escalated') || serverOutcome === 'escalated';
  const anyActed = healedComponents.some((c) => c.status === 'acted') || serverOutcome === 'acted';
  const overallOutcome: SelfHealingOutcome = anyEscalated ? 'escalated' : anyActed ? 'acted' : 'no_effect';

  return {
    timestamp: new Date().toLocaleTimeString(),
    success: serverOk && !anyEscalated,
    overallOutcome,
    measuredRecoveryTimeMs: serverMeasuredRecoveryMs,
    healedComponents,
    overallHealthScore: realHealthScore,
    message: anyEscalated
      ? `रिकवरी जांच पूर्ण (${duration}ms) [escalated] — कुछ समस्याएं स्वचालित सुधार के बाद भी शेष हैं या रोलबैक हुई हैं।`
      : anyActed
      ? `बंद-लूप रिकवरी पूर्ण (${duration}ms) [acted] — सक्रिय फ़ॉल्ट सुधारे गए व री-प्रोब द्वारा सत्यापित किए गए।`
      : realIssuesCount > 0
      ? `जांच पूर्ण (${duration}ms) [no_effect] — ${realIssuesCount} डायग्नोस्टिक चेतावनी लॉग है।`
      : `बंद-लूप जांच पूर्ण (${duration}ms) [no_effect] — कोई सक्रिय दोष नहीं मिला, कोई हस्तक्षेप आवश्यक नहीं।`,
  };
}
