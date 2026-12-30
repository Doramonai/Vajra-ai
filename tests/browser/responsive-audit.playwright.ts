/**
 * OmniAgent Responsive UI Audit & Verification Suite (Playwright)
 * Connects to an already-running server (default: http://127.0.0.1:3000) so container
 * RAM is never spiked by spawning a duplicate Express/Vite process.
 *
 * Usage:
 *   PHASE=before npx tsx tests/browser/responsive-audit.playwright.ts
 *   PHASE=after  npx tsx tests/browser/responsive-audit.playwright.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';

const BASE_URL = process.env.AUDIT_BASE_URL || 'http://127.0.0.1:3000';
const PHASE = process.env.PHASE === 'after' ? 'after' : 'before';
const OUT_DIR = path.join(process.cwd(), 'test-results', 'responsive', PHASE);

interface ViewportSpec {
  name: string;
  width: number;
  height: number;
  group: 'mobile' | 'tablet' | 'desktop';
  capture: boolean;
}

const VIEWPORTS: ViewportSpec[] = [
  { name: '320x568', width: 320, height: 568, group: 'mobile', capture: true },
  { name: '360x800', width: 360, height: 800, group: 'mobile', capture: true },
  { name: '375x812', width: 375, height: 812, group: 'mobile', capture: true },
  { name: '390x844', width: 390, height: 844, group: 'mobile', capture: true },
  { name: '412x915', width: 412, height: 915, group: 'mobile', capture: true },
  { name: '430x932', width: 430, height: 932, group: 'mobile', capture: true },
  { name: '768x1024', width: 768, height: 1024, group: 'tablet', capture: true },
  { name: '820x1180', width: 820, height: 1180, group: 'tablet', capture: false },
  { name: '1024x768', width: 1024, height: 768, group: 'tablet', capture: true },
  { name: '1280x720', width: 1280, height: 720, group: 'desktop', capture: true },
  { name: '1366x768', width: 1366, height: 768, group: 'desktop', capture: false },
  { name: '1440x900', width: 1440, height: 900, group: 'desktop', capture: true },
  { name: '1920x1080', width: 1920, height: 1080, group: 'desktop', capture: true },
];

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

async function enterChat(page: Page): Promise<void> {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const ta = page.locator('textarea').first();
    if (await ta.isVisible().catch(() => false)) {
      return;
    }

    const guestBtn = page.getByRole('button', { name: /Continue as Guest|लॉगिन किए बिना आगे बढ़ें/i }).first();
    if (await guestBtn.isVisible().catch(() => false)) {
      await guestBtn.click().catch(() => {});
      await page.waitForTimeout(300);
      continue;
    }

    const startBtn = page.getByRole('button', { name: /Get Started|Start|शुरू करें/i }).first();
    if (await startBtn.isVisible().catch(() => false)) {
      await startBtn.click().catch(() => {});
      await page.waitForTimeout(300);
      continue;
    }

    await page.waitForTimeout(250);
  }

  await page.waitForSelector('textarea', { timeout: 5_000 });
}

interface ViewportMetrics {
  viewport: string;
  group: string;
  docScrollWidth: number;
  innerWidth: number;
  horizontalOverflowPx: number;
  mainScrollOverflowPx: number;
  headerHeight: number;
  headerOverflowPx: number;
  headerClippedButtons: string[];
  headerOverlaps: number;
  composerVisible: boolean;
  composerHeight: number;
  textareaWidth: number;
  textareaFontSize: string;
  sendBtnVisible: boolean;
  sendBtnInViewport: boolean;
  smallTouchTargets: Array<{ label: string; w: number; h: number }>;
  liveLabelVisible: boolean;
  consoleErrors: string[];
  pageErrors: string[];
}

async function collectMetrics(page: Page, vp: ViewportSpec, consoleErrors: string[], pageErrors: string[]): Promise<ViewportMetrics> {
  const m = await page.evaluate(() => {
    const innerWidth = window.innerWidth;
    const innerHeight = window.innerHeight;
    const docScrollWidth = document.documentElement.scrollWidth;
    const main = document.querySelector('main');
    const mainScrollOverflowPx = main ? Math.max(0, main.scrollWidth - main.clientWidth) : 0;

    const header = document.querySelector('header');
    const headerRect = header ? header.getBoundingClientRect() : null;
    const headerHeight = headerRect ? Math.round(headerRect.height) : 0;
    const headerOverflowPx = header ? Math.max(0, header.scrollWidth - header.clientWidth) : 0;

    const headerClippedButtons: string[] = [];
    const headerButtonRects: Array<{ label: string; rect: DOMRect }> = [];
    if (header && headerRect) {
      const hBtns = Array.from(header.querySelectorAll('button, a')).filter((el) => {
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      });
      for (const el of hBtns) {
        const r = el.getBoundingClientRect();
        const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || 'btn')
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 28);
        if (r.right > innerWidth + 1 || r.left < -1) {
          headerClippedButtons.push(`${label}(left=${Math.round(r.left)},right=${Math.round(r.right)})`);
        }
        headerButtonRects.push({ label, rect: r });
      }
    }

    let headerOverlaps = 0;
    for (let i = 0; i < headerButtonRects.length; i++) {
      for (let j = i + 1; j < headerButtonRects.length; j++) {
        const a = headerButtonRects[i].rect;
        const b = headerButtonRects[j].rect;
        const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (xOverlap > 2 && yOverlap > 2) headerOverlaps++;
      }
    }

    const footer = document.querySelector('footer');
    const footerRect = footer ? footer.getBoundingClientRect() : null;
    const ta = document.querySelector('textarea') as HTMLTextAreaElement | null;
    const taRect = ta ? ta.getBoundingClientRect() : null;
    const textareaFontSize = ta ? getComputedStyle(ta).fontSize : '';

    const sendBtn = document.querySelector('button[aria-label="Send message"]') as HTMLButtonElement | null;
    const sendRect = sendBtn ? sendBtn.getBoundingClientRect() : null;
    const sendBtnVisible = Boolean(sendRect && sendRect.width > 0 && sendRect.height > 0);
    const sendBtnInViewport = Boolean(
      sendRect && sendRect.right <= innerWidth + 1 && sendRect.bottom <= innerHeight + 1 && sendRect.left >= -1
    );

    // Measure visible interactive buttons in header, footer, and message area
    const smallTouchTargets: Array<{ label: string; w: number; h: number }> = [];
    const interactive = Array.from(document.querySelectorAll('header button, footer button, main button'));
    for (const el of interactive) {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (s.display === 'none' || s.visibility === 'hidden' || r.width === 0 || r.height === 0) continue;
      if (r.width < 36 || r.height < 36) {
        const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || 'btn')
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 28);
        smallTouchTargets.push({ label, w: Math.round(r.width), h: Math.round(r.height) });
      }
    }

    // Check if the Live button text span is rendered (tests Tailwind xs: breakpoint)
    const liveBtn = Array.from(document.querySelectorAll('header button')).find((b) =>
      (b.getAttribute('title') || '').includes('Live') || (b.textContent || '').includes('Live')
    );
    const liveSpan = liveBtn?.querySelector('span');
    const liveLabelVisible = liveSpan ? getComputedStyle(liveSpan).display !== 'none' : false;

    return {
      innerWidth,
      docScrollWidth,
      horizontalOverflowPx: Math.max(0, docScrollWidth - innerWidth),
      mainScrollOverflowPx,
      headerHeight,
      headerOverflowPx,
      headerClippedButtons,
      headerOverlaps,
      composerVisible: Boolean(footerRect && footerRect.height > 0 && footerRect.bottom <= innerHeight + 2),
      composerHeight: footerRect ? Math.round(footerRect.height) : 0,
      textareaWidth: taRect ? Math.round(taRect.width) : 0,
      textareaFontSize,
      sendBtnVisible,
      sendBtnInViewport,
      smallTouchTargets,
      liveLabelVisible,
    };
  });

  return {
    viewport: vp.name,
    group: vp.group,
    ...m,
    consoleErrors: [...consoleErrors],
    pageErrors: [...pageErrors],
  };
}

async function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const executablePath = resolveChromiumExecutable();
  const browser: Browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const results: ViewportMetrics[] = [];
  const stressResults: Record<string, unknown> = {};

  try {
    for (const vp of VIEWPORTS) {
      const ctx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: vp.group === 'mobile' ? 2 : 1,
      });
      await ctx.addInitScript(() => {
        try {
          localStorage.setItem(
            'tattva_authenticated_user',
            JSON.stringify({
              id: 'guest-responsive-audit',
              email: null,
              displayName: 'Guest Tester',
              photoUrl: null,
              provider: 'guest',
            })
          );
        } catch {}
      });
      const page = await ctx.newPage();
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on('pageerror', (e) => pageErrors.push(e?.message || String(e)));
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const t = msg.text();
          if (!t.includes('fonts.googleapis') && !t.includes('fonts.gstatic') && !t.includes('WebSocket')) {
            consoleErrors.push(t.slice(0, 140));
          }
        }
      });

      await enterChat(page);
      await page.waitForTimeout(350);

      const metrics = await collectMetrics(page, vp, consoleErrors, pageErrors);
      results.push(metrics);

      if (vp.capture) {
        await page.screenshot({
          path: path.join(OUT_DIR, `chat_${vp.name}.png`),
          fullPage: false,
          animations: 'disabled',
        });
      }

      // On 320x568 and 390x844, test SidebarDrawer open state & Escape-to-close
      if (vp.name === '320x568' || vp.name === '390x844') {
        const menuBtn = page.locator('header button[aria-label="Open menu drawer"], header button[title*="Menu Drawer"]').first();
        if (await menuBtn.isVisible().catch(() => false)) {
          await menuBtn.click();
          await page.waitForTimeout(450);
          const drawerSelector = '[role="dialog"][aria-label="Navigation menu"]';
          const drawerOverflow = await page.evaluate((sel) => ({
            docOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
            drawerWidth: Math.round(document.querySelector(sel)?.getBoundingClientRect().width || 0),
          }), drawerSelector);
          stressResults[`sidebar_${vp.name}`] = drawerOverflow;
          await page.screenshot({
            path: path.join(OUT_DIR, `sidebar_${vp.name}.png`),
            fullPage: false,
            animations: 'disabled',
          });
          await page.keyboard.press('Escape');
          await page.locator(drawerSelector).waitFor({ state: 'hidden', timeout: 2000 }).catch(() => {});
          const stillOpen = await page.locator(drawerSelector).isVisible().catch(() => false);
          stressResults[`sidebar_escape_closes_${vp.name}`] = !stillOpen;
          if (stillOpen) {
            await page.locator(`${drawerSelector} button`).first().click().catch(() => {});
            await page.waitForTimeout(300);
          }
        }
        // Also capture the '+' menu on 320x568 to verify mobile Emoji picker entry
        if (vp.name === '320x568') {
          const plusBtn = page.locator('footer button[aria-label="Tools and attachments"]').first();
          if (await plusBtn.isVisible().catch(() => false)) {
            await plusBtn.click();
            await page.waitForTimeout(250);
            const emojiMenuItemVisible = await page.getByText(/Emoji Picker/i).isVisible().catch(() => false);
            stressResults['mobile_plus_emoji_entry_320x568'] = emojiMenuItemVisible;
            await page.screenshot({
              path: path.join(OUT_DIR, `plus_menu_320x568.png`),
              fullPage: false,
              animations: 'disabled',
            });
            await page.keyboard.press('Escape');
            await page.waitForTimeout(200);
          }
        }
      }

      await ctx.close();
    }

    // Stress test: Rich Hindi + English + Long URL + Markdown Table + Code Block + Image at 320x568, 390x844, 1440x900
    for (const vp of [
      { name: '320x568', width: 320, height: 568 },
      { name: '390x844', width: 390, height: 844 },
      { name: '1440x900', width: 1440, height: 900 },
    ]) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      await ctx.addInitScript(() => {
        try {
          localStorage.setItem(
            'tattva_authenticated_user',
            JSON.stringify({
              id: 'guest-stress-audit',
              email: null,
              displayName: 'Guest Tester',
              photoUrl: null,
              provider: 'guest',
            })
          );
        } catch {}
      });
      const page = await ctx.newPage();
      await page.route('**/api/chat', async (route) => {
        const longUrl = 'https://example.com/very/long/unbroken/path/segment_with_underscores_and_query_params?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ&redirect=https%3A%2F%2Fomniagent.example.com%2Fcallback';
        const md = [
          '## 🚀 OmniAgent रिस्पॉन्सिव स्ट्रेस टेस्ट (Hindi + English)',
          '',
          'नमस्ते! यह एक लंबा पैराग्राफ है जिसमें **हिंदी देवनागरी**, *English formatting*, `inline_very_long_identifier_name_without_spaces_1234567890` और यह बिना टूटा हुआ लंबा URL है:',
          '',
          longUrl,
          '',
          '### तुलना तालिका (Comparison Table)',
          '| Feature | Mobile (320px) | Tablet (768px) | Desktop (1440px) | Notes |',
          '| :--- | :--- | :--- | :--- | :--- |',
          '| Header Layout | Compact non-wrapping | Balanced spacing | Full labels | Zero clipping |',
          '| Composer Bar | Wide textarea | Full tools | Max readable | Touch friendly |',
          '| Code Blocks | Internal horizontal scroll | Clean padding | Syntax highlight | No page scroll |',
          '',
          '```typescript',
          'export function calculateResponsiveViewportScale(width: number, height: number, visualViewportOffsetTop: number): { safeHeight: number; keyboardOpen: boolean } {',
          '  const thresholdPx = 110;',
          '  return { safeHeight: Math.max(240, height - visualViewportOffsetTop), keyboardOpen: window.innerHeight - height > thresholdPx };',
          '}',
          '```',
        ].join('\n');

        const sseBody =
          `data: ${JSON.stringify({ text: md })}\n\n` +
          `data: ${JSON.stringify({ done: true, model: 'stress-test-stream', provider: 'Audit' })}\n\n`;

        await route.fulfill({
          status: 200,
          headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
          body: sseBody,
        });
      });

      await enterChat(page);
      const ta = page.locator('textarea').first();
      await ta.fill('https://superlongdomainexample.org/unbroken_token_string_1234567890123456789012345678901234567890 हिंदी + English test message');
      await page.locator('button[aria-label="Send message"]').click();
      await page.waitForSelector('table', { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(700);

      const overflowCheck = await page.evaluate(() => {
        const docOverflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
        const main = document.querySelector('main');
        const mainOverflow = main ? Math.max(0, main.scrollWidth - main.clientWidth) : 0;
        const header = document.querySelector('header');
        const headerOverflow = header ? Math.max(0, header.scrollWidth - header.clientWidth) : 0;
        const footer = document.querySelector('footer');
        const footerRect = footer ? footer.getBoundingClientRect() : null;
        return {
          docOverflow,
          mainOverflow,
          headerOverflow,
          composerInViewport: Boolean(footerRect && footerRect.bottom <= window.innerHeight + 2),
        };
      });
      stressResults[`rich_message_${vp.name}`] = overflowCheck;

      await page.screenshot({
        path: path.join(OUT_DIR, `rich_chat_${vp.name}.png`),
        fullPage: false,
        animations: 'disabled',
      });

      // Simulated Android soft-keyboard open height (360x440 & 390x500)
      if (vp.name === '390x844') {
        await page.setViewportSize({ width: 390, height: 480 });
        await page.locator('textarea').first().focus();
        await page.waitForTimeout(350);
        const kbCheck = await page.evaluate(() => {
          const footer = document.querySelector('footer');
          const r = footer?.getBoundingClientRect();
          const taEl = document.querySelector('textarea')?.getBoundingClientRect();
          return {
            innerHeight: window.innerHeight,
            docOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
            composerBottom: r ? Math.round(r.bottom) : -1,
            composerHeight: r ? Math.round(r.height) : 0,
            composerFits: Boolean(r && r.top >= 0 && r.bottom <= window.innerHeight + 2),
            textareaWidth: taEl ? Math.round(taEl.width) : 0,
          };
        });
        stressResults['keyboard_sim_390x480'] = kbCheck;
        await page.screenshot({
          path: path.join(OUT_DIR, `keyboard_sim_390x480.png`),
          fullPage: false,
          animations: 'disabled',
        });

        // Plus menu while keyboard is open
        const plusBtn = page.locator('footer button[title*="Attachment"], footer button[title*="जोड़ें"], footer button[aria-label*="attach" i]').first();
        if (await plusBtn.isVisible().catch(() => false)) {
          await plusBtn.click();
          await page.waitForTimeout(250);
          await page.screenshot({
            path: path.join(OUT_DIR, `plus_menu_kb_390x480.png`),
            fullPage: false,
            animations: 'disabled',
          });
        }
      }

      await ctx.close();
    }

    const report = { phase: PHASE, baseUrl: BASE_URL, timestamp: new Date().toISOString(), results, stressResults };
    fs.writeFileSync(path.join(OUT_DIR, 'metrics.json'), JSON.stringify(report, null, 2));

    console.log(`\n=== RESPONSIVE AUDIT (${PHASE.toUpperCase()}) ===`);
    for (const r of results) {
      console.log(
        `${r.viewport.padEnd(10)} | docOvf=${r.horizontalOverflowPx} mainOvf=${r.mainScrollOverflowPx} hdrH=${r.headerHeight} hdrOvf=${r.headerOverflowPx} hdrClip=${r.headerClippedButtons.length} hdrOvLap=${r.headerOverlaps} | compVis=${r.composerVisible} taW=${r.textareaWidth} taFS=${r.textareaFontSize} sendVis=${r.sendBtnInViewport} | liveLbl=${r.liveLabelVisible} smallTargets=${r.smallTouchTargets.length} errs=${r.pageErrors.length + r.consoleErrors.length}`
      );
      if (r.headerClippedButtons.length) {
        console.log(`   clipped header: ${r.headerClippedButtons.join(', ')}`);
      }
      if (r.smallTouchTargets.length && (r.viewport === '320x568' || r.viewport === '390x844')) {
        console.log(`   small targets (<36px): ${r.smallTouchTargets.map((t) => `${t.label}(${t.w}x${t.h})`).slice(0, 12).join(', ')}`);
      }
    }
    console.log('\n--- STRESS RESULTS ---');
    console.log(JSON.stringify(stressResults, null, 2));
    console.log(`\nScreenshots saved to ${OUT_DIR}`);
  } finally {
    await browser.close().catch(() => {});
  }
}

run().catch((err) => {
  console.error('AUDIT_FAILED:', err);
  process.exit(1);
});
