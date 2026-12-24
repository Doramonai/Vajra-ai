import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { chromium, type Browser, type Page } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const OUT_DIR = path.join(process.cwd(), 'test-results', 'groupE');

function resolveChromiumExecutable(): string | undefined {
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) return envPath;
  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) return defaultPath;
  } catch {
    // ignore
  }
  const candidates = [
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

async function waitForServer(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not become ready at ${url} within ${timeoutMs}ms`);
}

async function stubNetworkForCleanUiAudit(page: Page): Promise<void> {
  await page.route('**/api/**', async (route) => {
    const reqUrl = route.request().url();
    if (reqUrl.includes('/api/health') || reqUrl.includes('/api/diagnostics')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'ok',
          turnstileSiteKey: null,
          firebaseEnabled: false,
        }),
      });
      return;
    }
    if (reqUrl.includes('/api/auth/session')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: false, user: null }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });
}

async function enterChat(page: Page, baseUrl: string): Promise<void> {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const textarea = page.locator('textarea').first();
    if (await textarea.isVisible().catch(() => false)) {
      return;
    }

    const guestBtn = page.getByRole('button', { name: /लॉगिन किए बिना आगे बढ़ें|Continue as Guest/i }).first();
    if (await guestBtn.isVisible().catch(() => false)) {
      await guestBtn.scrollIntoViewIfNeeded().catch(() => {});
      await guestBtn.click({ timeout: 4000 }).catch((e) => {
        console.log('GUEST_CLICK_ERR:', String(e).split('\n')[0]);
      });
      await page.waitForTimeout(350);
      continue;
    }

    const startBtn = page.getByRole('button', { name: /शुरू करें|Start/i }).first();
    if (await startBtn.isVisible().catch(() => false)) {
      await startBtn.scrollIntoViewIfNeeded().catch(() => {});
      await startBtn.click({ timeout: 4000 }).catch((e) => {
        console.log('START_CLICK_ERR:', String(e).split('\n')[0]);
      });
      await page.waitForTimeout(350);
      continue;
    }

    await page.waitForTimeout(250);
  }
  const visibleBtns = await page.locator('button').allInnerTexts().catch(() => []);
  throw new Error(`Did not reach ChatView textarea within 20s; visible buttons=${JSON.stringify(visibleBtns)}`);
}

interface ViewportCheckResult {
  viewport: string;
  theme: 'dark' | 'light';
  scrollWidth: number;
  innerWidth: number;
  horizontalOverflowPx: number;
  floatingMitraGapToFooterPx: number;
  floatingMitraOverlapsFooterOrHeader: boolean;
  modelPickerOpenedCleanly: boolean;
  livePrimaryButtonCount: number;
  liveMoreSheetOpenedCleanly: boolean;
  screenShareNoticeVisible: boolean;
  axeSeriousOrCriticalCount: number;
  axeViolations: Array<{ id: string; impact: string | null | undefined; nodes: number }>;
  consoleErrors: string[];
  pageErrors: string[];
}

async function runViewportAudit(
  browser: Browser,
  baseUrl: string,
  vp: { name: string; width: number; height: number },
  theme: 'dark' | 'light'
): Promise<ViewportCheckResult> {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    isMobile: true,
    hasTouch: true,
  });
  await context.addInitScript((mode) => {
    window.localStorage.setItem(
      'tatva_ai_settings',
      JSON.stringify({
        colorMode: mode,
        themeAccent: 'violet',
        language: 'hi',
      })
    );
  }, theme);

  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await stubNetworkForCleanUiAudit(page);

  try {
    await enterChat(page, baseUrl);
    await page.waitForTimeout(350);

    await page.screenshot({
      path: path.join(OUT_DIR, `chat-${vp.name}-${theme}.png`),
      fullPage: false,
    });

    const layoutMetrics = await page.evaluate(() => {
      const scrollWidth = document.documentElement.scrollWidth;
      const innerWidth = window.innerWidth;
      const footer = document.querySelector('footer');
      const header = document.querySelector('header');
      const floatingBtn = document.querySelector('[data-testid="floating-mitra-trigger"]');
      const footerRect = footer?.getBoundingClientRect();
      const headerRect = header?.getBoundingClientRect();
      const floatRect = floatingBtn?.getBoundingClientRect();

      let gapToFooter = 999;
      let overlaps = false;
      if (floatRect && footerRect) {
        gapToFooter = Math.round(footerRect.top - floatRect.bottom);
        if (floatRect.bottom > footerRect.top + 1 && floatRect.right > footerRect.left && floatRect.left < footerRect.right) {
          overlaps = true;
        }
      }
      if (floatRect && headerRect) {
        if (floatRect.top < headerRect.bottom - 1 && floatRect.right > headerRect.left && floatRect.left < headerRect.right) {
          overlaps = true;
        }
      }
      return {
        scrollWidth,
        innerWidth,
        horizontalOverflowPx: Math.max(0, scrollWidth - innerWidth),
        floatingMitraGapToFooterPx: gapToFooter,
        floatingMitraOverlapsFooterOrHeader: overlaps,
      };
    });

    // Run real axe-core audit on Chat view
    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    const seriousOrCritical = axeResults.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );

    const axeDetails = seriousOrCritical.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.slice(0, 12).map((n) => ({
        target: n.target,
        html: n.html.slice(0, 140),
        summary: n.failureSummary,
      })),
    }));
    if (axeDetails.length > 0) {
      console.log(`AXE_DETAILS (${vp.name}/${theme}):`, JSON.stringify(axeDetails, null, 2));
    }

    // Test Radix BottomSheet Model Picker
    let modelPickerOpenedCleanly = false;
    const modelPickerBtn = page.locator('[data-testid="chat-model-picker-btn"]');
    if (await modelPickerBtn.isVisible().catch(() => false)) {
      await modelPickerBtn.click();
      const sheet = page.locator('[data-testid="chat-model-picker-sheet"]');
      await sheet.waitFor({ state: 'visible', timeout: 5_000 });
      modelPickerOpenedCleanly = await sheet.isVisible();
      if (theme === 'dark') {
        await page.screenshot({
          path: path.join(OUT_DIR, `model-sheet-${vp.name}.png`),
          fullPage: false,
        });
      }
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }

    // Open Live Studio via chat-live-call-btn (or FloatingMitra sheet fallback)
    let livePrimaryButtonCount = 0;
    let liveMoreSheetOpenedCleanly = false;
    let screenShareNoticeVisible = false;

    const liveHeaderBtn = page.locator('[data-testid="chat-live-call-btn"]').first();
    if (await liveHeaderBtn.isVisible().catch(() => false)) {
      await liveHeaderBtn.click();
      const liveModal = page.locator('[data-testid="mitra-live-modal"]');
      await liveModal.waitFor({ state: 'visible', timeout: 5_000 });

      livePrimaryButtonCount = await page
        .locator('[data-testid="live-primary-controls"] button')
        .count();

      if (theme === 'dark') {
        await page.screenshot({
          path: path.join(OUT_DIR, `live-${vp.name}.png`),
          fullPage: false,
        });
      }

      const moreBtn = page.locator('[data-testid="mitra-live-more-btn"]');
      if (await moreBtn.isVisible().catch(() => false)) {
        await moreBtn.click();
        const moreSheet = page.locator('[data-testid="mitra-live-more-sheet"]');
        await moreSheet.waitFor({ state: 'visible', timeout: 5_000 });
        liveMoreSheetOpenedCleanly = await moreSheet.isVisible();
        const note = page.locator('[data-testid="live-screen-share-note"]');
        screenShareNoticeVisible = await note.isVisible().catch(() => false);
        if (theme === 'dark') {
          await page.screenshot({
            path: path.join(OUT_DIR, `live-more-sheet-${vp.name}.png`),
            fullPage: false,
          });
        }
      }
    }

    return {
      viewport: vp.name,
      theme,
      scrollWidth: layoutMetrics.scrollWidth,
      innerWidth: layoutMetrics.innerWidth,
      horizontalOverflowPx: layoutMetrics.horizontalOverflowPx,
      floatingMitraGapToFooterPx: layoutMetrics.floatingMitraGapToFooterPx,
      floatingMitraOverlapsFooterOrHeader: layoutMetrics.floatingMitraOverlapsFooterOrHeader,
      modelPickerOpenedCleanly,
      livePrimaryButtonCount,
      liveMoreSheetOpenedCleanly,
      screenShareNoticeVisible,
      axeSeriousOrCriticalCount: seriousOrCritical.length,
      axeViolations: axeResults.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.length,
      })),
      consoleErrors,
      pageErrors,
    };
  } finally {
    await context.close();
  }
}

async function main(): Promise<void> {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const port = Number(process.env.GROUP_E_PREVIEW_PORT || 4173);
  const baseUrl = process.env.AUDIT_BASE_URL || `http://127.0.0.1:${port}`;
  let previewProc: ChildProcess | null = null;

  if (!process.env.AUDIT_BASE_URL) {
    previewProc = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
      stdio: 'ignore',
      detached: true,
    });
    await waitForServer(baseUrl, 20_000);
  }

  const executablePath = resolveChromiumExecutable();
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const viewports = [
      { name: '360x800', width: 360, height: 800 },
      { name: '412x915', width: 412, height: 915 },
    ];
    const results: ViewportCheckResult[] = [];
    for (const vp of viewports) {
      results.push(await runViewportAudit(browser, baseUrl, vp, 'dark'));
      results.push(await runViewportAudit(browser, baseUrl, vp, 'light'));
    }

    const reportPath = path.join(OUT_DIR, 'groupE_playwright_report.json');
    fs.writeFileSync(reportPath, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
    console.log(JSON.stringify({ reportPath, results }, null, 2));

    const failures: string[] = [];
    for (const r of results) {
      if (r.horizontalOverflowPx > 0) {
        failures.push(`${r.viewport}/${r.theme}: horizontalOverflowPx=${r.horizontalOverflowPx}`);
      }
      if (r.floatingMitraOverlapsFooterOrHeader) {
        failures.push(`${r.viewport}/${r.theme}: FloatingMitraWidget overlaps header/footer`);
      }
      if (!r.modelPickerOpenedCleanly) {
        failures.push(`${r.viewport}/${r.theme}: Radix model picker sheet failed to open`);
      }
      if (r.livePrimaryButtonCount !== 4) {
        failures.push(`${r.viewport}/${r.theme}: Expected 4 dock buttons (Mic, Camera, More, End), got ${r.livePrimaryButtonCount}`);
      }
      if (!r.liveMoreSheetOpenedCleanly || !r.screenShareNoticeVisible) {
        failures.push(`${r.viewport}/${r.theme}: Live More sheet or screen share notice missing`);
      }
      if (r.axeSeriousOrCriticalCount > 0) {
        failures.push(`${r.viewport}/${r.theme}: axe serious/critical=${r.axeSeriousOrCriticalCount} (${JSON.stringify(r.axeViolations)})`);
      }
      if (r.pageErrors.length > 0) {
        failures.push(`${r.viewport}/${r.theme}: pageErrors=${JSON.stringify(r.pageErrors)}`);
      }
    }
    if (failures.length > 0) {
      console.error('GROUP_E_PLAYWRIGHT_FAILURES:', failures);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    if (previewProc && previewProc.pid) {
      try {
        process.kill(-previewProc.pid, 'SIGKILL');
      } catch {
        // ignore
      }
    }
  }
}

void main();
