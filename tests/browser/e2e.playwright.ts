/// <reference types="node" />
/**
 * Real Headless Chromium E2E Verification Suite (Playwright)
 * Runs against the real Express + Vite server with isolated temp storage so
 * production `.chroma-vector-store.json` is never touched.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { prepareRunnableHtmlDocument } from '../../src/utils/widgetRuntime.ts';

const ROOT_DIR = process.cwd();
const ARTIFACT_DIR = path.join(ROOT_DIR, 'test-results', 'playwright');

async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to resolve free port')));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServerReady(baseUrl: string, timeoutMs = 45_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok || res.status === 401 || res.status === 200) {
        return;
      }
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for OmniAgent server at ${baseUrl}`);
}

async function attachErrorCollectors(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const server5xx: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err?.stack || err?.message || String(err));
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore benign browser/offline external CDN warnings if sandbox blocks external fonts
      consoleErrors.push(text);
    }
  });

  page.on('response', (res) => {
    if (res.status() >= 500) {
      server5xx.push(`${res.status()} ${res.url()}`);
    }
  });

  return { pageErrors, consoleErrors, server5xx };
}

function resolveChromiumExecutable(): string | undefined {
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) return envPath;
  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) return defaultPath;
  } catch {
    // fallback search
  }
  const containerCandidates = [
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const candidate of containerCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

async function run() {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omniagent-e2e-'));
  const tmpChromaPath = path.join(tmpDir, 'chroma-e2e.json');
  const tmpSettingsPath = path.join(tmpDir, 'provider-settings-e2e.json');
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  let serverProc: ChildProcess | null = null;
  let browser: Browser | null = null;

  try {
    console.log(`[E2E] Starting OmniAgent Express+Vite server on ${baseUrl} with isolated temp storage...`);
    serverProc = spawn('npx', ['tsx', 'server.ts'], {
      cwd: ROOT_DIR,
      detached: true,
      env: {
        ...process.env,
        PORT: String(port),
        NODE_ENV: 'development',
        CHROMA_PERSIST_PATH: tmpChromaPath,
        USER_PROVIDER_SETTINGS_PATH: tmpSettingsPath,
        TRUST_PROXY: 'false',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let serverStderr = '';
    serverProc.stderr?.on('data', (chunk: Buffer | string) => {
      serverStderr += chunk.toString();
    });

    await waitForServerReady(baseUrl);
    console.log('[E2E] Server health ready. Launching real headless Chromium...');

    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    });

    // -----------------------------------------------------------------------
    // 1. Desktop (1280x800): Landing -> Chat -> Settings -> Studio -> DevLab
    // -----------------------------------------------------------------------
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await desktopCtx.newPage();
    const desktopLogs = await attachErrorCollectors(page);

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForSelector('h1', { timeout: 20_000 });

    const initialTitle = await page.locator('h1').first().innerText();
    assert.ok(initialTitle.length > 0, 'H1 headline should render');

    // Verify zero horizontal overflow on desktop initial view
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    assert.equal(desktopOverflow, true, 'Desktop initial view must not overflow horizontally');
    await page.screenshot({ path: path.join(ARTIFACT_DIR, '01-landing-desktop.png'), fullPage: false, animations: 'disabled' });

    // Handle initial login screen or landing CTA
    const guestBtn = page.getByRole('button', { name: /लॉगिन किए बिना आगे बढ़ें/i });
    if (await guestBtn.isVisible()) {
      await guestBtn.click();
    } else {
      const startBtn = page.getByRole('button', { name: /शुरू करें/i }).first();
      if (await startBtn.isVisible()) {
        await startBtn.click();
      }
    }
    await page.waitForSelector('textarea', { timeout: 15_000 });
    const chatBodyText = await page.locator('main').innerText();
    assert.ok(chatBodyText.includes('नमस्ते'), 'Chat greeting message should render cleanly');
    await page.screenshot({ path: path.join(ARTIFACT_DIR, '02-chat-desktop.png'), fullPage: false, animations: 'disabled' });

    // Open SidebarDrawer -> navigate to SettingsView
    await page.locator('button[title*="Menu Drawer"]').click();
    await page.getByRole('button', { name: /^(?:सेटिंग्स(?:\s*\(Settings\))?|Settings)$/i }).click();
    await page.waitForSelector('[data-settings-shell]', { timeout: 15_000 });
    const settingsText = await page.locator('body').innerText();
    assert.ok(
      settingsText.includes('सेटिंग्स') ||
        settingsText.includes('Gemini') ||
        settingsText.includes('Groq') ||
        settingsText.includes('Settings'),
      'Settings view should render settings configuration UI'
    );
    // Secret leak assertion on DOM
    for (const secretPattern of [/AIza[0-9A-Za-z_-]{20,}/, /nvapi-[0-9A-Za-z_-]{20,}/, /sk-or-v1-[0-9A-Za-z]{20,}/, /gsk_[0-9A-Za-z]{20,}/]) {
      assert.equal(secretPattern.test(settingsText), false, `Settings DOM must not expose secret matching ${secretPattern}`);
    }
    await page.screenshot({ path: path.join(ARTIFACT_DIR, '03-settings-desktop.png'), fullPage: false, animations: 'disabled' });

    // Navigate back to Chat
    await page.getByRole('button').first().click();
    await page.waitForSelector('button[title*="Menu Drawer"]', { timeout: 10_000 });

    // Open SidebarDrawer -> navigate to LandingView (होम स्क्रीन)
    await page.locator('button[title*="Menu Drawer"]').click();
    await page.getByRole('button', { name: /होम स्क्रीन \(Home\)/i }).click();
    await page.waitForSelector('h1', { timeout: 15_000 });

    // Return to ChatView from LandingView
    await page.getByRole('button', { name: /शुरू करें/i }).first().click();
    await page.waitForSelector('textarea', { timeout: 15_000 });

    // Navigate to Foundational Model Studio via SidebarDrawer
    await page.locator('button[title*="Menu Drawer"]').click();
    await page.getByRole('button', { name: /नींव मॉडल स्टूडियो/i }).click();
    await page.waitForSelector('text=नींव मॉडल स्टूडियो', { timeout: 15_000 });
    await page.screenshot({ path: path.join(ARTIFACT_DIR, '04-studio-desktop.png'), fullPage: false, animations: 'disabled' });

    // Navigate back -> SidebarDrawer -> Development Labs
    await page.getByRole('button', { name: /चैट पर वापस जाएं/i }).click();
    await page.waitForSelector('button[title*="Menu Drawer"]', { timeout: 10_000 });
    await page.locator('button[title*="Menu Drawer"]').click();
    await page.getByRole('button', { name: /डेवलपमेंट लैब्स/i }).click();
    await page.waitForSelector('text=Replit & Google AI Studio', { timeout: 15_000 });
    await page.screenshot({ path: path.join(ARTIFACT_DIR, '05-devlab-desktop.png'), fullPage: false, animations: 'disabled' });

    assert.equal(desktopLogs.pageErrors.length, 0, `Unexpected desktop pageErrors: ${desktopLogs.pageErrors.join(' | ')}`);
    assert.equal(desktopLogs.server5xx.length, 0, `Unexpected server 5xx errors: ${desktopLogs.server5xx.join(' | ')}`);
    await desktopCtx.close();
    console.log('[E2E] Desktop navigation & security checks passed.');

    // -----------------------------------------------------------------------
    // 2. Chat Artifact Rendering, CodeSandbox, WebGL/Three.js & Forged postMessage Defense
    // -----------------------------------------------------------------------
    const widgetCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await widgetCtx.addInitScript(() => {
      try {
        localStorage.setItem(
          'tattva_authenticated_user',
          JSON.stringify({
            id: 'guest-widget-test',
            email: null,
            displayName: 'Guest Tester',
            photoUrl: null,
            provider: 'guest',
          })
        );
      } catch {}
    });
    const wPage = await widgetCtx.newPage();
    const wLogs = await attachErrorCollectors(wPage);

    // Mock ONLY /api/chat for this isolated widget + CodeSandbox + WebGL DOM test
    await wPage.route('**/api/chat', async (route) => {
      const widgetHtml = [
        '<!DOCTYPE html><html><head><style>body{margin:0;background:#090d16;overflow:hidden}#status{position:fixed;top:8px;left:8px;color:#38bdf8;font:12px monospace}</style></head>',
        '<body><div id="status">WEBGL_INIT</div><canvas id="gl" width="480" height="320"></canvas>',
        '<script>',
        'const c=document.getElementById("gl");',
        'const gl=c.getContext("webgl2")||c.getContext("webgl")||c.getContext("experimental-webgl");',
        'if(gl&&typeof gl.clearColor==="function"){gl.clearColor(0.05,0.2,0.35,1);gl.clear(gl.COLOR_BUFFER_BIT);document.getElementById("status").textContent="WEBGL_READY";}',
        'else{document.getElementById("status").textContent="WEBGL_UNAVAILABLE";}',
        'c.addEventListener("webglcontextlost",(ev)=>{ev.preventDefault();document.getElementById("status").textContent="CTX_LOST_HANDLED";});',
        '</script></body></html>',
      ].join('');

      const sseBody =
        `data: ${JSON.stringify({
          text:
            `यहाँ आपका इंटरैक्टिव 3D/WebGL और CodeSandbox डेमो तैयार है:\n\n\`\`\`widget:WebGL Verification Scene\n${widgetHtml}\n\`\`\`\n\n\`\`\`python\nprint("hello omniagent")\n\`\`\`\n`,
        })}\n\n` +
        `data: ${JSON.stringify({
          done: true,
          model: 'e2e-verification-stream',
          provider: 'E2E',
        })}\n\n`;

      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
        body: sseBody,
      });
    });

    await wPage.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    const wGuestBtn = wPage.getByRole('button', { name: /लॉगिन किए बिना आगे बढ़ें/i });
    if (await wGuestBtn.isVisible()) {
      await wGuestBtn.click();
    } else {
      const wStartBtn = wPage.getByRole('button', { name: /शुरू करें/i }).first();
      if (await wStartBtn.isVisible()) {
        await wStartBtn.click();
      }
    }
    await wPage.waitForSelector('textarea', { timeout: 15_000 });

    await wPage.locator('textarea').fill('Render an interactive WebGL verification scene and python snippet');
    await wPage.locator('button[aria-label="Send message"]').click();

    // Wait for sandboxed InChatArtifactWidget iframe and CodeSandbox block
    const iframeLoc = wPage.locator('iframe[sandbox*="allow-scripts"]').first();
    await iframeLoc.waitFor({ state: 'visible', timeout: 20_000 });

    const frame = wPage.frameLocator('iframe[sandbox*="allow-scripts"]').first();
    await frame.locator('#gl').waitFor({ state: 'visible', timeout: 15_000 });
    const statusText = await frame.locator('#status').innerText();
    assert.ok(
      statusText === 'WEBGL_READY' || statusText === 'WEBGL_UNAVAILABLE',
      `Expected explicit WebGL status inside sandboxed iframe (no Canvas2D false-positive), got: ${statusText}`
    );

    const canvasBox = await frame.locator('#gl').boundingBox();
    assert.ok(canvasBox && canvasBox.width > 100 && canvasBox.height > 100, 'Canvas must have non-zero visible dimensions');

    // Verify forged postMessage from top window (`e.source === window !== iframe.contentWindow`) is rejected
    await wPage.evaluate(() => {
      window.postMessage({ type: 'WIDGET_RUNTIME_ERROR', error: 'FORGED_SPOOF_SHOULD_BE_IGNORED' }, '*');
    });
    await wPage.waitForTimeout(300);
    const bodyAfterSpoof = await wPage.locator('body').innerText();
    assert.equal(
      bodyAfterSpoof.includes('FORGED_SPOOF_SHOULD_BE_IGNORED'),
      false,
      'InChatArtifactWidget must reject forged postMessage events not originating from its iframe'
    );

    if (statusText === 'WEBGL_READY') {
      // Verify webglcontextlost handler works cleanly inside iframe without uncaught errors
      await frame.locator('#gl').evaluate((canvasEl) => {
        const ev = new Event('webglcontextlost', { cancelable: true });
        canvasEl.dispatchEvent(ev);
      });
      const statusAfterLoss = await frame.locator('#status').innerText();
      assert.equal(statusAfterLoss, 'CTX_LOST_HANDLED', 'webglcontextlost event should be handled cleanly');
    } else {
      console.warn('[E2E] WebGL unavailable inside sandboxed iframe — skipping webglcontextlost test (no Canvas2D pass-through).');
    }

    await wPage.screenshot({ path: path.join(ARTIFACT_DIR, '06-artifact-webgl.png'), fullPage: false, animations: 'disabled' });

    // Real Three.js r170 ES module WebGLRenderer + Scene + render verification inside Chromium
    const threeDoc = prepareRunnableHtmlDocument(
      `<!DOCTYPE html>
<html>
<head></head>
<body style="margin:0;background:#090d16;">
  <canvas id="c" width="320" height="240"></canvas>
  <script type="module">
    import * as THREE from 'three';
    window.__threeCheckResult = {
      ok: false,
      error: null,
      version: THREE?.REVISION || null,
      hasScene: false,
      hasRenderer: false,
      rendered: false,
      nonEmptyPixel: false,
      webglUnavailable: false
    };
    try {
      const canvas = document.getElementById('c');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (!gl) {
        window.__threeCheckResult.webglUnavailable = true;
      } else {
        const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: false, preserveDrawingBuffer: true });
        renderer.setSize(320, 240, false);
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x09111f);
        const camera = new THREE.PerspectiveCamera(60, 320 / 240, 0.1, 100);
        camera.position.set(0, 0, 3);
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(1.6, 1.6, 1.6),
          new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
        );
        scene.add(mesh);
        renderer.render(scene, camera);

        const activeGl = renderer.getContext();
        const centerPixel = new Uint8Array(4);
        activeGl.readPixels(160, 120, 1, 1, activeGl.RGBA, activeGl.UNSIGNED_BYTE, centerPixel);
        const bgPixel = new Uint8Array(4);
        activeGl.readPixels(4, 4, 1, 1, activeGl.RGBA, activeGl.UNSIGNED_BYTE, bgPixel);

        window.__threeCheckResult = {
          ok: true,
          error: null,
          version: THREE.REVISION,
          hasScene: scene instanceof THREE.Scene && scene.children.length === 1,
          hasRenderer: renderer instanceof THREE.WebGLRenderer && Boolean(activeGl),
          rendered: renderer.info.render.calls >= 1 && renderer.info.render.triangles >= 1,
          centerPixel: Array.from(centerPixel),
          bgPixel: Array.from(bgPixel),
          nonEmptyPixel:
            centerPixel[3] > 0 &&
            (centerPixel[0] !== bgPixel[0] || centerPixel[1] !== bgPixel[1] || centerPixel[2] !== bgPixel[2]),
          webglUnavailable: false
        };
      }
    } catch (err) {
      window.__threeCheckResult.error = err && (err.stack || err.message || String(err));
    } finally {
      window.__threeCheckDone = true;
    }
  </script>
</body>
</html>`,
      { title: 'Real Three.js WebGL Verification Harness', includeBlankWatchdog: false }
    );
    const harnessPage = await widgetCtx.newPage();
    const harnessLogs = await attachErrorCollectors(harnessPage);
    await harnessPage.setContent(threeDoc, { waitUntil: 'domcontentloaded' });
    interface ThreeHarnessResult {
      ok: boolean;
      error: string | null;
      version: string | number | null;
      hasScene: boolean;
      hasRenderer: boolean;
      rendered: boolean;
      centerPixel?: number[];
      bgPixel?: number[];
      nonEmptyPixel: boolean;
      webglUnavailable: boolean;
    }
    type ThreeHarnessWindow = Window & {
      __threeCheckDone?: boolean;
      __threeCheckResult?: ThreeHarnessResult;
      __tattvaCleanup3d?: () => void;
    };
    await harnessPage.waitForFunction(
      () => Boolean((window as ThreeHarnessWindow).__threeCheckDone),
      null,
      { timeout: 25_000 }
    );
    const threeCheck = await harnessPage.evaluate(() => {
      const win = window as ThreeHarnessWindow;
      const hasImportMap = Boolean(document.querySelector('script[type="importmap"]'));
      const hasCleanupFn = typeof win.__tattvaCleanup3d === 'function';
      const result = win.__threeCheckResult;
      if (hasCleanupFn) win.__tattvaCleanup3d?.();
      return { hasImportMap, hasCleanupFn, result };
    });
    assert.equal(threeCheck.hasImportMap, true, 'Prepared 3D document must inject Three.js importmap');
    assert.equal(threeCheck.hasCleanupFn, true, 'Prepared 3D document must expose __tattvaCleanup3d cleanup hook');
    assert.equal(harnessLogs.pageErrors.length, 0, `Unexpected Three.js pageErrors: ${harnessLogs.pageErrors.join(' | ')}`);

    if (threeCheck.result?.webglUnavailable) {
      console.warn('[E2E] THREE_JS_VERIFICATION: SKIPPED (environment-limited: WebGL unavailable in Chromium).');
    } else {
      assert.equal(
        threeCheck.result?.error,
        null,
        `Real Three.js harness errored: ${threeCheck.result?.error}`
      );
      assert.equal(threeCheck.result?.ok, true, 'Real Three.js WebGL scene failed to initialize');
      assert.ok(
        Number(threeCheck.result?.version) >= 170,
        `Expected real Three.js r170+, got revision: ${threeCheck.result?.version}`
      );
      assert.equal(threeCheck.result?.hasRenderer, true, 'Real THREE.WebGLRenderer must initialize');
      assert.equal(threeCheck.result?.hasScene, true, 'Real THREE.Scene with geometry mesh must be constructed');
      assert.equal(threeCheck.result?.rendered, true, 'Real Three.js renderer.render() must issue WebGL draw calls');
      assert.equal(
        threeCheck.result?.nonEmptyPixel,
        true,
        `Rendered Three.js canvas center pixel must differ from background (${JSON.stringify(threeCheck.result)})`
      );
      console.log(
        `[E2E] Real Three.js r${threeCheck.result.version} WebGLRenderer + Scene rendered verified (center=${JSON.stringify(
          threeCheck.result.centerPixel
        )}, bg=${JSON.stringify(threeCheck.result.bgPixel)}).`
      );
    }
    await harnessPage.close();

    assert.equal(wLogs.pageErrors.length, 0, `Unexpected widget/WebGL pageErrors: ${wLogs.pageErrors.join(' | ')}`);
    await widgetCtx.close();
    console.log('[E2E] Artifact, WebGL context-loss, real Three.js rendering, and postMessage origin checks completed.');

    // -----------------------------------------------------------------------
    // 3. Mobile (390x844): Responsive Viewport & Overflow Checks + Chat Abort Check
    // -----------------------------------------------------------------------
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mobileCtx.newPage();
    const mobileLogs = await attachErrorCollectors(mPage);

    await mPage.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await mPage.waitForSelector('h1', { timeout: 15_000 });
    const mobileInitialOverflow = await mPage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    assert.equal(mobileInitialOverflow, true, 'Mobile initial viewport (390x844) must have zero horizontal overflow');
    await mPage.screenshot({ path: path.join(ARTIFACT_DIR, '07-landing-mobile.png'), fullPage: false, animations: 'disabled' });

    const mGuestBtn = mPage.getByRole('button', { name: /लॉगिन किए बिना आगे बढ़ें/i });
    if (await mGuestBtn.isVisible()) {
      await mGuestBtn.click();
    } else {
      const mStartBtn = mPage.getByRole('button', { name: /शुरू करें/i }).first();
      if (await mStartBtn.isVisible()) {
        await mStartBtn.click();
      }
    }
    await mPage.waitForSelector('textarea', { timeout: 15_000 });
    const mobileChatOverflow = await mPage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    );
    assert.equal(mobileChatOverflow, true, 'Mobile chat viewport (390x844) must have zero horizontal overflow');
    await mPage.screenshot({ path: path.join(ARTIFACT_DIR, '08-chat-mobile.png'), fullPage: false, animations: 'disabled' });

    assert.equal(mobileLogs.pageErrors.length, 0, `Unexpected mobile pageErrors: ${mobileLogs.pageErrors.join(' | ')}`);
    await mobileCtx.close();

    // Verify 360x800 compact Android & 412x915 Pixel/Galaxy viewports for zero overflow
    for (const [label, width, height, shotName] of [
      ['360x800', 360, 800, '09-mobile-360x800.png'],
      ['412x915', 412, 915, '10-mobile-412x915.png'],
    ] as const) {
      const vpCtx = await browser.newContext({ viewport: { width, height } });
      const vpPage = await vpCtx.newPage();
      const vpLogs = await attachErrorCollectors(vpPage);

      await vpPage.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await vpPage.waitForSelector('h1', { timeout: 15_000 });
      const vpOverflow = await vpPage.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1
      );
      assert.equal(vpOverflow, true, `Mobile viewport (${label}) must have zero horizontal overflow`);
      await vpPage.screenshot({ path: path.join(ARTIFACT_DIR, shotName), fullPage: false, animations: 'disabled' });
      assert.equal(vpLogs.pageErrors.length, 0, `Unexpected ${label} pageErrors: ${vpLogs.pageErrors.join(' | ')}`);
      await vpCtx.close();
    }
    console.log('[E2E] Mobile responsive checks (390x844, 360x800, 412x915) passed.');

    // Check bundle & client DOM never failed with fatal errors
    if (serverStderr.includes('EADDRINUSE')) {
      throw new Error(`Port collision during E2E test: ${serverStderr}`);
    }

    console.log(`[E2E] ALL CHROMIUM PLAYWRIGHT CHECKS PASSED. Screenshots saved in ${ARTIFACT_DIR}`);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    const serverPid = serverProc?.pid;
    if (serverProc && typeof serverPid === 'number' && serverPid > 0) {
      try {
        process.kill(-serverPid, 'SIGTERM');
      } catch {
        try {
          serverProc.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
      await new Promise((r) => setTimeout(r, 400));
      try {
        process.kill(-serverPid, 'SIGKILL');
      } catch {
        // already exited
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('[E2E] FAILED:', err);
    process.exit(1);
  });
