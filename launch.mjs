import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
const url = 'http://127.0.0.1:' + (process.env.PORT || 4273);
function open() {
  spawn('explorer.exe', [url], { windowsHide: true, stdio: 'ignore', detached: true }).unref();
}
async function current() {
  try {
    const r = await fetch(url + '/api/info', { signal: AbortSignal.timeout(1500) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
const existing = await current();
if (existing?.admin) {
  if (process.argv.includes('--lan') && !existing.lan.length) {
    console.error('Close the existing local Pixa console before starting LAN mode.');
    process.exitCode = 1;
  } else open();
} else {
  if (!existsSync('dist/index.html')) throw Error('Build the editor with npm run build first.');
  await import('./server.mjs');
  console.log('Keep this window open while editing. Press Ctrl+C to stop Pixa.');
  if ((await current())?.admin) open();
}
