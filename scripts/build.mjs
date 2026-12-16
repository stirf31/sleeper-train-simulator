// Production build. Uses Vite when it is installed (normal `npm i` setups); otherwise falls back to
// esbuild with the same entry, so offline/sandboxed environments still produce an identical dist/.
import { existsSync, mkdirSync, readFileSync, writeFileSync, cpSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

async function tryVite() {
  try {
    const vite = await import('vite');
    await vite.build({ root, configFile: resolve(root, 'vite.config.ts') });
    return true;
  } catch (err) {
    if (err && err.code === 'ERR_MODULE_NOT_FOUND') return false;
    throw err;
  }
}

async function esbuildFallback() {
  let esbuild;
  const candidates = ['esbuild', '/opt/npm-tools/node_modules/esbuild'];
  for (const c of candidates) {
    try { esbuild = require(c); break; } catch { /* next */ }
  }
  if (!esbuild) throw new Error('Neither vite nor esbuild is available. Run `npm install`.');
  const out = resolve(root, process.env.NS_OUT || 'dist');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(resolve(out, 'assets'), { recursive: true });
  const result = await esbuild.build({
    entryPoints: [resolve(root, 'src/main.ts')],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    sourcemap: true,
    outfile: resolve(out, 'assets/main.js'),
    nodePaths: [resolve(root, 'node_modules')],
    metafile: true,
    logLevel: 'warning',
    define: { 'import.meta.env.DEV': 'false' },
  });
  const html = readFileSync(resolve(root, 'index.html'), 'utf8')
    .replace(/<script type="module" src="\/src\/main.ts"><\/script>/, '<script type="module" src="./assets/main.js"></script>');
  writeFileSync(resolve(out, 'index.html'), html);
  if (existsSync(resolve(root, 'public'))) cpSync(resolve(root, 'public'), out, { recursive: true });
  const bytes = Object.values(result.metafile.outputs).reduce((s, o) => s + o.bytes, 0);
  console.log(`esbuild: dist/ written (${(bytes / 1024).toFixed(0)} KiB incl. sourcemap)`);
}

if (process.env.NS_OUT || !(await tryVite())) {
  console.log('vite not installed – using esbuild fallback');
  await esbuildFallback();
}
