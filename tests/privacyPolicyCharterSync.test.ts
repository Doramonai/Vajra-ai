import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Privacy Policy legal/transparency upgrade across all 36 locales', () => {
  const dir = path.resolve(process.cwd(), 'src/i18n/locales');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));

  assert.equal(files.length, 36, 'Must have exactly 36 locale files');

  const requiredSearchProviders = ['Tavily', 'Exa AI', 'Firecrawl', 'Bright Data SERP'];

  for (const file of files) {
    const filePath = path.join(dir, file);
    const content = fs.readFileSync(filePath, 'utf8');

    let parsed: Record<string, string>;
    try {
      parsed = JSON.parse(content);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      assert.fail(`Locale file ${file} failed JSON parse: ${msg}`);
    }

    // Verify sections p1 through p10 exist
    for (let i = 1; i <= 10; i++) {
      assert.ok(parsed[`privacy.p${i}Title`], `${file} missing privacy.p${i}Title`);
      assert.ok(parsed[`privacy.p${i}Body`], `${file} missing privacy.p${i}Body`);
    }

    // Verify p11Body contains all 4 search providers
    const p11Body = parsed['privacy.p11Body'];
    assert.ok(p11Body, `${file} missing privacy.p11Body`);
    for (const provider of requiredSearchProviders) {
      assert.ok(
        p11Body.includes(provider),
        `${file} privacy.p11Body missing provider "${provider}"`
      );
    }

    // Verify p12Body contains {email} and DPDP/children floor
    const p12Body = parsed['privacy.p12Body'];
    assert.ok(p12Body, `${file} missing privacy.p12Body`);
    assert.ok(
      p12Body.includes('{email}'),
      `${file} privacy.p12Body missing {email} placeholder`
    );
    assert.ok(
      p12Body.includes('13') && p12Body.includes('DPDP'),
      `${file} privacy.p12Body must mention 13+ and DPDP`
    );
  }

  // Verify Hindi locale specific text
  const hiJson = JSON.parse(fs.readFileSync(path.join(dir, 'hi.json'), 'utf8'));
  assert.ok(hiJson['privacy.p11Body'].includes('वैकल्पिक वेब-सर्च प्रोवाइडर'));
  assert.ok(hiJson['privacy.p12Body'].includes('भारत के DPDP Act के अनुसार 18 वर्ष'));

  // Verify PrivacyPolicyView.tsx plain-text charter export wiring
  const viewPath = path.resolve(process.cwd(), 'src/components/PrivacyPolicyView.tsx');
  const viewContent = fs.readFileSync(viewPath, 'utf8');
  assert.ok(
    viewContent.includes("11. ${t('privacy.p11Title')}: ${t('privacy.p11Body')}"),
    'PrivacyPolicyView must include p11 in charterPlainText'
  );
  assert.ok(
    viewContent.includes("12. ${t('privacy.p12Title')}: ${t('privacy.p12Body', { email: SUPPORT_EMAIL })}"),
    'PrivacyPolicyView must include p12 with email in charterPlainText'
  );
});

test('Batch 1 Cleanup: 10 third-party service disclosures in PrivacyPolicyView, en.json, and hi.json', async () => {
  const { loadUiLocale, translate } = await import('../src/i18n/index.ts');
  await loadUiLocale('hi');

  const requiredServices = [
    { nameKey: 'privacy.svcNvidiaName', purposeKey: 'privacy.svcNvidiaPurpose', dataKey: 'privacy.svcNvidiaData', expectedName: 'NVIDIA NIM' },
    { nameKey: 'privacy.svcExaName', purposeKey: 'privacy.svcExaPurpose', dataKey: 'privacy.svcExaData', expectedName: 'Exa AI' },
    { nameKey: 'privacy.svcBrightDataName', purposeKey: 'privacy.svcBrightDataPurpose', dataKey: 'privacy.svcBrightDataData', expectedName: 'Bright Data SERP' },
    { nameKey: 'privacy.svcFirecrawlName', purposeKey: 'privacy.svcFirecrawlPurpose', dataKey: 'privacy.svcFirecrawlData', expectedName: 'Firecrawl v2' },
    { nameKey: 'privacy.svcTavilyName', purposeKey: 'privacy.svcTavilyPurpose', dataKey: 'privacy.svcTavilyData', expectedName: 'Tavily' },
    { nameKey: 'privacy.svcPromptGuardName', purposeKey: 'privacy.svcPromptGuardPurpose', dataKey: 'privacy.svcPromptGuardData', expectedName: 'Prompt Guard 2' },
    { nameKey: 'privacy.svcLlamaGuardName', purposeKey: 'privacy.svcLlamaGuardPurpose', dataKey: 'privacy.svcLlamaGuardData', expectedName: 'Llama Guard 3' },
    { nameKey: 'privacy.svcYoutubeName', purposeKey: 'privacy.svcYoutubePurpose', dataKey: 'privacy.svcYoutubeData', expectedName: 'youtube-nocookie.com' },
    { nameKey: 'privacy.svcOsmName', purposeKey: 'privacy.svcOsmPurpose', dataKey: 'privacy.svcOsmData', expectedName: 'OpenStreetMap' },
    { nameKey: 'privacy.svcCartoName', purposeKey: 'privacy.svcCartoPurpose', dataKey: 'privacy.svcCartoData', expectedName: 'CARTO' },
  ] as const;

  const viewSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/PrivacyPolicyView.tsx'), 'utf8');
  assert.ok(viewSrc.includes('thirdPartyServiceDisclosures'), 'PrivacyPolicyView must define thirdPartyServiceDisclosures');
  assert.ok(viewSrc.includes("t('privacy.servicesHeading')"), 'PrivacyPolicyView must render privacy.servicesHeading');

  for (const svc of requiredServices) {
    assert.ok(viewSrc.includes(`t('${svc.nameKey}')`), `PrivacyPolicyView missing ${svc.nameKey}`);
    assert.ok(viewSrc.includes(`t('${svc.purposeKey}')`), `PrivacyPolicyView missing ${svc.purposeKey}`);
    assert.ok(viewSrc.includes(`t('${svc.dataKey}')`), `PrivacyPolicyView missing ${svc.dataKey}`);

    const enName = translate('en', svc.nameKey);
    const hiName = translate('hi', svc.nameKey);
    assert.equal(enName, svc.expectedName);
    assert.equal(hiName, svc.expectedName);

    const enPurpose = translate('en', svc.purposeKey);
    const hiPurpose = translate('hi', svc.purposeKey);
    const enData = translate('en', svc.dataKey);
    const hiData = translate('hi', svc.dataKey);
    assert.ok(enPurpose.length > 0 && hiPurpose.length > 0);
    assert.ok(enData.length > 0 && hiData.length > 0);
    assert.notEqual(hiPurpose, enPurpose, `hi translation missing for ${svc.purposeKey}`);
    assert.notEqual(hiData, enData, `hi translation missing for ${svc.dataKey}`);
  }

  // Opt-in search providers must explicitly state OFF by default / only when enabled
  for (const optInKey of ['privacy.svcExaData', 'privacy.svcBrightDataData', 'privacy.svcTavilyData'] as const) {
    const enVal = translate('en', optInKey);
    assert.match(enVal, /only when you enable/i);
    assert.match(enVal, /nothing is sent while disabled/i);
  }
});

test('Batch 1 Cleanup: Devanagari brand lock & zero stray Devanagari in as/bn/or/pa/sat', () => {
  const dir = path.resolve(process.cwd(), 'src/i18n/locales');
  const devanagariLocales = ['hi', 'brx', 'doi', 'kok', 'mai', 'mr', 'ne', 'sa'];
  const nonDevanagariIndic = ['as', 'bn', 'or', 'pa', 'sat'];

  for (const loc of devanagariLocales) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, `${loc}.json`), 'utf8')) as Record<string, string>;
    assert.equal(
      data['feedback.defaultBrand'],
      'तत्व AI',
      `${loc}.json feedback.defaultBrand must be तत्व AI`
    );
    assert.equal(
      data['brand.defaultAppName'],
      'तत्व AI',
      `${loc}.json brand.defaultAppName must be तत्व AI`
    );
  }

  for (const loc of nonDevanagariIndic) {
    const raw = fs.readFileSync(path.join(dir, `${loc}.json`), 'utf8');
    const data = JSON.parse(raw) as Record<string, string>;
    for (const [key, val] of Object.entries(data)) {
      assert.doesNotMatch(
        val,
        /[\u0900-\u097F]/,
        `${loc}.json key "${key}" still contains Devanagari character(s): ${val}`
      );
    }
    assert.equal(data['feedback.defaultBrand'], 'Tatva AI', `${loc}.json feedback.defaultBrand must stay Latin`);
    assert.equal(data['brand.defaultAppName'], 'Tattva AI', `${loc}.json brand.defaultAppName must stay Latin`);
  }
});

