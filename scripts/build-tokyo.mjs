// Dev-only: bundles the Tokyo 4500 preview (src/dev/tokyoPreview.ts) into dist-tk/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let esbuild;
for (const c of ['esbuild', '/opt/npm-tools/node_modules/esbuild']) { try { esbuild = require(c); break; } catch { /* next */ } }
const out = resolve(root, 'dist-tk');
mkdirSync(out, { recursive: true });
await esbuild.build({
  entryPoints: [resolve(root, 'src/dev/tokyoPreview.ts')], bundle: true, format: 'esm', target: 'es2022',
  outfile: resolve(out, 'main.js'), nodePaths: [resolve(root, 'node_modules')], logLevel: 'warning',
  define: { 'import.meta.env.DEV': 'false' },
});
writeFileSync(resolve(out, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><title>tk</title></head><body><script type="module" src="./main.js"></script></body></html>');
console.log('dist-tk/ written');
