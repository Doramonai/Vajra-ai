import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import {
  LIVE_FUNCTION_DECLARATIONS,
  interpretWmoCode,
  executePythonDateTimeTool,
  executeDuckDuckGoSearchTool,
  executeChatToolCall,
  buildPhoneQuickActionSpec,
  sanitizePhoneTarget,
} from '../src/lib/liveTools.ts';

function runPythonValidator(payload: Record<string, unknown>) {
  const scriptPath = path.resolve(process.cwd(), 'python', 'grounding_validator.py');
  const res = spawnSync('python3', [scriptPath], {
    input: JSON.stringify(payload),
    encoding: 'utf-8',
  });
  assert.equal(res.status, 0, `python3 exited with ${res.status}: ${res.stderr}`);
  return JSON.parse(res.stdout.trim());
}

test('Python grounding_validator resolves India, Tokyo, London, New York via zoneinfo', () => {
  const india = runPythonValidator({
    command: 'get_global_datetime',
    params: { location: 'India' },
  });
  assert.equal(india.status, 'success');
  assert.equal(india.timezone, 'Asia/Kolkata');
  assert.equal(india.utcOffset, 'UTC+05:30');
  assert.equal(india.engine, 'python-datetime-zoneinfo');
  assert.match(india.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(india.time24, /^\d{2}:\d{2}:\d{2}$/);

  const tokyo = runPythonValidator({
    command: 'get_global_datetime',
    params: { location: 'टोक्यो' },
  });
  assert.equal(tokyo.status, 'success');
  assert.equal(tokyo.timezone, 'Asia/Tokyo');
  assert.equal(tokyo.utcOffset, 'UTC+09:00');

  const london = runPythonValidator({
    command: 'get_global_datetime',
    params: { location: 'London' },
  });
  assert.equal(london.status, 'success');
  assert.equal(london.timezone, 'Europe/London');

  const nyc = runPythonValidator({
    command: 'get_global_datetime',
    params: { location: 'New York', timezone: 'America/New_York' },
  });
  assert.equal(nyc.status, 'success');
  assert.equal(nyc.timezone, 'America/New_York');
});

test('executePythonDateTimeTool uses python-datetime-zoneinfo engine', async () => {
  const res = await executePythonDateTimeTool({ location: 'Tokyo' });
  assert.equal(res.status, 'success');
  assert.equal(res.timezone, 'Asia/Tokyo');
  assert.equal(res.utcOffset, 'UTC+09:00');
  assert.equal(res.engine, 'python-datetime-zoneinfo');

  const delhi = await executePythonDateTimeTool({ location: 'नई दिल्ली' });
  assert.equal(delhi.status, 'success');
  assert.equal(delhi.timezone, 'Asia/Kolkata');
  assert.equal(delhi.engine, 'python-datetime-zoneinfo');
});

test('interpretWmoCode translates Open-Meteo WMO codes to English and Hindi', () => {
  assert.deepEqual(interpretWmoCode(0), { en: 'Clear sky', hi: 'साफ़ आसमान' });
  assert.deepEqual(interpretWmoCode(61), { en: 'Rain', hi: 'वर्षा / बारिश' });
  assert.deepEqual(interpretWmoCode(95), {
    en: 'Thunderstorm',
    hi: 'गरज के साथ आंधी-तूफान',
  });
});

test('LIVE_FUNCTION_DECLARATIONS exposes all live tools including search_youtube, summarize_youtube, fetch_webpage, and device controls', () => {
  const names = LIVE_FUNCTION_DECLARATIONS.map((d) => d.name);
  assert.deepEqual(names, [
    'get_global_datetime',
    'get_global_weather',
    'detect_objects_and_vision',
    'get_currency',
    'search_wikipedia',
    'web_search',
    'get_market_prices',
    'recall_session_memory',
    'calculate_math',
    'fetch_webpage',
    'summarize_youtube',
    'search_youtube',
    'set_device_alarm',
    'control_device_flashlight',
    'adjust_device_settings',
    'get_device_status',
    'browse_device_files',
    'phone_quick_action',
  ]);
  const weatherDecl = LIVE_FUNCTION_DECLARATIONS.find((d) => d.name === 'get_global_weather');
  assert.ok(weatherDecl?.parameters?.required?.includes('location'));
});

test('Tavily API is NEVER called when allowTavily is false or omitted even if TAVILY_API_KEY is set and DDG blocks with 202', async () => {
  const origFetch = globalThis.fetch;
  const origTavilyKey = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = 'tvly-test-key-should-not-fire';
  let tavilyCallCount = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('api.tavily.com')) {
      tavilyCallCount++;
      throw new Error('Tavily must NOT be called when allowTavily is false');
    }
    if (url.includes('html.duckduckgo.com')) {
      return new Response('anomaly', { status: 202 });
    }
    if (url.includes('api.duckduckgo.com')) {
      return new Response(JSON.stringify({ AbstractText: '' }), { status: 200 });
    }
    if (url.includes('bing.com/news/search') || url.includes('bing.com/search')) {
      return new Response(
        `<rss><channel><item><title>India Gold Rate Today 24K Update</title><link>https://example.com/gold</link><description>Gold rises today.</description></item></channel></rss>`,
        { status: 200 }
      );
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  try {
    const res1 = await executeDuckDuckGoSearchTool({ query: 'gold price today india', allowTavily: false });
    assert.equal(tavilyCallCount, 0);
    assert.equal(res1.status, 'success');
    assert.ok(res1.results.length > 0);

    const res2 = await executeChatToolCall('web_search', { query: 'latest india news' });
    assert.equal(tavilyCallCount, 0);
    assert.equal(res2.status, 'success');
  } finally {
    globalThis.fetch = origFetch;
    if (origTavilyKey === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = origTavilyKey;
  }
});

test('sanitizePhoneTarget and buildPhoneQuickActionSpec handle call, whatsapp, sms, email, maps, flashlight, battery, vibrate and block unsafe URIs', async () => {
  assert.equal(sanitizePhoneTarget('+91 98765-43210'), '+919876543210');
  assert.equal(sanitizePhoneTarget('  (555) 123-4567 '), '5551234567');
  assert.equal(sanitizePhoneTarget('abc'), '');

  const callSpec = buildPhoneQuickActionSpec({ action: 'call', target: '+91 98765-43210' });
  assert.equal(callSpec.ok, true);
  assert.equal(callSpec.url, 'tel:+919876543210');

  const waSpec = buildPhoneQuickActionSpec({ action: 'whatsapp', target: '+91 98765 43210', message: 'Namaste Mitra' });
  assert.equal(waSpec.ok, true);
  assert.equal(waSpec.url, 'https://wa.me/919876543210?text=Namaste%20Mitra');
  assert.equal(waSpec.externalTab, true);

  const smsSpec = buildPhoneQuickActionSpec({ action: 'sms', target: '9876543210', message: 'On my way' });
  assert.equal(smsSpec.ok, true);
  assert.equal(smsSpec.url, 'sms:9876543210?body=On%20my%20way');

  const emailSpec = buildPhoneQuickActionSpec({ action: 'email', target: 'user@example.com', message: 'Hello' });
  assert.equal(emailSpec.ok, true);
  assert.equal(emailSpec.url, 'mailto:user%40example.com?body=Hello');

  const mapsSpec = buildPhoneQuickActionSpec({ action: 'maps', target: 'India Gate New Delhi' });
  assert.equal(mapsSpec.ok, true);
  assert.equal(mapsSpec.url, 'https://www.google.com/maps/search/?api=1&query=India%20Gate%20New%20Delhi');

  const torchOff = buildPhoneQuickActionSpec({ action: 'flashlight', target: 'off' });
  assert.equal(torchOff.ok, true);
  assert.equal(torchOff.flashlightState, false);

  const batterySpec = buildPhoneQuickActionSpec({ action: 'battery' });
  assert.equal(batterySpec.ok, true);
  assert.equal(batterySpec.action, 'battery');

  const vibrateSpec = buildPhoneQuickActionSpec({ action: 'vibrate', target: '300' });
  assert.equal(vibrateSpec.ok, true);
  assert.equal(vibrateSpec.action, 'vibrate');

  for (const dangerous of ['javascript:alert(1)', 'data:text/html,<script>', 'vbscript:msgbox(1)', 'file:///etc/passwd']) {
    const blocked = buildPhoneQuickActionSpec({ action: 'maps', target: dangerous });
    assert.equal(blocked.ok, false, `Must reject ${dangerous}`);
  }

  const chatRes = await executeChatToolCall(
    'phone_quick_action',
    {
      action: 'whatsapp',
      target: '+919876543210',
      message: 'Hi',
    },
    { requireConfirmation: false }
  );
  assert.equal(chatRes.status, 'dispatched_to_browser');
  assert.equal(chatRes.phoneQuickAction?.ok, true);
  assert.equal(chatRes.phoneQuickAction?.url, 'https://wa.me/919876543210?text=Hi');
});

test('calculate_math evaluates safe arithmetic via AST parser and blocks arbitrary JS injection', async () => {
  const pct = await executeChatToolCall('calculate_math', { expression: '15% of 2000' });
  assert.equal(pct.status, 'success');
  assert.equal(pct.numericResult, 300);

  const fnExpr = await executeChatToolCall('calculate_math', { expression: 'sqrt(144) + pow(2, 5) * (10 - 7)' });
  assert.equal(fnExpr.status, 'success');
  assert.equal(fnExpr.numericResult, 108);

  const rightAssoc = await executeChatToolCall('calculate_math', { expression: '2 ** 3 ** 2' });
  assert.equal(rightAssoc.status, 'success');
  assert.equal(rightAssoc.numericResult, 512);

  for (const malicious of [
    'process.exit(1)',
    'globalThis.fetch',
    '(new Function("return 42"))()',
    'constructor.constructor("return this")()',
  ]) {
    const blocked = await executeChatToolCall('calculate_math', { expression: malicious });
    assert.equal(blocked.status, 'error', `Must reject injection payload: ${malicious}`);
  }
});

