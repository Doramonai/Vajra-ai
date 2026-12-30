import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractLocationFromPrompt,
  normalizeExtractedLocation,
  fetchOpenMeteoWeatherWithReason,
} from '../server.ts';
import {
  buildBroadenedLocationCandidates,
  runGlobalWeatherLookup,
} from '../src/lib/tools/geoWeatherTools.ts';

test('extractLocationFromPrompt preserves digits/locality in Hindi and English and rejects 1-char Devanagari fragments', () => {
  // Exact Hindi case reported: must NOT extract "बी" and must preserve दिल्ली / द्वारका / 16
  const hiPrompt = 'अभी दिल्ली द्वारका सेक्टर 16 बी का मौसम कैसा है सब बताओ।';
  const hiLoc = extractLocationFromPrompt(hiPrompt);
  assert.ok(hiLoc, 'Expected a non-null location for Hindi Dwarka query');
  assert.notEqual(hiLoc, 'बी', 'Must NOT slice Hindi query at digit and extract "बी"');
  assert.ok(hiLoc.includes('दिल्ली'), `Expected "दिल्ली" to be preserved, got "${hiLoc}"`);
  assert.ok(hiLoc.includes('द्वारका'), `Expected "द्वारका" to be preserved, got "${hiLoc}"`);
  assert.ok(hiLoc.includes('16'), `Expected "16" to be preserved, got "${hiLoc}"`);

  // Exact English case reported: must preserve "Sector 62 Noida" without dropping "62"
  const enPrompt = 'Weather in Sector 62 Noida today';
  const enLoc = extractLocationFromPrompt(enPrompt);
  assert.equal(enLoc, 'Sector 62 Noida');

  // Without trailing "today"
  assert.equal(extractLocationFromPrompt('Weather in Sector 62 Noida'), 'Sector 62 Noida');

  // Degenerate 1-consonant Devanagari fragment & digit-only strings must be rejected
  assert.equal(normalizeExtractedLocation('बी'), null);
  assert.equal(normalizeExtractedLocation('क'), null);
  assert.equal(normalizeExtractedLocation('16'), null);
  assert.equal(normalizeExtractedLocation('B'), null);
});

test('buildBroadenedLocationCandidates broadens granular sub-localities progressively', () => {
  assert.deepEqual(
    buildBroadenedLocationCandidates('Dwarka Sector 16B, New Delhi'),
    ['Dwarka Sector 16B, New Delhi', 'Dwarka, New Delhi', 'New Delhi']
  );

  const sector62 = buildBroadenedLocationCandidates('Sector 62 Noida');
  assert.equal(sector62[0], 'Sector 62 Noida');
  assert.ok(sector62.includes('Noida'), `Expected Noida fallback in ${JSON.stringify(sector62)}`);
  assert.ok(sector62.length <= 3, 'Must cap to exact + max 2 broader fallbacks');

  const hindiCandidates = buildBroadenedLocationCandidates('अभी दिल्ली द्वारका सेक्टर 16 बी');
  assert.equal(hindiCandidates[0], 'अभी दिल्ली द्वारका सेक्टर 16 बी');
  assert.equal(hindiCandidates.includes('बी'), false, 'Must never propose single-consonant "बी" as geocoding candidate');
  assert.ok(hindiCandidates.length <= 3);
});

test('runGlobalWeatherLookup and fetchOpenMeteoWeatherWithReason retry broader fallbacks and return resolved location name', async () => {
  const originalFetch = globalThis.fetch;
  const geocodedQueries: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    if (urlStr.includes('geocoding-api.open-meteo.com/v1/search')) {
      const parsed = new URL(urlStr);
      const q = parsed.searchParams.get('name') || '';
      geocodedQueries.push(q);
      if (q === 'New Delhi' || q === 'Delhi') {
        return new Response(
          JSON.stringify({
            results: [
              {
                name: 'New Delhi',
                admin1: 'Delhi',
                country: 'India',
                latitude: 28.6139,
                longitude: 77.209,
                timezone: 'Asia/Kolkata',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (q === 'Noida') {
        return new Response(
          JSON.stringify({
            results: [
              {
                name: 'Noida',
                admin1: 'Uttar Pradesh',
                country: 'India',
                latitude: 28.5355,
                longitude: 77.391,
                timezone: 'Asia/Kolkata',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.includes('nominatim.openstreetmap.org/search')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.includes('api.open-meteo.com/v1/forecast')) {
      return new Response(
        JSON.stringify({
          timezone: 'Asia/Kolkata',
          current: {
            time: '2026-12-30T14:00',
            temperature_2m: 22.4,
            apparent_temperature: 21.8,
            relative_humidity_2m: 44,
            wind_speed_10m: 9.2,
            weather_code: 0,
            is_day: 1,
            precipitation: 0,
          },
          daily: {
            time: ['2026-12-30'],
            weather_code: [0],
            temperature_2m_max: [24.0],
            temperature_2m_min: [11.0],
            precipitation_probability_max: [5],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  try {
    // 1. Granular comma-separated locality via get_global_weather path (runGlobalWeatherLookup)
    geocodedQueries.length = 0;
    const dwarkaRes = await runGlobalWeatherLookup({ location: 'Dwarka Sector 16B, New Delhi' });
    assert.equal(dwarkaRes.status, 'success');
    assert.equal(dwarkaRes.locationName, 'New Delhi, Delhi');
    assert.deepEqual(geocodedQueries, ['Dwarka Sector 16B, New Delhi', 'Dwarka, New Delhi', 'New Delhi']);

    // 2. English Sector 62 Noida query
    geocodedQueries.length = 0;
    const noidaLoc = extractLocationFromPrompt('Weather in Sector 62 Noida today');
    assert.equal(noidaLoc, 'Sector 62 Noida');
    const noidaRes = await fetchOpenMeteoWeatherWithReason(noidaLoc!);
    assert.ok(noidaRes.report, 'Expected Sector 62 Noida to resolve cleanly via broadened fallback');
    assert.equal(noidaRes.report.locationName, 'Noida, Uttar Pradesh');
    assert.equal(noidaRes.normalizedLocation, 'Noida, Uttar Pradesh');
    assert.deepEqual(geocodedQueries, ['Sector 62 Noida', 'Noida']);

    // 3. Full Hindi Dwarka Sector 16 बी query -> must NEVER query "बी", resolves cleanly to Delhi
    geocodedQueries.length = 0;
    const hiLoc = extractLocationFromPrompt('अभी दिल्ली द्वारका सेक्टर 16 बी का मौसम कैसा है सब बताओ।');
    assert.ok(hiLoc);
    const hiRes = await fetchOpenMeteoWeatherWithReason(hiLoc!);
    assert.ok(hiRes.report, 'Expected Hindi Dwarka query to resolve cleanly to Delhi');
    assert.equal(hiRes.report.locationName, 'New Delhi, Delhi');
    assert.equal(geocodedQueries.includes('बी'), false, 'Must NEVER query Open-Meteo with "बी"');
    assert.ok(geocodedQueries.includes('Delhi'), `Expected Delhi city fallback in ${JSON.stringify(geocodedQueries)}`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
