// Inline the shared shell and ordered scenes, with optional overrides from src/variants/<name>.
// Missing scenes are skipped with a warning, so the loop can be built while scenes are in progress.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const [flag, variant] = args;
if (args.length && (args.length !== 2 || flag !== '--variant' || !/^[a-z0-9][a-z0-9_-]*$/i.test(variant))) {
  console.error('usage: node tools/build.mjs [--variant <name>]');
  process.exit(2);
}
const src = join(root, 'src');
const override = variant ? join(src, 'variants', variant) : null;
if (override && !existsSync(override)) {
  console.error(`unknown variant: ${variant}`);
  process.exit(2);
}
function sourcePath(relativePath) {
  const variantPath = override && join(override, relativePath);
  return variantPath && existsSync(variantPath) ? variantPath : join(src, relativePath);
}

const order = JSON.parse(readFileSync(sourcePath('order.json'), 'utf8'));
let css = '', js = '';
if (variant === 'service-flow') {
  const dataPath = join(root, 'private', 'service-flow.json');
  if (!existsSync(dataPath)) {
    console.error('Run python tools/extract-real.py from docs/design/booth-loop before building service-flow.');
    process.exit(2);
  }
  const data = JSON.parse(readFileSync(dataPath, 'utf8'));
  js += `<script>window.BOOTH_DATA = ${JSON.stringify(data).replaceAll('<', '\\u003c')};</script>\n`;
}
for (const id of order) {
  const jsPath = sourcePath(`scenes/${id}.js`), cssPath = sourcePath(`scenes/${id}.css`);
  if (!existsSync(jsPath)) { console.warn('skip (missing):', id); continue; }
  if (existsSync(cssPath)) css += `<style data-scene="${id}">\n${readFileSync(cssPath, 'utf8')}\n</style>\n`;
  js += `<script data-scene="${id}">\n${readFileSync(jsPath, 'utf8')}\n</script>\n`;
}
const html = readFileSync(join(src, 'shell.html'), 'utf8')
  .replace('<!--__SCENE_CSS__-->', () => css).replace('<!--__SCENES__-->', () => js);
const output = variant ? `dist/model-booth-loop-${variant}.html` : 'dist/model-booth-loop.html';
mkdirSync(dirname(join(root, output)), { recursive: true });
writeFileSync(join(root, output), html);
console.log('built', output, (html.length / 1024).toFixed(0) + 'KB');
