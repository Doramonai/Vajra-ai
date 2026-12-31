/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular Weather, Geo, DateTime & Real-Time Tool Routes
 * Extracted cleanly from server.ts without changing paths, middleware, or payload schemas.
 */

import express from 'express';
import {
  executeGlobalWeatherTool,
  executePythonDateTimeTool,
  executeFrankfurterCurrencyTool,
  executeWikipediaTool,
  executeDuckDuckGoSearchTool,
  searchGlobalGeoLocations,
  reverseGeocodeCoordinates,
} from '../../lib/liveTools.ts';
import { sanitizeErrorMessage } from '../../lib/securityShield.ts';

export interface PublicToolsRouterDeps {
  burstRateLimitMiddleware: express.RequestHandler;
  requireAuthMiddleware: express.RequestHandler;
  recordWeatherSuccess?: (latencyMs: number) => void;
  recordWeatherFailure?: (message: string, statusCode: number) => void;
}

export function createPublicToolsRouter(deps: PublicToolsRouterDeps): express.Router {
  const router = express.Router();

  // Dedicated Weather & GeoMap Endpoints (Open-Meteo + OSM Nominatim)
  router.get('/api/weather', deps.burstRateLimitMiddleware, async (req, res) => {
    const t0 = Date.now();
    const latParam = req.query.lat ?? req.query.latitude;
    const lonParam = req.query.lon ?? req.query.longitude;
    const location = (typeof req.query.location === 'string' ? req.query.location : typeof req.query.q === 'string' ? req.query.q : '').trim().slice(0, 160);

    const lat = typeof latParam === 'string' && latParam.trim() !== '' ? Number(latParam) : undefined;
    const lon = typeof lonParam === 'string' && lonParam.trim() !== '' ? Number(lonParam) : undefined;
    const hasCoords =
      typeof lat === 'number' &&
      typeof lon === 'number' &&
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      lat >= -90 &&
      lat <= 90 &&
      lon >= -180 &&
      lon <= 180;

    if ((latParam !== undefined || lonParam !== undefined) && !hasCoords && !location) {
      return res.status(400).json({ ok: false, error: 'Coordinates must be finite with lat in [-90, 90] and lon in [-180, 180].' });
    }

    const data = hasCoords
      ? await executeGlobalWeatherTool({ latitude: lat, longitude: lon, location: location || undefined })
      : await executeGlobalWeatherTool({ location: location || 'Delhi' });

    if (data.status === 'error') {
      deps.recordWeatherFailure?.(data.error || 'Weather lookup failed', 404);
      return res.status(404).json({ error: data.error || `Could not retrieve weather data for '${location || `${lat},${lon}`}'` });
    }
    deps.recordWeatherSuccess?.(Date.now() - t0);
    return res.json(data);
  });

  router.get('/api/weather/geocode', deps.burstRateLimitMiddleware, async (req, res) => {
    try {
      const q = String(req.query.q || req.query.location || '').trim().slice(0, 160);
      if (!q) {
        return res.json({ ok: true, results: [] });
      }
      const results = await searchGlobalGeoLocations(q, 6);
      return res.json({ ok: true, results });
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'Geo search failed') });
    }
  });

  router.get('/api/weather/reverse', deps.burstRateLimitMiddleware, async (req, res) => {
    try {
      const lat = Number(req.query.lat ?? req.query.latitude);
      const lon = Number(req.query.lon ?? req.query.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return res.status(400).json({ ok: false, error: 'Valid lat [-90,90] and lon [-180,180] parameters required' });
      }
      const place = await reverseGeocodeCoordinates(lat, lon);
      return res.json({ ok: true, latitude: lat, longitude: lon, ...place });
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'Reverse geocode failed') });
    }
  });

  // Dedicated Global Date & Time Endpoint (Python datetime + zoneinfo)
  router.get('/api/live/datetime', deps.burstRateLimitMiddleware, async (req, res) => {
    const location = (typeof req.query.location === 'string' ? req.query.location : typeof req.query.city === 'string' ? req.query.city : '').trim().slice(0, 120) || undefined;
    const timezone = (typeof req.query.timezone === 'string' ? req.query.timezone : typeof req.query.tz === 'string' ? req.query.tz : '').trim().slice(0, 64) || undefined;
    const data = await executePythonDateTimeTool({ location, timezone });
    return res.json(data);
  });

  // Dedicated Keyless Real-Time Tool Endpoints (Currency, Wikipedia, DuckDuckGo)
  router.get('/api/tools/currency', deps.burstRateLimitMiddleware, async (req, res) => {
    const amount = req.query.amount !== undefined ? Number(req.query.amount) : 1;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12) {
      return res.status(400).json({ ok: false, status: 'error', error: 'Amount must be a positive finite number up to 1e12.' });
    }
    const from = (typeof req.query.from === 'string' ? req.query.from : 'USD').trim().toUpperCase().slice(0, 8);
    const to = typeof req.query.to === 'string' ? req.query.to.trim().toUpperCase().slice(0, 8) : undefined;
    if (!/^[A-Z]{3}$/.test(from) || (to !== undefined && to !== '' && !/^[A-Z]{3}$/.test(to))) {
      return res.status(400).json({ ok: false, status: 'error', error: 'Currency codes must be 3-letter ISO codes (e.g., USD, INR).' });
    }
    const data = await executeFrankfurterCurrencyTool({ amount, from, to: to || undefined });
    return res.status(data.status === 'success' ? 200 : 400).json(data);
  });

  router.get('/api/tools/wikipedia', deps.burstRateLimitMiddleware, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    const lang = req.query.lang === 'hi' || req.query.lang === 'en' ? req.query.lang : undefined;
    const data = await executeWikipediaTool({ query, lang });
    return res.status(data.status === 'success' ? 200 : 404).json(data);
  });

  router.get('/api/tools/search', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 300) : '';
    if (!query) {
      return res.status(400).json({ ok: false, status: 'error', error: 'Search query parameter "q" must be a non-empty string.' });
    }
    const allowTavily = req.query.tavily === 'true';
    const data = await executeDuckDuckGoSearchTool({ query, allowTavily });
    return res.status(data.status === 'success' ? 200 : 400).json(data);
  });

  return router;
}
