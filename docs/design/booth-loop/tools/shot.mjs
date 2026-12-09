// Usage: node tools/shot.mjs <sceneId> <ms,ms,...> [port]
// Builds first, then screenshots dist at ?only=<id>&t=<ms> into shots/<id>-<ms>.png and prints JS errors.
// BOOTH_VARIANT selects a variant build and saves screenshots under shots/<variant>/.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';
const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');
const repo = join(root, '../../..');
const { launchChrome } = await import(pathToFileURL(join(repo, 'tools/browser/chrome.mjs')).href);
const { delay } = await import(pathToFileURL(join(repo, 'tools/browser/cdp.mjs')).href);
const [id, times = '0', port = String(19500 + Math.floor(Math.random() * 400))] = process.argv.slice(2);
if (!id) { console.error('usage: node tools/shot.mjs <sceneId> <ms,ms,...>'); process.exit(2); }
const variant = process.env.BOOTH_VARIANT;
const buildArgs = variant ? ['--variant', variant] : [];
execFileSync(process.execPath, [join(here, 'build.mjs'), ...buildArgs], { stdio: 'inherit' });
const filename = variant ? `model-booth-loop-${variant}.html` : 'model-booth-loop.html';
const htmlUrl = pathToFileURL(join(root, 'dist', filename)).href;
const out = join(root, 'shots', variant || ''); mkdirSync(out, { recursive: true });
const tmp = join(out, '.chrome-' + port); mkdirSync(tmp, { recursive: true });
const executable = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  : process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const chrome = await launchChrome({ executable, port: +port, profile: join(tmp, 'profile'), artifactFolder: out });
try {
  await chrome.cdp.call('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  for (const t of times.split(',')) {
    await chrome.cdp.call('Page.navigate', { url: `${htmlUrl}?only=${id}&t=${t}` });
    await delay(900);
    await chrome.screenshot(`${id}-${t}`);
    console.log('shot', join(out, `${id}-${t}.png`));
  }
  if (chrome.errors.length) { console.log('JS ERRORS:\n' + chrome.errors.join('\n')); process.exitCode = 1; }
  else console.log('no JS errors');
} finally { await chrome.stop(); }
