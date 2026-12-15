import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocket } from 'ws';
import { unzipSync } from 'fflate';
import {
  blank,
  single,
  pack,
  unpack,
  uid,
  hex,
  col,
  hsv,
  shift,
  rgb,
  line,
  flood,
  remap,
  cell,
} from '../src/engine.ts';
import { encode, decode } from '../src/formats.ts';
test('sheet dimensions and bounds', () => {
  const d = blank('Tiny', { ...single(8, 8), cols: 10 });
  assert.equal(d.w, 80);
  assert.equal(d.h, 8);
  assert.deepEqual(cell(d.sheet, 9), [72, 0, 8, 8]);
  assert.throws(() => blank('Huge', single(20000, 24)));
});
test('continuous line and four-connected fill', () => {
  let pts = [];
  line(0, 0, 4, 2, (x, y) => pts.push([x, y]));
  assert.equal(pts.length, 5);
  let p = new Uint32Array([1, 1, 2, 2, 2, 1]);
  assert.deepEqual([...flood(p, 3, 0)], [1, 1, 0, 0, 0, 0]);
  assert.equal(flood(p, 3, 0, 0, true)[5], 1);
});
test('HSV shift and palette replacement preserve value, saturation and alpha', () => {
  let c = col('#EDAB65'),
    a = hsv(c),
    b = hsv(shift(c, 75));
  assert.equal(a[1], b[1]);
  assert.equal(a[2], b[2]);
  assert(Math.abs(b[0] - a[0] - 75) < 1);
  let p = new Uint32Array([rgb(237, 171, 101, 92), 0]);
  let q = remap(p, { '#EDAB65': '#B405FF' });
  assert.equal(hex(q[0]), '#B405FF');
  assert.equal(q[0] >>> 24, 92);
  assert.equal(q[1], 0);
});
test('native file roundtrip preserves index slots, alpha, masks and variants', () => {
  let d = blank('Water', single(2, 1));
  d.palette = ['#001122', '#334455'];
  d.layers[0].p.set([rgb(51, 68, 85, 113), 0]);
  d.layers[0].mask = new Uint32Array([0, 0xffffffff]);
  d.variants.push({ name: 'Night', map: { '#001122': '#AA1122' } });
  for (let indexed of [true, false]) {
    d.indexed = indexed;
    let b = pack(d);
    if (indexed) assert(unzipSync(b)['0.idx']);
    assert.deepEqual(unpack(b), d);
  }
  assert.throws(() => unpack(new Uint8Array(8)));
});
test('Aseprite first frame roundtrip', () => {
  let d = blank('A', single(8, 4));
  d.layers[0].p[4] = col('#ABBAEE');
  let b = encode(d, 'ASEPRITE');
  assert.equal(b.length, new DataView(b.buffer).getUint32(0, true));
  assert.deepEqual(decode(b, 'A.ase').layers[0].p, d.layers[0].p);
});
test('server revisions, handoff, backup, linked PNG conflict and origin checks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixa-test-'));
  process.env.PIXA_HOME = dir;
  process.env.PORT = '4280';
  const { shutdown } = await import('../server.mjs');
  let a, b;
  try {
    const base = 'http://127.0.0.1:4280/api/';
    function connect() {
      const ws = new WebSocket('ws://127.0.0.1:4280/live'),
        events = [],
        waiters = [];
      ws.on('message', (m) => {
        events.push(JSON.parse(m));
        for (let f of [...waiters]) f();
      });
      return {
        send: (o) => ws.send(JSON.stringify(o)),
        close: () => ws.close(),
        wait: (key) =>
          new Promise((res, rej) => {
            let timeout = setTimeout(() => rej(Error('Missing ' + key)), 2500);
            function poll() {
              let i = events.findIndex((x) => key in x);
              if (i >= 0) {
                clearTimeout(timeout);
                waiters.splice(waiters.indexOf(poll), 1);
                res(events.splice(i, 1)[0][key]);
              }
            }
            waiters.push(poll);
            poll();
          }),
      };
    }
    const d = blank('Test', single(4, 4)),
      id = d.id;
    a = connect();
    b = connect();
    let s = await a.wait('session'),
      other = await b.wait('session');
    a.send({ id });
    assert.equal(await a.wait('owner'), s);
    await b.wait('owner');
    b.send({ id });
    assert.equal(await b.wait('owner'), s);
    assert(await a.wait('watch'));
    await a.wait('owner');
    a.send({ id, preview: 'test' });
    assert.equal(await b.wait('preview'), 'test');
    let post = (r, token = s, bytes = pack(d)) =>
      fetch(base + r + '&id=' + id + '&session=' + token, {
        method: 'POST',
        headers: { 'x-pixa': '1' },
        body: bytes,
      });
    assert.equal((await post('project?name=Test', other)).status, 423);
    let rev = await (await post('project?name=Test')).json();
    assert.equal((await post('project?name=Test')).status, 409);
    b.send({ id, take: true });
    assert.equal(await a.wait('request'), other);
    a.send({ id, grant: other });
    assert.equal(await b.wait('owner'), other);
    d.layers[0].p[1] = 0xffffffff;
    assert.equal((await post('project?name=Test&backup=1&rev=' + rev, other)).status, 200);
    assert.equal((await (await fetch(base + 'backups?id=' + id)).json()).length, 1);
    let buf = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
      'base64',
    );
    const png = 'png?name=asset.png&dir=0';
    let hash = await (await post(png, other, buf)).json();
    fs.writeFileSync(path.join(dir, 'Exports', 'asset.png'), 'external');
    assert.equal((await post(png + '&rev=' + hash, other, buf)).status, 409);
    assert.equal(fs.readFileSync(path.join(dir, 'Exports', 'asset.png'), 'utf8'), 'external');
    assert.equal((await post('png?dir=0&name=../asset.png', other, buf)).status, 400);
    assert.equal(
      (await fetch(base + 'info', { headers: { origin: 'http://unrelated.invalid' } })).status,
      403,
    );
  } finally {
    a?.close();
    b?.close();
    shutdown();
  }
});
