// Shared headless harness for the Tokyo snow QA (static server + SwiftShader Chrome + page helpers).
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';

const require = createRequire(import.meta.url);

export function loadPlaywright() {
  const tries = ['playwright', '/opt/npm-tools/node_modules/playwright', 'playwright-core'];
  for (const t of tries) {
    try { return require(t); } catch { /* next */ }
  }
  throw new Error('playwright not found (looked in node_modules and /opt/npm-tools/node_modules)');
}

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.map': 'application/json', '.wasm': 'application/wasm',
  '.ktx2': 'application/octet-stream', '.bin': 'application/octet-stream', '.woff2': 'font/woff2',
};

/** Tiny static server for the built dist dir; resolves { url, close }. */
export function serve(dir) {
  const root = resolve(dir);
  if (!existsSync(join(root, 'index.html'))) throw new Error(`no index.html in ${root} (build first: NS_OUT=${dir} node scripts/build.mjs)`);
  const srv = createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let f = normalize(join(root, p));
    if (!f.startsWith(root)) { res.writeHead(403); res.end(); return; }
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(f).pipe(res);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() })));
}

export const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
export const ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--ignore-gpu-blocklist',
  '--enable-webgl', '--disable-gpu-sandbox', '--disable-background-networking', '--disable-sync', '--no-first-run',
  '--disable-component-update'];

export const PROFILES = {
  desktop: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
  mobile: {
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  },
};

const HARNESS_NOISE = ['GPU stall due to ReadPixels'];

/** Open a page with ?test&query, wait for data-ready; collects console output. */
export async function boot(browser, base, profile, query) {
  const ctx = await browser.newContext(PROFILES[profile]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(600000);
  const logs = [];
  page.on('console', (m) => logs.push({ type: m.type(), text: m.text().slice(0, 600) }));
  page.on('pageerror', (e) => logs.push({ type: 'pageerror', text: String(e).slice(0, 600) }));
  const t0 = Date.now();
  await page.goto(`${base}/?test&${query}`, { waitUntil: 'load', timeout: 300000 });
  await page.waitForSelector('body[data-ready="1"]', { state: 'attached', timeout: 420000 });
  return { ctx, page, logs, bootS: (Date.now() - t0) / 1000 };
}

/** Console errors / GLSL warnings (harness readback stalls ignored) + program diagnostics + GL error. */
export async function diagnostics(page, logs) {
  const programs = await page.evaluate(() => (__NS.renderer.info.programs || []).map((p) => ({
    name: p.name, ok: p.diagnostics ? p.diagnostics.runnable : true,
    log: p.diagnostics ? [p.diagnostics.programLog, p.diagnostics.vertexShader.log, p.diagnostics.fragmentShader.log].join(' ').trim() : '',
  })).filter((p) => !p.ok || p.log));
  const glError = await page.evaluate(() => __NS.renderer.getContext().getError());
  const kept = logs.filter((l) => !HARNESS_NOISE.some((h) => l.text.includes(h)));
  const errors = kept.filter((l) => l.type === 'error' || l.type === 'pageerror');
  const shaderWarnings = kept.filter((l) => l.type === 'warning' && /THREE|WebGL|GLSL|shader|program/i.test(l.text));
  return { errors, shaderWarnings, programs, glError };
}
