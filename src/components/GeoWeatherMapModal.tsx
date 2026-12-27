import React, { useEffect, useRef, useState, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  X,
  Search,
  MapPin,
  Navigation,
  CloudSun,
  Wind,
  Droplets,
  Gauge,
  Cloud,
  Sun,
  Sunrise,
  Sunset,
  CloudRain,
  Sparkles,
  Loader2,
  RefreshCw,
  AlertTriangle,
  Compass,
  Moon,
  Layers,
  MessageSquarePlus,
} from 'lucide-react';
import { ThemeAccent } from '../types';
import type {
  GlobalWeatherResult,
  GeoSearchCandidate,
  DailyForecastItem,
  HourlyForecastItem,
} from '../lib/liveTools';

import { apiUrl } from '../lib/apiBase';

interface GeoWeatherMapModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent?: ThemeAccent;
  onAskWeatherInChat?: (prompt: string) => void;
  initialLocation?: string;
}

const QUICK_CITIES = [
  { label: 'दिल्ली', query: 'Delhi' },
  { label: 'मुंबई', query: 'Mumbai' },
  { label: 'चित्रकूट', query: 'Chitrakoot' },
  { label: 'झुंझुनू', query: 'Jhunjhunu' },
  { label: 'जयपुर', query: 'Jaipur' },
  { label: 'पटना', query: 'Patna' },
  { label: 'टोक्यो', query: 'Tokyo' },
  { label: 'लंदन', query: 'London' },
];

function formatTemp(tempC: number | undefined, unit: 'C' | 'F'): string {
  if (tempC === undefined || Number.isNaN(tempC)) return '--';
  const val = unit === 'F' ? (tempC * 9) / 5 + 32 : tempC;
  return `${val.toFixed(1)}°${unit}`;
}

function formatShortTime(iso?: string): string {
  if (!iso) return '--';
  const match = iso.match(/T(\d{2}:\d{2})/);
  return match ? match[1] : iso;
}

function formatDayLabel(dateStr: string, index: number): string {
  if (index === 0) return 'आज';
  if (index === 1) return 'कल';
  try {
    const d = new Date(`${dateStr}T00:00:00`);
    return d.toLocaleDateString('hi-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  } catch {
    return dateStr;
  }
}

export const GeoWeatherMapModal: React.FC<GeoWeatherMapModalProps> = ({
  isOpen,
  onClose,
  themeAccent = 'cyan',
  onAskWeatherInChat,
  initialLocation = 'Delhi',
}) => {
  const [searchInput, setSearchInput] = useState(initialLocation);
  const [candidates, setCandidates] = useState<GeoSearchCandidate[]>([]);
  const [searchingGeo, setSearchingGeo] = useState(false);
  const [weather, setWeather] = useState<GlobalWeatherResult | null>(null);
  const [loadingWeather, setLoadingWeather] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [tempUnit, setTempUnit] = useState<'C' | 'F'>('C');
  const [nightMapStyle, setNightMapStyle] = useState<boolean>(true);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);
  const initializedRef = useRef(false);

  const accentBadge = {
    violet: 'border-violet-500/40 text-violet-300 bg-violet-950/70',
    amber: 'border-amber-500/40 text-amber-300 bg-amber-950/70',
    cyan: 'border-cyan-500/40 text-cyan-300 bg-cyan-950/70',
    emerald: 'border-emerald-500/40 text-emerald-300 bg-emerald-950/70',
  }[themeAccent];

  const accentButton = {
    violet: 'bg-violet-600 hover:bg-violet-500 shadow-violet-600/25',
    amber: 'bg-amber-600 hover:bg-amber-500 shadow-amber-600/25',
    cyan: 'bg-cyan-600 hover:bg-cyan-500 shadow-cyan-600/25',
    emerald: 'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/25',
  }[themeAccent];

  const updateMapMarker = useCallback((lat: number, lon: number, label: string, tempText?: string) => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const pinHtml = `
      <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:none;">
        <div style="background:#0f172a;color:#38bdf8;border:2px solid #38bdf8;border-radius:10px;padding:3px 8px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 6px 18px rgba(0,0,0,0.6);font-family:ui-monospace,monospace;">
          ${tempText ? `${tempText} · ` : ''}${label.replace(/[<>&"']/g, '')}
        </div>
        <div style="width:14px;height:14px;margin-top:4px;border-radius:9999px;background:#22d3ee;border:3px solid #ffffff;box-shadow:0 0 0 6px rgba(34,211,238,0.28);"></div>
      </div>
    `;

    const customIcon = L.divIcon({
      className: 'tatva-geo-weather-pin',
      html: pinHtml,
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    });

    if (markerRef.current) {
      markerRef.current.setLatLng([lat, lon]);
      markerRef.current.setIcon(customIcon);
    } else {
      markerRef.current = L.marker([lat, lon], { icon: customIcon }).addTo(map);
    }

    if (circleRef.current) {
      circleRef.current.setLatLng([lat, lon]);
    } else {
      circleRef.current = L.circle([lat, lon], {
        radius: 12000,
        color: '#22d3ee',
        weight: 1.5,
        fillColor: '#06b6d4',
        fillOpacity: 0.14,
      }).addTo(map);
    }

    map.flyTo([lat, lon], Math.max(map.getZoom(), 9), {
      duration: 0.75,
    });
  }, []);

  const loadWeatherByCoords = useCallback(
    async (lat: number, lon: number, labelHint?: string) => {
      setLoadingWeather(true);
      setErrorMsg(null);
      setShowSuggestions(false);
      try {
        const params = new URLSearchParams({
          lat: lat.toFixed(5),
          lon: lon.toFixed(5),
        });
        if (labelHint) params.set('location', labelHint);

        const res = await fetch(apiUrl(`/api/weather?${params.toString()}`), { cache: 'no-store' });
        const data: GlobalWeatherResult = await res.json();
        if (!res.ok || data.status === 'error') {
          throw new Error(data.error || 'Open-Meteo weather lookup failed');
        }
        setWeather(data);
        const displayName = data.locationName || labelHint || `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
        setSearchInput(displayName);
        updateMapMarker(
          data.latitude ?? lat,
          data.longitude ?? lon,
          displayName,
          data.temperatureC !== undefined ? formatTemp(data.temperatureC, tempUnit) : undefined
        );
      } catch (err: any) {
        setErrorMsg(err?.message || 'मौसम डेटा लोड करने में त्रुटि आई।');
      } finally {
        setLoadingWeather(false);
      }
    },
    [tempUnit, updateMapMarker]
  );

  const loadWeatherByQuery = useCallback(
    async (queryText: string) => {
      const cleaned = queryText.trim();
      if (!cleaned) return;
      setLoadingWeather(true);
      setErrorMsg(null);
      setShowSuggestions(false);
      try {
        const res = await fetch(apiUrl(`/api/weather?location=${encodeURIComponent(cleaned)}`), {
          cache: 'no-store',
        });
        const data: GlobalWeatherResult = await res.json();
        if (!res.ok || data.status === 'error') {
          throw new Error(data.error || `"${cleaned}" के लिए मौसम डेटा नहीं मिला।`);
        }
        setWeather(data);
        setSearchInput(data.locationName || cleaned);
        if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
          updateMapMarker(
            data.latitude,
            data.longitude,
            data.locationName || cleaned,
            data.temperatureC !== undefined ? formatTemp(data.temperatureC, tempUnit) : undefined
          );
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'स्थान खोजने या मौसम लाने में त्रुटि।');
      } finally {
        setLoadingWeather(false);
      }
    },
    [tempUnit, updateMapMarker]
  );

  // Sync unit changes on map badge without re-fetching
  useEffect(() => {
    if (weather && typeof weather.latitude === 'number' && typeof weather.longitude === 'number') {
      updateMapMarker(
        weather.latitude,
        weather.longitude,
        weather.locationName,
        weather.temperatureC !== undefined ? formatTemp(weather.temperatureC, tempUnit) : undefined
      );
    }
  }, [tempUnit, weather, updateMapMarker]);

  const initialWeatherCoordsRef = useRef<{ lat: number; lon: number }>({
    lat: weather?.latitude ?? 28.6139,
    lon: weather?.longitude ?? 77.209,
  });
  initialWeatherCoordsRef.current = {
    lat: weather?.latitude ?? 28.6139,
    lon: weather?.longitude ?? 77.209,
  };
  const loadWeatherByCoordsRef = useRef(loadWeatherByCoords);
  loadWeatherByCoordsRef.current = loadWeatherByCoords;
  const loadWeatherByQueryRef = useRef(loadWeatherByQuery);
  loadWeatherByQueryRef.current = loadWeatherByQuery;
  const initialLocationRef = useRef(initialLocation);
  initialLocationRef.current = initialLocation;

  // Initialize Leaflet Map when modal opens
  useEffect(() => {
    if (!isOpen) {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
        markerRef.current = null;
        circleRef.current = null;
      }
      initializedRef.current = false;
      return;
    }

    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const initialLat = initialWeatherCoordsRef.current.lat;
    const initialLon = initialWeatherCoordsRef.current.lon;

    const map = L.map(mapContainerRef.current, {
      center: [initialLat, initialLon],
      zoom: 6,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      loadWeatherByCoordsRef.current(e.latlng.lat, e.latlng.lng);
    });

    mapInstanceRef.current = map;

    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 120);

    if (!initializedRef.current) {
      initializedRef.current = true;
      loadWeatherByQueryRef.current(initialLocationRef.current || 'Delhi');
    }

    return () => {
      clearTimeout(timer);
    };
  }, [isOpen]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleSearchChange = async (value: string) => {
    setSearchInput(value);
    const trimmed = value.trim();
    if (trimmed.length < 2) {
      setCandidates([]);
      setShowSuggestions(false);
      return;
    }
    setSearchingGeo(true);
    try {
      const res = await fetch(apiUrl(`/api/weather/geocode?q=${encodeURIComponent(trimmed)}`), {
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        const list: GeoSearchCandidate[] = Array.isArray(data.results) ? data.results : [];
        setCandidates(list);
        setShowSuggestions(list.length > 0);
      }
    } catch {
      // silent suggestion error
    } finally {
      setSearchingGeo(false);
    }
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setErrorMsg('आपके ब्राउज़र या डिवाइस में GPS लोकेशन समर्थित नहीं है।');
      return;
    }
    setGpsLoading(true);
    setErrorMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLoading(false);
        loadWeatherByCoords(pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        setGpsLoading(false);
        setErrorMsg(`GPS अनुमति नहीं मिली (${err.message})। कृपया मैप पर क्लिक करें या शहर का नाम लिखें।`);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[9998] bg-black/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 font-sans"
      role="dialog"
      aria-modal="true"
      aria-label="Open-Meteo Live GeoMap Weather Studio"
    >
      <div className="w-full max-w-6xl h-[92vh] sm:h-[88vh] bg-[#0b0d13] border border-[#262935] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Top Modal Bar */}
        <header className="px-4 py-3 border-b border-[#262935] bg-[#111318] flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`p-2 rounded-xl border ${accentBadge}`}>
              <CloudSun className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                लाइव जियो-मैप मौसम पूर्वानुमान (Open-Meteo + OSM GeoMap)
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                दुनिया के किसी भी शहर, गाँव, पिनकोड या मैप बिंदु पर क्लिक करके सटीक मौसम अनुमान पाएं
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => setTempUnit((u) => (u === 'C' ? 'F' : 'C'))}
              className="min-h-[40px] px-3 rounded-xl bg-[#181b24] border border-[#2c3040] hover:border-cyan-500/60 text-xs font-mono font-bold text-cyan-300 cursor-pointer"
              title="तापमान इकाई बदलें (°C / °F)"
            >
              °{tempUnit}
            </button>

            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#181b24] border border-[#2c3040] text-slate-300 hover:text-white hover:border-slate-500 cursor-pointer"
              aria-label="बंद करें"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Search & Quick Location Bar */}
        <div className="px-4 py-2.5 border-b border-[#262935] bg-[#0e1017] space-y-2 flex-shrink-0">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  loadWeatherByQuery(searchInput);
                }}
                className="flex items-center gap-2 bg-[#141720] border border-[#2b3040] focus-within:border-cyan-500/70 rounded-xl px-3 py-1.5"
              >
                <Search className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  placeholder="शहर, गाँव, जिला, पिनकोड या Lat, Lon लिखें (जैसे: Chitrakoot, 28.61,77.20)..."
                  className="w-full bg-transparent text-xs sm:text-sm text-white placeholder-slate-500 outline-none min-h-[32px]"
                />
                {searchingGeo && <Loader2 className="w-4 h-4 text-cyan-400 animate-spin flex-shrink-0" />}
                <button
                  type="submit"
                  disabled={loadingWeather}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold text-white shadow cursor-pointer flex-shrink-0 ${accentButton}`}
                >
                  {loadingWeather ? 'खोज रहे हैं...' : 'खोजें'}
                </button>
              </form>

              {/* Autocomplete Candidates Dropdown */}
              {showSuggestions && candidates.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-[#12151e] border border-[#2e3446] rounded-xl shadow-2xl overflow-hidden max-h-60 overflow-y-auto">
                  {candidates.map((c, idx) => (
                    <button
                      key={`${c.latitude}-${c.longitude}-${idx}`}
                      type="button"
                      onClick={() =>
                        loadWeatherByCoords(
                          c.latitude,
                          c.longitude,
                          [c.name, c.admin1].filter(Boolean).join(', ')
                        )
                      }
                      className="w-full text-left px-3.5 py-2.5 hover:bg-cyan-950/50 border-b border-[#222635] last:border-b-0 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />
                          <span>{c.name}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 truncate pl-5">
                          {[c.admin1, c.country].filter(Boolean).join(' · ') || 'Global Coordinate'}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 tabular-nums flex-shrink-0">
                        {c.latitude.toFixed(2)}, {c.longitude.toFixed(2)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={handleUseMyLocation}
                disabled={gpsLoading}
                className="min-h-[42px] px-3.5 rounded-xl bg-emerald-950/70 hover:bg-emerald-900/80 border border-emerald-500/40 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                {gpsLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Navigation className="w-4 h-4 text-emerald-400" />
                )}
                <span>मेरा स्थान (GPS)</span>
              </button>

              {weather && typeof weather.latitude === 'number' && typeof weather.longitude === 'number' && (
                <button
                  type="button"
                  onClick={() => loadWeatherByCoords(weather.latitude!, weather.longitude!, weather.locationName)}
                  disabled={loadingWeather}
                  className="min-h-[42px] px-3 rounded-xl bg-[#161a24] hover:bg-slate-800 border border-[#2c3142] text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  title="ताज़ा डेटा लोड करें"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingWeather ? 'animate-spin text-cyan-400' : ''}`} />
                  <span className="hidden md:inline">रिफ्रेश</span>
                </button>
              )}
            </div>
          </div>

          {/* Quick Presets */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <span className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider mr-1 flex-shrink-0">
              प्रमुख स्थान:
            </span>
            {QUICK_CITIES.map((city) => (
              <button
                key={city.query}
                type="button"
                onClick={() => loadWeatherByQuery(city.query)}
                className="px-2.5 py-1 rounded-lg bg-[#161923] hover:bg-cyan-950/60 border border-[#272c3c] hover:border-cyan-500/50 text-[11px] text-slate-300 hover:text-white whitespace-nowrap cursor-pointer transition-colors"
              >
                {city.label}
              </button>
            ))}
          </div>

          {errorMsg && (
            <div className="px-3 py-2 rounded-xl bg-rose-950/70 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Main Split View: Interactive GeoMap + Open-Meteo Forecast Drawer */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left: Interactive GeoMap Canvas */}
          <div className="lg:col-span-7 relative min-h-[260px] lg:min-h-0 border-b lg:border-b-0 lg:border-r border-[#262935] bg-[#090c12]">
            <div
              ref={mapContainerRef}
              className={`w-full h-full ${
                nightMapStyle
                  ? '[&_.leaflet-tile-pane]:brightness-90 [&_.leaflet-tile-pane]:contrast-105 [&_.leaflet-tile-pane]:saturate-90'
                  : ''
              }`}
            />

            {/* Map Top Floating Instruction & Style Toggle */}
            <div className="absolute top-3 right-3 z-[500] flex items-center gap-2">
              <button
                type="button"
                onClick={() => setNightMapStyle((prev) => !prev)}
                className="px-2.5 py-1.5 rounded-xl bg-[#0e1118]/90 backdrop-blur-md border border-[#2c3347] text-[11px] font-semibold text-slate-200 hover:text-white flex items-center gap-1.5 shadow-lg cursor-pointer"
                title="मैप थीम बदलें"
              >
                {nightMapStyle ? (
                  <>
                    <Moon className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Night Mode</span>
                  </>
                ) : (
                  <>
                    <Layers className="w-3.5 h-3.5 text-amber-400" />
                    <span>Map Layer</span>
                  </>
                )}
              </button>
            </div>

            <div className="absolute bottom-3 left-3 z-[500] px-3 py-1.5 rounded-xl bg-[#0b0e14]/90 backdrop-blur-md border border-[#293042] text-[11px] text-slate-200 flex items-center gap-2 shadow-lg pointer-events-none">
              <Compass className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />
              <span>मैप पर कहीं भी क्लिक करें — तुरंत Open-Meteo लाइव मौसम मिलेगा</span>
            </div>
          </div>

          {/* Right: Open-Meteo Telemetry & 7-Day Forecast Panel */}
          <div className="lg:col-span-5 overflow-y-auto custom-scrollbar p-4 space-y-4 bg-[#0d1017]">
            {loadingWeather && !weather ? (
              <div className="h-full flex flex-col items-center justify-center py-12 text-slate-400 gap-3">
                <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
                <span className="text-xs font-medium">Open-Meteo सैटेलाइट मौसम डेटा लोड हो रहा है...</span>
              </div>
            ) : weather ? (
              <>
                {/* Primary Location + Temperature Hero */}
                <div className="p-4 rounded-2xl bg-[#131722] border border-[#262c3d] space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs text-cyan-300 font-semibold">
                        <MapPin className="w-3.5 h-3.5 flex-shrink-0" />
                        <span className="truncate">
                          {weather.locationName}
                          {weather.country ? `, ${weather.country}` : ''}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>
                          {weather.latitude?.toFixed(4)}°, {weather.longitude?.toFixed(4)}°
                        </span>
                        {weather.localTime?.time12 && (
                          <span>
                            · {weather.localTime.time12} ({weather.timezone})
                          </span>
                        )}
                      </div>
                    </div>

                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 flex-shrink-0">
                      Open-Meteo LIVE
                    </span>
                  </div>

                  <div className="flex items-end justify-between gap-3 pt-1">
                    <div>
                      <div className="text-4xl font-black text-white tabular-nums tracking-tight">
                        {formatTemp(weather.temperatureC, tempUnit)}
                      </div>
                      <div className="text-sm font-semibold text-cyan-300 mt-0.5">
                        {weather.conditionHi || weather.conditionEn}
                      </div>
                    </div>
                    <div className="text-right text-xs text-slate-400 space-y-0.5 tabular-nums">
                      <div>
                        महसूस: <strong className="text-slate-200">{formatTemp(weather.feelsLikeC, tempUnit)}</strong>
                      </div>
                      <div>
                        अधिकतम / न्यूनतम:{' '}
                        <strong className="text-slate-200">
                          {formatTemp(weather.dailyMaxC, tempUnit)} / {formatTemp(weather.dailyMinC, tempUnit)}
                        </strong>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Live Atmospheric Metrics Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-xl bg-[#131722] border border-[#242a3a]">
                    <div className="text-[10px] text-slate-400 flex items-center gap-1">
                      <Droplets className="w-3 h-3 text-cyan-400" /> नमी (Humidity)
                    </div>
                    <div className="text-sm font-bold text-white mt-1 tabular-nums">
                      {weather.humidity ?? '--'}%
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#131722] border border-[#242a3a]">
                    <div className="text-[10px] text-slate-400 flex items-center gap-1">
                      <Wind className="w-3 h-3 text-emerald-400" /> हवा (Wind)
                    </div>
                    <div className="text-sm font-bold text-white mt-1 tabular-nums">
                      {weather.windSpeedKmH ?? '--'} km/h
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#131722] border border-[#242a3a]">
                    <div className="text-[10px] text-slate-400 flex items-center gap-1">
                      <CloudRain className="w-3 h-3 text-blue-400" /> बारिश / संभावना
                    </div>
                    <div className="text-sm font-bold text-white mt-1 tabular-nums">
                      {weather.precipitationMm ?? 0} mm · {weather.precipitationProbabilityMax ?? 0}%
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#131722] border border-[#242a3a]">
                    <div className="text-[10px] text-slate-400 flex items-center gap-1">
                      <Cloud className="w-3 h-3 text-slate-300" /> बादल (Cloud)
                    </div>
                    <div className="text-sm font-bold text-white mt-1 tabular-nums">
                      {weather.cloudCover ?? '--'}%
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#131722] border border-[#242a3a]">
                    <div className="text-[10px] text-slate-400 flex items-center gap-1">
                      <Gauge className="w-3 h-3 text-amber-400" /> वायु दाब
                    </div>
                    <div className="text-sm font-bold text-white mt-1 tabular-nums">
                      {weather.surfacePressureHpa ? `${Math.round(weather.surfacePressureHpa)} hPa` : '--'}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#131722] border border-[#242a3a]">
                    <div className="text-[10px] text-slate-400 flex items-center gap-1">
                      <Sun className="w-3 h-3 text-yellow-400" /> UV Max
                    </div>
                    <div className="text-sm font-bold text-white mt-1 tabular-nums">
                      {weather.uvIndexMax !== undefined ? weather.uvIndexMax.toFixed(1) : '--'}
                    </div>
                  </div>
                </div>

                {/* Sunrise / Sunset & Geo Source */}
                {(weather.sunrise || weather.sunset) && (
                  <div className="px-3 py-2 rounded-xl bg-[#131722] border border-[#242a3a] flex items-center justify-between text-xs text-slate-300 tabular-nums">
                    <span className="flex items-center gap-1.5">
                      <Sunrise className="w-4 h-4 text-amber-400" />
                      सूर्योदय: <strong className="text-white">{formatShortTime(weather.sunrise)}</strong>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Sunset className="w-4 h-4 text-orange-400" />
                      सूर्यास्त: <strong className="text-white">{formatShortTime(weather.sunset)}</strong>
                    </span>
                  </div>
                )}

                {/* Next 12 Hours Forecast */}
                {Array.isArray(weather.hourlyForecast) && weather.hourlyForecast.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                      अगले घंटे (Hourly Forecast)
                    </h3>
                    <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
                      {weather.hourlyForecast.slice(0, 12).map((hr: HourlyForecastItem) => (
                        <div
                          key={hr.time}
                          className="min-w-[74px] p-2 rounded-xl bg-[#131722] border border-[#242a3a] text-center space-y-1 flex-shrink-0"
                        >
                          <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                            {formatShortTime(hr.time)}
                          </div>
                          <div className="text-xs font-bold text-white tabular-nums">
                            {formatTemp(hr.tempC, tempUnit)}
                          </div>
                          <div className="text-[10px] text-cyan-300 tabular-nums">
                            💧 {hr.precipProb}%
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 7-Day Forecast Prediction */}
                {Array.isArray(weather.dailyForecast) && weather.dailyForecast.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                      7-दिवसीय मौसम अनुमान (7-Day Forecast)
                    </h3>
                    <div className="rounded-2xl bg-[#131722] border border-[#242a3a] divide-y divide-[#202636]">
                      {weather.dailyForecast.map((day: DailyForecastItem, idx: number) => (
                        <div
                          key={day.date}
                          className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-[84px] font-semibold text-slate-200">
                            {formatDayLabel(day.date, idx)}
                          </div>
                          <div className="flex-1 text-[11px] text-slate-400 truncate">
                            {day.conditionHi}
                          </div>
                          <div className="text-[11px] text-blue-300 font-mono tabular-nums flex-shrink-0">
                            💧{day.precipProbMax}%
                          </div>
                          <div className="font-mono font-bold text-slate-100 tabular-nums flex-shrink-0 text-right min-w-[92px]">
                            <span className="text-slate-400 font-normal">
                              {formatTemp(day.tempMinC, tempUnit)}
                            </span>
                            {' / '}
                            <span>{formatTemp(day.tempMaxC, tempUnit)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Ask AI in Chat CTA */}
                {onAskWeatherInChat && (
                  <button
                    type="button"
                    onClick={() => {
                      const latStr = typeof weather.latitude === 'number' ? weather.latitude.toFixed(3) : '';
                      const lonStr = typeof weather.longitude === 'number' ? weather.longitude.toFixed(3) : '';
                      const prompt = `${weather.locationName}${weather.country ? `, ${weather.country}` : ''} (${latStr}, ${lonStr}) का अभी का लाइव मौसम, बारिश की संभावना और अगले 5 दिन का विस्तृत अनुमान व सावधानियां बताएं।`;
                      onAskWeatherInChat(prompt);
                      onClose();
                    }}
                    className={`w-full min-h-[44px] py-2.5 px-4 rounded-xl text-white font-bold text-xs shadow-lg flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-98 ${accentButton}`}
                  >
                    <MessageSquarePlus className="w-4 h-4" />
                    <span>चैट में इस स्थान की AI मौसम रिपोर्ट पाएं</span>
                  </button>
                )}

                <div className="text-[10px] text-slate-500 text-center pb-1">
                  स्रोत: {weather.source} · जियो-रिज़ॉल्वर: {weather.geoSource || 'Open-Meteo / OSM Nominatim'}
                </div>
              </>
            ) : (
              <div className="h-full flex flex-col items-center justify-center py-12 text-slate-400 gap-2 text-center">
                <Sparkles className="w-7 h-7 text-cyan-400" />
                <p className="text-xs">मैप पर क्लिक करें या ऊपर कोई स्थान खोजें।</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
