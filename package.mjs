import fs from 'node:fs';
import path from 'node:path';
import { zipSync } from 'fflate';
const files = {},
  seen = new Set();
function add(name) {
  const normalized = name.replaceAll('\\', '/');
  if (seen.has(normalized)) return;
  seen.add(normalized);
  let s = fs.lstatSync(name);
  if (s.isSymbolicLink()) throw Error('Unexpected link: ' + name);
  if (s.isDirectory()) {
    for (let child of fs.readdirSync(name))
      if (!['node_modules', '.bin'].includes(child)) add(path.join(name, child));
  } else files['Project Pixa/' + normalized] = new Uint8Array(fs.readFileSync(name));
}
function dependencies(dir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json')));
  for (const n of Object.keys(pkg.dependencies || {})) {
    let location = path.join(dir, 'node_modules', n);
    if (!fs.existsSync(location)) location = path.join('node_modules', n);
    if (seen.has(location.replaceAll('\\', '/'))) continue;
    add(location);
    dependencies(location);
  }
}
for (const f of [
  'Project Pixa.cmd',
  'Pixa LAN.cmd',
  'launch.mjs',
  'server.mjs',
  'cli.mjs',
  'certificates.py',
  'addresses.mjs',
  'Startup.ps1',
  'dist',
  'README.md',
  'LICENSE',
  'CONTRIBUTING.md',
  'CODE_OF_CONDUCT.md',
  'CHANGELOG.md',
  'SECURITY.md',
  '.github',
  'docs',
  'package.json',
  'package-lock.json',
  'src',
  'tests',
  'index.html',
  'tsconfig.json',
  'build.mjs',
  'package.mjs',
  'public',
  'AGENTS.md',
  '.gitignore',
])
  add(f);
dependencies('.');
fs.writeFileSync('Project-Pixa.zip', zipSync(files, { level: 6 }));
console.log('Packaged', Object.keys(files).length, 'files');
