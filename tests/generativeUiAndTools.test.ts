import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIVE_FUNCTION_DECLARATIONS,
  executeFrankfurterCurrencyTool,
  executeWikipediaTool,
  executeDuckDuckGoSearchTool,
  parseCurrencyPrompt,
  get_currency,
  search_wikipedia,
  web_search,
  get_weather,
} from '../src/lib/liveTools.ts';
import {
  detectInChatArtifacts,
  detectWidgetCategory,
} from '../src/utils/artifactDetector.ts';

test('Generative UI & Tools: detectInChatArtifacts detects ```widget blocks with category classification', () => {
  const sampleMessage = `
यहाँ आपका इंटरएक्टिव ईएमआई कैलकुलेटर तैयार है। इसे स्लाइडर से तुरंत बदलें:

\`\`\`widget:स्मार्ट ईएमआई कैलकुलेटर
<!DOCTYPE html>
<html>
<head><style>body { background: #0c0e14; color: white; }</style></head>
<body>
  <h2>Loan EMI Calculator</h2>
  <input type="range" id="amount" min="10000" max="1000000" value="500000">
  <div id="result">EMI: ₹12,000</div>
</body>
</html>
\`\`\`

कृपया अपनी ज़रूरत के अनुसार लोन राशि सेट करें!
`;

  const { artifacts, cleanedText } = detectInChatArtifacts(sampleMessage);
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].type, 'widget');
  assert.equal(artifacts[0].title, 'स्मार्ट ईएमआई कैलकुलेटर');
  assert.equal(artifacts[0].widgetCategory, 'calculator');
  assert.ok(artifacts[0].rawContent.includes('Loan EMI Calculator'));
  assert.ok(cleanedText.includes('इंटरएक्टिव विजेट: स्मार्ट ईएमआई कैलकुलेटर'));
  // The raw HTML block should be replaced with a clean inline reference
  assert.ok(!cleanedText.includes('<!DOCTYPE html>'));
});

test('Generative UI & Tools: streaming skips unclosed widget fence until done, then recovers EOF widget cleanly', () => {
  const partialWidget = 'Intro text\n```widget:Quick Calc\n<div>123</div>';
  const whileStreaming = detectInChatArtifacts(partialWidget, true);
  assert.equal(whileStreaming.artifacts.length, 0);

  const afterComplete = detectInChatArtifacts(partialWidget, false);
  assert.equal(afterComplete.artifacts.length, 1);
  assert.equal(afterComplete.artifacts[0].title, 'Quick Calc');
});

test('Generative UI & Tools: detectWidgetCategory accurately identifies all six primary categories', () => {
  // 1. Calculator
  assert.equal(
    detectWidgetCategory('function calculateSIP() { const monthly = 5000; }', 'SIP & Mutual Fund Calculator'),
    'calculator'
  );
  // 2. Chart
  assert.equal(
    detectWidgetCategory('<script src="https://cdn.jsdelivr.net/npm/chart.js"></script><canvas id="myChart"></canvas>', 'Monthly Expenses Chart'),
    'chart'
  );
  // 3. Simulation
  assert.equal(
    detectWidgetCategory('<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>', 'Solar System 3D Orbit'),
    'simulation'
  );
  // 4. Game
  assert.equal(
    detectWidgetCategory('let score = 0; let lives = 3; function checkAnswer() {}', 'Trivia Quiz Mini-Game'),
    'game'
  );
  // 5. Map
  assert.equal(
    detectWidgetCategory('<script src="https://unpkg.com/leaflet/dist/leaflet.js"></script><div id="map"></div>', 'Tourist Spots Map Explorer'),
    'map'
  );
  // 6. Productivity
  assert.equal(
    detectWidgetCategory('let timer = null; function startPomodoro() {}', 'Focus Timer & Habit Tracker'),
    'productivity'
  );
});

test('Generative UI & Tools: parseCurrencyPrompt extracts exact amount and currency pairs', () => {
  assert.deepEqual(parseCurrencyPrompt('convert 250 EUR to INR please'), { amount: 250, from: 'EUR', to: 'INR' });
  assert.deepEqual(parseCurrencyPrompt('100 dollar in rupees'), { amount: 100, from: 'USD', to: 'INR' });
  assert.equal(parseCurrencyPrompt('hello how are you'), null);
});

test('Generative UI & Tools: executeFrankfurterCurrencyTool fetches live ECB exchange rates', async () => {
  const result = await executeFrankfurterCurrencyTool({ from: 'USD', to: 'INR,EUR' });
  assert.equal(result.status, 'success');
  assert.equal(result.base, 'USD');
  assert.ok(result.rates.INR > 0, 'INR rate should be positive');
  assert.ok(result.rates.EUR > 0, 'EUR rate should be positive');
  assert.ok(result.date.length >= 10);
});

test('Generative UI & Tools: executeWikipediaTool returns verified extract from REST API', async () => {
  const result = await executeWikipediaTool({ query: 'Isaac Newton' });
  assert.equal(result.status, 'success');
  assert.match(result.title, /Newton/i);
  assert.ok(result.extract.length > 50);
  assert.ok(result.url?.includes('wikipedia.org'));
});

import {
  buildZipBlob,
  buildAndroidApkBundleEntries,
} from '../src/utils/projectPackager.ts';

test('Generative UI & Tools: tool aliases and LIVE_FUNCTION_DECLARATIONS cover weather, currency, wikipedia, search', () => {
  assert.equal(typeof get_currency, 'function');
  assert.equal(typeof search_wikipedia, 'function');
  assert.equal(typeof web_search, 'function');
  assert.equal(typeof get_weather, 'function');
  const names = LIVE_FUNCTION_DECLARATIONS.map((d) => d.name);
  assert.ok(names.includes('get_global_weather'));
  assert.ok(names.includes('get_currency'));
  assert.ok(names.includes('search_wikipedia'));
  assert.ok(names.includes('web_search'));
});

test('Generative UI & Tools: detects CRLF HTML widgets and classifies comparison/animation categories accurately', () => {
  const crlfMsg = "Compare USD vs INR:\r\n```widget:USD vs INR Comparison Bar Chart\r\n<!DOCTYPE html><html><body><canvas id='c'></canvas><script>new Chart(c, { type: 'bar' });</script></body></html>\r\n```";
  const { artifacts } = detectInChatArtifacts(crlfMsg, false);
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].widgetCategory, 'chart');
  assert.equal(
    detectWidgetCategory('requestAnimationFrame(loop); const ctx = canvas.getContext("2d");', 'Pendulum Motion Animation'),
    'simulation'
  );
});

test('Dev Lab Packager: builds valid ZIP archive with Android Capacitor + Gradle APK project entries', async () => {
  const entries = buildAndroidApkBundleEntries({
    appTitle: 'Tattva Expense Tracker',
    htmlContent: '<!DOCTYPE html><html><body><h1>Expense Tracker</h1></body></html>',
    files: [{ path: 'README.txt', language: 'text', content: 'Extra notes' }],
  });
  const names = entries.map((e) => e.name);
  assert.ok(names.includes('www/index.html'));
  assert.ok(names.includes('capacitor.config.json'));
  assert.ok(names.includes('android/app/src/main/AndroidManifest.xml'));
  assert.ok(names.includes('android/app/build.gradle'));
  assert.ok(names.includes('README_BUILD_APK.md'));

  const zipBlob = buildZipBlob(entries);
  const bytes = new Uint8Array(await zipBlob.arrayBuffer());
  assert.equal(bytes[0], 0x50); // 'P'
  assert.equal(bytes[1], 0x4b); // 'K'
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);
});

import { SUPPORTED_CODING_MODELS } from '../src/components/DevelopmentLab.tsx';
import {
  routeAutoHybridCascade,
  isImageEditingIntent,
  isImageAnalysisIntent,
  isImageGenerationIntent,
} from '../src/lib/cascadeManager.ts';
import { executeChatToolCall } from '../src/lib/liveTools.ts';

test('Development Labs: provides top-tier supported coding models for real coding', () => {
  const modelIds = SUPPORTED_CODING_MODELS.map((m) => m.id);
  assert.ok(modelIds.includes('poolside/laguna-xs-2.1'), 'Must include Laguna XS 2.1 Frontier Code');
  assert.ok(modelIds.includes('openai/gpt-oss-120b'), 'Must include GPT-OSS 120B Full-Stack');
  assert.ok(modelIds.includes('openai/gpt-oss-20b'), 'Must include GPT-OSS 20B Fast Code');
  assert.ok(modelIds.includes('gemini-4-hydrogen'), 'Must include Gemini 4 Hydrogen Deep Thinking');
  assert.ok(modelIds.includes('moonshotai/kimi-k3.1-pro'), 'Must include Kimi K3.1 Pro 1M Context');
  assert.ok(modelIds.includes('nvidia/nemotron-3-ultra-550b-a55b'), 'Must include Nemotron 3 Ultra 550B');
});

test('Auto Hybrid Cascade: distinguishes IMAGE_ANALYSIS, IMAGE_EDITING, and IMAGE_GENERATION accurately', () => {
  // 1. Image + Question / Explain / OCR -> IMAGE_ANALYSIS (must NOT hijack to IMAGE_EDITING!)
  assert.equal(isImageAnalysisIntent('इस फोटो में क्या है?', true), true);
  assert.equal(isImageEditingIntent('इस फोटो में क्या है?', true), false);
  assert.equal(routeAutoHybridCascade('इस फोटो में क्या है?', true, false, 'auto').intent, 'IMAGE_ANALYSIS');

  assert.equal(routeAutoHybridCascade('What is written here? Explain this diagram', true, false, 'auto').intent, 'IMAGE_ANALYSIS');
  assert.equal(routeAutoHybridCascade('Analyze this chart and tell me the key findings', true, false, 'auto').intent, 'IMAGE_ANALYSIS');
  assert.equal(routeAutoHybridCascade('', true, false, 'auto').intent, 'IMAGE_ANALYSIS');

  // 2. Image + Explicit Edit / Modify / Remove / Change -> IMAGE_EDITING
  assert.equal(isImageEditingIntent('change the background to snowy mountains', true), true);
  assert.equal(routeAutoHybridCascade('change the background to snowy mountains', true, false, 'auto').intent, 'IMAGE_EDITING');
  assert.equal(routeAutoHybridCascade('इस फोटो को एडिट करके बैकग्राउंड हटाओ', true, false, 'auto').intent, 'IMAGE_EDITING');
  assert.equal(routeAutoHybridCascade('make it look like anime cyberpunk neon', true, false, 'auto').intent, 'IMAGE_EDITING');

  // 3. No image + Generation command -> IMAGE_GENERATION
  assert.equal(isImageGenerationIntent('एक सुनहरे जंगल में शेर की तस्वीर बनाओ', false), true);
  assert.equal(routeAutoHybridCascade('एक सुनहरे जंगल में शेर की तस्वीर बनाओ', false, false, 'auto').intent, 'IMAGE_GENERATION');
  assert.equal(routeAutoHybridCascade('generate an image of a futuristic flying car over Mumbai', false, false, 'auto').intent, 'IMAGE_GENERATION');
});

test('DuckDuckGo & Chat Tool Calling: fetches live organic web search results and executes tools cleanly', async () => {
  const searchRes = await executeDuckDuckGoSearchTool({ query: 'India cricket team captain 2026' });
  assert.equal(searchRes.status, 'success');
  assert.ok(Array.isArray(searchRes.results) && searchRes.results.length > 0, 'DuckDuckGo must return at least 1 live organic or wiki result');
  assert.ok(searchRes.results[0].url && searchRes.results[0].title);

  const dt = await executeChatToolCall('get_global_datetime', JSON.stringify({ timezone: 'Asia/Kolkata' }));
  assert.equal(dt.status, 'success');
  assert.equal(dt.timezone, 'Asia/Kolkata');

  const cur = await executeChatToolCall('get_currency', JSON.stringify({ amount: 100, from: 'USD', to: 'INR' }));
  assert.equal(cur.status, 'success');
  assert.ok((cur.converted?.INR ?? 0) > 100);
});

import { resolveFluxDimensions } from '../src/lib/nvidiaGateway.ts';

test('NVIDIA Flux Image Studio: resolves crisp dimensions for 1:1, 16:9, 9:16, 4:3, and 3:4 aspect ratios', () => {
  assert.deepEqual(resolveFluxDimensions('1:1'), { width: 1024, height: 1024 });
  assert.deepEqual(resolveFluxDimensions('16:9'), { width: 1280, height: 768 });
  assert.deepEqual(resolveFluxDimensions('9:16'), { width: 768, height: 1280 });
  assert.deepEqual(resolveFluxDimensions('4:3'), { width: 1152, height: 896 });
  assert.deepEqual(resolveFluxDimensions('3:4'), { width: 896, height: 1152 });
});
