/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Bell,
  Clock,
  AlarmClock,
  Timer as TimerIcon,
  Battery,
  BatteryCharging,
  Zap,
  Wifi,
  Bluetooth,
  Flashlight,
  Volume2,
  Sun,
  Moon,
  X,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Play,
  Pause,
  RotateCcw,
  Sliders,
  ChevronDown,
  Sparkles,
  Smartphone,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import {
  BatteryState,
  DeviceHardwareState,
  DeviceAlarm,
  DeviceTimer,
  DeviceNotification,
  getDeviceBatteryStatus,
  getStoredHardwareState,
  saveHardwareState,
  getStoredAlarms,
  saveAlarms,
  getStoredNotifications,
  saveNotifications,
  subscribeToDeviceBridge,
  startBatteryBackgroundListener,
  simulateBatteryLevel,
  executeAndroidBridgeIntent,
  playGentleAlarmChime,
} from '../lib/androidBridge';
import { ThemeAccent } from '../types';
import { useI18n } from '../i18n';

interface PhoneNotificationDeviceControlProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent?: ThemeAccent;
  variant?: 'drawer' | 'embedded';
}

export const PhoneNotificationDeviceControl: React.FC<PhoneNotificationDeviceControlProps> = ({
  isOpen,
  onClose,
  themeAccent = 'cyan',
  variant = 'drawer',
}) => {
  const { t, uiLanguage } = useI18n();
  const dateLocale = uiLanguage === 'hi-Latn' ? 'en-IN' : uiLanguage || 'en-IN';
  // Clock state
  const [currentTime, setCurrentTime] = useState<Date>(new Date());
  
  // Hardware & Battery states
  const [hardware, setHardware] = useState<DeviceHardwareState>(getStoredHardwareState());
  const [battery, setBattery] = useState<BatteryState>({
    level: 82,
    charging: true,
    supported: false,
    isLowBattery: false,
  });
  
  // Alarms & Timers
  const [alarms, setAlarms] = useState<DeviceAlarm[]>(getStoredAlarms());
  const [newAlarmTime, setNewAlarmTime] = useState('07:30');
  const [newAlarmLabel, setNewAlarmLabel] = useState(() => t('device.defaultAlarmLabel'));
  const [showAddAlarm, setShowAddAlarm] = useState(false);

  // Active Timer
  const [timerSeconds, setTimerSeconds] = useState(300); // 5 mins default
  const [timerRemaining, setTimerRemaining] = useState(300);
  const [isTimerRunning, setIsTimerRunning] = useState(false);

  // Notifications
  const [notifications, setNotifications] = useState<DeviceNotification[]>(getStoredNotifications());
  const [activeTab, setActiveTab] = useState<'all' | 'clock' | 'controls'>('all');

  // Clock Ticker
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Timer Countdown Ticker
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (isTimerRunning && timerRemaining > 0) {
      interval = setInterval(() => {
        setTimerRemaining((prev) => {
          if (prev <= 1) {
            setIsTimerRunning(false);
            // Push timer notification
            const finishedNotif: DeviceNotification = {
              id: `timer-done-${Date.now()}`,
              title: t('device.timerDoneTitle'),
              body: t('device.timerDoneBody'),
              appName: t('device.timerAppName'),
              timestamp: t('device.justNow'),
              type: 'timer',
              priority: 'high',
            };
            const currentNotifs = getStoredNotifications();
            saveNotifications([finishedNotif, ...currentNotifs]);
            playGentleAlarmChime();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isTimerRunning, timerRemaining, t]);

  // Start Battery & Alarm Background Listeners + Subscribe to Bridge updates
  useEffect(() => {
    startBatteryBackgroundListener();

    getDeviceBatteryStatus().then((b) => setBattery(b));

    const unsubscribe = subscribeToDeviceBridge((type, data) => {
      if (type === 'battery') setBattery(data as BatteryState);
      if (type === 'hardware') setHardware(data as DeviceHardwareState);
      if (type === 'alarms' && Array.isArray(data)) setAlarms(data as DeviceAlarm[]);
      if (type === 'notifications' && Array.isArray(data)) setNotifications(data as DeviceNotification[]);
      if (type === 'low_battery_alert' || type === 'alarm_triggered') {
        setNotifications(getStoredNotifications());
      }
    });

    const handleWindowAlarmSync = () => {
      setAlarms(getStoredAlarms());
    };
    window.addEventListener('tattva:update_alarms', handleWindowAlarmSync);

    return () => {
      unsubscribe();
      window.removeEventListener('tattva:update_alarms', handleWindowAlarmSync);
    };
  }, []);

  // Quick Hardware Toggle Handlers
  const handleToggle = (key: keyof DeviceHardwareState) => {
    const nextVal = !hardware[key];
    const updated = saveHardwareState({ [key]: nextVal });
    setHardware(updated);

    // Intent audit logging
    executeAndroidBridgeIntent({
      type: key === 'powerSaverMode' ? 'TOGGLE_POWER_SAVER' : 'TOGGLE_HARDWARE',
      action: nextVal ? 'ENABLE' : 'DISABLE',
      target: key,
      value: nextVal,
    });
  };

  const handleSliderChange = (key: 'brightness' | 'volume', value: number) => {
    const updated = saveHardwareState({ [key]: value });
    setHardware(updated);
  };

  // Alarm Handlers
  const handleToggleAlarm = (id: string) => {
    const updated = alarms.map((a) => (a.id === id ? { ...a, enabled: !a.enabled } : a));
    setAlarms(updated);
    saveAlarms(updated);
  };

  const handleDeleteAlarm = (id: string) => {
    const updated = alarms.filter((a) => a.id !== id);
    setAlarms(updated);
    saveAlarms(updated);
  };

  const handleCreateAlarm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAlarmTime) return;
    const newA: DeviceAlarm = {
      id: `alarm-${Date.now()}`,
      time: newAlarmTime,
      label: newAlarmLabel || t('device.defaultAlarmFallback'),
      enabled: true,
    };
    const updated = [...alarms, newA];
    setAlarms(updated);
    saveAlarms(updated);
    setShowAddAlarm(false);
    setNewAlarmLabel('');

    executeAndroidBridgeIntent({
      type: 'SET_ALARM',
      action: 'CREATE',
      target: 'Mobile Clock',
      value: newA,
    });
  };

  // Notification Actions
  const handleClearAllNotifs = () => {
    saveNotifications([]);
    setNotifications([]);
  };

  const handleDismissNotif = (id: string) => {
    const updated = notifications.filter((n) => n.id !== id);
    saveNotifications(updated);
    setNotifications(updated);
  };

  const handleSimulateLowBattery = () => {
    // Force battery to 12% to demonstrate low-battery notification service
    const simulated = simulateBatteryLevel(12, false);
    setBattery(simulated);
  };

  const handleRestoreBattery = () => {
    const simulated = simulateBatteryLevel(85, true);
    setBattery(simulated);
  };

  const formatTimerDigits = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  if (!isOpen && variant === 'drawer') return null;

  const content = (
    <div className="flex flex-col h-full text-slate-200">
      {/* 1. Mobile Status Bar & Digital Clock Header */}
      <div className="p-4 sm:p-5 border-b border-[#232734] bg-gradient-to-r from-[#0d0f17] via-[#121622] to-[#0d0f17] flex-shrink-0">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-2xl bg-indigo-950/80 border border-indigo-500/40 text-indigo-400">
              <Smartphone className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-white uppercase tracking-wider">
                  {t('device.headerTitle')}
                </span>
                <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-indigo-950 text-indigo-300 border border-indigo-500/30">
                  Android Native Bridge
                </span>
              </div>
              <p className="text-[10px] text-slate-400">
                {t('device.headerSubtitle')}
              </p>
            </div>
          </div>

          {variant === 'drawer' && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('device.closeAriaLabel')}
              className="p-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
              title={t('common.close')}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Real-time Digital Clock & Battery Status Ribbon */}
        <div className="p-3.5 rounded-2xl bg-[#08090E] border border-slate-800/80 flex items-center justify-between shadow-inner flex-wrap gap-3">
          {/* Live Mobile Clock */}
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-cyan-950/60 border border-cyan-500/30 text-cyan-400">
              <Clock className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <div className="text-xl sm:text-2xl font-black font-mono tracking-tight text-white flex items-baseline gap-1.5">
                <span>
                  {currentTime.toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              </div>
              <div className="text-[10px] text-slate-400 font-medium">
                {currentTime.toLocaleDateString(dateLocale, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}
              </div>
            </div>
          </div>

          {/* Battery Status Pill */}
          <div className="flex items-center gap-2 bg-[#10131c] px-3 py-1.5 rounded-xl border border-slate-800">
            <div className={`p-1.5 rounded-lg ${battery.level <= 15 ? 'bg-rose-950 text-rose-400 animate-pulse' : 'bg-emerald-950 text-emerald-400'}`}>
              {battery.charging ? (
                <BatteryCharging className="w-4 h-4 text-emerald-400 animate-pulse" />
              ) : (
                <Battery className={`w-4 h-4 ${battery.level <= 15 ? 'text-rose-400' : 'text-emerald-400'}`} />
              )}
            </div>
            <div className="text-right">
              <div className="flex items-center gap-1 font-mono font-bold text-xs text-white">
                <span>{battery.level}%</span>
                {battery.charging && <span className="text-[10px] text-emerald-400">⚡</span>}
              </div>
              <div className={`text-[9px] font-semibold ${battery.level <= 15 ? 'text-rose-400 font-bold' : 'text-slate-400'}`}>
                {battery.isLowBattery ? t('device.lowBatteryBadge') : battery.charging ? t('device.chargingBadge') : t('device.normalBadge')}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Chips */}
      <div className="flex items-center gap-1.5 px-4 py-2 border-b border-[#232734] bg-[#0c0e16] text-xs">
        <button
          onClick={() => setActiveTab('all')}
          className={`px-3 py-1 rounded-xl font-bold transition-all ${
            activeTab === 'all'
              ? 'bg-cyan-950 border border-cyan-500/40 text-cyan-300'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          {t('device.tabNotifications', { count: String(notifications.length) })}
        </button>
        <button
          onClick={() => setActiveTab('controls')}
          className={`px-3 py-1 rounded-xl font-bold transition-all ${
            activeTab === 'controls'
              ? 'bg-cyan-950 border border-cyan-500/40 text-cyan-300'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          {t('device.tabControls')}
        </button>
        <button
          onClick={() => setActiveTab('clock')}
          className={`px-3 py-1 rounded-xl font-bold transition-all ${
            activeTab === 'clock'
              ? 'bg-cyan-950 border border-cyan-500/40 text-cyan-300'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          {t('device.tabClock', { count: String(alarms.filter((a) => a.enabled).length) })}
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* TAB 1: QUICK DEVICE CONTROLLERS */}
        {(activeTab === 'all' || activeTab === 'controls') && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-300">
              <span className="flex items-center gap-1.5 uppercase tracking-wider">
                <Sliders className="w-3.5 h-3.5 text-cyan-400" />
                <span>{t('device.quickTilesHeading')}</span>
              </span>
              <span className="text-[10px] text-cyan-400 font-mono">{t('device.voiceLinkedBadge')}</span>
            </div>

            {/* Hardware Quick Action Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {/* Flashlight / Torch */}
              <button
                onClick={() => handleToggle('flashlight')}
                className={`p-3 rounded-2xl border text-left transition-all active:scale-95 cursor-pointer ${
                  hardware.flashlight
                    ? 'bg-amber-950/60 border-amber-400/80 text-amber-200 shadow-lg shadow-amber-500/20'
                    : 'bg-[#0a0c12] border-[#222533] text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <Flashlight className={`w-5 h-5 ${hardware.flashlight ? 'text-amber-300 animate-pulse' : 'text-slate-500'}`} />
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${hardware.flashlight ? 'bg-amber-400 text-black' : 'bg-slate-800 text-slate-400'}`}>
                    {hardware.flashlight ? t('device.stateOn') : t('device.stateOff')}
                  </span>
                </div>
                <div className="text-xs font-bold text-white">{t('device.tileTorchTitle')}</div>
                <div className="text-[10px] text-slate-400">{t('device.tileTorchSub')}</div>
              </button>

              {/* Wi-Fi */}
              <button
                onClick={() => handleToggle('wifi')}
                className={`p-3 rounded-2xl border text-left transition-all active:scale-95 cursor-pointer ${
                  hardware.wifi
                    ? 'bg-cyan-950/60 border-cyan-400/80 text-cyan-200 shadow-lg shadow-cyan-500/20'
                    : 'bg-[#0a0c12] border-[#222533] text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <Wifi className={`w-5 h-5 ${hardware.wifi ? 'text-cyan-300' : 'text-slate-500'}`} />
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${hardware.wifi ? 'bg-cyan-400 text-black' : 'bg-slate-800 text-slate-400'}`}>
                    {hardware.wifi ? t('device.stateOn') : t('device.stateOff')}
                  </span>
                </div>
                <div className="text-xs font-bold text-white">{t('device.tileWifiTitle')}</div>
                <div className="text-[10px] text-slate-400">5GHz / 2.4GHz</div>
              </button>

              {/* Bluetooth */}
              <button
                onClick={() => handleToggle('bluetooth')}
                className={`p-3 rounded-2xl border text-left transition-all active:scale-95 cursor-pointer ${
                  hardware.bluetooth
                    ? 'bg-indigo-950/60 border-indigo-400/80 text-indigo-200 shadow-lg shadow-indigo-500/20'
                    : 'bg-[#0a0c12] border-[#222533] text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <Bluetooth className={`w-5 h-5 ${hardware.bluetooth ? 'text-indigo-300' : 'text-slate-500'}`} />
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${hardware.bluetooth ? 'bg-indigo-400 text-black' : 'bg-slate-800 text-slate-400'}`}>
                    {hardware.bluetooth ? t('device.stateOn') : t('device.stateOff')}
                  </span>
                </div>
                <div className="text-xs font-bold text-white">{t('device.tileBluetoothTitle')}</div>
                <div className="text-[10px] text-slate-400">{t('device.tileBluetoothSub')}</div>
              </button>

              {/* Low Battery Power Saver Mode */}
              <button
                onClick={() => handleToggle('powerSaverMode')}
                className={`p-3 rounded-2xl border text-left transition-all active:scale-95 cursor-pointer ${
                  hardware.powerSaverMode
                    ? 'bg-emerald-950/80 border-emerald-400 text-emerald-200 shadow-lg shadow-emerald-500/20'
                    : 'bg-[#0a0c12] border-[#222533] text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <Zap className={`w-5 h-5 ${hardware.powerSaverMode ? 'text-emerald-300 animate-pulse' : 'text-slate-500'}`} />
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${hardware.powerSaverMode ? 'bg-emerald-400 text-black' : 'bg-slate-800 text-slate-400'}`}>
                    {hardware.powerSaverMode ? t('device.stateSaving') : t('device.stateOff')}
                  </span>
                </div>
                <div className="text-xs font-bold text-white">{t('device.tilePowerSaverTitle')}</div>
                <div className="text-[10px] text-slate-400">{t('device.tilePowerSaverSub')}</div>
              </button>
            </div>

            {/* Sliders: Brightness & Volume */}
            <div className="p-3.5 rounded-2xl bg-[#090b10] border border-[#232635] space-y-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-slate-300">
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    <span>{t('device.brightnessLabel')}</span>
                  </span>
                  <span className="font-mono font-bold text-amber-300">{hardware.brightness}%</span>
                </div>
                <input
                  type="range"
                  min="10"
                  max="100"
                  value={hardware.brightness}
                  onChange={(e) => handleSliderChange('brightness', Number(e.target.value))}
                  className="w-full accent-amber-400 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-slate-300">
                    <Volume2 className="w-3.5 h-3.5 text-indigo-400" />
                    <span>{t('device.volumeLabel')}</span>
                  </span>
                  <span className="font-mono font-bold text-indigo-300">{hardware.volume}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={hardware.volume}
                  onChange={(e) => handleSliderChange('volume', Number(e.target.value))}
                  className="w-full accent-indigo-400 cursor-pointer"
                />
              </div>
            </div>

            {/* Battery Health & Simulation Control Panel */}
            <div className="p-3.5 rounded-2xl bg-gradient-to-b from-[#0e111a] to-[#090b10] border border-[#232635] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-emerald-400" />
                  <span className="text-xs font-bold text-white uppercase tracking-wider">
                    {t('device.batteryServiceTitle')}
                  </span>
                </div>
                <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>{t('device.activeListener')}</span>
                </span>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                {t('device.batteryServiceDesc')}
              </p>

              {/* Battery level visual bar */}
              <div className="w-full h-3 rounded-full bg-slate-900 border border-slate-800 overflow-hidden p-0.5">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    battery.level <= 15
                      ? 'bg-rose-500 animate-pulse'
                      : battery.level <= 50
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.max(5, battery.level)}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] pt-1">
                <span className="text-slate-400">
                  {t('device.batteryCurrent', {
                    level: String(battery.level),
                    state: battery.charging ? t('device.chargingBadge') : t('device.onBatteryLabel'),
                  })}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={handleSimulateLowBattery}
                    className="px-2 py-1 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-500/40 text-rose-300 text-[10px] font-bold transition-all cursor-pointer"
                    title={t('device.simulateLowTitle')}
                  >
                    {t('device.simulateLowBtn')}
                  </button>
                  <button
                    onClick={handleRestoreBattery}
                    className="px-2 py-1 rounded-lg bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold transition-all cursor-pointer"
                    title={t('device.restoreBatteryTitle')}
                  >
                    {t('device.resetBtn')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: MOBILE CLOCK, ALARMS & TIMER */}
        {(activeTab === 'all' || activeTab === 'clock') && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-300">
              <span className="flex items-center gap-1.5 uppercase tracking-wider">
                <AlarmClock className="w-3.5 h-3.5 text-indigo-400" />
                <span>{t('device.clockHeading')}</span>
              </span>
              <button
                onClick={() => setShowAddAlarm(!showAddAlarm)}
                className="text-[11px] text-cyan-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('device.newAlarmBtn')}</span>
              </button>
            </div>

            {/* Create Alarm Form */}
            {showAddAlarm && (
              <form onSubmit={handleCreateAlarm} className="p-3.5 rounded-2xl bg-[#08090E] border border-cyan-500/40 space-y-2.5 animate-fadeIn">
                <div className="text-xs font-bold text-white">{t('device.setAlarmHeading')}</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">{t('device.alarmTimeLabel')}</label>
                    <input
                      type="time"
                      value={newAlarmTime}
                      onChange={(e) => setNewAlarmTime(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs font-mono"
                      required
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-1">{t('device.alarmLabelInput')}</label>
                    <input
                      type="text"
                      placeholder={t('device.alarmLabelPlaceholder')}
                      value={newAlarmLabel}
                      onChange={(e) => setNewAlarmLabel(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddAlarm(false)}
                    className="px-3 py-1 rounded-xl bg-slate-800 text-slate-300 text-xs cursor-pointer"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs cursor-pointer"
                  >
                    {t('device.addAlarmBtn')}
                  </button>
                </div>
              </form>
            )}

            {/* Alarms List */}
            <div className="space-y-2">
              {alarms.map((a) => (
                <div
                  key={a.id}
                  className="p-3 rounded-2xl bg-[#090b10] border border-[#232635] flex items-center justify-between text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <button
                      onClick={() => handleToggleAlarm(a.id)}
                      className={`w-8 h-4.5 rounded-full transition-colors relative cursor-pointer ${
                        a.enabled ? 'bg-indigo-600' : 'bg-slate-800'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                          a.enabled ? 'right-0.5' : 'left-0.5'
                        }`}
                      />
                    </button>
                    <div>
                      <div className="text-base font-black font-mono text-white leading-tight">
                        {a.time}
                      </div>
                      <div className="text-[10px] text-slate-400">{a.label}</div>
                    </div>
                  </div>

                  <button
                    onClick={() => handleDeleteAlarm(a.id)}
                    className="p-1 rounded-lg text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
                    title={t('device.deleteTitle')}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Mobile Countdown Timer */}
            <div className="p-3.5 rounded-2xl bg-[#090b10] border border-[#232635] space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-bold text-white">
                  <TimerIcon className="w-4 h-4 text-emerald-400" />
                  <span>{t('device.timerHeading')}</span>
                </span>
                <span className="font-mono text-lg font-black text-emerald-300">
                  {formatTimerDigits(timerRemaining)}
                </span>
              </div>

              {/* Presets */}
              <div className="flex items-center gap-1.5 text-xs">
                {[
                  { label: t('device.preset1m'), sec: 60 },
                  { label: t('device.preset5m'), sec: 300 },
                  { label: t('device.preset15m'), sec: 900 },
                  { label: t('device.preset30m'), sec: 1800 },
                ].map((p) => (
                  <button
                    key={p.sec}
                    onClick={() => {
                      setIsTimerRunning(false);
                      setTimerSeconds(p.sec);
                      setTimerRemaining(p.sec);
                    }}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                      timerSeconds === p.sec
                        ? 'bg-emerald-950 border-emerald-500/40 text-emerald-300'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Timer Controls */}
              <div className="flex items-center justify-between pt-1">
                <div className="text-[10px] text-slate-400">
                  {isTimerRunning ? t('device.timerRunning') : t('device.timerReady')}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setIsTimerRunning(!isTimerRunning)}
                    className={`px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1 cursor-pointer ${
                      isTimerRunning
                        ? 'bg-amber-600 hover:bg-amber-500 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    }`}
                  >
                    {isTimerRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    <span>{isTimerRunning ? t('device.pauseBtn') : t('device.startBtn')}</span>
                  </button>
                  <button
                    onClick={() => {
                      setIsTimerRunning(false);
                      setTimerRemaining(timerSeconds);
                    }}
                    className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                    title={t('device.resetBtn')}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: SYSTEM NOTIFICATIONS FEED */}
        {activeTab === 'all' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-300">
              <span className="flex items-center gap-1.5 uppercase tracking-wider">
                <Bell className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('device.notifCenterHeading')}</span>
              </span>
              {notifications.length > 0 && (
                <button
                  onClick={handleClearAllNotifs}
                  className="text-[10px] text-slate-400 hover:text-rose-400 flex items-center gap-0.5 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{t('device.clearAllBtn')}</span>
                </button>
              )}
            </div>

            {notifications.length === 0 ? (
              <div className="p-6 rounded-2xl bg-[#08090E] border border-slate-800 text-center text-xs text-slate-500">
                <span>{t('device.noNotifsEmpty')}</span>
              </div>
            ) : (
              <div className="space-y-2">
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`p-3 rounded-2xl border text-xs space-y-1.5 transition-all ${
                      n.type === 'battery'
                        ? 'bg-rose-950/30 border-rose-500/40'
                        : n.type === 'alarm'
                        ? 'bg-indigo-950/30 border-indigo-500/40'
                        : 'bg-[#090b10] border-[#232635]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full ${n.type === 'battery' ? 'bg-rose-400 animate-ping' : 'bg-cyan-400'}`} />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {n.appName}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[9px] text-slate-500 font-mono">{n.timestamp}</span>
                        <button
                          onClick={() => handleDismissNotif(n.id)}
                          className="text-slate-500 hover:text-white p-0.5 cursor-pointer"
                          title={t('device.dismissBtn')}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <div className="font-bold text-white text-xs">{n.title}</div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">{n.body}</p>

                    {/* Quick action for battery notifications */}
                    {n.type === 'battery' && (
                      <div className="pt-1 flex items-center gap-2">
                        <button
                          onClick={() => handleToggle('powerSaverMode')}
                          className="px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] flex items-center gap-1 cursor-pointer active:scale-95"
                        >
                          <Zap className="w-3 h-3" />
                          <span>{t('device.enablePowerSaverBtn')}</span>
                        </button>
                        <button
                          onClick={() => handleDismissNotif(n.id)}
                          className="px-2.5 py-1 rounded-xl bg-slate-800 text-slate-300 text-[10px] cursor-pointer"
                        >
                          {t('device.dismissBtn')}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (variant === 'embedded') {
    return <div className="rounded-3xl bg-[#0c0e14] border border-[#232734] overflow-hidden shadow-2xl">{content}</div>;
  }

  // Drawer / Modal overlay
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center sm:justify-end bg-black/75 backdrop-blur-md animate-fadeIn safe-top safe-bottom p-2 sm:p-4">
      <div className="w-full max-w-md h-[92vh] max-h-[820px] bg-[#0c0e14] border border-[#262a39] rounded-3xl shadow-2xl overflow-hidden flex flex-col animate-slideDown">
        {content}
      </div>
    </div>
  );
};
