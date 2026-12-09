// Inline src/shell.html + src/scenes/<id>.{js,css} (in src/order.json order) into dist/model-booth-loop.html
// Missing scenes are skipped with a warning, so the loop can be built while scenes are in progress.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const order = JSON.parse(readFileSync(join(root, 'src/order.json'), 'utf8'));
let css = '', js = '';
for (const id of order) {
  const jsPath = join(root, 'src/scenes', id + '.js'), cssPath = join(root, 'src/scenes', id + '.css');
  if (!existsSync(jsPath)) { console.warn('skip (missing):', id); continue; }
  if (existsSync(cssPath)) css += `<style data-scene="${id}">\n${readFileSync(cssPath, 'utf8')}\n</style>\n`;
  js += `<script data-scene="${id}">\n${readFileSync(jsPath, 'utf8')}\n</script>\n`;
}
const html = readFileSync(join(root, 'src/shell.html'), 'utf8')
  .replace('<!--__SCENE_CSS__-->', () => css).replace('<!--__SCENES__-->', () => js);
writeFileSync(join(root, 'dist/model-booth-loop.html'), html);
console.log('built dist/model-booth-loop.html', (html.length / 1024).toFixed(0) + 'KB');
