// Dev-only: bundles src/worlds/tokyo4500/signs/preview.ts into verify/signs/dist/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const require = createRequire(import.meta.url);
let esbuild;
for (const c of ['esbuild', '/opt/npm-tools/node_modules/esbuild']) { try { esbuild = require(c); break; } catch { /* next */ } }
const out = resolve(here, 'dist');
mkdirSync(out, { recursive: true });
await esbuild.build({
  entryPoints: [resolve(root, 'src/worlds/tokyo4500/signs/preview.ts')], bundle: true, format: 'esm', target: 'es2022',
  outfile: resolve(out, 'main.js'), nodePaths: [resolve(root, 'node_modules')], logLevel: 'warning',
  define: { 'import.meta.env.DEV': 'false' },
});
writeFileSync(resolve(out, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><title>sg</title></head><body><script type="module" src="./main.js"></script></body></html>');
console.log('verify/signs/dist written');
