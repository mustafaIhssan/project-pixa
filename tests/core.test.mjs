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
  erase,
  over,
  retarget,
  transformPixels,
  resizePixels,
} from '../src/engine.ts';
import { ensureAnimation } from '../src/animation.ts';
import { strToU8, zipSync } from 'fflate';
import { encode, decode } from '../src/formats.ts';
import { encodeHistory } from '../src/history.ts';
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
    if (indexed) assert(unzipSync(b)['cels/' + d.layers[0].id + '.idx']);
    // Version 1 documents gain one animation with one frame.
    assert.deepEqual(unpack(b), ensureAnimation(d));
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
test('PSD layer records are stored bottom to top and read back in order', () => {
  let d = blank('P', single(2, 2));
  d.layers[0].name = 'Bottom';
  d.layers.push({ ...d.layers[0], id: uid(), name: 'Top', p: new Uint32Array(4).fill(0xff0000ff) });
  let b = encode(d, 'PSD', new Uint32Array(4)),
    v = new DataView(b.buffer),
    record = 26 + 4 + 4 + 4 + 4 + 2,
    extra = record + 16 + 2 + 6 * 4 + 12,
    nameAt = extra + 4 + 4 + 4;
  assert.equal(v.getInt16(record - 2), -2);
  assert.equal(String.fromCharCode(...b.subarray(nameAt + 1, nameAt + 1 + b[nameAt])), 'Bottom');
  let back = decode(b, 'P.psd');
  assert.deepEqual(
    back.layers.map((l) => l.name),
    ['Bottom', 'Top'],
  );
  assert.equal(back.layers[1].p[0], 0xff0000ff);
});
test('eraser always reaches transparency and over blends unpremultiplied', () => {
  for (let o of [0.05, 0.1, 0.25, 0.5]) {
    let a = rgb(10, 20, 30),
      n = 0;
    while (a && n < 500) {
      a = erase(a, o);
      n++;
    }
    assert.equal(a, 0, 'opacity ' + o);
  }
  assert.equal(erase(rgb(1, 2, 3), 1), 0);
  assert.equal(over(rgb(0, 0, 0), rgb(255, 0, 0)), rgb(255, 0, 0));
  assert.equal(over(rgb(0, 0, 255), 0), rgb(0, 0, 255));
  assert.equal(over(0, rgb(9, 8, 7, 40)), rgb(9, 8, 7, 40));
});
test('palette changes never scramble indexed colors', () => {
  let old = ['#000000', '#FFFFFF', '#FF0000'];
  // Extracting fewer colors keeps those still present.
  assert.deepEqual(retarget(['#FF0000', '#000000'], old, ['#FF0000', '#000000']), {});
  // Removed colors move to their nearest remaining entry.
  assert.deepEqual(retarget(['#FFFFFF'], old, ['#000000', '#EEEEEE']), { '#FFFFFF': '#EEEEEE' });
  // Editing a slot maps by index and leaves the other slots alone.
  assert.deepEqual(retarget(['#FFFFFF', '#000000'], old, ['#000000', '#00FF00', '#FF0000'], true), {
    '#FFFFFF': '#00FF00',
    '#000000': '#000000',
  });
});
test('transforms and resizes copy exact pixels', () => {
  let p = Uint32Array.from({ length: 6 }, (_, i) => rgb(i * 40, 0, 0, 77 + i)),
    all = [0, 0, 3, 2];
  // Flip keeps translucent values exactly.
  assert.deepEqual([...transformPixels(p, 3, 2, all, null, all, -1)], [p[2], p[1], p[0], p[5], p[4], p[3]]);
  // A quarter turn of a 3x2 selection inside 4x4 lands on the grid without loss.
  let q = new Uint32Array(16);
  [1, 2, 3, 4, 5, 6].forEach((v, i) => (q[((i / 3) | 0) * 4 + (i % 3)] = rgb(v, 0, 0)));
  let sel = Uint8Array.from(q, (v) => (v ? 1 : 0)),
    r = transformPixels(q, 4, 4, [0, 0, 3, 2], sel, [0, 0, 4, 4], 1, 1, 90);
  assert.deepEqual(
    [...r]
      .filter(Boolean)
      .map((v) => v & 255)
      .sort(),
    [1, 2, 3, 4, 5, 6],
  );
  assert.deepEqual([...resizePixels(p, 3, [0, 0, 3, 2], 6, 4)].slice(0, 6), [
    p[0],
    p[0],
    p[1],
    p[1],
    p[2],
    p[2],
  ]);
});
test('damaged project metadata is repaired on open', () => {
  let d = blank('M', single(1, 1)),
    { p, ...meta } = d.layers[0],
    json = {
      ...d,
      layers: [{ ...meta, opacity: 'x', visible: 1 }],
      hidden: null,
      guides: 'no',
      variants: 5,
      variant: 3,
      format: 1,
    };
  delete json.roles;
  let back = unpack(
    zipSync({ 'project.json': strToU8(JSON.stringify(json)), '0.rgba': new Uint8Array(p.buffer) }),
  );
  assert.deepEqual(back.hidden, []);
  assert.deepEqual(back.guides, []);
  assert.deepEqual(back.variants, []);
  assert.equal(back.variant, -1);
  assert.deepEqual(back.roles, {});
  assert.equal(back.layers[0].opacity, 100);
  assert.equal(back.layers[0].visible, true);
});
test('server revisions, handoff, backup, linked PNG conflict and origin checks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixa-test-'));
  process.env.PIXA_HOME = dir;
  // PIXA_TEST_PORT lets parallel checkouts run server tests side by side.
  const port = process.env.PIXA_TEST_PORT || '4280';
  process.env.PORT = port;
  const { shutdown } = await import('../server.mjs');
  let a, b;
  try {
    const base = 'http://127.0.0.1:' + port + '/api/';
    function connect() {
      const ws = new WebSocket('ws://127.0.0.1:' + port + '/live'),
        events = [],
        waiters = [];
      ws.on('message', (m) => {
        events.push(JSON.parse(m));
        for (let f of [...waiters]) f();
      });
      return {
        send: (o) => ws.send(JSON.stringify(o)),
        close: () => ws.close(),
        wait: (key, whole = false) =>
          new Promise((res, rej) => {
            let timeout = setTimeout(() => rej(Error('Missing ' + key)), 2500);
            function poll() {
              let i = events.findIndex((x) => key in x);
              if (i >= 0) {
                clearTimeout(timeout);
                waiters.splice(waiters.indexOf(poll), 1);
                let event = events.splice(i, 1)[0];
                res(whole ? event : event[key]);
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
    let { session: s, tag: tagA } = await a.wait('session', true),
      { session: other, tag: tagB } = await b.wait('session', true);
    assert.notEqual(tagA, s);
    a.send({ id });
    assert.equal(await a.wait('owner'), tagA);
    await b.wait('owner');
    b.send({ id });
    // Other clients see the owner's public tag, never its private session ID.
    assert.equal(await b.wait('owner'), tagA);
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
    assert.equal(await a.wait('request'), tagB);
    a.send({ id, grant: tagB });
    assert.equal(await b.wait('owner'), tagB);
    assert.equal((await post('project?name=Test&rev=' + rev, s)).status, 423);
    d.layers[0].p[1] = 0xffffffff;
    assert.equal((await post('project?name=Test&backup=1&rev=' + rev, other)).status, 200);
    assert.equal((await (await fetch(base + 'backups?id=' + id)).json()).length, 1);
    // Old backups beyond the retention limit are pruned, newest first kept.
    for (let i = 0; i < 105; i++)
      fs.writeFileSync(path.join(dir, 'Backups', id + '-' + (1000 + i) + '.pixa'), 'old');
    rev = await (
      await post('project?name=Test&rev=' + (await (await fetch(base + 'list')).json())[0].rev, other)
    ).json();
    assert.equal((await post('project?name=Test&backup=1&rev=' + rev, other)).status, 200);
    let kept = await (await fetch(base + 'backups?id=' + id)).json();
    assert.equal(kept.length, 100);
    assert(!kept.includes('1000'));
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
    // Undo history is written only by the editing session and travels with its project.
    const history = encodeHistory({ head: d, undo: [], redo: [], snapshots: [], time: 1 });
    assert.equal((await fetch(base + 'history?id=' + id)).status, 204);
    assert.equal((await post('history?x=1', s, history)).status, 423);
    assert.equal((await post('history?x=1', other, new Uint8Array(8))).status, 400);
    assert.equal((await post('history?x=1', other, history)).status, 200);
    let stored = new Uint8Array(await (await fetch(base + 'history?id=' + id)).arrayBuffer());
    assert.deepEqual(stored, history);
    // Trash refuses projects that are open and moves closed ones aside.
    assert.equal((await post('trash?x=1', other)).status, 423);
    b.send({ id, leave: true });
    await a.wait('owner');
    assert.equal((await post('trash?x=1', other)).status, 200);
    assert(!fs.existsSync(path.join(dir, 'Projects', id + '.pixa')));
    assert.equal(fs.readdirSync(path.join(dir, 'Trash')).length, 3);
    assert.equal((await fetch(base + 'history?id=' + id)).status, 204);
    assert.equal(
      (await fetch(base + 'info', { headers: { origin: 'http://unrelated.invalid' } })).status,
      403,
    );
    // --- Reference images: written by the editing session, read by any paired device, trashed
    // with their project. Uses a second project so the assertions above stay independent.
    const d2 = blank('Refs', single(4, 4)),
      id2 = d2.id,
      ref = uid(),
      stray = uid(),
      refUrl = (r, token = s) => base + r + (r.includes('?') ? '&' : '?') + 'id=' + id2 + '&session=' + token,
      refPost = (r, body, token) =>
        fetch(refUrl(r, token), { method: 'POST', headers: { 'x-pixa': '1' }, body });
    a.send({ id: id2 });
    while ((await a.wait('owner', true)).id !== id2);
    assert.equal((await refPost('reference?ref=' + ref, buf)).status, 409, 'project not saved yet');
    assert.equal((await refPost('project?name=Refs', pack(d2))).status, 200);
    assert.equal((await refPost('reference?ref=' + ref, buf, other)).status, 423);
    assert.equal((await refPost('references?x=1', '{}', other)).status, 423);
    assert.equal((await refPost('reference?ref=../../evil', buf)).status, 400);
    assert.equal((await refPost('reference?ref=' + uid(), Buffer.from('not an image'))).status, 400);
    assert.equal((await refPost('reference?ref=' + uid(), Buffer.alloc(33554433, 0x89))).status, 413);
    assert.equal((await refPost('reference?ref=' + ref, buf)).status, 200);
    assert.equal((await refPost('reference?ref=' + stray, buf)).status, 200);
    const layout = {
      time: 5,
      refs: [
        { id: ref, x: 40, y: 50, w: 300, h: 200, zoom: 2, opacity: 60, visible: false, file: '../x' },
        { id: '../../x' },
        { id: uid() },
      ],
    };
    assert.equal((await refPost('references?x=1', JSON.stringify(layout))).status, 200);
    assert.deepEqual(await (await fetch(base + 'references?id=' + id2)).json(), {
      format: 1,
      time: 5,
      refs: [{ id: ref, x: 40, y: 50, w: 300, h: 200, zoom: 2, opacity: 60, visible: false }],
    });
    const image = await fetch(base + 'reference?id=' + id2 + '&ref=' + ref);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), buf);
    // Images the manifest leaves out are removed, and traversal never reaches other files.
    assert.equal((await fetch(base + 'reference?id=' + id2 + '&ref=' + stray)).status, 404);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'References', id2)).sort(), [
      ref + '.png',
      'references.json',
    ]);
    assert.equal(
      (await fetch(base + 'reference?id=' + id2 + '&ref=..%2F..%2FSettings%2Fserver')).status,
      404,
    );
    assert.equal((await fetch(base + 'references?id=..%2FSettings')).status, 400);
    a.send({ id: id2, leave: true });
    while ((await a.wait('owner', true)).id !== id2);
    assert.equal((await refPost('trash?x=1', '')).status, 200);
    assert(!fs.existsSync(path.join(dir, 'References', id2)));
    const trashed = fs
      .readdirSync(path.join(dir, 'Trash'))
      .find((n) => n.startsWith(id2 + '-') && n.endsWith('.references'));
    assert.ok(trashed, 'references moved to the trash');
    assert.deepEqual(fs.readdirSync(path.join(dir, 'Trash', trashed)).sort(), [
      ref + '.png',
      'references.json',
    ]);
    assert.deepEqual(await (await fetch(base + 'references?id=' + id2)).json(), {
      format: 1,
      time: 0,
      refs: [],
    });
    // --- End of reference images.
  } finally {
    a?.close();
    b?.close();
    shutdown();
  }
});
