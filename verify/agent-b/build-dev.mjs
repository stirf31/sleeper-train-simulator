// Dev bundle of the neon harness (src/worlds/tokyo4500/neonDev.ts) → dist-b-dev/
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const esbuild = require('/opt/npm-tools/node_modules/esbuild');
const PREV = true; // the standalone preview (the in-app harness was retired once A mounted NeonSystem)
const out = resolve(root, PREV ? 'dist-b-prev' : 'dist-b-dev');
rmSync(out, { recursive: true, force: true });
mkdirSync(resolve(out, 'assets'), { recursive: true });
await esbuild.build({
  entryPoints: [resolve(root, 'src/worlds/tokyo4500/neonPreview.ts')], bundle: true, format: 'esm', target: 'es2022', minify: false,
  outfile: resolve(out, 'assets/main.js'), nodePaths: [resolve(root, 'node_modules')], logLevel: 'warning',
  define: { 'import.meta.env.DEV': 'false' },
});
const html = PREV ? '<!doctype html><html><body><script type="module" src="./assets/main.js"></script></body></html>' : readFileSync(resolve(root, 'index.html'), 'utf8').replace(/<script type="module" src="\/src\/main.ts"><\/script>/, '<script type="module" src="./assets/main.js"></script>');
writeFileSync(resolve(out, 'index.html'), html);
import('node:fs').then((fs) => fs.cpSync(resolve(root, 'public'), out, { recursive: true }));
console.log('dev bundle ok');
