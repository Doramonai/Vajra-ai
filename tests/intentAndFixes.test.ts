import test from 'node:test';
import assert from 'node:assert/strict';

import { isImageGenerationIntent, shouldTriggerImageGenerationFromDecision } from '../src/lib/intentDetection.ts';
import { routeAutoHybridCascade, routeAutoHybridCascadeAsync } from '../src/lib/cascadeManager.ts';
import { toSafeIsoHeader } from '../src/lib/firebase.ts';

test('isImageGenerationIntent triggers on explicit image/art prompts across English, Hindi, and Hinglish and semantic gate fails safe', () => {
  // Noun-only description without an explicit request must NOT trigger local fallback regex
  assert.equal(isImageGenerationIntent('A majestic Royal Bengal Tiger with glowing amber eyes and fierce stripes in a dense moonlit Indian forest'), false);
  assert.equal(isImageGenerationIntent('Generate an image of a futuristic cyber robot in neon city at night'), true);
  assert.equal(isImageGenerationIntent('चित्र बनाओ हिमालय के पहाड़ों पर सुंदर सूर्यास्त का'), true);
  assert.equal(isImageGenerationIntent('Draw a peaceful village morning scene'), true);
  assert.equal(isImageGenerationIntent('ek cute cat ki photo banao'), true);

  // Semantic output-artifact gating rule
  assert.equal(shouldTriggerImageGenerationFromDecision({ route: 'IMAGE_GENERATION', requestedOutput: 'image', confidence: 0.92 }), true);
  assert.equal(shouldTriggerImageGenerationFromDecision({ route: 'IMAGE_GENERATION', requestedOutput: 'image', confidence: 0.6 }), false);
  assert.equal(shouldTriggerImageGenerationFromDecision({ route: 'TEXT_CHAT', requestedOutput: 'text', confidence: 0.99 }), false);
  assert.equal(shouldTriggerImageGenerationFromDecision(null, { explicitUiAction: true }), true);
});

test('isImageGenerationIntent does NOT hijack chat, coding, email, planning, or 3D animation prompts', () => {
  assert.equal(isImageGenerationIntent('Create a React todo app'), false);
  assert.equal(isImageGenerationIntent('Generate SQL query to find top customers'), false);
  assert.equal(isImageGenerationIntent('Create an email to my manager'), false);
  assert.equal(isImageGenerationIntent('Generate a study plan for CBSE Class 12'), false);
  assert.equal(isImageGenerationIntent('A beautiful poem about autumn rain'), false);
  assert.equal(isImageGenerationIntent('Create an image uploader component in React'), false);
  assert.equal(isImageGenerationIntent('Explain how transformers work'), false);
  assert.equal(isImageGenerationIntent('Create a 3D solar system animation with Three.js'), false);
  assert.equal(isImageGenerationIntent('3D एनिमेशन बनाओ'), false);
});

test('routeAutoHybridCascade classifies ANIMATION_3D, APP_BUILD, CALCULATION, LIVE_DATA_SEARCH, IMAGE_EDITING, and IMAGE_ANALYSIS', () => {
  assert.equal(routeAutoHybridCascade('Create a 3D orbital animation in Three.js', false, false, 'auto').intent, 'ANIMATION_3D');
  assert.equal(routeAutoHybridCascade('Build a full-stack task manager web app', false, false, 'auto').intent, 'APP_BUILD');
  assert.equal(routeAutoHybridCascade('Calculate EMI for 10 lakh loan at 9% for 5 years', false, false, 'auto').intent, 'CALCULATION');
  assert.equal(routeAutoHybridCascade('245 * 18', false, false, 'auto').intent, 'CALCULATION');
  assert.equal(routeAutoHybridCascade('आज भारत में सोने का भाव क्या है?', false, false, 'auto').intent, 'LIVE_DATA_SEARCH');
  assert.equal(routeAutoHybridCascade('Change the background to golden sunset', true, false, 'auto').intent, 'IMAGE_EDITING');
  assert.equal(routeAutoHybridCascade('इस फोटो में क्या लिखा है?', true, false, 'auto').intent, 'IMAGE_ANALYSIS');
});

test('toSafeIsoHeader strips non-ISO-8859-1 characters safely to prevent fetch TypeError', () => {
  assert.equal(toSafeIsoHeader('  AIzaSy123_validKey  '), 'AIzaSy123_validKey');
  assert.equal(toSafeIsoHeader('key-with-“smart”-quotes-नमस्ते'), 'key-with-smart-quotes-');
  assert.equal(toSafeIsoHeader(null), '');
  assert.equal(toSafeIsoHeader(undefined), '');
});

import {
  NVIDIA_IMAGE_EDIT_MODELS,
  editNvidiaFluxKontextImage,
  wrapGenerationPromptWithRealism,
  GENERATION_PHOTOREALISTIC_SUFFIX,
  stripGenerationCommandPrefix,
  enhanceImagePromptWithNvidia,
} from '../src/lib/nvidiaGateway.ts';
import {
  CLOUDFLARE_IMAGE_EDIT_MODELS,
  CLOUDFLARE_TEXT_TO_IMAGE_MODELS,
  CLOUDFLARE_CHAT_MODELS,
  CLOUDFLARE_VISION_MODELS,
  CLOUDFLARE_EMBEDDING_MODELS,
  CLOUDFLARE_RERANKER_MODELS,
  CLOUDFLARE_STT_MODELS,
  CLOUDFLARE_TTS_MODELS,
  CLOUDFLARE_SECURITY_MODELS,
  buildStrictCloudflareEditPrompt,
  resolveAspectPreservedFluxDimensions,
  buildCloudflareAiUrl,
  buildCloudflareOpenAiChatUrl,
  extractCloudflareErrorMessage,
  callCloudflareChatModel,
  editCloudflareImage,
  generateCloudflareImage,
  isCloudflareQuotaError,
  isCloudflareDailyQuotaExhausted,
  clearCloudflareQuotaCooldown,
  resolveCloudflareCredentials,
} from '../src/lib/cloudflareGateway.ts';
import {
  AVAILABLE_MODELS,
  SPECIALIZED_SYSTEM_MODELS,
  BACKGROUND_ONLY_MODEL_IDS,
} from '../src/lib/models.ts';
import { liteLLMRouter, LITELLM_MODEL_LIST } from '../src/lib/litellmRouter.ts';

test('wrapGenerationPromptWithRealism passes exact user prompt cleanly without forcing DSLR or graphic wrappers', () => {
  const once = wrapGenerationPromptWithRealism('  Portrait of an artisan potter in Jaipur  ');
  assert.equal(once, 'Portrait of an artisan potter in Jaipur');
  assert.equal(once.includes('35mm full-frame DSLR'), false);
  assert.equal(wrapGenerationPromptWithRealism(once), once);

  assert.equal(wrapGenerationPromptWithRealism('Anime cyberpunk warrior under neon rain'), 'Anime cyberpunk warrior under neon rain');
  assert.equal(wrapGenerationPromptWithRealism('Minimalist coffee shop logo on white background'), 'Minimalist coffee shop logo on white background');
  assert.equal(wrapGenerationPromptWithRealism('3D render of a glossy emerald crystal'), '3D render of a glossy emerald crystal');
  assert.equal(wrapGenerationPromptWithRealism('Oil painting of snow peaks at dawn'), 'Oil painting of snow peaks at dawn');
  assert.equal(wrapGenerationPromptWithRealism('Pixel art medieval castle'), 'Pixel art medieval castle');
  assert.equal(wrapGenerationPromptWithRealism('Vector art geometric mountain'), 'Vector art geometric mountain');
});

test('editNvidiaFluxKontextImage excludes deprecated flux_1-kontext-dev and never falls back to text-to-image', async () => {
  assert.deepEqual(
    NVIDIA_IMAGE_EDIT_MODELS.map((m) => m.id),
    [
      'black-forest-labs/flux-3-image-klein',
      'black-forest-labs/flux.2-klein-4b',
    ]
  );

  const calledUrls: string[] = [];
  const calledPayloads: Array<Record<string, any>> = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    calledUrls.push(url);
    if (init?.body && typeof init.body === 'string') {
      calledPayloads.push(JSON.parse(init.body));
    }
    return new Response('model busy', { status: 503 });
  }) as typeof fetch;

  try {
    const refDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const failRes = await editNvidiaFluxKontextImage(
      'Strict In-Context Image Edit: Change shirt color to navy blue',
      refDataUrl,
      'nvapi-test-key',
      '1:1'
    );

    assert.equal(failRes.imageUrl, undefined);
    assert.ok(failRes.error && failRes.error.includes('flux-3-image-klein'));
    assert.deepEqual(calledUrls, [
      'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein',
      'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.2-klein-4b',
    ]);
    for (const payload of calledPayloads) {
      assert.equal(payload.image, refDataUrl);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloudflare Workers AI model cascades enforce verified active free-tier allowlist and exclude deprecated/paid models', () => {
  assert.deepEqual(
    CLOUDFLARE_IMAGE_EDIT_MODELS.map((m) => m.id),
    [
      '@cf/black-forest-labs/flux-2-klein-9b',
      '@cf/black-forest-labs/flux-2-klein-4b',
      '@cf/black-forest-labs/flux-2-dev',
    ]
  );

  assert.deepEqual(
    CLOUDFLARE_TEXT_TO_IMAGE_MODELS.map((m) => m.id),
    [
      '@cf/black-forest-labs/flux-2-klein-9b',
      '@cf/leonardo/lucid-origin',
      '@cf/black-forest-labs/flux-2-klein-4b',
      '@cf/leonardo/phoenix-1.0',
      '@cf/black-forest-labs/flux-1-schnell',
    ]
  );
  assert.equal(CLOUDFLARE_TEXT_TO_IMAGE_MODELS[4].buildPayload('A mountain sunset', '1:1').steps, 4);

  assert.deepEqual([...CLOUDFLARE_CHAT_MODELS], [
    '@cf/zai-org/glm-4.7-flash',
    '@cf/qwen/qwen2.5-coder-32b-instruct',
    '@cf/qwen/qwen3.8-27b',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    '@cf/openai/gpt-oss-120b',
    '@cf/openai/gpt-oss-20b',
    '@cf/google/gemma-4-26b-a4b-it',
    '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    '@cf/ibm-granite/granite-4.0-h-micro',
    '@cf/aisingapore/gemma-sea-lion-v4-27b-it',
    '@cf/mistralai/mistral-small-3.1-24b-instruct',
  ]);

  assert.deepEqual([...CLOUDFLARE_VISION_MODELS], [
    '@cf/google/gemma-4-26b-a4b-it',
    '@cf/meta/llama-3.2-11b-vision-instruct',
    '@cf/meta/llama-4-scout-17b-16e-instruct',
    '@cf/moondream/moondream3.1-9B-A2B',
    '@cf/mistralai/mistral-small-3.1-24b-instruct',
    '@cf/qwen/qwen3.8-27b',
  ]);

  assert.deepEqual([...CLOUDFLARE_EMBEDDING_MODELS], [
    '@cf/google/embeddinggemma-2',
    '@cf/baai/bge-m3',
    '@cf/baai/bge-large-en-v1.5',
    '@cf/qwen/qwen3-embedding-0.6b',
    '@cf/google/embeddinggemma-300m',
  ]);
  assert.deepEqual([...CLOUDFLARE_RERANKER_MODELS], ['@cf/baai/bge-reranker-base']);
  assert.deepEqual([...CLOUDFLARE_STT_MODELS], [
    '@cf/openai/whisper-large-v3-turbo',
    '@cf/openai/whisper',
    '@cf/deepgram/nova-3',
  ]);
  assert.deepEqual([...CLOUDFLARE_TTS_MODELS], [
    '@cf/deepgram/aura-2-en',
    '@cf/deepgram/aura-2-es',
    '@cf/deepgram/aura-1',
  ]);
  assert.deepEqual([...CLOUDFLARE_SECURITY_MODELS], ['@cf/meta/llama-guard-3-8b']);

  const allModelsJoined = [
    ...CLOUDFLARE_IMAGE_EDIT_MODELS.map((m) => m.id),
    ...CLOUDFLARE_TEXT_TO_IMAGE_MODELS.map((m) => m.id),
    ...CLOUDFLARE_CHAT_MODELS,
    ...CLOUDFLARE_VISION_MODELS,
    ...CLOUDFLARE_EMBEDDING_MODELS,
    ...CLOUDFLARE_RERANKER_MODELS,
    ...CLOUDFLARE_STT_MODELS,
    ...CLOUDFLARE_TTS_MODELS,
    ...CLOUDFLARE_SECURITY_MODELS,
  ].join('\n');

  for (const banned of [
    'deepseek-v4',
    'qwen3-30b-a3b-fp8',
    'glm-5.3-flash',
    'inkling-2-small',
    'llama-3.2-3b-instruct',
    'qwq-32b',
    'kimi-k2.6',
    'glm-5.2',
    'deepseek-r1-distill-qwen-32b',
    'stable-diffusion-xl-base-1.0',
    'stable-diffusion-xl-lightning',
    'whisper-tiny-en',
    'melotts',
  ]) {
    assert.equal(allModelsJoined.includes(banned), false, `Must NOT include banned/deprecated model ${banned}`);
  }
});

test('buildStrictCloudflareEditPrompt and resolveCloudflareCredentials behave deterministically', () => {
  const prompt = buildStrictCloudflareEditPrompt('  Change background to snowy mountains  ');
  assert.equal(prompt, 'Change background to snowy mountains');

  const invalid = resolveCloudflareCredentials('bad id with spaces', 'short');
  assert.equal(invalid.source, 'none');

  const validCustom = resolveCloudflareCredentials('acct_1234567890abcdef', 'token_1234567890abcdef');
  assert.equal(validCustom.source, 'custom');
  assert.equal(
    buildCloudflareAiUrl(validCustom.accountId, '@cf/black-forest-labs/flux-2-klein-9b'),
    'https://api.cloudflare.com/client/v4/accounts/acct_1234567890abcdef/ai/run/@cf/black-forest-labs/flux-2-klein-9b'
  );
});

test('editCloudflareImage sends multipart FormData (input_image_0) strictly across FLUX.2 edit cascade without text-to-image fallback', async () => {
  clearCloudflareQuotaCooldown();
  const calls: Array<{ url: string; isFormData: boolean; hasInputImage?: boolean; steps?: FormDataEntryValue | null; width?: FormDataEntryValue | null; height?: FormDataEntryValue | null }> = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData;
    const entry: { url: string; isFormData: boolean; hasInputImage?: boolean; steps?: FormDataEntryValue | null; width?: FormDataEntryValue | null; height?: FormDataEntryValue | null } = {
      url,
      isFormData,
    };
    if (isFormData) {
      const fd = init!.body as FormData;
      entry.hasInputImage = fd.get('input_image_0') !== null;
      entry.steps = fd.get('steps');
      entry.width = fd.get('width');
      entry.height = fd.get('height');
    }
    calls.push(entry);
    return new Response('upstream busy', { status: 503 });
  }) as typeof fetch;

  try {
    const creds = { accountId: 'acct_test_12345678', apiToken: 'tok_test_1234567890', source: 'custom' as const };
    const cleanB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const result = await editCloudflareImage(
      buildStrictCloudflareEditPrompt('Add sunglasses'),
      `data:image/png;base64,${cleanB64}`,
      'image/png',
      creds,
      '1:1'
    );

    assert.equal(result.imageUrl, undefined);
    assert.ok(result.error && result.error.includes('@cf/black-forest-labs/flux-2-klein-4b'));
    assert.equal(calls.length, 3);
    assert.ok(calls[0].url.endsWith('@cf/black-forest-labs/flux-2-klein-4b'));
    assert.ok(calls[1].url.endsWith('@cf/black-forest-labs/flux-2-klein-9b'));
    assert.ok(calls[2].url.endsWith('@cf/black-forest-labs/flux-2-dev'));
    assert.equal(calls[0].isFormData, true);
    assert.equal(calls[0].hasInputImage, true);
    assert.equal(calls[1].isFormData, true);
    assert.equal(calls[1].hasInputImage, true);
    assert.equal(calls[2].isFormData, true);
    assert.equal(calls[2].hasInputImage, true);
    assert.equal(calls[2].steps, '25');

    // Verify high_detail mode tries ONLY flux-2-klein-9b -> flux-2-dev (never downgrades to 4b inside Cloudflare) and preserves source aspect dimensions
    calls.length = 0;
    await editCloudflareImage(
      buildStrictCloudflareEditPrompt('Restore portrait face and sharpen brand logo text'),
      `data:image/png;base64,${cleanB64}`,
      'image/png',
      creds,
      'match_input_image',
      'high_detail',
      { sourceWidth: 1600, sourceHeight: 900 }
    );
    assert.equal(calls.length, 2);
    assert.ok(calls[0].url.endsWith('@cf/black-forest-labs/flux-2-klein-9b'));
    assert.ok(calls[1].url.endsWith('@cf/black-forest-labs/flux-2-dev'));
    assert.equal(calls[0].width, '1024');
    assert.equal(calls[0].height, '576');
  } finally {
    globalThis.fetch = originalFetch;
    clearCloudflareQuotaCooldown();
  }
});

test('Cloudflare daily 10,000-neuron HTTP 429 quota shield activates cooldown immediately and skips subsequent retries', async () => {
  clearCloudflareQuotaCooldown();
  let fetchCount = 0;
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async () => {
    fetchCount++;
    return new Response(
      JSON.stringify({
        success: false,
        errors: [{ code: 4006, message: 'You have used up your daily free allocation of 10,000 neurons. Please upgrade to Cloudflare Paid plan.' }],
      }),
      { status: 429, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const creds = { accountId: 'acct_quota_99999999', apiToken: 'tok_quota_9999999999', source: 'custom' as const };
    assert.equal(isCloudflareQuotaError(429, 'You have used up your daily free allocation of 10,000 neurons'), true);
    assert.equal(isCloudflareQuotaError(429, 'Rate limit exceeded for 10 seconds'), false);

    const firstAttempt = await generateCloudflareImage('A mountain lake at sunrise', creds, '16:9');
    assert.equal(firstAttempt.imageUrl, undefined);
    assert.equal(fetchCount, 1);
    assert.equal(isCloudflareDailyQuotaExhausted(creds.accountId), true);

    const secondAttempt = await generateCloudflareImage('A forest cabin', creds, '1:1');
    assert.equal(secondAttempt.imageUrl, undefined);
    assert.equal(fetchCount, 1);

    clearCloudflareQuotaCooldown(creds.accountId);
    assert.equal(isCloudflareDailyQuotaExhausted(creds.accountId), false);
  } finally {
    globalThis.fetch = originalFetch;
    clearCloudflareQuotaCooldown();
  }
});

test('AVAILABLE_MODELS and SPECIALIZED_SYSTEM_MODELS expose Cloudflare + Groq Qwen 3.8 Vision while isolating image/background models', () => {
  const selectableIds = new Set(AVAILABLE_MODELS.map((m) => m.id));
  for (const expectedSelectable of [
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'qwen/qwen3.8-27b',
    '@cf/google/gemma-4-26b-a4b-it',
    '@cf/qwen/qwen3.8-27b',
    '@cf/openai/gpt-oss-120b',
    '@cf/openai/gpt-oss-20b',
    '@cf/qwen/qwen2.5-coder-32b-instruct',
    '@cf/zai-org/glm-4.7-flash',
    '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    '@cf/ibm-granite/granite-4.0-h-micro',
    '@cf/aisingapore/gemma-sea-lion-v4-27b-it',
    '@cf/meta/llama-4-scout-17b-16e-instruct',
    '@cf/mistralai/mistral-small-3.1-24b-instruct',
    '@cf/meta/llama-3.2-11b-vision-instruct',
    '@cf/moondream/moondream3.1-9B-A2B',
  ]) {
    assert.equal(selectableIds.has(expectedSelectable), true, `Missing selectable model ${expectedSelectable}`);
  }
  const qwen38 = AVAILABLE_MODELS.find((m) => m.id === 'qwen/qwen3.8-27b');
  assert.equal(qwen38?.supportsVision, true);

  const expectedHeavyWarning = 'High-Power / Heavy Model — अधिक ताकतवर मॉडल, यह ज़्यादा क्रेडिट (Neurons) खर्च करेगा।';
  for (const heavyId of [
    '@cf/qwen/qwen3.8-27b',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    '@cf/openai/gpt-oss-120b',
  ]) {
    const item = AVAILABLE_MODELS.find((m) => m.id === heavyId);
    assert.equal(item?.desc, expectedHeavyWarning, `Missing heavy-model Neuron warning on ${heavyId}`);
  }
  for (const heavyImgId of [
    '@cf/black-forest-labs/flux-2-klein-9b',
    '@cf/black-forest-labs/flux-2-dev',
  ]) {
    const spec = SPECIALIZED_SYSTEM_MODELS.find((m) => m.id === heavyImgId);
    assert.equal(spec?.desc, expectedHeavyWarning, `Missing heavy-model Neuron warning on ${heavyImgId}`);
  }

  for (const bgExpected of [
    '@cf/black-forest-labs/flux-2-klein-9b',
    '@cf/black-forest-labs/flux-1-schnell',
    '@cf/deepgram/aura-2-en',
    '@cf/deepgram/aura-2-es',
    '@cf/deepgram/aura-1',
    '@cf/meta/llama-guard-3-8b',
    '@cf/openai/whisper-large-v3-turbo',
    '@cf/deepgram/nova-3',
    '@cf/google/embeddinggemma-2',
    '@cf/baai/bge-m3',
    '@cf/baai/bge-large-en-v1.5',
    '@cf/qwen/qwen3-embedding-0.6b',
    '@cf/baai/bge-reranker-base',
  ]) {
    assert.equal(BACKGROUND_ONLY_MODEL_IDS.has(bgExpected), true, `Missing background model ${bgExpected}`);
    assert.equal(selectableIds.has(bgExpected), false, `Image/background model ${bgExpected} must NOT be in chat picker`);
  }

  for (const spec of SPECIALIZED_SYSTEM_MODELS) {
    assert.equal(spec.userSelectableInChat, false);
  }
});

test('liteLLMRouter enforces exact tier priorities for general-chat and image-analysis', () => {
  const providerByModel = new Map<string, string>();
  for (const cfg of LITELLM_MODEL_LIST) {
    if (!providerByModel.has(cfg.litellm_params.model)) {
      providerByModel.set(cfg.litellm_params.model, cfg.litellm_params.provider);
    }
  }

  const chatOrder = liteLLMRouter
    .getEligibleModels('general-chat', 'auto')
    .map((id) => providerByModel.get(id));
  const firstChatTierSequence = chatOrder.filter((p, idx) => idx === 0 || p !== chatOrder[idx - 1]);
  assert.deepEqual(firstChatTierSequence, ['groq', 'nvidia', 'gemini', 'cloudflare', 'openrouter', 'sarvam']);

  const visionOrder = liteLLMRouter
    .getEligibleModels('image-analysis', 'auto')
    .map((id) => providerByModel.get(id));
  const firstVisionTierSequence = visionOrder.filter((p, idx) => idx === 0 || p !== visionOrder[idx - 1]);
  assert.deepEqual(firstVisionTierSequence, ['nvidia', 'groq', 'cloudflare', 'gemini', 'openrouter', 'sarvam']);
});

import { executeCalculateMathTool, executeChatToolCall } from '../src/lib/liveTools.ts';
import { registerSessionFile, getSessionFiles } from '../src/db/store.ts';
import { apiHealthManager } from '../src/lib/apiHealthManager.ts';

test('executeCalculateMathTool evaluates arithmetic, math functions, and percentage expressions accurately', () => {
  const r1 = executeCalculateMathTool('(2500 * 1.18) + sqrt(144)');
  assert.equal(r1.status, 'success');
  assert.equal(r1.result, 2962);

  const r2 = executeCalculateMathTool('20% of 1500');
  assert.equal(r2.status, 'success');
  assert.equal(r2.result, 300);

  const invalid = executeCalculateMathTool('process.exit(1)');
  assert.equal(invalid.status, 'error');
});

test('executeChatToolCall recovers malformed JSON arguments cleanly instead of collapsing to {}', async () => {
  const trailingCommaOut = await executeChatToolCall('calculate_math', '{"expression": "12 * 8",}');
  assert.equal(trailingCommaOut.status, 'success');
  assert.equal(trailingCommaOut.result, 96);

  const unclosedBraceOut = await executeChatToolCall('calculate_math', '{"expression": "100 + 25"');
  assert.equal(unclosedBraceOut.status, 'success');
  assert.equal(unclosedBraceOut.result, 125);
});

test('registerSessionFile + recall_session_memory tool preserve uploaded documents across 50+ turns', async () => {
  const convId = `test-conv-55-turns-${Date.now()}`;
  await registerSessionFile({
    conversationId: convId,
    userId: 'test-user',
    fileName: 'project_budget_q4.pdf',
    mimeType: 'application/pdf',
    summary: 'Q4 budget total is Rs 18,45,000 with cloud infrastructure cap Rs 4,20,000.',
    fullText: 'Quarterly Budget Report Q4 2026. Total allocation: Rs 18,45,000. Cloud infrastructure allocation: Rs 4,20,000. Marketing: Rs 3,10,000. Secret audit token: DELTA-9942.',
  });

  const activeFiles = await getSessionFiles(convId, 'test-user');
  assert.equal(activeFiles.length, 1);
  assert.equal(activeFiles[0].fileName, 'project_budget_q4.pdf');

  const recallRes = await executeChatToolCall(
    'recall_session_memory',
    { query: 'Q4 budget total and audit token' },
    { conversationId: convId, userId: 'test-user' }
  );
  assert.equal(recallRes.status, 'success');
  assert.ok(recallRes.files.length >= 1);
  assert.ok(JSON.stringify(recallRes).includes('18,45,000'));
});

test('callCloudflareChatModel targets OpenAI /ai/v1/chat/completions, parses CF errors, retries clean payload, and adapts Moondream schema', async () => {
  assert.equal(
    buildCloudflareOpenAiChatUrl('39db12e8d7be2453f7d6209fbfaf8715'),
    'https://api.cloudflare.com/client/v4/accounts/39db12e8d7be2453f7d6209fbfaf8715/ai/v1/chat/completions'
  );
  assert.equal(
    extractCloudflareErrorMessage(JSON.stringify({ success: false, errors: [{ code: 7003, message: 'No route for model' }] })),
    'No route for model'
  );

  const calls: Array<{ url: string; body: Record<string, any> }> = [];
  const originalFetch = globalThis.fetch;
  let attempt = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    attempt += 1;
    const url = typeof input === 'string' ? input : input.toString();
    const body = JSON.parse(String(init?.body || '{}'));
    calls.push({ url, body });
    if (url.includes('moondream3.1-9B-A2B')) {
      return new Response(JSON.stringify({ success: true, result: { answer: 'A red apple on a wooden table.' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (attempt === 1) {
      return new Response(JSON.stringify({ errors: [{ message: 'tools not supported' }] }), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const res = await callCloudflareChatModel(
      '@cf/google/gemma-4-26b-a4b-it',
      [{ role: 'user', content: 'Namaste' }],
      { accountId: '39db12e8d7be2453f7d6209fbfaf8715', apiToken: 'cfut_test_token_123456', source: 'custom' },
      { temperature: 0.65, tools: [{ type: 'function', function: { name: 'test' } }], stream: false }
    );
    assert.equal(res.status, 200);
    assert.equal(calls.length, 2);
    assert.ok(calls[0].url.endsWith('/ai/v1/chat/completions'));
    assert.ok(Array.isArray(calls[0].body.tools));
    assert.equal(calls[1].body.tools, undefined);
    assert.equal(calls[1].body.temperature, 0.65);
    assert.equal(calls[1].body.model, '@cf/google/gemma-4-26b-a4b-it');

    const moonRes = await callCloudflareChatModel(
      '@cf/moondream/moondream3.1-9B-A2B',
      [{ role: 'user', content: [{ type: 'text', text: 'What is in this photo?' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }] }],
      { accountId: '39db12e8d7be2453f7d6209fbfaf8715', apiToken: 'cfut_test_token_123456', source: 'custom' },
      { stream: true }
    );
    assert.equal(moonRes.status, 200);
    const moonCall = calls[2];
    assert.ok(moonCall.url.endsWith('/ai/run/@cf/moondream/moondream3.1-9B-A2B'));
    assert.equal(moonCall.body.task, 'query');
    assert.equal(moonCall.body.question, 'What is in this photo?');
    assert.equal(moonCall.body.image, 'data:image/png;base64,AAA');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OpenRouter :free models are registered and sk-or-v1 secrets are redacted by apiHealthManager', () => {
  const selectableIds = new Set(AVAILABLE_MODELS.map((m) => m.id));
  for (const orId of [
    'openrouter/free',
    'nvidia/nemotron-3.5-super-vl:free',
    'google/gemma-4-31b-it:free',
    'google/gemma-4-26b-a4b-it:free',
    'z-ai/glm-5.3:free',
    'nvidia/nemotron-3.5-lightning:free',
    'recursive/flint-v1.1:free',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
  ]) {
    assert.equal(selectableIds.has(orId), true, `Missing OpenRouter free model ${orId}`);
  }
  assert.equal(selectableIds.has('meta/muse-ember-1.1:free'), false);
  assert.equal(selectableIds.has('scaledown/toolcall:free'), false);
  assert.equal(selectableIds.has('qwen/qwen3.8-27b:free'), false);
  assert.equal(selectableIds.has('~recursive/flint-latest:free'), false);
  assert.equal(selectableIds.has('@cf/swiss-ai/apertus-v1.5-8b'), false);

  const fakeOrKey = 'sk-or-v1-abc123def456ghi789jkl012mno345pqr678';
  apiHealthManager.recordFailure('openrouter', 'openrouter/free', `Auth failed for ${fakeOrKey}`, 401);
  const snap = JSON.stringify(apiHealthManager.getSnapshot());
  assert.equal(snap.includes(fakeOrKey), false);
  apiHealthManager.resetTransientErrors();
});

test('executeDuckDuckGoSearchTool avoids misleading policy errors and falls back to Google/Bing News RSS cleanly', async () => {
  const { executeDuckDuckGoSearchTool } = await import('../src/lib/liveTools.ts');
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('html.duckduckgo.com')) {
      return new Response('Unfortunately, bots use DuckDuckGo too. anomaly-modal', { status: 202 });
    }
    if (url.includes('news.google.com/rss')) {
      return new Response(
        `<rss><channel><item><title>India Tech Summit Updates - The Hindu</title><link>https://example.com/news-1</link><pubDate>${new Date().toUTCString()}</pubDate><source>The Hindu</source><description>Major updates announced today.</description></item></channel></rss>`,
        { status: 200, headers: { 'Content-Type': 'application/xml' } }
      );
    }
    return new Response('<rss><channel></channel></rss>', { status: 200, headers: { 'Content-Type': 'application/xml' } });
  }) as typeof fetch;

  try {
    const out: any = await executeDuckDuckGoSearchTool({
      query: 'today India news',
      allowTavily: false,
      strictNews24h: true,
    });
    assert.equal(out.status, 'success');
    assert.equal('tavilyBlockedByPolicy' in out, false);
    assert.equal('duckduckgoBlockedByCaptcha' in out, false);
    assert.equal(out.freeNewsFeedsActive, true);
    assert.equal(out.freeRssFallbackActive, true);
    assert.equal(out.tavilyEnabled, false);
    assert.ok(out.results.length >= 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

import {
  prepareRunnableHtmlDocument,
  prepareInteractiveWidgetHtml,
  transformBrowserJsxCode,
} from '../src/utils/widgetRuntime.ts';

test('widgetRuntime auto-injects D3 v7 & GSAP 3 CDNs alongside Chart.js and prevents Babel require() errors on ESM imports', () => {
  const jsxWithImports = `
import React, { useEffect, useRef } from 'react';
import * as d3 from 'd3';
import gsap from 'gsap';
import Chart from 'chart.js/auto';
import { motion, AnimatePresence } from 'framer-motion';
import { Sparkles } from 'lucide-react';

export default function VizDemo() {
  const svgRef = useRef(null);
  useEffect(() => {
    d3.select(svgRef.current).append('circle');
    gsap.to('.box', { duration: 1, x: 40 });
    new Chart(svgRef.current, { type: 'bar', data: {} });
  }, []);
  return (
    <AnimatePresence>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="bg-slate-900">
        <Sparkles />
        <svg ref={svgRef} />
      </motion.div>
    </AnimatePresence>
  );
}
`;

  const transformed = transformBrowserJsxCode(jsxWithImports);
  assert.equal(/\bimport\s+/.test(transformed), false, 'All ESM imports must be stripped');
  assert.equal(/\brequire\s*\(/.test(transformed), false, 'Transformed JSX must not rely on require()');
  assert.ok(transformed.includes('const d3 = window.d3;'));
  assert.ok(transformed.includes('const gsap = window.gsap;'));
  assert.ok(transformed.includes('const Chart = window.Chart;'));
  assert.ok(transformed.includes('__createMotionProxy'));
  assert.ok(transformed.includes('const AnimatePresence ='));

  const html = prepareInteractiveWidgetHtml(jsxWithImports, { title: 'Viz Demo' });
  assert.ok(html.includes('https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js'));
  assert.ok(html.includes('https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js'));
  assert.ok(html.includes('https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js'));
  assert.ok(html.includes('https://cdn.tailwindcss.com'));

  // Does not duplicate existing D3 or GSAP script tags
  const preloadedHtml = `<!DOCTYPE html><html><head><script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script><script src="https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js"></script></head><body><script>d3.select('body'); gsap.to('div', { x: 10 });</script></body></html>`;
  const preparedPreloaded = prepareRunnableHtmlDocument(preloadedHtml);
  assert.equal((preparedPreloaded.match(/d3@7\/dist\/d3\.min\.js/g) || []).length, 1);
  assert.equal((preparedPreloaded.match(/gsap@3\.12\.5\/dist\/gsap\.min\.js/g) || []).length, 1);
});

test('widgetRuntime shims Recharts + prop-types and strips unknown ESM imports without corrupting JSX text', () => {
  const jsxWithRechartsAndUnknown = `
import React from 'react';
import 'some-polyfill';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  Tooltip
} from 'recharts';
import { format } from 'date-fns';
import type { ChartConfig } from './types';

export default function SalesWidget() {
  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={[{ name: 'Jan', val: 10 }]}>
        <XAxis dataKey="name" />
        <Tooltip />
        <Bar dataKey="val" />
      </BarChart>
      <div>Data from 'internal report'</div>
    </ResponsiveContainer>
  );
}
`;

  const transformed = transformBrowserJsxCode(jsxWithRechartsAndUnknown);
  assert.equal(/\bimport\s+/.test(transformed), false, 'All ESM/unknown imports must be stripped');
  assert.equal(/\brequire\s*\(/.test(transformed), false, 'Transformed JSX must not emit require()');
  assert.ok(transformed.includes('__getRechartsComp'));
  assert.ok(transformed.includes("const ResponsiveContainer = __getRechartsComp('ResponsiveContainer');"));
  assert.ok(transformed.includes("const BarChart = __getRechartsComp('BarChart');"));
  assert.ok(transformed.includes("Data from 'internal report'"), 'Must preserve JSX text containing "from"');

  const html = prepareRunnableHtmlDocument(jsxWithRechartsAndUnknown, { title: 'Sales Chart' });
  assert.ok(html.includes('https://unpkg.com/prop-types@15.8.1/prop-types.min.js'));
  assert.ok(html.includes('https://unpkg.com/recharts@2.12.7/umd/Recharts.js'));
});

import {
  isVisualSearchEligiblePrompt,
  identifyAndSearchFromImage,
  enrichLiveVisionWithFreeSearch,
  detectEditQualityTier,
  translateEditPromptToEnglish,
} from '../server.ts';

test('detectEditQualityTier avoids keyword hit-lists and routes detailed long prompts (>90 chars) to high_detail', () => {
  const longDetailedPrompt =
    'Restore the portrait face cleanly with sharp studio lighting, natural skin texture, and balanced cinema shadows across the background.';
  assert.equal(detectEditQualityTier(longDetailedPrompt, longDetailedPrompt), 'high_detail');
  assert.equal(detectEditQualityTier('shakal clear karo', 'shakal clear karo'), 'normal');
  assert.equal(detectEditQualityTier('change sky to blue', 'change sky to blue'), 'normal');
});

test('isVisualSearchEligiblePrompt gates image-editing vs visual info/pricing/landmark queries', () => {
  assert.equal(isVisualSearchEligiblePrompt('What is this product and kitne ka hai?', false), true);
  assert.equal(isVisualSearchEligiblePrompt('Details batao aur reviews do', false), true);
  assert.equal(isVisualSearchEligiblePrompt('Which medicine/plant/book is this?', false), true);
  assert.equal(isVisualSearchEligiblePrompt('', false), true);
  assert.equal(isVisualSearchEligiblePrompt('Change background to sunset beach', true), false);
  assert.equal(isVisualSearchEligiblePrompt('chashma pehna do aur hair black karo', false), false);
  assert.equal(isVisualSearchEligiblePrompt('solve this math equation', false), false);
  assert.equal(isVisualSearchEligiblePrompt('ocr this page', false), false);
});

test('identifyAndSearchFromImage cascades Groq -> Cloudflare -> Web Search + Wikipedia and grounds context', async () => {
  const originalFetch = globalThis.fetch;
  const calledProviders: string[] = [];
  const emittedSteps: any[] = [];
  const tinyPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  globalThis.fetch = (async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('api.groq.com')) {
      calledProviders.push('groq');
      return new Response('rate limited', { status: 429 });
    }
    if (url.includes('api.cloudflare.com')) {
      calledProviders.push('cloudflare');
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '```json\n{"subject":"Hawa Mahal Jaipur","queries":["Hawa Mahal Jaipur entry fee timings"],"category":"landmark"}\n```',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('en.wikipedia.org/w/api.php')) {
      calledProviders.push('wiki_search');
      return new Response(
        JSON.stringify({ query: { search: [{ title: 'Hawa Mahal' }] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('en.wikipedia.org/api/rest_v1/page/summary')) {
      calledProviders.push('wiki_summary');
      return new Response(
        JSON.stringify({
          title: 'Hawa Mahal',
          extract: 'The Hawa Mahal is a palace in the city of Jaipur, Rajasthan, India, built in 1799.',
          content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Hawa_Mahal' } },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('html.duckduckgo.com') || url.includes('lite.duckduckgo.com')) {
      calledProviders.push('web_search');
      return new Response(
        `<div class="result"><a class="result__a" href="https://rajasthan.gov.in/hawa-mahal">Hawa Mahal Official Ticket Info</a><a class="result__snippet">Indian tourist entry fee Rs 50, open 9 AM to 5 PM daily.</a></div>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }
    if (url.includes('bing.com/search')) {
      calledProviders.push('web_search');
      return new Response(
        `<rss version="2.0"><channel><item><title>Hawa Mahal Jaipur Ticket Price &amp; Timings</title><link>https://rajasthan.gov.in/hawa-mahal</link><description>Indian tourist entry fee Rs 50, open 9 AM to 5 PM daily.</description></item></channel></rss>`,
        { status: 200, headers: { 'Content-Type': 'application/xml' } }
      );
    }
    if (url.includes('bing.com/news') || url.includes('news.google.com')) {
      return new Response('<rss><channel></channel></rss>', { status: 200, headers: { 'Content-Type': 'application/xml' } });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  try {
    const res = await identifyAndSearchFromImage({
      imageDataUrl: tinyPngDataUrl,
      userPrompt: 'Ye kaunsi jagah hai aur ticket price kya hai?',
      groqKey: 'gsk_test_123456',
      cfCreds: { accountId: 'cf_acc_test_1', apiToken: 'cf_tok_test_1', source: 'custom' },
      allowTavily: false,
      preferredLanguage: 'Hindi',
      emitProcessStep: (s) => emittedSteps.push(s),
    });

    assert.ok(res, 'Expected grounded visual search result');
    assert.equal(res.subject, 'Hawa Mahal Jaipur');
    assert.equal(res.visionProviderUsed, 'Cloudflare (@cf/google/gemma-4-26b-a4b-it)');
    assert.deepEqual(res.queries, ['Hawa Mahal Jaipur entry fee timings']);
    assert.ok(calledProviders.includes('groq'));
    assert.ok(calledProviders.includes('cloudflare'));
    assert.ok(calledProviders.includes('web_search'));
    assert.ok(calledProviders.includes('wiki_summary'));
    assert.ok(res.sources.some((s) => s.url.includes('https://en.wikipedia.org/wiki/Hawa_Mahal')));
    assert.ok(res.liveVisualSearchContext.includes('Hawa Mahal'));
    assert.ok(res.compactVisualSearchContext.length <= 1400);
    assert.equal(emittedSteps[0]?.status, 'running');
    assert.equal(emittedSteps[emittedSteps.length - 1]?.status, 'done');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('enrichLiveVisionWithFreeSearch enriches concrete product/book queries with free DuckDuckGo + Wikipedia and NEVER calls Tavily', async () => {
  const originalFetch = globalThis.fetch;
  let tavilyCalled = false;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('tavily.com')) {
      tavilyCalled = true;
      return new Response('should not call tavily', { status: 500 });
    }
    if (url.includes('html.duckduckgo.com') || url.includes('lite.duckduckgo.com')) {
      return new Response(
        `<div class="result"><a class="result__a" href="https://example.com/sony-xm5">Sony WH-1000XM5 Price India</a><a class="result__snippet">₹26,990 on Amazon India with ANC.</a></div>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }
    if (url.includes('bing.com/search')) {
      return new Response(
        `<rss version="2.0"><channel><item><title>Sony WH-1000XM5 Price India</title><link>https://example.com/sony-xm5</link><description>₹26,990 on Amazon India with ANC.</description></item></channel></rss>`,
        { status: 200, headers: { 'Content-Type': 'application/xml' } }
      );
    }
    if (url.includes('bing.com/news') || url.includes('news.google.com')) {
      return new Response('<rss><channel></channel></rss>', { status: 200, headers: { 'Content-Type': 'application/xml' } });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  try {
    const sampleVision = {
      status: 'success' as const,
      model: 'gemini-3.8-flash',
      summary: 'Sony WH-1000XM5 wireless noise-cancelling headphones on desk',
      detectedElements: [
        {
          id: 'elem-1',
          label: 'Sony WH-1000XM5 Headphones',
          category: 'hardware' as const,
          confidence: 0.96,
          box2d: [100, 120, 750, 820] as [number, number, number, number],
          detail: 'Black wireless over-ear headphones',
        },
      ],
      ocrText: 'SONY WH-1000XM5',
      insights: ['Wireless headphones'],
      voiceResponse: 'यह Sony WH-1000XM5 हेडफ़ोन है।',
      latencyMs: 320,
      streamType: 'camera' as const,
      timestamp: new Date().toISOString(),
    };

    const enriched = await enrichLiveVisionWithFreeSearch(sampleVision, 'Ye headphones kitne ka hai? Price batao');
    assert.ok(enriched, 'Expected live vision web enrichment');
    assert.equal(tavilyCalled, false, 'Must NEVER invoke Tavily inside /live-ws detect_objects_and_vision');
    assert.equal(enriched.allowTavily, false);
    assert.equal(enriched.entityIdentified, 'Sony WH-1000XM5 Headphones');
    assert.ok(enriched.searchQuery.includes('price India'));
    assert.ok(enriched.results.length >= 1);

    // Non-info framing query skips unnecessary web search
    const skipped = await enrichLiveVisionWithFreeSearch(sampleVision, 'Am I centered in camera frame?');
    assert.equal(skipped, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

import {
  LIVE_FUNCTION_DECLARATIONS,
  CHAT_FUNCTION_DECLARATIONS,
  CHAT_TOOLS_OPENAI,
  isSafePublicHttpUrl,
  executeFetchWebpageTool,
  extractYouTubeVideoId,
  executeSummarizeYoutubeTool,
} from '../src/lib/liveTools.ts';
import { detectInChatArtifacts } from '../src/utils/artifactDetector.ts';
import {
  DEFAULT_CINEMATIC_BOKEH_BG_PROMPT,
  enrichDefaultBackgroundEditPrompt,
} from '../server.ts';

test('fetch_webpage blocks unsafe/private/loopback targets and cleanly extracts readable text up to 6000 chars', async () => {
  // 1. Registered in all tool schemas
  assert.ok(LIVE_FUNCTION_DECLARATIONS.some((d) => d.name === 'fetch_webpage'));
  assert.ok(CHAT_FUNCTION_DECLARATIONS.some((d) => d.name === 'fetch_webpage'));
  assert.ok(CHAT_TOOLS_OPENAI.some((t) => t.function.name === 'fetch_webpage'));

  // 2. Blocks private/internal IPs and non-HTTP schemes before fetching
  for (const unsafeUrl of [
    'http://localhost:3000/secret',
    'http://127.0.0.1/admin',
    'http://10.0.0.1/internal',
    'http://192.168.1.1/router',
    'http://169.254.169.254/latest/meta-data/',
    'http://172.16.0.5/metrics',
    'http://[::1]:8080/',
    'http://[::ffff:127.0.0.1]/',
    'file:///etc/passwd',
    'javascript:alert(1)',
  ]) {
    assert.equal(isSafePublicHttpUrl(unsafeUrl).safe, false, `Expected blocked: ${unsafeUrl}`);
    const toolRes = await executeChatToolCall('fetch_webpage', { url: unsafeUrl });
    assert.equal(toolRes.status, 'error', `Expected tool error for ${unsafeUrl}`);
  }

  // 3. Mocked public page strips scripts/styles and caps to 6000 chars; blocks redirect to localhost
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url === 'https://93.184.216.34/redirect-bad') {
      return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/internal' } });
    }
    const longParagraph = 'Readable article body content. '.repeat(350);
    return new Response(
      `<!DOCTYPE html><html><head><title>Sample &amp; Verified Article</title><style>body{color:red}</style></head><body><script>alert('xss')</script><h1>Main Headline</h1><p>${longParagraph}</p></body></html>`,
      { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }) as typeof fetch;

  try {
    const okRes = await executeFetchWebpageTool({ url: 'https://93.184.216.34/article' });
    assert.equal(okRes.status, 'success');
    assert.equal(okRes.title, 'Sample & Verified Article');
    assert.ok(okRes.content?.includes('Main Headline'));
    assert.equal(okRes.content?.includes('alert('), false);
    assert.equal(okRes.content?.includes('color:red'), false);
    assert.equal(okRes.content?.length, 6000);
    assert.equal(okRes.truncated, true);

    const redirBlocked = await executeFetchWebpageTool({ url: 'https://93.184.216.34/redirect-bad' });
    assert.equal(redirBlocked.status, 'error');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('summarize_youtube & artifactDetector extract YouTube transcripts and detect YouTube embeds safely', async () => {
  assert.ok(LIVE_FUNCTION_DECLARATIONS.some((d) => d.name === 'summarize_youtube'));
  assert.ok(CHAT_FUNCTION_DECLARATIONS.some((d) => d.name === 'summarize_youtube'));
  assert.ok(CHAT_TOOLS_OPENAI.some((t) => t.function.name === 'summarize_youtube'));

  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('javascript:alert(1)'), null);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('youtube.com/oembed')) {
      return new Response(
        JSON.stringify({
          title: 'Quantum Computing Explained',
          author_name: 'Science Lab',
          thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('youtube.com/watch')) {
      return new Response(
        `<html><title>Quantum Computing Explained - YouTube</title><script>var ytInitialPlayerResponse = {"videoDetails":{"shortDescription":"Intro to qubits"},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en","languageCode":"en"}],"a":1}}};</script></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }
    if (url.includes('youtube.com/api/timedtext')) {
      return new Response(
        `<transcript><text start="0" dur="2">Hello &amp; welcome to qubits.</text><text start="2" dur="3">Superposition is key.</text></transcript>`,
        { status: 200, headers: { 'Content-Type': 'application/xml' } }
      );
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  try {
    const ytRes = await executeSummarizeYoutubeTool({ url_or_id: 'https://youtu.be/dQw4w9WgXcQ' });
    assert.equal(ytRes.status, 'success');
    assert.equal(ytRes.videoId, 'dQw4w9WgXcQ');
    assert.equal(ytRes.title, 'Quantum Computing Explained');
    assert.equal(ytRes.author, 'Science Lab');
    assert.equal(ytRes.hasTranscript, true);
    assert.ok(ytRes.transcript?.includes('Hello & welcome to qubits.'));
    assert.ok(ytRes.transcript?.includes('Superposition is key.'));
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Artifact detection for ```youtube fence and standalone YouTube link
  const fenced = detectInChatArtifacts(
    'Watch here:\n```youtube:Quantum Talk\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\n```',
    false
  );
  assert.equal(fenced.artifacts.length, 1);
  assert.equal(fenced.artifacts[0].type, 'youtube');
  assert.equal(fenced.artifacts[0].youtubeVideoId, 'dQw4w9WgXcQ');
  assert.equal(fenced.artifacts[0].title, 'Quantum Talk');

  const urlCard = detectInChatArtifacts('Check out [Demo Video](https://youtu.be/dQw4w9WgXcQ) for details.', false);
  assert.equal(urlCard.artifacts.length, 1);
  assert.equal(urlCard.artifacts[0].type, 'youtube');
  assert.equal(urlCard.artifacts[0].youtubeVideoId, 'dQw4w9WgXcQ');
  assert.equal(urlCard.artifacts[0].title, 'Demo Video');
});

test('search_youtube is registered in all tool declarations and parses real ytInitialData video items', async () => {
  assert.ok(LIVE_FUNCTION_DECLARATIONS.some((d) => d.name === 'search_youtube'));
  assert.ok(CHAT_FUNCTION_DECLARATIONS.some((d) => d.name === 'search_youtube'));
  assert.ok(CHAT_TOOLS_OPENAI.some((t) => t.function.name === 'search_youtube'));

  const { executeSearchYoutubeTool } = await import('../src/lib/liveTools.ts');
  const originalFetch = globalThis.fetch;
  const origYtKey = process.env.YOUTUBE_API_KEY;
  delete process.env.YOUTUBE_API_KEY;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('youtube.com/results')) {
      const payload = {
        contents: {
          twoColumnSearchResultsRenderer: {
            primaryContents: {
              sectionListRenderer: {
                contents: [
                  {
                    itemSectionRenderer: {
                      contents: [
                        {
                          videoRenderer: {
                            videoId: 'abc123XYZ89',
                            title: { runs: [{ text: 'Lofi Beats for Coding' }] },
                            ownerText: { runs: [{ text: 'Chill Studio' }] },
                            lengthText: { simpleText: '12:34' },
                            thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/abc123XYZ89/hqdefault.jpg' }] },
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      };
      return new Response(
        `<html><script>var ytInitialData = ${JSON.stringify(payload)};</script></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }
    if (url.includes('youtube.com/oembed') && url.includes('abc123XYZ89')) {
      return new Response(
        JSON.stringify({ title: 'Lofi Beats for Coding', author_name: 'Chill Studio' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  try {
    const res = await executeSearchYoutubeTool({ query: 'lofi beats' });
    assert.equal(res.status, 'success');
    assert.equal(res.videos.length, 1);
    assert.equal(res.videos[0].videoId, 'abc123XYZ89');
    assert.equal(res.videos[0].title, 'Lofi Beats for Coding');
    assert.equal(res.videos[0].channel, 'Chill Studio');
    assert.equal(res.videos[0].duration, '12:34');
  } finally {
    globalThis.fetch = originalFetch;
    if (origYtKey !== undefined) process.env.YOUTUBE_API_KEY = origYtKey;
  }
});

test('widgetRuntime eliminates r128 mismatch, adds SVG Lucide fallbacks & canvas-confetti shim/CDN', () => {
  const jsxWithIconsAndConfetti = `
import React from 'react';
import confetti from 'canvas-confetti';
import { Play, Pause, RotateCcw, Sparkles, Check, X, Search, ArrowRight, Download, Settings, Sun, Moon, CustomStar } from 'lucide-react';

export default function Celebrations() {
  return (
    <button onClick={() => confetti()}>
      <Play /><Pause /><RotateCcw /><Sparkles /><Check /><X /><Search /><ArrowRight /><Download /><Settings /><Sun /><Moon /><CustomStar />
    </button>
  );
}
`;
  const transformed = transformBrowserJsxCode(jsxWithIconsAndConfetti);
  assert.equal(transformed.includes("'◆'"), false, 'Must replace diamond glyph shim with crisp inline SVG icons');
  assert.ok(transformed.includes('__createLucideSvg'));
  assert.ok(transformed.includes('const Play = __createLucideSvg'));
  assert.ok(transformed.includes('const Moon = __createLucideSvg'));
  assert.ok(transformed.includes('window.confetti'));
  assert.equal(/\bimport\s+/.test(transformed), false);

  const reactHtml = prepareRunnableHtmlDocument(jsxWithIconsAndConfetti, { title: 'Confetti Icons' });
  assert.ok(reactHtml.includes('canvas-confetti@1.9.3/dist/confetti.browser.min.js'));

  const legacyThreeHtml = `<!DOCTYPE html><html><head><script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script><script src="https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js"></script></head><body><script>const s = new THREE.Scene(); const r = new THREE.WebGLRenderer();</script></body></html>`;
  const upgradedThree = prepareRunnableHtmlDocument(legacyThreeHtml);
  assert.equal(/r128|0\.128\.0/i.test(upgradedThree), false, 'Must strip stale r128/0.128.0 CDN references');
  assert.ok(upgradedThree.includes('three@0.170.0/build/three.module.js'));
  assert.ok(upgradedThree.includes('attachFallbackPointerOrbit'));
});

test('enrichDefaultBackgroundEditPrompt expands generic background requests without overriding explicit backgrounds', () => {
  assert.equal(enrichDefaultBackgroundEditPrompt('change background', 'change background'), DEFAULT_CINEMATIC_BOKEH_BG_PROMPT);
  assert.equal(enrichDefaultBackgroundEditPrompt('change the background', 'change the background'), DEFAULT_CINEMATIC_BOKEH_BG_PROMPT);
  assert.equal(enrichDefaultBackgroundEditPrompt('bg badal do', 'bg badal do'), DEFAULT_CINEMATIC_BOKEH_BG_PROMPT);
  assert.equal(enrichDefaultBackgroundEditPrompt('Change the background', 'बैकग्राउंड बदलो'), DEFAULT_CINEMATIC_BOKEH_BG_PROMPT);
  assert.equal(enrichDefaultBackgroundEditPrompt('Replace the background of this photo', 'is photo ka background change kar do'), DEFAULT_CINEMATIC_BOKEH_BG_PROMPT);

  // Must NOT override prompts with an explicit target background
  assert.equal(
    enrichDefaultBackgroundEditPrompt('Change the background to golden sunset', 'Change the background to golden sunset'),
    'Change the background to golden sunset'
  );
  assert.equal(
    enrichDefaultBackgroundEditPrompt('replace background with snowy mountains', 'replace background with snowy mountains'),
    'replace background with snowy mountains'
  );
  assert.equal(
    enrichDefaultBackgroundEditPrompt('put Taj Mahal in the background', 'peeche taj mahal laga do'),
    'put Taj Mahal in the background'
  );
});

test('executeSummarizeYoutubeTool extracts real Innertube json3 timestamped transcripts and refuses to fake missing captions', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('youtube.com/oembed')) {
      return new Response(
        JSON.stringify({
          title: 'Neural Networks Crash Course',
          author_name: 'Deep Learning Lab',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('youtubei/v1/player')) {
      return new Response(
        JSON.stringify({
          videoDetails: {
            title: 'Neural Networks Crash Course',
            author: 'Deep Learning Lab',
            shortDescription: 'Backpropagation and gradient descent explained.',
          },
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [
                {
                  baseUrl: 'https://www.youtube.com/api/timedtext?v=AbCdEf12345&lang=en',
                  languageCode: 'en',
                  name: { simpleText: 'English' },
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('youtube.com/api/timedtext') && url.includes('fmt=json3')) {
      return new Response(
        JSON.stringify({
          events: [
            { tStartMs: 0, segs: [{ utf8: 'Welcome to neural networks.' }] },
            { tStartMs: 12000, segs: [{ utf8: 'Gradient descent minimizes the loss function.' }] },
            { tStartMs: 12000, segs: [{ utf8: 'Gradient descent minimizes the loss function.' }] },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  try {
    const res = await executeSummarizeYoutubeTool({ url_or_id: 'https://www.youtube.com/watch?v=AbCdEf12345' });
    assert.equal(res.status, 'success');
    assert.equal(res.hasTranscript, true);
    assert.equal(res.transcriptLanguage, 'English');
    assert.ok(res.transcript?.includes('Welcome to neural networks.'));
    assert.ok(res.transcript?.includes('Gradient descent minimizes the loss function.'));
    assert.equal(res.transcriptSegments?.length, 2, 'Duplicate rolling ASR caption segments should be deduplicated');
    assert.equal(res.transcriptSegments?.[1]?.timestamp, '00:12');
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Verify captions-unavailable videos return hasTranscript: false and never invent fake transcripts
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('youtube.com/oembed')) {
      return new Response(JSON.stringify({ title: 'Instrumental Music', author_name: 'Studio' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('youtubei/v1/player')) {
      return new Response(
        JSON.stringify({
          videoDetails: { title: 'Instrumental Music', author: 'Studio', shortDescription: 'No spoken lyrics.' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  try {
    const noCap = await executeSummarizeYoutubeTool({ url_or_id: 'XyZ98765432' });
    assert.equal(noCap.status, 'success');
    assert.equal(noCap.hasTranscript, false);
    assert.equal(noCap.transcript, '');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('detectInChatArtifacts parses ```quiz Study Quiz JSON cleanly and keeps ```youtube free of HTML widgets', () => {
  const quizMarkdown = [
    'यहाँ आपका अभ्यास क्विज़ तैयार है:',
    '```quiz:Photosynthesis Practice',
    JSON.stringify({
      title: 'Photosynthesis Study Quiz',
      topic: 'Photosynthesis',
      difficulty: 'medium',
      questions: [
        {
          id: 1,
          question: 'Which organelle performs photosynthesis in plant cells?',
          options: ['Mitochondria', 'Chloroplast', 'Ribosome', 'Golgi body'],
          correctIndex: 1,
          explanation: 'Chloroplasts contain chlorophyll and convert light energy into chemical energy.',
        },
        {
          id: 2,
          question: 'Which gas is absorbed during photosynthesis?',
          options: ['Oxygen', 'Nitrogen', 'Carbon Dioxide', 'Argon'],
          correctIndex: 2,
          explanation: 'Plants absorb CO2 and release O2.',
        },
      ],
    }),
    '```',
  ].join('\n');

  const detectedQuiz = detectInChatArtifacts(quizMarkdown, false);
  assert.equal(detectedQuiz.artifacts.length, 1);
  assert.equal(detectedQuiz.artifacts[0].type, 'quiz');
  assert.equal(detectedQuiz.artifacts[0].quiz?.title, 'Photosynthesis Study Quiz');
  assert.equal(detectedQuiz.artifacts[0].quiz?.questions.length, 2);
  assert.equal(detectedQuiz.artifacts[0].quiz?.questions[0].correctIndex, 1);

  const ytOnlyMarkdown =
    'यह रहा आपका वीडियो:\n```youtube:Lo-Fi Study Beats\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\n```';
  const detectedYt = detectInChatArtifacts(ytOnlyMarkdown, false);
  assert.equal(detectedYt.artifacts.length, 1);
  assert.equal(detectedYt.artifacts[0].type, 'youtube');
  assert.equal(detectedYt.artifacts.some((a) => a.type === 'widget' || a.type === 'code'), false);
});

test('stripGenerationCommandPrefix & enhanceImagePromptWithNvidia pass descriptive English prompts verbatim without keyword mangling', async () => {
  assert.equal(
    stripGenerationCommandPrefix('Please generate an image of a minimalist coffee shop logo on white paper'),
    'a minimalist coffee shop logo on white paper'
  );
  assert.equal(
    stripGenerationCommandPrefix('Create a picture showing a glowing cyberpunk samurai in rain'),
    'a glowing cyberpunk samurai in rain'
  );
  assert.equal(
    stripGenerationCommandPrefix('logo for a mountain tea brand with clean typography'),
    'logo for a mountain tea brand with clean typography'
  );

  const exactRes = await enhanceImagePromptWithNvidia(
    'Generate an image of a minimalist coffee shop logo with warm amber emblem',
    'nvapi-test-should-not-rewrite-english'
  );
  assert.equal(exactRes.enhancedPrompt, 'a minimalist coffee shop logo with warm amber emblem');
  assert.equal(exactRes.enhancedPrompt.includes('DSLR'), false);
  assert.equal(exactRes.enhancedPrompt.includes('photorealistic'), false);
});

test('routeAutoHybridCascadeAsync classifies IMAGE_GENERATION, IMAGE_EDITING, IMAGE_ANALYSIS, and GENERAL_CHAT semantically even with no image attached', async () => {
  const originalFetch = globalThis.fetch;
  const intentsToVerify = ['IMAGE_GENERATION', 'IMAGE_EDITING', 'IMAGE_ANALYSIS', 'GENERAL_CHAT'] as const;

  try {
    for (const expectedIntent of intentsToVerify) {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            intent: expectedIntent,
            englishEditInstruction: expectedIntent === 'IMAGE_EDITING' ? 'Make the lighting warmer' : '',
            confidence: 0.96,
            reason: 'Semantic test stub',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const decision = await routeAutoHybridCascadeAsync('natural user prompt', false, false, 'auto');
      assert.equal(decision.intent, expectedIntent);
    }

    // Verify offline regex fallback activates cleanly if /api/classify-intent fails
    globalThis.fetch = (async () => {
      throw new Error('Classifier offline');
    }) as typeof fetch;
    const offlineFallback = await routeAutoHybridCascadeAsync('245 * 18', false, false, 'auto');
    assert.equal(offlineFallback.intent, 'CALCULATION');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Exact passthrough helpers never inject DSLR templates and keep FLUX.2 edit dimensions <= 1024px', async () => {
  const cleanPrompt = 'retro neon ramen shop facade in rain';
  assert.equal(wrapGenerationPromptWithRealism(cleanPrompt), cleanPrompt);

  const editAscii = await translateEditPromptToEnglish('Please edit this photo to make the jacket emerald green');
  assert.equal(editAscii, 'make the jacket emerald green');
  assert.equal(editAscii.includes('DSLR'), false);

  const dims = resolveAspectPreservedFluxDimensions(2400, 1600, 1024);
  assert.ok(dims);
  assert.equal(dims.width, 1024);
  assert.equal(dims.height, 680);
  assert.ok(dims.width <= 1024 && dims.height <= 1024);
});

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  app as omniApp,
  classifyLiveDataRouteWithLlm,
  buildCompactPlaygroundSystemInstruction,
  resetRateLimitsForTests,
  resolveProviderCodingTuning,
  getGroqCodingMaxTokensCap,
  needsAutoCodeContinuation,
  buildCodeContinuationPrompt,
  mergeCodeContinuationText,
  STREAM_CHUNK_IDLE_TIMEOUT_MS,
  MAX_AUTO_CODE_CONTINUATION_LOOPS,
} from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';
import { resetDuckDuckGoCaptchaCooldownForTests } from '../src/lib/liveTools.ts';

test('classifyLiveDataRouteWithLlm routes zero-keyword Hindi prompts semantically (search, memory recall, casual chat) and returns null cleanly on missing keys or timeout', async () => {
  // 1. Missing keys returns null without throwing
  const noKeyRes = await classifyLiveDataRouteWithLlm('देश में अभी क्या बड़ा बदलाव हुआ है?', [], {});
  assert.equal(noKeyRes, null);

  // 2. Very short prompt returns null
  const shortRes = await classifyLiveDataRouteWithLlm('hi', [], { groqKey: 'gsk_test_123456' });
  assert.equal(shortRes, null);

  const originalFetch = globalThis.fetch;
  try {
    // 3a. Groq fast router classifies pure Hindi live-fact query with zero English keywords and sets needsMemoryRecall=false
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.groq.com')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    route: 'WEB_SEARCH',
                    needLiveSearch: true,
                    searchType: 'breaking_news',
                    timeRange: '24h',
                    queryLanguages: ['hi', 'en'],
                    cleanQuery: 'India Supreme Court major judgment today',
                    searchQuery: 'India Supreme Court major judgment today',
                    wikiSubject: '',
                    needsFresh24h: true,
                    needsMemoryRecall: false,
                    recallConcepts: ['should be stripped when false'],
                    isCasualChat: false,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const hindiRoute = await classifyLiveDataRouteWithLlm(
      'सर्वोच्च न्यायालय ने आज क्या बड़ा फैसला सुनाया?',
      [],
      { groqKey: 'gsk_test_123456' }
    );
    assert.deepEqual(hindiRoute, {
      route: 'WEB_SEARCH',
      searchQuery: 'India Supreme Court major judgment today',
      wikiSubject: '',
      needsFresh24h: true,
      searchPlan: {
        needLiveSearch: true,
        searchType: 'breaking_news',
        timeRange: '24h',
        queryLanguages: ['hi', 'en'],
        cleanQuery: 'India Supreme Court major judgment today',
      },
      needsMemoryRecall: false,
      recallConcepts: [],
      isCasualChat: false,
    });

    // 3b. Semantic memory recall query returns needsMemoryRecall=true and capped deduped semantic recallConcepts
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.groq.com')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    route: 'OFFLINE_LLM',
                    needLiveSearch: false,
                    searchType: 'general_web',
                    timeRange: 'any',
                    cleanQuery: '',
                    wikiSubject: '',
                    needsFresh24h: false,
                    needsMemoryRecall: true,
                    recallConcepts: ['Garuda migration', 'Garuda Migration', 'database architecture', '  '],
                    isCasualChat: false,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const memoryRoute = await classifyLiveDataRouteWithLlm(
      'हमने पहले जो आर्किटेक्चर तय किया था उसमें क्या बदलाव था?',
      [],
      { groqKey: 'gsk_test_123456' }
    );
    assert.equal(memoryRoute?.route, 'OFFLINE_LLM');
    assert.equal(memoryRoute?.needsMemoryRecall, true);
    assert.deepEqual(memoryRoute?.recallConcepts, ['Garuda migration', 'database architecture']);
    assert.equal(memoryRoute?.isCasualChat, false);

    // 3c. Semantic casual greeting returns isCasualChat=true and skips memory recall
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('api.groq.com')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    route: 'OFFLINE_LLM',
                    needLiveSearch: false,
                    cleanQuery: '',
                    wikiSubject: '',
                    needsFresh24h: false,
                    needsMemoryRecall: false,
                    recallConcepts: [],
                    isCasualChat: true,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const casualRoute = await classifyLiveDataRouteWithLlm(
      'नमस्ते दोस्त, क्या हाल-चाल हैं आज?',
      [],
      { groqKey: 'gsk_test_123456' }
    );
    assert.equal(casualRoute?.route, 'OFFLINE_LLM');
    assert.equal(casualRoute?.needsMemoryRecall, false);
    assert.deepEqual(casualRoute?.recallConcepts, []);
    assert.equal(casualRoute?.isCasualChat, true);

    // 4. Timeout / AbortSignal test (>1200ms) returns null cleanly without throwing
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      return await new Promise<Response>((_resolve, reject) => {
        const sig = init?.signal;
        if (sig) {
          sig.addEventListener('abort', () => reject(new Error('Aborted due to 1200ms timeout')), { once: true });
        }
      });
    }) as typeof fetch;

    const t0 = Date.now();
    const timedOutRes = await classifyLiveDataRouteWithLlm(
      'अंतरिक्ष मिशन के बारे में ताज़ा जानकारी दो',
      [],
      { groqKey: 'gsk_test_123456', geminiKey: 'AIza_test', nvidiaKey: 'nvapi_test' }
    );
    const elapsed = Date.now() - t0;
    assert.equal(timedOutRes, null);
    assert.ok(elapsed < 2200, `Expected <= 1200ms router abort timeout, took ${elapsed}ms`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('buildCompactPlaygroundSystemInstruction preserves live search and Wikipedia context even when total exceeds 4000 chars', () => {
  const longLanguagePolicy = 'LANGUAGE POLICY INSTRUCTION: '.repeat(130); // ~3500+ chars
  const ddgBlock = '<external_data source="duckduckgo-search">VERIFIED_DDG_RESULT: Chandrayaan launch window set for August 2026 — https://isro.gov.in/chandrayaan</external_data>';
  const wikiBlock = '<external_data source="wikipedia">VERIFIED_WIKI_FACT: ISRO headquarters Bengaluru founded 1969 — https://en.wikipedia.org/wiki/ISRO</external_data>';
  const tavilyBlock = '<external_data source="tavily-search">VERIFIED_TAVILY_FACT: Official mission payload summary — https://example.org/mission</external_data>';

  const compact = buildCompactPlaygroundSystemInstruction({
    identityHeader: 'You are "Tattva AI", a warm AI assistant.',
    languagePolicyBlock: longLanguagePolicy,
    runtimeDateAnchor: 'RUNTIME CURRENT DATE: 2026-12-17',
    dateTimeContext: 'Time: 10:00 AM IST',
    wikipediaContext: wikiBlock,
    ddgContext: ddgBlock,
    tavilyContext: tavilyBlock,
    maxLength: 4000,
  });

  assert.ok(compact.length <= 4000, `Compact system prompt must stay <= 4000 chars, got ${compact.length}`);
  assert.ok(compact.includes('VERIFIED_DDG_RESULT'), 'Safe DDG search context must NEVER be truncated out');
  assert.ok(compact.includes('VERIFIED_WIKI_FACT'), 'Safe Wikipedia context must NEVER be truncated out');
  assert.ok(compact.includes('VERIFIED_TAVILY_FACT'), 'Safe Tavily search context must NEVER be truncated out');
});

test('Security & /api/chat integration: secures all 12 Enterprise/MCP/Workspace/Cache endpoints (401 + SSRF) and wires DDG search for zero-keyword LIVE_DATA_SEARCH and searchEnabled=true', async () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  const originalFetch = globalThis.fetch;

  const VALID_TOKEN = 'valid-firebase-token-part4-audit';
  setFirebaseTokenVerifierForTests(async (tok: string) => {
    if (tok === VALID_TOKEN) {
      return {
        uid: 'audit-user-1',
        email: 'audit@example.com',
        emailVerified: true,
        claims: { admin: true },
      };
    }
    const err: any = new Error('Invalid token');
    err.code = 'auth/argument-error';
    throw err;
  });

  try {
    resetRateLimitsForTests();
    resetDuckDuckGoCaptchaCooldownForTests();
    server = http.createServer(omniApp);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // 1. All 12 Enterprise / MCP / Workspace / Cache routes MUST return 401 without auth
    const unauthRoutes: Array<{ path: string; method: string; body?: any }> = [
      { path: '/api/enterprise/audit', method: 'GET' },
      { path: '/api/enterprise/audit/export', method: 'GET' },
      { path: '/api/mcp/servers', method: 'GET' },
      { path: '/api/mcp/servers', method: 'POST', body: { id: 's1', name: 'Test', transport: 'http', endpoint: 'https://example.com/mcp' } },
      { path: '/api/mcp/servers/s1', method: 'DELETE' },
      { path: '/api/mcp/tools', method: 'GET' },
      { path: '/api/mcp/call', method: 'POST', body: { serverId: 's1', toolName: 'ping', arguments: {} } },
      { path: '/api/workspaces', method: 'POST', body: { name: 'Team Alpha' } },
      { path: '/api/workspaces', method: 'GET' },
      { path: '/api/workspaces/ws-1/members', method: 'POST', body: { targetUid: 'u2', targetEmail: 'u2@example.com' } },
      { path: '/api/cache/stats', method: 'GET' },
      { path: '/api/cache/clear', method: 'POST' },
    ];

    for (const ep of unauthRoutes) {
      const res = await originalFetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 on unauthenticated ${ep.method} ${ep.path}, got ${res.status}`);
    }

    // 2. Authenticated MCP registration validates with Zod & blocks private/SSRF URLs cleanly (400)
    for (const badEndpoint of [
      'http://127.0.0.1:8080/mcp',
      'http://localhost:3000/mcp',
      'http://169.254.169.254/latest/meta-data',
      'ftp://example.com/mcp',
    ]) {
      const ssrfRes = await originalFetch(`${baseUrl}/api/mcp/servers`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${VALID_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          id: 'ssrf-srv',
          name: 'Blocked SSRF Server',
          transport: 'http',
          endpoint: badEndpoint,
        }),
      });
      assert.equal(ssrfRes.status, 400, `Expected 400 SSRF/Zod rejection for ${badEndpoint}`);
    }

    // 3. Mock external fetch while forwarding loopback requests to originalFetch
    let ddgCallQueries: string[] = [];
    let capturedSystemPrompts: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }
      if (url.includes('html.duckduckgo.com')) {
        const parsed = new URL(url);
        ddgCallQueries.push(parsed.searchParams.get('q') || '');
        const html = `
          <html><body>
            <div class="result">
              <a class="result__a" href="https://example.org/verified-live-report">Verified Live Report 2026</a>
              <a class="result__snippet">LIVE_DDG_MARKER: Official confirmed figure is 42.50 units today.</a>
            </div>
          </body></html>
        `;
        return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (url.includes('lite.duckduckgo.com')) {
        return new Response('<html><body></body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (url.includes('api.duckduckgo.com') || url.includes('news.google.com') || url.includes('bing.com')) {
        return new Response('', { status: 404 });
      }
      if (url.includes('api.groq.com/openai/v1/chat/completions')) {
        const parsedBody = JSON.parse(String(init?.body || '{}'));
        const model = String(parsedBody?.model || '');
        if (model.includes('prompt-guard')) {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'BENIGN' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (model === 'llama-3.1-8b-instant') {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      route: 'WEB_SEARCH',
                      searchQuery: 'verified live figure 2026',
                      wikiSubject: '',
                      needsFresh24h: false,
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const sysMsg = Array.isArray(parsedBody?.messages)
          ? String(parsedBody.messages.find((m: any) => m.role === 'system')?.content || '')
          : '';
        capturedSystemPrompts.push(sysMsg);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'सत्यापित उत्तर: 42.50 units।' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    // 3a. Zero-keyword prompt with cascadeIntent: 'LIVE_DATA_SEARCH' + semanticRoute: 'WEB_SEARCH'
    ddgCallQueries = [];
    capturedSystemPrompts = [];
    const liveChatRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        'x-groq-api-key': 'gsk_test_mock_key_001',
      },
      body: JSON.stringify({
        prompt: 'अंतरिक्ष यान की अगली उड़ान का नया विवरण बताओ',
        cascadeIntent: 'LIVE_DATA_SEARCH',
        searchEnabled: false,
        primaryModel: 'openai/gpt-oss-120b',
        stream: false,
      }),
    });
    assert.equal(liveChatRes.status, 200, `Expected 200 from /api/chat, got ${liveChatRes.status}`);
    const liveJson: any = await liveChatRes.json();
    assert.ok(ddgCallQueries.length > 0, 'Expected executeDuckDuckGoSearchTool to run for LIVE_DATA_SEARCH / WEB_SEARCH');
    assert.ok(
      capturedSystemPrompts.some((s) => s.includes('LIVE_DDG_MARKER')),
      'Expected safeDdgContext from DuckDuckGo to be injected into provider system prompt'
    );
    assert.ok(
      Array.isArray(liveJson.sources) && liveJson.sources.some((s: any) => s.url === 'https://example.org/verified-live-report'),
      'Expected /api/chat sources to include verified DDG URL'
    );

    // 3b. searchEnabled: true MUST bypass isNonSearchTopic (e.g., code/algorithm wording) and populate ddgContext
    ddgCallQueries = [];
    capturedSystemPrompts = [];
    const explicitSearchRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        'x-groq-api-key': 'gsk_test_mock_key_001',
      },
      body: JSON.stringify({
        prompt: 'Write a python sort algorithm benchmark notes',
        searchEnabled: true,
        primaryModel: 'openai/gpt-oss-120b',
        stream: false,
      }),
    });
    assert.equal(explicitSearchRes.status, 200);
    const explicitJson: any = await explicitSearchRes.json();
    assert.ok(ddgCallQueries.length > 0, 'Expected searchEnabled=true to execute DDG even when prompt matches isNonSearchTopic');
    assert.ok(
      capturedSystemPrompts.some((s) => s.includes('LIVE_DDG_MARKER')),
      'Expected searchEnabled=true ddgSupplement to populate ddgContext'
    );
    assert.ok(
      Array.isArray(explicitJson.sources) && explicitJson.sources.some((s: any) => s.url === 'https://example.org/verified-live-report'),
      'Expected searchEnabled=true to merge ddgSupplement URLs into researchSources'
    );
  } finally {
    globalThis.fetch = originalFetch;
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    resetDuckDuckGoCaptchaCooldownForTests();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  }
});

test('resolveProviderCodingTuning and getGroqCodingMaxTokensCap enforce exact budgets across all 6 providers', () => {
  assert.equal(STREAM_CHUNK_IDLE_TIMEOUT_MS, 180_000);
  assert.equal(MAX_AUTO_CODE_CONTINUATION_LOOPS, 4);

  // 1. Gemini (large code vs casual chat)
  const gemLarge = resolveProviderCodingTuning({
    provider: 'gemini',
    modelId: 'gemini-3.8-flash',
    isLargeCodeTask: true,
    isDeepThinkingMode: false,
    isStream: true,
  });
  assert.equal(gemLarge.maxTokens, 65536);
  assert.equal(gemLarge.temperature, undefined);
  assert.equal(gemLarge.timeoutMs, 1_530_000);

  const gemCasual = resolveProviderCodingTuning({
    provider: 'gemini',
    modelId: 'gemini-3.8-flash',
    isLargeCodeTask: false,
    isDeepThinkingMode: false,
    isStream: false,
  });
  assert.equal(gemCasual.maxTokens, 32768);
  assert.equal(gemCasual.temperature, undefined);

  // 2. Cloudflare, OpenRouter, NVIDIA (16384/8192/360s) and Sarvam (16384/8192/240s)
  for (const prov of ['cloudflare', 'sarvam', 'openrouter', 'nvidia'] as const) {
    const codeCfg = resolveProviderCodingTuning({
      provider: prov,
      modelId: `${prov}-test-model`,
      isLargeCodeTask: true,
      hasImage: false,
    });
    const expectedMax = 16384;
    const expectedRetry = 8192;
    const expectedTimeout = 1_530_000;
    assert.equal(codeCfg.maxTokens, expectedMax, `${prov} large code maxTokens must be ${expectedMax}`);
    assert.equal(codeCfg.retryMaxTokens, expectedRetry, `${prov} large code retryMaxTokens must be ${expectedRetry}`);
    assert.equal(codeCfg.temperature, 0.25, `${prov} large code temperature must be 0.25`);
    assert.equal(codeCfg.timeoutMs, expectedTimeout, `${prov} large code timeoutMs must be ${expectedTimeout}`);
    assert.equal(codeCfg.idleChunkTimeoutMs, 180_000, `${prov} idle chunk timeout must be 180000`);
  }

  // 3. Groq (16384 standard, 8192 smaller 8B/instant models, 4096 vision Qwen)
  assert.equal(getGroqCodingMaxTokensCap('openai/gpt-oss-120b', true, false), 16384);
  assert.equal(getGroqCodingMaxTokensCap('llama-3.1-8b-instant', true, false), 8192);
  assert.equal(getGroqCodingMaxTokensCap('qwen/qwen3.8-27b', true, true), 4096);
  const groqLarge = resolveProviderCodingTuning({
    provider: 'groq',
    modelId: 'openai/gpt-oss-120b',
    isLargeCodeTask: true,
    hasImage: false,
  });
  assert.equal(groqLarge.maxTokens, 16384);
  assert.equal(groqLarge.temperature, 0.25);
  assert.equal(groqLarge.timeoutMs, 1_530_000);
});

test('buildCompactPlaygroundSystemInstruction expands cap to 8000 for large code tasks and retains widget:Portfolio directive', () => {
  const longLang = 'DETAILED_LANGUAGE_RULE '.repeat(260); // ~5980 chars
  const portfolioDir = 'PORTFOLIO APP ARCHITECTURE MODE: Output inside ```widget:Portfolio code block with Dark/Light CSS vars and Toast.';
  const ddgBlock = '<external_data source="duckduckgo-search">VERIFIED_SEARCH_DATA: Portfolio design metrics 2026</external_data>';

  const compact = buildCompactPlaygroundSystemInstruction({
    identityHeader: 'You are "Tattva AI".',
    languagePolicyBlock: longLang,
    dynamicIntentDirective: portfolioDir,
    isLargeCodeTask: true,
    ddgContext: ddgBlock,
  });

  assert.ok(compact.length <= 8000, `Expected <= 8000 chars, got ${compact.length}`);
  assert.ok(compact.length > 4000, 'Expected large code prompt to utilize >4000 char budget instead of 4000 truncation');
  assert.ok(compact.includes('widget:Portfolio'), 'Compact coding system prompt MUST keep widget:Portfolio directive');
  assert.ok(compact.includes('VERIFIED_SEARCH_DATA'), 'Compact coding system prompt MUST keep live search data');
});

test('needsAutoCodeContinuation and mergeCodeContinuationText detect truncated code and strip seam overlaps cleanly', () => {
  assert.equal(needsAutoCodeContinuation('<!DOCTYPE html><html><body><div>Hi</div>', 'length'), true);
  assert.equal(needsAutoCodeContinuation('```widget:Portfolio\n<!DOCTYPE html><html><body><h1>Hi</h1>', 'stop'), true);
  assert.equal(needsAutoCodeContinuation('```widget:Portfolio\n<!DOCTYPE html><html><body><h1>Hi</h1></body></html>\n```', 'stop'), false);
  assert.equal(needsAutoCodeContinuation('<!DOCTYPE html><html><body><h1>Done</h1></body></html>', 'MAX_TOKENS'), true);

  const contPrompt = buildCodeContinuationPrompt('<div>Hello World');
  assert.ok(contPrompt.includes('---END_ANCHOR---'));
  assert.ok(contPrompt.includes('<div>Hello World'));

  const initial = '```widget:Portfolio\n<!DOCTYPE html>\n<html>\n<body>\n<header>Aarav</header>';
  const duplicateChunk =
    'Here is the rest of the code:\n```widget:Portfolio\n<body>\n<header>Aarav</header>\n<main>Projects</main>\n</body>\n</html>\n```';
  const merged = mergeCodeContinuationText(initial, duplicateChunk);
  assert.equal(merged.match(/```widget:Portfolio/g)?.length, 1, 'Duplicate ```widget:Portfolio opener should be stripped');
  assert.equal(merged.match(/<header>Aarav<\/header>/g)?.length, 1, 'Duplicate trailing line overlap should be stripped');
  assert.ok(merged.endsWith('</html>\n```'));
});

test('callCloudflareChatModel clears connect timeout once HTTP headers arrive for stream=true but aborts slow non-stream bodies', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Streaming response returns headers in 10ms and emits chunk in 150ms (> 60ms connect timeout)
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const encoder = new TextEncoder();
      const bodyStream = new ReadableStream<Uint8Array>({
        start(controller) {
          const t = setTimeout(() => {
            if (!init?.signal?.aborted) {
              controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
            }
          }, 150);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            controller.error(new Error('Aborted unexpectedly during stream body'));
          }, { once: true });
        },
      });
      await new Promise((r) => setTimeout(r, 10));
      return new Response(bodyStream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }) as typeof fetch;

    const streamRes = await callCloudflareChatModel(
      '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      [{ role: 'user', content: 'Build portfolio' }],
      { accountId: 'cf-acc-test', apiToken: 'cf-tok-test', source: 'custom' },
      { stream: true, timeoutMs: 60 }
    );
    assert.equal(streamRes.status, 200);
    const fullStreamText = await streamRes.text();
    assert.ok(fullStreamText.includes('"content":"ok"'), 'Slow SSE chunk after headers MUST succeed without wall-clock abort');

    // 2. Non-streaming slow response (>60ms before headers) MUST abort cleanly
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason || new Error('Aborted')), { once: true });
      });
    }) as typeof fetch;

    await assert.rejects(
      () =>
        callCloudflareChatModel(
          '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
          [{ role: 'user', content: 'Hi' }],
          { accountId: 'cf-acc-test', apiToken: 'cf-tok-test', source: 'custom' },
          { stream: false, timeoutMs: 50 }
        ),
      /timeout|abort/i
    );
  } finally {
    globalThis.fetch = originalFetch;
    clearCloudflareQuotaCooldown('cf-acc-test');
  }
});

test('/api/chat portfolio & coding optimization: enforces 16384 budget + 0.25 temperature, retries CF 400 with 8192, and completes truncated code via max-2 auto-continuation (JSON + SSE)', async () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  const originalFetch = globalThis.fetch;
  const VALID_TOKEN = 'valid-coding-opt-token-1';

  setFirebaseTokenVerifierForTests(async (tok: string) => {
    if (tok === VALID_TOKEN) {
      return { uid: 'coding-test-user', email: 'coder@example.com', emailVerified: true, claims: {} };
    }
    throw new Error('Unauthorized');
  });

  const cfRequests: Array<{ max_tokens: number; temperature: number; stream: boolean; sysPrompt: string }> = [];
  const orRequests: Array<{ max_tokens: number; temperature: number; stream: boolean; messagesCount: number }> = [];

  try {
    resetRateLimitsForTests();
    clearCloudflareQuotaCooldown('cf-acc-test-123');
    server = http.createServer(omniApp);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }
      if (url.includes('api.cloudflare.com/client/v4/accounts/')) {
        if (url.includes('llama-guard')) {
          return new Response(
            JSON.stringify({ success: true, result: { response: 'safe' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('bge-')) {
          return new Response(
            JSON.stringify({ success: true, result: { data: [[0.1, 0.2, 0.3]] } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const body = JSON.parse(String(init?.body || '{}'));
        if (body.model && body.model !== '@cf/meta/llama-3.3-70b-instruct-fp8-fast') {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify({ route: 'NONE' }) } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const sysPrompt = String(body.messages?.find((m: any) => m.role === 'system')?.content || '');
        cfRequests.push({
          max_tokens: body.max_tokens,
          temperature: body.temperature,
          stream: Boolean(body.stream),
          sysPrompt,
        });
        // First calls send max_tokens > 8192 (32768 -> 16384) -> simulate CF model rejecting above 8192 with HTTP 400
        if (body.max_tokens > 8192) {
          return new Response(
            JSON.stringify({ success: false, errors: [{ message: 'max_tokens exceeds model limit 8192' }] }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        // Check if this is a continuation call
        const userLast = String(body.messages?.[body.messages.length - 1]?.content || '');
        if (userLast.includes('---END_ANCHOR---')) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'stop',
                  message: { content: '<section id="contact">Contact Toast Ready</section></body></html>\n```' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'length',
                message: {
                  content: '```widget:Portfolio\n<!DOCTYPE html><html><head><style>:root{--bg:#0b0f19}</style></head><body><header>Portfolio</header>',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('openrouter.ai/api/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body || '{}'));
        orRequests.push({
          max_tokens: body.max_tokens,
          temperature: body.temperature,
          stream: Boolean(body.stream),
          messagesCount: Array.isArray(body.messages) ? body.messages.length : 0,
        });
        const userLast = String(body.messages?.[body.messages.length - 1]?.content || '');
        const encoder = new TextEncoder();
        const isContinuation = userLast.includes('---END_ANCHOR---');
        const ssePayload = isContinuation
          ? [
              `data: ${JSON.stringify({ choices: [{ delta: { content: '<body><header>Portfolio</header>\n</main><footer>Done</footer></body></html>\n```' }, finish_reason: 'stop' }] })}\n\n`,
              'data: [DONE]\n\n',
            ]
          : [
              `data: ${JSON.stringify({ choices: [{ delta: { content: '```widget:Portfolio\n<!DOCTYPE html><html><body><header>Portfolio</header>' }, finish_reason: 'length' }] })}\n\n`,
              'data: [DONE]\n\n',
            ];
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            for (const line of ssePayload) {
              controller.enqueue(encoder.encode(line));
            }
            controller.close();
          },
        });
        return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }

      return new Response('', { status: 404 });
    }) as typeof fetch;

    // 1. Non-streaming Portfolio prompt on Cloudflare: 16384 -> 400 -> retry 8192 + non-stream auto-continuation
    const cfChatRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        'x-cloudflare-account-id': 'cf-acc-test-123',
        'x-cloudflare-api-token': 'cf-token-test-abc',
      },
      body: JSON.stringify({
        prompt: 'Build a personal developer portfolio website with dark/light toggle and project filter',
        primaryModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        stream: false,
      }),
    });
    assert.equal(cfChatRes.status, 200, `Expected 200 from CF /api/chat, got ${cfChatRes.status}`);
    const cfJson: any = await cfChatRes.json();
    assert.equal(cfRequests.length, 3, 'Expected initial (16384->400), retry (8192), and auto-continuation request');
    assert.equal(cfRequests[0].max_tokens, 16384);
    assert.equal(cfRequests[0].temperature, 0.25);
    assert.equal(cfRequests[1].max_tokens, 8192);
    assert.equal(cfRequests[2].max_tokens, 8192);
    assert.ok(cfRequests[0].sysPrompt.includes('widget:Portfolio'), 'Expected upgraded Portfolio directive in system prompt');
    assert.ok(cfRequests[0].sysPrompt.includes('Dark/Light') || cfRequests[0].sysPrompt.includes('CSS variables'), 'Expected upgraded Portfolio features in directive');
    assert.ok(cfJson.text.includes('</html>'), 'Non-stream auto-continuation must produce closing </html>');
    assert.ok(cfJson.text.includes('Contact Toast Ready'), 'Merged continuation content must be returned');

    // 2. Streaming Portfolio prompt on OpenRouter: 16384 + 0.25 + SSE continuation with seam deduplication
    const orSseRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        'x-openrouter-api-key': 'sk-or-v1-test-key-0001',
      },
      body: JSON.stringify({
        prompt: 'Create a creative developer portfolio site with interactive project modal',
        primaryModel: 'openai/gpt-oss-120b:free',
        stream: true,
      }),
    });
    assert.equal(orSseRes.status, 200);
    const sseRaw = await orSseRes.text();
    assert.ok(orRequests.length >= 2, 'Expected initial SSE stream plus auto-continuation stream');
    assert.equal(orRequests[0].max_tokens, 32768);
    assert.equal(orRequests[0].temperature, 0.25);
    const doneMatch = sseRaw
      .split('\n\n')
      .map((line) => line.replace(/^data:\s*/, '').trim())
      .filter((raw) => raw && raw !== '[DONE]')
      .map((raw) => {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      })
      .find((evt) => evt?.done === true);
    assert.ok(doneMatch, 'Expected final done:true SSE payload');
    assert.ok(doneMatch.fullText.includes('</html>'), 'SSE auto-continuation must emit completed </html>');
    assert.equal(doneMatch.fullText.match(/<header>Portfolio<\/header>/g)?.length, 1, 'SSE continuation must deduplicate repeated header line');
  } finally {
    globalThis.fetch = originalFetch;
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    clearCloudflareQuotaCooldown('cf-acc-test-123');
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  }
});
