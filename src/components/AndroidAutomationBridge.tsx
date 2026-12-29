/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { AndroidIntent, AndroidIntentType, getBridgeIcon, BatteryState, getDeviceBatteryStatus } from '../lib/androidBridge';
import { 
  CheckCircle2, 
  XCircle, 
  RotateCw, 
  ShieldCheck, 
  Smartphone, 
  Bell, 
  ChevronRight,
  Activity,
  Cpu,
  Battery,
  BatteryCharging,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { ThemeAccent } from '../types';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { useI18n } from '../i18n';

export const BatteryStatusWidget: React.FC<{
  themeAccent?: ThemeAccent;
  onQueryIntent?: () => void;
  onOpenControls?: () => void;
}> = ({
  themeAccent = 'cyan',
  onQueryIntent,
  onOpenControls,
}) => {
  const { t } = useI18n();
  const [batteryState, setBatteryState] = useState<BatteryState>({
    level: 85,
    charging: true,
    supported: false,
    isLowBattery: false,
  });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [powerSaverMode, setPowerSaverMode] = useState<boolean>(false);

  const fetchBattery = async () => {
    setIsRefreshing(true);
    const batt = await getDeviceBatteryStatus();
    setBatteryState(batt);
    setIsRefreshing(false);
  };

  useEffect(() => {
    fetchBattery();
    const storedHw = localStorage.getItem('tatva_device_hardware_state');
    if (storedHw) {
      try {
        setPowerSaverMode(Boolean(JSON.parse(storedHw).powerSaverMode));
      } catch {}
    }

    if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
      const nav = navigator as Navigator & {
        getBattery?: () => Promise<{
          level: number;
          charging: boolean;
          chargingTime?: number;
          dischargingTime?: number;
          addEventListener: (event: string, listener: () => void) => void;
        }>;
      };
      nav.getBattery?.().then((battery) => {
        const updateAll = () => {
          const lvl = Math.round(battery.level * 100);
          setBatteryState({
            level: lvl,
            charging: Boolean(battery.charging),
            chargingTime: battery.chargingTime,
            dischargingTime: battery.dischargingTime,
            supported: true,
            isLowBattery: lvl <= 15,
          });
        };
        updateAll();
        battery.addEventListener('levelchange', updateAll);
        battery.addEventListener('chargingchange', updateAll);
      }).catch(() => {});
    }
  }, []);

  const handleTogglePowerSaver = () => {
    const nextVal = !powerSaverMode;
    setPowerSaverMode(nextVal);
    try {
      const raw = localStorage.getItem('tatva_device_hardware_state');
      const hw = raw ? JSON.parse(raw) : {};
      hw.powerSaverMode = nextVal;
      localStorage.setItem('tatva_device_hardware_state', JSON.stringify(hw));
    } catch {}
    if (onQueryIntent) onQueryIntent();
  };

  const getLevelColor = (level: number) => {
    if (level <= 15) return 'bg-rose-500 text-rose-400 border-rose-500/40';
    if (level <= 50) return 'bg-amber-500 text-amber-400 border-amber-500/40';
    return 'bg-emerald-500 text-emerald-400 border-emerald-500/40';
  };

  return (
    <div className="p-3.5 rounded-2xl bg-[#090b10] border border-[#232635] shadow-lg relative overflow-hidden space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-xl bg-emerald-950/80 border border-emerald-500/40 text-emerald-400">
            {batteryState.charging ? (
              <BatteryCharging className="w-4 h-4 text-emerald-400 animate-pulse" />
            ) : (
              <Battery className="w-4 h-4 text-slate-300" />
            )}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-white uppercase tracking-wider">Device Battery Widget</span>
              <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-emerald-950 text-emerald-300 border border-emerald-500/30">
                Battery Status API
              </span>
            </div>
            <p className="text-[10px] text-slate-400">
              {batteryState.charging ? t('androidBridge.charging') : t('androidBridge.discharging')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              fetchBattery();
              if (onQueryIntent) onQueryIntent();
            }}
            disabled={isRefreshing}
            className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white transition-colors cursor-pointer active:scale-95"
            title={t('androidBridge.refresh')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-emerald-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Battery Percentage Bar */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs font-mono font-bold">
          <span className="text-slate-300 flex items-center gap-1">
            <span>{t('androidBridge.batteryLevel')}</span>
            <span className="text-white text-sm">{batteryState.level}%</span>
          </span>
          <span className={`text-[10px] uppercase font-semibold ${batteryState.charging ? 'text-emerald-400' : batteryState.level <= 15 ? 'text-rose-400 font-bold' : 'text-amber-400'}`}>
            {batteryState.charging ? '⚡ Charging' : batteryState.level <= 15 ? '⚠️ Battery Low (<15%)' : '🔋 On Battery'}
          </span>
        </div>

        <div className="w-full h-3.5 rounded-full bg-slate-900 border border-slate-800 overflow-hidden p-0.5 relative">
          <div
            className={`h-full rounded-full transition-all duration-500 ${getLevelColor(batteryState.level).split(' ')[0]} ${batteryState.charging ? 'animate-pulse' : ''}`}
            style={{ width: `${Math.min(100, Math.max(5, batteryState.level))}%` }}
          />
        </div>
      </div>

      {/* Low Battery Power Saver Mode Toggle */}
      <div className="p-2.5 rounded-xl bg-[#0e111a] border border-slate-800 flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <div className={`p-1.5 rounded-lg ${powerSaverMode ? 'bg-emerald-950 text-emerald-400' : 'bg-slate-900 text-slate-400'}`}>
            <Zap className={`w-3.5 h-3.5 ${powerSaverMode ? 'animate-pulse' : ''}`} />
          </div>
          <div>
            <div className="font-bold text-white text-[11px]">Low Battery Power Saver Mode</div>
            <div className="text-[10px] text-slate-400">{t('androidBridge.lowBatteryAutoListener')}</div>
          </div>
        </div>

        <button
          onClick={handleTogglePowerSaver}
          className={`px-3 py-1 rounded-xl text-[10px] font-bold transition-all cursor-pointer ${
            powerSaverMode
              ? 'bg-emerald-500 text-slate-950 font-black shadow-md shadow-emerald-500/20'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
        >
          {powerSaverMode ? 'SAVER ON' : 'SAVER OFF'}
        </button>
      </div>

      {onOpenControls && (
        <button
          onClick={onOpenControls}
          className="w-full py-2 px-3 rounded-xl bg-indigo-950/70 hover:bg-indigo-900/80 border border-indigo-500/40 text-indigo-300 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>{t('androidBridge.openDeviceController')}</span>
        </button>
      )}

      <div className="pt-1 border-t border-slate-800/80 flex items-center justify-between text-[10px] font-mono text-slate-500">
        <span>Sensor: {batteryState.supported ? 'Web Battery API Active' : 'Native Telemetry'}</span>
        <span className={batteryState.level <= 15 ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
          {batteryState.level <= 15 ? 'Critical (<15%)' : 'Optimal Health'}
        </span>
      </div>
    </div>
  );
};

interface AndroidAutomationBridgeProps {
  themeAccent: ThemeAccent;
  appName?: string;
  activeIntents: AndroidIntent[];
  onOpenPhoneControls?: () => void;
}

export const AndroidAutomationBridge: React.FC<AndroidAutomationBridgeProps> = ({
  themeAccent,
  appName,
  activeIntents,
  onOpenPhoneControls,
}) => {
  const brand = resolveActiveBrandIdentity(appName);
  const accentStyles = {
    violet: 'border-violet-500/30 bg-violet-950/20 text-violet-300',
    amber: 'border-orange-500/30 bg-orange-950/20 text-orange-300',
    cyan: 'border-cyan-500/30 bg-cyan-950/20 text-cyan-300',
    emerald: 'border-emerald-500/30 bg-emerald-950/20 text-emerald-300',
  }[themeAccent];

  return (
    <div className="w-full space-y-3 animate-fadeIn">
      {/* Bridge Header */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-indigo-950/80 border border-indigo-500/40 text-indigo-400">
            <Smartphone className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-white uppercase tracking-tight">Android Native Bridge</h4>
            <div className="flex items-center gap-1.5">
               <span className="flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
               <span className="text-[9px] font-mono text-slate-500 uppercase">OS Automation Connected</span>
            </div>
          </div>
        </div>
        
        <div className="flex items-center gap-2 px-2 py-1 rounded-lg bg-slate-900 border border-slate-800">
           <ShieldCheck className="w-3 h-3 text-orange-400" />
           <span className="text-[9px] font-bold text-slate-400 uppercase">Prompt Guard Protected</span>
        </div>
      </div>

      {/* Dynamic Device Battery Status Widget */}
      <BatteryStatusWidget themeAccent={themeAccent} onOpenControls={onOpenPhoneControls} />


      {/* Intent Activity List */}
      <div className="space-y-2 max-h-60 overflow-y-auto custom-scrollbar pr-1">
        {activeIntents.length === 0 ? (
          <div className="p-6 text-center rounded-2xl bg-slate-950/40 border border-slate-900 border-dashed">
             <Activity className="w-8 h-8 text-slate-800 mx-auto mb-2 opacity-50" />
             <p className="text-[10px] text-slate-600 font-medium italic">No system automation intents active.</p>
          </div>
        ) : (
          activeIntents.map((intent) => {
            const Icon = getBridgeIcon(intent.type);
            return (
              <div 
                key={intent.id}
                className="p-3 rounded-2xl bg-[#0d0f14] border border-[#262935] flex items-center justify-between gap-3 shadow-lg"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`p-2 rounded-xl border ${accentStyles}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold text-slate-200 truncate uppercase">{intent.action.replace(/_/g, ' ')}</span>
                      {intent.target && (
                        <>
                          <ChevronRight className="w-3 h-3 text-slate-600" />
                          <span className="text-[10px] font-mono text-cyan-400 truncate">{intent.target}</span>
                        </>
                      )}
                    </div>
                    <p className="text-[9px] text-slate-500 font-mono mt-0.5">{new Date(intent.timestamp).toLocaleTimeString()}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {intent.status === 'executing' && (
                    <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-indigo-950/40 border border-indigo-500/30 text-indigo-300">
                      <RotateCw className="w-3 h-3 animate-spin" />
                      <span className="text-[9px] font-bold uppercase">Executing</span>
                    </div>
                  )}
                  {intent.status === 'completed' && (
                    <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-emerald-950/40 border border-emerald-500/30 text-emerald-300">
                      <CheckCircle2 className="w-3 h-3" />
                      <span className="text-[9px] font-bold uppercase">Success</span>
                    </div>
                  )}
                  {intent.status === 'failed' && (
                    <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-rose-950/40 border border-rose-500/30 text-rose-300">
                      <XCircle className="w-3 h-3" />
                      <span className="text-[9px] font-bold uppercase">Failed</span>
                    </div>
                  )}
                  {intent.status === 'denied' && (
                    <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-orange-950/40 border border-orange-500/30 text-orange-300">
                      <ShieldCheck className="w-3 h-3" />
                      <span className="text-[9px] font-bold uppercase">Unauthorized</span>
                    </div>
                  )}
                </div>

                {/* Sub-Payload Details (e.g. Notifications) */}
                {intent.type === 'SYSTEM_NOTIFICATION' && intent.status === 'completed' && Array.isArray(intent.value) && (
                  <div className="w-full mt-3 pt-3 border-t border-slate-800 space-y-1.5">
                    <div className="text-[9px] font-bold text-slate-500 uppercase px-1">Retrieved Notifications:</div>
                    {(intent.value as Array<{ id?: string; app?: string; time?: string; text?: string }>).map((notif, nIdx) => (
                      <div key={notif.id || nIdx} className="p-2 rounded-xl bg-black/40 border border-slate-800/60 flex items-start gap-2">
                        <div className="w-7 h-7 rounded-lg bg-indigo-500/10 flex items-center justify-center flex-shrink-0">
                           <Bell className="w-3.5 h-3.5 text-indigo-400" />
                        </div>
                        <div className="min-w-0">
                           <div className="flex items-center gap-2">
                              <span className="text-[10px] font-bold text-slate-300">{notif.app}</span>
                              <span className="text-[9px] text-slate-600 font-mono">{notif.time}</span>
                           </div>
                           <p className="text-[10px] text-slate-400 line-clamp-1">{notif.text}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Sub-Payload Details for Battery Status */}
                {intent.type === 'GET_BATTERY_STATUS' && intent.status === 'completed' && Boolean(intent.value) && typeof intent.value === 'object' && (() => {
                  const batt = intent.value as { level?: number; charging?: boolean };
                  return (
                  <div className="w-full mt-3 pt-3 border-t border-slate-800 space-y-1.5">
                    <div className="text-[9px] font-bold text-slate-500 uppercase px-1">Battery Telemetry Report:</div>
                    <div className="p-2.5 rounded-xl bg-black/40 border border-slate-800/60 flex items-center justify-between text-xs font-mono">
                      <div className="flex items-center gap-2">
                        <BatteryCharging className="w-4 h-4 text-emerald-400 animate-pulse" />
                        <span className="text-slate-200 font-bold">Battery Level: {batt.level}%</span>
                      </div>
                      <span className={`text-[10px] font-bold ${batt.charging ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {batt.charging ? '⚡ CHARGING' : '🔋 DISCHARGING'}
                      </span>
                    </div>
                  </div>
                  );
                })()}
              </div>

            );
          })
        )}
      </div>

      {/* OS Simulation Overlay Logic Hook (Passive) */}
      <div className="p-3 rounded-2xl bg-gradient-to-br from-indigo-950/40 to-slate-950 border border-indigo-500/30 flex items-center justify-between">
         <div className="flex items-center gap-2">
            <Cpu className="w-3.5 h-3.5 text-indigo-400" />
            <span className="text-[10px] font-bold text-indigo-200">{brand.englishShortName} OS Automation Pipeline</span>
         </div>
         <div className="text-[9px] font-mono text-slate-500">v1.2.4-bridge-active</div>
      </div>
    </div>
  );
};
