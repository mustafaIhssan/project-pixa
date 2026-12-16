import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { hosts } from './addresses.mjs';
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { WebSocketServer } from 'ws';
import QR from 'qrcode';
const port = Number(process.env.PORT || 4273),
  root = path.resolve(process.env.PIXA_HOME || 'Pixa'),
  join = (...s) => path.join(root, ...s);
for (const dir of [
  'Projects',
  'Exports',
  'Backups',
  'Settings',
  'Palettes',
  'Brushes',
  'References',
  'Trash',
])
  fs.mkdirSync(join(dir), { recursive: true });
const settings = join('Settings', 'server.json'),
  config = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings)) : { folders: [], tokens: [] };
const random = () => randomBytes(24).toString('hex'),
  digest = (b) => createHash('sha256').update(b).digest('hex');
function write(file, bytes) {
  const tmp = file + '.' + random() + '.tmp';
  fs.writeFileSync(tmp, bytes, { flag: 'wx' });
  fs.renameSync(tmp, file);
}
const persist = () => write(settings, JSON.stringify(config, null, 2));

const lan = process.argv.includes('--lan'),
  hostnames = ['localhost', '127.0.0.1', ...hosts],
  sessions = new Map(),
  owners = new Map();
let pairing,
  attempts = 0;
function allowed(req) {
  const host = req.headers.host,
    proto = req.socket.encrypted ? 'https' : 'http';
  return (
    hostnames.some((h) => host === h + ':' + (req.socket.encrypted ? port + 1 : port)) &&
    (!req.headers.origin || req.headers.origin === proto + '://' + host) &&
    !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])
  );
}
const local = (req) => req.socket.remoteAddress === '127.0.0.1' && !req.socket.encrypted;
const token = (req) => digest(req.headers.cookie?.match(/(?:^|; )pixa=([a-f0-9]+)/)?.[1] || '');
const auth = (req) => local(req) || config.tokens.includes(token(req));
// The device behind a request. A session ID only authorizes writes from its own device.
const identity = (req) => (local(req) ? 'local' : token(req));
// Session IDs are private write credentials. Other clients only ever see public tags.
const tagOf = (session) => sessions.get(session)?.tag ?? null;
const byTag = (tag) => [...sessions].find(([, ws]) => ws.tag === tag)?.[0];
const KEEP_BACKUPS = 100;
function prune(id) {
  const old = fs
    .readdirSync(join('Backups'))
    .filter((n) => n.startsWith(id + '-') && n.endsWith('.pixa'))
    .sort((a, b) => +b.slice(25, -5) - +a.slice(25, -5))
    .slice(KEEP_BACKUPS);
  for (const n of old) fs.rmSync(join('Backups', n), { force: true });
}
const idok = (s) => /^[a-f0-9]{24}$/.test(s);
function external(dir, name, writable = false) {
  const folder =
    dir === '0' ? { path: join('Exports'), write: true } : config.folders.find((f) => f.id === dir);
  if (
    !folder ||
    (writable && !folder.write) ||
    !name ||
    /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
    !name.match(/\.(png|jpe?g|webp|pixa|ase|aseprite|psd)$/i) ||
    (writable && !/\.png$/i.test(name))
  )
    throw Error('Invalid asset or permissions');
  let file = path.join(folder.path, name);
  if (fs.existsSync(file) && !fs.lstatSync(file).isFile()) throw Error('Not a regular file');
  return file;
}
const project = (id) => join('Projects', id + '.pixa');
// Reference images live in References/<project id> as <reference id>.<type> beside a
// manifest. Both IDs are validated, so user-supplied names never become paths.
const REFERENCE_LIMIT = 33554432,
  refTypes = { png: '89504e47', jpg: 'ffd8ff', gif: '47494638', webp: '52494646' };
function refType(b) {
  const head = b.subarray(0, 4).toString('hex');
  for (const [ext, sig] of Object.entries(refTypes))
    if (head.startsWith(sig) && (ext !== 'webp' || b.subarray(8, 12).toString() === 'WEBP')) return ext;
}
const refImage = (dir, ref) =>
  idok(ref)
    ? Object.keys(refTypes)
        .map((e) => path.join(dir, ref + '.' + e))
        .find((f) => fs.existsSync(f))
    : null;
function refManifest(obj, dir) {
  const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const refs = (Array.isArray(obj?.refs) ? obj.refs : [])
    .filter((r) => r && refImage(dir, r.id))
    .slice(0, 64)
    .map((r) => {
      const out = {
        id: r.id,
        zoom: num(r.zoom, 0.25, 32, 1),
        opacity: num(r.opacity, 5, 100, 100),
        visible: r.visible !== false,
      };
      for (const k of ['x', 'y', 'w', 'h']) if (Number.isFinite(r[k])) out[k] = num(r[k], -1e5, 1e5, 0);
      return out;
    });
  return { format: 1, time: num(obj?.time, 0, 1e15, Date.now()), refs };
}
const revision = (file) => (fs.existsSync(file) ? digest(fs.readFileSync(file)) : '');
function broadcast(msg) {
  for (const ws of sessions.values()) if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}
async function handler(req, res) {
  const send = (v, status = 200, type = 'application/json') => {
    res.writeHead(status, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
    });
    res.end(Buffer.isBuffer(v) ? v : JSON.stringify(v));
  };
  try {
    if (!allowed(req)) return send('Origin refused', 403);
    const url = new URL(req.url, 'http://localhost'),
      route = url.pathname,
      q = Object.fromEntries(url.searchParams),
      post = req.method === 'POST',
      admin = local(req);
    if (!route.startsWith('/api/')) {
      let f = route === '/' ? 'index.html' : route.slice(1);
      if (
        !/^(assets\/[\w.-]+|index.html|icon.svg|app.webmanifest|sw.js)$/.test(f) ||
        !fs.existsSync('dist/' + f)
      )
        return send('Missing', 404);
      return send(
        fs.readFileSync('dist/' + f),
        200,
        {
          js: 'text/javascript',
          css: 'text/css',
          svg: 'image/svg+xml',
          html: 'text/html',
          webmanifest: 'application/manifest+json',
        }[f.split('.').pop()],
      );
    }
    if (post && req.headers['x-pixa'] !== '1') return send('Missing header', 403);
    if (route === '/api/pair' && post) {
      if (!pairing || Date.now() > pairing.until || ++attempts > 6 || req.headers['x-code'] !== pairing.code)
        return send('Expired or invalid pairing code', 403);
      pairing = null;
      let t = random();
      config.tokens.push(digest(t));
      persist();
      res.setHeader(
        'Set-Cookie',
        'pixa=' + t + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=31536000',
      );
      return send(true);
    }
    if (!auth(req)) return send('Pair device', 401);
    if (route === '/api/info')
      return send({
        admin,
        folders: [
          { id: '0', name: 'Exports', write: true },
          ...config.folders.map(({ id, name, write }) => ({ id, name, write })),
        ],
        lan: lan ? hosts.map((h) => 'https://' + h + ':' + (port + 1)) : [],
        devices: config.tokens.length,
      });
    if (admin && post && route === '/api/code') {
      pairing = { code: String(randomInt(100000, 1000000)), until: Date.now() + 300000 };
      attempts = 0;
      return send({ ...pairing, qr: await QR.toDataURL('https://' + hosts[0] + ':' + (port + 1)) });
    }
    if (admin && post && route === '/api/revoke') {
      config.tokens = [];
      persist();
      for (let s of sessions.values()) if (!s.local) s.terminate();
      return send(true);
    }
    if (admin && post && route === '/api/folder') {
      if (q.remove) config.folders = config.folders.filter((f) => f.id !== q.remove);
      else {
        if (!path.isAbsolute(q.path) || !fs.statSync(q.path).isDirectory())
          throw Error('Choose an existing directory');
        config.folders.push({
          id: random(),
          name: path.basename(q.path),
          path: fs.realpathSync(q.path),
          write: q.write === '1',
        });
      }
      persist();
      return send(true);
    }
    if (route === '/api/assets') {
      let dir = q.dir === '0' ? join('Exports') : config.folders.find((f) => f.id === q.dir)?.path;
      return send(
        fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((f) => f.isFile() && /\.(png|webp|pixa|jpe?g|ase|aseprite|psd)$/i.test(f.name))
          .map((f) => f.name),
      );
    }
    if (route === '/api/list')
      return send(
        fs
          .readdirSync(join('Projects'))
          .filter((s) => /^[a-f0-9]{24}\.json$/.test(s))
          .map((s) => JSON.parse(fs.readFileSync(join('Projects', s)))),
      );
    let chunks = [],
      size = 0;
    if (post)
      for await (let chunk of req) {
        size += chunk.length;
        if (size > 134217728) return send('Too large', 413);
        chunks.push(chunk);
      }
    let data = Buffer.concat(chunks);
    if (route === '/api/asset-version' && !post) return send(revision(external(q.dir, q.name)));
    if (route === '/api/library') {
      let f = join('Settings', 'library.json');
      if (post) {
        let obj = JSON.parse(data);
        write(f, JSON.stringify(obj));
        broadcast({ library: true });
      }
      return send(fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)) : {});
    }
    if (!post && route === '/api/asset') {
      let f = external(q.dir, q.name);
      res.setHeader('X-Version', revision(f));
      return send(fs.readFileSync(f), 200, 'application/octet-stream');
    }
    const id = q.id;
    if (!idok(id)) return send('Invalid id', 400);
    let file = project(id);
    if (!post && route === '/api/project') {
      if (q.time && /^\d+$/.test(q.time)) file = join('Backups', id + '-' + q.time + '.pixa');
      res.setHeader('X-Version', revision(file));
      return send(fs.readFileSync(file), 200, 'application/octet-stream');
    }
    if (!post && route === '/api/backups')
      return send(
        fs
          .readdirSync(join('Backups'))
          .filter((n) => n.startsWith(id + '-') && n.endsWith('.pixa'))
          .map((n) => n.slice(25, -5))
          .reverse(),
      );
    // Undo history lives beside the project so a portable PIXA copy stays lean.
    const history = join('Projects', id + '.history');
    if (!post && route === '/api/history') {
      if (!fs.existsSync(history)) {
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        return res.end();
      }
      return send(fs.readFileSync(history), 200, 'application/octet-stream');
    }
    const refDir = join('References', id),
      refList = path.join(refDir, 'references.json');
    if (!post && route === '/api/references')
      return send(
        fs.existsSync(refList) ? JSON.parse(fs.readFileSync(refList)) : { format: 1, time: 0, refs: [] },
      );
    if (!post && route === '/api/reference') {
      const f = refImage(refDir, q.ref);
      if (!f) return send('Missing reference', 404);
      return send(fs.readFileSync(f), 200, 'application/octet-stream');
    }
    if (post && route === '/api/trash') {
      // Projects move to Trash instead of being deleted, and only while nobody edits them.
      if (owners.has(id)) return send('Close this project on every device first', 423);
      const stamp = Date.now();
      for (const ext of ['.pixa', '.json', '.history'])
        if (fs.existsSync(join('Projects', id + ext)))
          fs.renameSync(join('Projects', id + ext), join('Trash', id + '-' + stamp + ext));
      if (fs.existsSync(refDir)) fs.renameSync(refDir, join('Trash', id + '-' + stamp + '.references'));
      broadcast({ id, trashed: true });
      return send(true);
    }
    if (
      !post ||
      owners.get(id) !== q.session ||
      !sessions.has(q.session) ||
      sessions.get(q.session).identity !== identity(req)
    )
      return send('Take editing control first', 423);
    if (route === '/api/png') {
      let f = external(q.dir, q.name, true);
      if (data.readUInt32BE(0) !== 0x89504e47) throw Error('Invalid PNG');
      if (revision(f) !== (q.rev || '')) return send('External file changed', 409);
      write(f, data);
      return send(digest(data));
    }
    if (route === '/api/history') {
      if (!fs.existsSync(file)) return send('Save the project first', 409);
      if (data.length < 4 || data.readUInt16LE() !== 0x4b50) throw Error('Invalid archive');
      write(history, data);
      return send(true);
    }
    if (route === '/api/reference' || route === '/api/references') {
      if (!fs.existsSync(file)) return send('Save the project first', 409);
      fs.mkdirSync(refDir, { recursive: true });
      if (route === '/api/reference') {
        if (!idok(q.ref)) return send('Invalid reference', 400);
        if (data.length > REFERENCE_LIMIT) return send('Reference images are limited to 32 MB', 413);
        const ext = refType(data);
        if (!ext) return send('Unsupported reference image', 400);
        for (const e of Object.keys(refTypes))
          if (e !== ext) fs.rmSync(path.join(refDir, q.ref + '.' + e), { force: true });
        write(path.join(refDir, q.ref + '.' + ext), data);
        return send(true);
      }
      const list = refManifest(JSON.parse(data), refDir),
        kept = new Set(list.refs.map((r) => r.id));
      write(refList, JSON.stringify(list));
      // Images the manifest no longer lists were removed by the user.
      for (const n of fs.readdirSync(refDir)) {
        const m = n.match(/^([a-f0-9]{24})\.(png|jpg|gif|webp)$/);
        if (m && !kept.has(m[1])) fs.rmSync(path.join(refDir, n), { force: true });
      }
      return send(true);
    }
    if (route === '/api/project') {
      if (revision(file) !== (q.rev || '')) return send('A newer version exists', 409);
      if (data.readUInt16LE() !== 0x4b50) throw Error('Invalid archive');
      if (fs.existsSync(file) && q.backup === '1') {
        write(join('Backups', id + '-' + Date.now() + '.pixa'), fs.readFileSync(file));
        prune(id);
      }
      write(file, data);
      const rev = digest(data);
      write(
        join('Projects', id + '.json'),
        JSON.stringify({
          id,
          name: q.name,
          folder: q.folder,
          w: +q.w,
          h: +q.h,
          rev,
          time: Date.now(),
          master: q.master,
          thumb: q.thumb,
        }),
      );
      broadcast({ id, rev, by: tagOf(q.session) });
      return send(rev);
    }
    send('Unknown route', 404);
  } catch (e) {
    send(e.code || e.message, 400);
  }
}
const wss = new WebSocketServer({ noServer: true, maxPayload: 8388608 });
function attach(server) {
  server.on('upgrade', (req, socket, head) => {
    if (!allowed(req) || !auth(req) || req.url !== '/live') return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      let session = random();
      ws.local = local(req);
      ws.identity = identity(req);
      ws.tag = random().slice(0, 16);
      sessions.set(session, ws);
      ws.send(JSON.stringify({ session, tag: ws.tag }));
      ws.alive = true;
      ws.on('pong', () => (ws.alive = true));
      ws.on('message', (b) => {
        try {
          let { id, take, preview, leave, grant } = JSON.parse(b);
          if (!idok(id)) return;
          if (leave) {
            if (owners.get(id) === session) {
              owners.delete(id);
              broadcast({ id, owner: null });
            }
            return;
          }
          const owner = () => tagOf(owners.get(id));
          if (preview) {
            if (owners.get(id) === session)
              for (let s of sessions.values())
                if (s !== ws && s.readyState === 1 && s.bufferedAmount < 4194304)
                  s.send(JSON.stringify({ id, preview }));
            return;
          }
          const granted = grant && byTag(grant);
          if (granted && owners.get(id) === session) owners.set(id, granted);
          if (take && owners.has(id) && owners.get(id) !== session) {
            sessions.get(owners.get(id))?.send(JSON.stringify({ id, request: ws.tag }));
            return;
          }
          if (!owners.has(id)) owners.set(id, session);
          if (owners.get(id) !== session)
            sessions.get(owners.get(id))?.send(JSON.stringify({ id, watch: true }));
          broadcast({ id, owner: owner() });
        } catch {
          ws.close();
        }
      });
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        sessions.delete(session);
        for (let [id, v] of owners)
          if (v === session) {
            owners.delete(id);
            broadcast({ id, owner: null });
          }
      });
    });
  });
  return server;
}
export function shutdown() {
  for (const ws of sessions.values()) ws.terminate();
  desktop.close();
}
setInterval(() => {
  for (let ws of sessions.values()) {
    if (!ws.alive) ws.terminate();
    else {
      ws.alive = false;
      ws.ping();
    }
  }
}, 15000).unref();
const desktop = attach(http.createServer(handler)).listen(port, '127.0.0.1', () =>
  console.log('Project Pixa http://127.0.0.1:' + port),
);
export function secureServer(ip) {
  return attach(
    https.createServer(
      {
        cert: fs.readFileSync(join('Settings', 'server.crt')),
        key: fs.readFileSync(join('Settings', 'server.key')),
      },
      handler,
    ),
  ).listen(port + 1, ip, () => console.log('iPad https://' + ip + ':' + (port + 1)));
}
if (lan) for (let ip of hosts) secureServer(ip);
