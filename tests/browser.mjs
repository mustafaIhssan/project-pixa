import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixa-check-'));
process.env.PIXA_HOME = dir;
// PIXA_TEST_PORT lets parallel checkouts run browser checks side by side.
const port = process.env.PIXA_TEST_PORT || '4277';
process.env.PORT = port;
await import('../server.mjs');
const require = createRequire(import.meta.url);
const pw = process.env.PIXA_PLAYWRIGHT ? require(process.env.PIXA_PLAYWRIGHT) : require('playwright');
let child,
  b,
  p,
  code = 1;
try {
  if (process.env.PIXA_CHROME) {
    child = spawn(
      process.env.PIXA_CHROME,
      [
        '--remote-debugging-port=' + (+port + 4951),
        '--remote-debugging-address=127.0.0.1',
        '--disable-gpu',
        '--js-flags=--jitless',
        '--single-process',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-breakpad',
        '--disable-crash-reporter',
        '--disable-dev-shm-usage',
        '--disable-features=AudioServiceOutOfProcess,WindowsSystemProxyResolver,OutOfProcessDataDecoder,MediaFoundationService,NetworkServiceSandbox,FontDataService,UseDMSAAForTiles',
        '--in-process-gpu',
        '--user-data-dir=' + dir + '/view',
        'about:blank',
      ],
      { stdio: 'inherit', windowsHide: true },
    );
    await delay(1000);
    b = await pw.chromium.connectOverCDP('http://127.0.0.1:' + (+port + 4951));
    p = b.contexts()[0].pages()[0];
  } else {
    b = await pw.chromium.launch();
    p = await b.newPage();
  }
  fs.mkdirSync('.tools', { recursive: true });
  p.setDefaultTimeout(4500);
  await p.setViewportSize({ width: 1350, height: 820 });
  const errors = [];
  p.on('pageerror', (e) => {
    console.error(e);
    errors.push(e.message);
  });
  p.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text());
  });
  const click = async (t) => p.getByText(t, { exact: true }).first().click(),
    btn = async (n) => p.getByRole('button', { name: n, exact: true }).first().click(),
    esc = () => p.keyboard.press('Escape');
  const wait = (t) => p.getByText(t, { exact: true }).first().waitFor();
  const paint = () =>
    p
      .locator('.paper canvas')
      .first()
      .evaluate((c) => c.toDataURL());
  const shot = (n) => p.screenshot({ path: '.tools/' + n + '.png' });
  await p.goto('http://127.0.0.1:' + port);
  await wait('Saved');
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await shot('shot');
  const start = await paint();
  await p.mouse.move(680, 420);
  await p.mouse.down();
  await p.mouse.move(699, 430, { steps: 4 });
  await p.mouse.up();
  assert.notEqual(await paint(), start);
  await btn('Undo');
  assert.equal(await paint(), start);
  await btn('Redo');
  assert.notEqual(await paint(), start);
  await click('Canvas');
  await p.setViewportSize({ width: 1024, height: 768 });
  await shot('ipad');
  const client = await p.context().newCDPSession(p);
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  let tip = await paint();
  const touch = async (type, points) =>
    client.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [
    { x: 450, y: 420, id: 1 },
    { x: 465, y: 455, id: 2 },
  ]);
  await touch('touchEnd', []);
  await delay(150);
  assert.ok((await paint()) === start, 'two-finger undo');
  await btn('Redo');
  assert.ok((await paint()) === tip);
  await client.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: 432,
    y: 300,
    button: 'left',
    buttons: 1,
    clickCount: 1,
    pointerType: 'pen',
    force: 0.6,
  });
  await client.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: 432,
    y: 300,
    button: 'left',
    clickCount: 1,
    pointerType: 'pen',
  });
  await delay(100);
  assert.ok((await paint()) !== tip, 'pen draws');
  await btn('Undo');
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await btn('Layers');
  await p.locator('.floatingPanel').waitFor();
  await btn('Layers');
  await click('Studio');
  await p.setViewportSize({ width: 1350, height: 820 });
  await btn('New layer');
  await wait('Layer 6');
  await btn('Undo');
  let before = await paint();
  await p.locator('.swatches button').first().dblclick();
  await p.locator('.dialog input[type=color]').evaluate((e) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '#e0ac00');
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await delay(100);
  assert.notEqual(await paint(), before);
  await esc();
  await delay(100);
  assert.equal(await paint(), before);
  await click('Swap');
  await click('Save variation');
  await btn('Save (Ctrl+S)');
  await wait('Saved');
  for (let type of ['PIXA', 'PNG', 'PSD', 'ASEPRITE']) {
    await click('Export');
    await p.locator('.dialog select').first().selectOption(type);
    let down = p.waitForEvent('download');
    await click('Download');
    let download = await down;
    let name = download.suggestedFilename();
    await download.saveAs('.tools/' + name);
    assert(fs.statSync('.tools/' + name).size > 80);
    console.log('Downloaded', name);
  }
  await btn('New project');
  await p.locator('select[title=Preset]').selectOption('8 × 8');
  await p.getByLabel('Columns').fill('10');
  await shot('new');
  await click('Create project');
  await wait('80 × 8 px');
  const blankSheet = await paint();
  await p
    .locator('.paper')
    .evaluate((el) => el.getBoundingClientRect())
    .then(async (r) => p.mouse.dblclick(r.left + 25, r.top + 20));
  await p.getByText(/Back to sheet/).click();
  assert.ok((await paint()) === blankSheet, 'isolating does not paint');
  await p.locator('.stage').click();
  await btn('Save (Ctrl+S)');
  await wait('Saved');
  let drawn = await paint();
  assert.ok(drawn !== blankSheet);
  await click('File');
  await click('Linked PNG');
  await click('Link and export');
  await delay(500);
  assert(fs.existsSync(dir + '/Exports/Untitled.png'));
  // Undo history is written beside the project and survives reloading the page.
  const histories = () => fs.readdirSync(dir + '/Projects').filter((n) => n.endsWith('.history'));
  for (let i = 0; i < 60 && histories().length < 2; i++) await delay(100);
  assert.equal(histories().length, 2, 'history saved for Moonfall and the new sheet');
  await p.reload();
  await wait('80 × 8 px');
  assert.equal(await paint(), drawn);
  // History loads in the background after opening, so undo may need a moment.
  for (let i = 0; i < 30 && (await paint()) !== blankSheet; i++) {
    await btn('Undo');
    await delay(100);
  }
  assert.equal(await paint(), blankSheet, 'undo after reload');
  await btn('Redo');
  assert.equal(await paint(), drawn, 'redo after reload');
  await btn('Gallery');
  await shot('gallery');
  await p.locator('.gallery button').filter({ hasText: 'Moonfall' }).click();
  await wait('96 × 96 px');
  for (let [m, t] of [
    ['Image', 'Palette Studio'],
    ['Image', 'Sprite sheet'],
    ['Layer', 'Layer properties'],
    ['Window', 'Preferences'],
    ['Window', 'Devices'],
    ['Window', 'Brush settings'],
    ['Help', 'Quick guide'],
    ['File', 'New project'],
    ['Select', 'Oval select'],
  ]) {
    await p.locator('nav').getByText(m, { exact: true }).click();
    await p.locator('.dropdown button').filter({ hasText: t }).first().click();
    await delay(70);
    await esc();
  }
  for (let name of ['Moonfall.psd', 'Moonfall.pixa', 'Moonfall.aseprite']) {
    await p.locator('nav').getByText('File', { exact: true }).click();
    let choose = p.waitForEvent('filechooser');
    await p.locator('.dropdown button').filter({ hasText: 'Open' }).first().click();
    await (await choose).setFiles('.tools/' + name);
    await delay(360);
    assert.equal(await p.locator('.layer').count(), 5);
    assert.ok((await paint()) === before, 'Roundtrip ' + name);
  }
  await p.waitForTimeout(550);
  await p.context().setOffline(true);
  await p.reload();
  await wait('96 × 96 px');
  await p
    .getByText(/^Offline/)
    .first()
    .waitFor();
  await p.context().setOffline(false);
  await p.waitForTimeout(3550);
  // Palette files import as one undo step, and indexed PNG export matches the RGBA export.
  {
    await p.locator('nav').getByText('Image', { exact: true }).click();
    await p.locator('.dropdown button').filter({ hasText: 'Palette Studio' }).first().click();
    const entries = () => p.locator('.dialog h3 + .row input[type=color]').count(),
      old = await entries();
    fs.writeFileSync('.tools/test.gpl', 'GIMP Palette\nName: Test\n#\n255 0 0\tRed\n0 0 255\tBlue\n');
    await p.locator('.dialog input[type=file]').setInputFiles('.tools/test.gpl');
    await wait('Imported 2 colors from GIMP palette');
    assert.equal(await entries(), 2);
    await p.getByTitle('Palette file format').selectOption('Adobe .ase');
    let down = p.waitForEvent('download');
    await click('Export palette');
    assert.match((await down).suggestedFilename(), /\.ase$/);
    await esc();
    await btn('Undo');
    await p.locator('nav').getByText('Image', { exact: true }).click();
    await p.locator('.dropdown button').filter({ hasText: 'Palette Studio' }).first().click();
    assert.equal(await entries(), old, 'palette import undone');
    await esc();
    const files = [];
    for (let type of ['PNG', 'PNG (indexed)']) {
      await click('Export');
      await p.locator('.dialog select').first().selectOption(type);
      down = p.waitForEvent('download');
      await click('Download');
      files.push(fs.readFileSync(await (await down).path()));
    }
    assert.equal(files[1][25], 3, 'color type 3');
    const same = await p.evaluate(
      async (urls) => {
        const data = await Promise.all(
          urls.map(async (u) => {
            const img = await createImageBitmap(await (await fetch(u)).blob()),
              c = new OffscreenCanvas(img.width, img.height),
              g = c.getContext('2d');
            g.drawImage(img, 0, 0);
            return g.getImageData(0, 0, img.width, img.height).data.join();
          }),
        );
        return data[0] === data[1];
      },
      files.map((f) => 'data:image/png;base64,' + f.toString('base64')),
    );
    assert.ok(same, 'indexed PNG decodes to the same pixels');
  }
  // Pixel tools: Offset and Outline are single undo steps, and tiling wraps strokes.
  {
    const menu = async (m, t) => {
      await p.locator('nav').getByText(m, { exact: true }).click();
      await p.locator('.dropdown button').filter({ hasText: t }).first().click();
    };
    const art = p.locator('.paper canvas').first(),
      apply = (n) => p.getByRole('dialog').getByRole('button', { name: n, exact: true }).click(),
      settled = async () => (await delay(120), paint()),
      before = await paint();
    await menu('Image', 'Offset…');
    await apply('Offset');
    assert.notEqual(await settled(), before, 'offset');
    await btn('Undo');
    assert.equal(await settled(), before, 'offset undo');
    await menu('Layer', 'Outline…');
    await apply('Outline');
    assert.notEqual(await settled(), before, 'outline');
    await btn('Undo');
    assert.equal(await settled(), before, 'outline undo');
    await p.keyboard.press('b');
    await menu('View', 'Tiling');
    const r = await art.boundingBox(),
      edge = () => art.evaluate((c) => c.getContext('2d').getImageData(0, 0, 3, c.height).data.join()),
      left = await edge(),
      y = r.y + r.height / 2;
    await p.mouse.move(r.x + r.width - 2, y);
    await p.mouse.down();
    await p.mouse.move(r.x + r.width + (3.5 * r.width) / 96, y, { steps: 4 });
    await p.mouse.up();
    await delay(120);
    assert.notEqual(await edge(), left, 'stroke wraps to the left edge');
    await btn('Undo');
    assert.equal(await settled(), before, 'wrapped stroke undo');
    await menu('View', 'Tiling');
  }
  // Atlas export downloads a ZIP with the packed PNG and TexturePacker JSON.
  {
    const { unzipSync, strFromU8 } = await import('fflate');
    await click('Export');
    await p.locator('.dialog select').first().selectOption('Atlas');
    await p.getByLabel('Atlas data').selectOption('JSON Array');
    const down = p.waitForEvent('download');
    await click('Download');
    const atlasZip = (await down).suggestedFilename();
    assert.match(atlasZip, /^Moonfall\w*_atlas\.zip$/);
    await (await down).saveAs('.tools/' + atlasZip);
    const files = unzipSync(new Uint8Array(fs.readFileSync('.tools/' + atlasZip))),
      name = atlasZip.slice(0, -10),
      data = JSON.parse(strFromU8(files[name + '.json']));
    assert.equal(data.meta.app, 'Pixa');
    assert.equal(data.frames[0].filename, name + '_0');
    assert.equal(new DataView(files[name + '.png'].buffer).getUint32(16), data.meta.size.w);
  }
  // Group layers: group two layers, then fade, flip and move the group, one undo step each.
  {
    const plain = await paint();
    await p
      .locator('.layer')
      .filter({ hasText: 'Cottage' })
      .click({ modifiers: ['Shift'] });
    p.once('dialog', (d) => d.accept('Scene'));
    await btn('Group layers');
    const header = p.locator('.group').filter({ hasText: 'Scene' });
    await header.click();
    await p.getByLabel('Group opacity').fill('40');
    assert.notEqual(await paint(), plain, 'group opacity');
    await btn('Undo');
    assert.equal(await paint(), plain, 'group opacity undo');
    await p.locator('nav').getByText('Edit', { exact: true }).click();
    await p.locator('.dropdown button').filter({ hasText: 'Flip horizontal' }).first().click();
    assert.notEqual(await paint(), plain, 'group flip');
    await btn('Undo');
    assert.equal(await paint(), plain, 'group flip is one step');
    await header.click();
    await btn('Move (V)');
    const r = await p.locator('.paper').evaluate((el) => el.getBoundingClientRect());
    await p.mouse.move(r.left + r.width / 2, r.top + r.height / 2);
    await p.mouse.down();
    await p.mouse.move(r.left + r.width / 2 + 30, r.top + r.height / 2 + 12, { steps: 3 });
    await p.mouse.up();
    assert.notEqual(await paint(), plain, 'group move');
    await btn('Undo');
    assert.equal(await paint(), plain, 'group move is one step');
    // On-canvas transform moves every layer of the selected group in one step.
    await header.click();
    await p.locator('.stage').hover();
    await p.keyboard.press('Control+t');
    await p.keyboard.press('Shift+ArrowRight');
    await p.keyboard.press('Enter');
    assert.notEqual(await paint(), plain, 'group on-canvas transform');
    await btn('Undo');
    assert.equal(await paint(), plain, 'group on-canvas transform is one step');
    await btn('Undo');
    assert.equal(await p.locator('.group').count(), 0, 'grouping undone');
  }
  // Selection operations: shrink, nudge the outline with arrows, undo, and saved selections.
  {
    const selected = (x, y) =>
      p
        .locator('.paper canvas')
        .nth(1)
        .evaluate((c, [x, y]) => c.getContext('2d').getImageData(x, y, 1, 1).data[3] > 0, [x, y]);
    const selectMenu = async (t) => {
      await p.locator('nav').getByText('Select', { exact: true }).click();
      await p.locator('.dropdown button').filter({ hasText: t }).first().click();
    };
    await p.keyboard.press('m');
    await p.keyboard.press('Control+a');
    await selectMenu('Shrink selection');
    await p.getByLabel('Pixels').fill('2');
    await click('Apply');
    await delay(100);
    assert.equal(await selected(1, 50), false, 'shrunk');
    assert.equal(await selected(90, 50), true);
    await p.keyboard.press('Shift+ArrowLeft');
    await delay(100);
    assert.equal(await selected(1, 50), true, 'outline moved');
    assert.equal(await selected(90, 50), false);
    await btn('Undo');
    await delay(100);
    assert.equal(await selected(90, 50), true, 'move undone');
    await selectMenu('Save selection');
    await click('Save');
    await p.keyboard.press('Control+d');
    await delay(100);
    assert.equal(await selected(50, 50), false, 'deselected');
    await selectMenu('Load selection');
    await btn('Load');
    await delay(100);
    assert.equal(await selected(50, 50), true, 'saved selection loaded');
    assert.equal(await selected(1, 50), false);
  }
  // --- References: an image and its window position are kept per project and survive a reload.
  {
    await p.locator('nav').getByText('Window', { exact: true }).click();
    const chooseRef = p.waitForEvent('filechooser');
    await p.locator('.dropdown button').filter({ hasText: 'References' }).first().click();
    await (await chooseRef).setFiles('.tools/Moonfall.png');
    const refWindow = p.locator('.float').filter({ has: p.locator('.handle', { hasText: 'Reference' }) });
    await refWindow.locator('img').waitFor();
    const grab = await refWindow.locator('.handle').boundingBox();
    await p.mouse.move(grab.x + 20, grab.y + 10);
    await p.mouse.down();
    await p.mouse.move(grab.x + 140, grab.y + 70, { steps: 5 });
    await p.mouse.up();
    const placed = await refWindow.evaluate((e) => [parseFloat(e.style.left), parseFloat(e.style.top)]);
    const savedRefs = () =>
      fs
        .readdirSync(dir + '/References')
        .map((n) => dir + '/References/' + n + '/references.json')
        .filter((f) => fs.existsSync(f))
        .flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')).refs);
    for (let i = 0; i < 120 && savedRefs()[0]?.x !== placed[0]; i++) await delay(100);
    assert.deepEqual([savedRefs()[0]?.x, savedRefs()[0]?.y], placed, 'reference saved on the host');
    await p.reload();
    await refWindow.locator('img').waitFor();
    assert.deepEqual(
      await refWindow.evaluate((e) => [parseFloat(e.style.left), parseFloat(e.style.top)]),
      placed,
      'reference restored after reload',
    );
  }
  // --- End of references.
  // On-canvas transform: Ctrl+T shows handles, the rotation handle previews and Enter
  // commits a single undo step.
  {
    const unturned = await paint();
    await p.keyboard.press('Control+t');
    await p.locator('.xfbox rect').first().waitFor();
    assert.equal(await p.locator('.xfbox rect').count(), 8, 'scale handles');
    const spin = await p.locator('.xfbox circle').boundingBox();
    await p.mouse.move(spin.x + spin.width / 2, spin.y + spin.height / 2);
    await p.mouse.down();
    await p.mouse.move(spin.x + 140, spin.y + 90, { steps: 5 });
    await p.mouse.up();
    await p.keyboard.press('Enter');
    await p.locator('.xfbox').waitFor({ state: 'detached' });
    await delay(100);
    const turned = await paint();
    assert.notEqual(turned, unturned);
    await btn('Undo');
    await delay(100);
    assert.equal(await paint(), unturned, 'transform is one undo step');
    await btn('Redo');
    await delay(100);
    assert.equal(await paint(), turned);
  }
  // Animation: a two-cell sheet converts to two frames, frame stepping shows each cell,
  // and one undo restores the sheet.
  {
    const menu = async (m, t) => {
      await p.locator('nav').getByText(m, { exact: true }).click();
      await p.locator('.dropdown button').filter({ hasText: t }).first().click();
    };
    const sheetArt = await paint();
    await menu('Image', 'Sprite sheet');
    await p.getByText(/^Set sheet layout/).click();
    await p.getByLabel('Width', { exact: true }).fill('48');
    await p.getByLabel('Columns', { exact: true }).fill('2');
    await click('Apply boundaries');
    await menu('Image', 'Convert sheet to animation');
    await wait('48 × 96 px');
    await wait('2 frames in 1 animation');
    const first = await paint();
    const where = (t) => p.locator('.timeline .where').filter({ hasText: t }).waitFor();
    await menu('Animation', 'Next frame');
    await where('2/2');
    const second = await paint();
    assert.notEqual(second, first, 'the second frame shows the second cell');
    await p.keyboard.press(',');
    await where('1/2');
    assert.equal(await paint(), first, 'back on the first frame');
    await p.locator('nav').getByText('Image', { exact: true }).click();
    assert.equal(
      await p.locator('.dropdown button').filter({ hasText: 'Convert sheet to animation' }).count(),
      0,
      'only the reverse conversion is offered',
    );
    await esc();
    await btn('Undo');
    await wait('96 × 96 px');
    assert.equal(await paint(), sheetArt, 'undo restores the sheet');
  }
  // Symmetry: Shift+S turns on a Vertical guide and drawing assist for the active layer.
  // A stroke on the left is mirrored exactly on the right, and one Undo reverts both sides.
  {
    await btn('New project');
    await p.locator('select[title=Preset]').selectOption('32 × 32');
    await p.getByLabel('Columns').fill('1');
    await click('Create project');
    await wait('32 × 32 px');
    await p.getByRole('dialog').waitFor({ state: 'detached' });
    await p.keyboard.press('Shift+S');
    await p.locator('.symmetry line').first().waitFor({ state: 'attached' });
    await p.keyboard.press('b');
    const art = p.locator('.paper canvas').first(),
      half = (right) =>
        art.evaluate((c, x) => c.getContext('2d').getImageData(x, 0, 16, 32).data.join(), right ? 16 : 0),
      left = await half(false),
      right = await half(true),
      r = await art.boundingBox(),
      y = r.y + r.height * 0.4;
    await p.mouse.move(r.x + r.width * 0.15, y);
    await p.mouse.down();
    await p.mouse.move(r.x + r.width * 0.3, y + r.height * 0.1, { steps: 4 });
    await p.mouse.up();
    await delay(120);
    assert.notEqual(await half(false), left, 'symmetry stroke drawn');
    assert.notEqual(await half(true), right, 'mirrored side changed');
    const mirrored = await art.evaluate((c) => {
      const d = new Uint32Array(c.getContext('2d').getImageData(0, 0, 32, 32).data.buffer);
      return d.every((v, i) => v === d[i - (i % 32) + 31 - (i % 32)]);
    });
    assert.ok(mirrored, 'mirror is pixel exact');
    await btn('Undo');
    await delay(120);
    assert.equal(await half(false), left, 'undo reverts the stroke');
    assert.equal(await half(true), right, 'undo reverts the mirrored copy');
  }
  // GIF export: a two-frame animation downloads as a GIF89a with two image descriptors,
  // and the browser's own decoder sees two 100 ms frames.
  {
    const menu = async (m, t) => {
      await p.locator('nav').getByText(m, { exact: true }).click();
      await p.locator('.dropdown button').filter({ hasText: t }).first().click();
    };
    const before = await paint();
    // A dot in each half, so neither cell is empty.
    const r = await p.locator('.paper canvas').first().boundingBox();
    for (const x of [0.2, 0.7]) await p.mouse.click(r.x + r.width * x, r.y + r.height * 0.5);
    await delay(120);
    await menu('Image', 'Sprite sheet');
    await p.getByText(/^Set sheet layout/).click();
    await p.getByLabel('Width', { exact: true }).fill('16');
    await p.getByLabel('Columns', { exact: true }).fill('2');
    await click('Apply boundaries');
    await menu('Image', 'Convert sheet to animation');
    await wait('2 frames in 1 animation');
    await click('Export');
    await p.locator('.dialog select').first().selectOption('GIF');
    const down = p.waitForEvent('download');
    await click('Download');
    const gif = await down;
    assert.match(gif.suggestedFilename(), /\.gif$/);
    const b = fs.readFileSync(await gif.path());
    assert.equal(b.subarray(0, 6).toString('latin1'), 'GIF89a');
    // Walk the blocks: extensions and image data are sub-block chains.
    let i = 13 + (b[10] & 0x80 ? 3 * (2 << (b[10] & 7)) : 0),
      images = 0;
    const skip = () => {
      while (b[i]) i += b[i] + 1;
      i++;
    };
    while (b[i] !== 0x3b) {
      if (b[i] === 0x21) {
        i += 2;
        skip();
      } else {
        assert.equal(b[i], 0x2c, 'image descriptor');
        images++;
        const packed = b[i + 9];
        i += 10 + (packed & 0x80 ? 3 * (2 << (packed & 7)) : 0) + 1;
        skip();
      }
    }
    assert.equal(images, 2);
    const decoded = await p.evaluate(async (data) => {
      if (!('ImageDecoder' in self)) return null;
      const dec = new ImageDecoder({
        data: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
        type: 'image/gif',
      });
      await dec.tracks.ready;
      const t = dec.tracks.selectedTrack,
        frames = [];
      for (let k = 0; k < t.frameCount; k++) {
        const { image } = await dec.decode({ frameIndex: k });
        frames.push(image.duration);
        image.close();
      }
      return { frames, loop: t.repetitionCount };
    }, b.toString('base64'));
    if (decoded) assert.deepEqual(decoded, { frames: [100000, 100000], loop: Infinity });
    console.log(
      decoded ? 'GIF decoded by the browser' : 'ImageDecoder unavailable, GIF checked by structure',
    );
    // Undo the conversion, the layout and the dots, so later checks start from one frame.
    for (let k = 0; k < 6 && (await paint()) !== before; k++) {
      await btn('Undo');
      await delay(120);
    }
    assert.equal(await paint(), before, 'GIF setup undone');
  }
  // Animation: New frame, drawing on frame 2, stepping with , and . and the timeline thumbnails.
  // Enter plays on the canvas and pressing the stage pauses. O shows onion skins without
  // touching the artwork, and the Preview player edits durations in undoable steps.
  {
    const menu = async (m, t) => {
      await p.locator('nav').getByText(m, { exact: true }).click();
      await p.locator('.dropdown button').filter({ hasText: t }).first().click();
    };
    const where = (t) => p.locator('.timeline .where').filter({ hasText: t }).waitFor(),
      settled = async () => (await delay(120), paint());
    await p.keyboard.press('Shift+S');
    await p.locator('.symmetry line').first().waitFor({ state: 'detached' });
    await p.keyboard.press('b');
    assert.equal(await p.locator('.timeline').count(), 0, 'no timeline for a single frame');
    const one = await paint();
    await menu('Animation', 'New frame');
    await where('2/2');
    assert.equal(await p.locator('.timeline .cel').count(), 2, 'two thumbnails');
    const art = p.locator('.paper canvas').first(),
      r = await art.boundingBox();
    await p.mouse.move(r.x + r.width * 0.3, r.y + r.height * 0.5);
    await p.mouse.down();
    await p.mouse.move(r.x + r.width * 0.7, r.y + r.height * 0.6, { steps: 4 });
    await p.mouse.up();
    const two = await settled();
    assert.notEqual(two, one, 'drawn on frame 2');
    await p.keyboard.press(',');
    await where('1/2');
    assert.equal(await settled(), one, 'frame 1 is unchanged');
    await p.keyboard.press('.');
    await where('2/2');
    assert.equal(await settled(), two, 'frame 2 has the stroke');
    // Moving between frames is not an undo step: Undo removes the stroke.
    await btn('Undo');
    assert.equal(await settled(), one, 'undo removes the stroke, not the step');
    await btn('Redo');
    assert.equal(await settled(), two);
    // Enter plays the animation once the canvas has focus: the canvas changes over time.
    // Pressing the stage pauses.
    const stage = await p.locator('.stage').boundingBox();
    await p.mouse.click(stage.x + 12, stage.y + 12);
    await p.keyboard.press('Enter');
    await p.getByRole('button', { name: 'Pause (Enter)' }).waitFor();
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      seen.add(await paint());
      await delay(40);
    }
    assert.ok(seen.has(one) && seen.has(two), 'playback shows both frames');
    await p.mouse.move(stage.x + 12, stage.y + 12);
    await p.mouse.down();
    await p.mouse.up();
    await p.getByRole('button', { name: 'Play (Enter)' }).waitFor();
    const paused = await paint();
    await delay(300);
    assert.equal(await paint(), paused, 'paused');
    // Onion skin: frame 1 shows frame 2 ghosted in blue on a separate canvas.
    await p.keyboard.press('Alt+,');
    await where('1/2');
    const ghost = p.locator('.paper canvas.onion'),
      ghostPixels = () =>
        ghost.evaluate((c) => {
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
          return n;
        });
    assert.equal(await ghostPixels(), 0);
    await p.keyboard.press('o');
    await delay(150);
    assert.ok((await ghostPixels()) > 0, 'onion skin drawn');
    assert.equal(await paint(), one, 'onion skin is not artwork');
    await p.keyboard.press('o');
    await delay(150);
    assert.equal(await ghostPixels(), 0, 'onion skin off');
    // Dragging the first frame past the second reorders them in one undo step.
    const order = () => p.locator('.timeline .cel img').evaluateAll((l) => l.map((i) => i.src)),
      before = await order(),
      [c0, c1] = await Promise.all([0, 1].map((i) => p.locator('.timeline .cel').nth(i).boundingBox()));
    await p.mouse.move(c0.x + c0.width / 2, c0.y + c0.height / 2);
    await p.mouse.down();
    await p.mouse.move(c1.x + c1.width * 0.8, c1.y + c1.height / 2, { steps: 5 });
    await p.mouse.up();
    await where('2/2');
    assert.deepEqual(await order(), before.slice().reverse(), 'frames reordered');
    assert.equal(await settled(), one, 'the shown frame moved with it');
    await btn('Undo');
    for (let i = 0; i < 40 && (await order())[0] !== before[0]; i++) await delay(50);
    assert.deepEqual(await order(), before, 'reorder undone');
    // Preview player: a typed duration is one undo step.
    await btn('Preview');
    const duration = p.locator('.pstrip input').first(),
      shown = () => p.locator('.timeline .cel small').first().textContent();
    await duration.fill('250');
    await duration.press('Enter');
    await p.locator('.timeline .cel small').filter({ hasText: '250' }).waitFor();
    await btn('Undo');
    for (let i = 0; i < 40 && (await shown()) !== '100'; i++) await delay(50);
    assert.equal(await shown(), '100', 'duration edit undone');
    for (let i = 0; i < 40 && (await duration.inputValue()) !== '100'; i++) await delay(50);
    assert.equal(await duration.inputValue(), '100', 'the player shows the restored duration');
    await btn('Preview');
    // Canvas mode shows the timeline as a strip along the bottom.
    await click('Canvas');
    await p.setViewportSize({ width: 1024, height: 768 });
    await p.locator('.tstrip').waitFor();
    assert.equal(await p.locator('.tstrip .cel').count(), 2, 'strip thumbnails');
    await shot('ipad-timeline');
    // A quick two-finger swipe to the left shows the next frame and leaves the view as it was.
    await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const view = await p.locator('.paper').boundingBox(),
      strip = () => p.locator('.tstrip .where').textContent();
    assert.equal(await strip(), '1/2');
    await touch('touchStart', [
      { x: 560, y: 360, id: 1 },
      { x: 560, y: 420, id: 2 },
    ]);
    for (let i = 1; i <= 4; i++)
      await touch('touchMove', [
        { x: 560 - i * 40, y: 360, id: 1 },
        { x: 560 - i * 40, y: 420, id: 2 },
      ]);
    await touch('touchEnd', []);
    await p.locator('.tstrip .where').filter({ hasText: '2/2' }).waitFor();
    assert.deepEqual(await p.locator('.paper').boundingBox(), view, 'the swipe does not pan');
    assert.equal(await settled(), two, 'swiped to frame 2');
    await client.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await click('Studio');
    await p.setViewportSize({ width: 1350, height: 820 });
    await shot('timeline');
  }
  // Edits across frames: with frames 2 and 3 selected by Shift-click, Flip horizontal mirrors
  // both in one undo step and leaves frame 1. The light table draws the neighbors beside the
  // artwork without changing it. Runs in its own project, which is closed at the end.
  {
    const menu = async (m, t) => {
      await p.locator('nav').getByText(m, { exact: true }).click();
      await p.locator('.dropdown button').filter({ hasText: t }).first().click();
    };
    const where = (t) => p.locator('.timeline .where').filter({ hasText: t }).waitFor(),
      settled = async () => (await delay(120), paint());
    await btn('New project');
    await p.locator('select[title=Preset]').selectOption('32 × 32');
    await p.getByLabel('Columns').fill('1');
    await click('Create project');
    await wait('32 × 32 px');
    await p.getByRole('dialog').waitFor({ state: 'detached' });
    await p.keyboard.press('b');
    const art = p.locator('.paper canvas').first(),
      pixels = () =>
        art.evaluate((c) =>
          Array.from(new Uint32Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer)),
        ),
      stroke = async (y) => {
        // The canvas fits again once the timeline appears, so measure it each time.
        await delay(120);
        const r = await art.boundingBox();
        await p.mouse.move(r.x + r.width * 0.1, r.y + r.height * y);
        await p.mouse.down();
        await p.mouse.move(r.x + r.width * 0.3, r.y + r.height * (y + 0.05), { steps: 4 });
        await p.mouse.up();
      };
    // Three frames, each with a stroke on the left at a different height.
    await stroke(0.2);
    for (const [y, n] of [
      [0.5, '2/2'],
      [0.8, '3/3'],
    ]) {
      await menu('Animation', 'New blank frame');
      await where(n);
      await stroke(y);
    }
    const art3 = await settled(),
      px3 = await pixels();
    await p.keyboard.press(',');
    await where('2/3');
    const art2 = await settled(),
      px2 = await pixels();
    await p.keyboard.press(',');
    await where('1/3');
    const art1 = await settled();
    assert.ok(new Set([art1, art2, art3]).size === 3, 'three distinct frames');
    const cels = p.locator('.timeline .cel'),
      thumbs = () => p.locator('.timeline .cel img').evaluateAll((l) => l.map((i) => i.src));
    await cels.nth(1).click();
    await where('2/3');
    await cels.nth(2).click({ modifiers: ['Shift'] });
    await where('3/3');
    await wait('Edits apply to 2 frames');
    await menu('Edit', 'Flip horizontal');
    await delay(120);
    const mirrored = (after, before) => after.every((v, i) => v === before[i - (i % 32) + 31 - (i % 32)]);
    assert.ok(mirrored(await pixels(), px3), 'frame 3 flipped');
    await p.keyboard.press(',');
    await where('2/3');
    await delay(120);
    assert.ok(mirrored(await pixels(), px2), 'frame 2 flipped');
    await p.keyboard.press(',');
    await where('1/3');
    assert.equal(await settled(), art1, 'frame 1 is unchanged');
    // One undo restores both frames.
    await btn('Undo');
    await where('3/3');
    assert.equal(await settled(), art3, 'undo restores frame 3');
    await p.keyboard.press(',');
    await where('2/3');
    assert.equal(await settled(), art2, 'undo restores frame 2');
    // The light table on frame 2 shows frames 1 and 3 but never changes the artwork.
    const before = await thumbs(),
      under = () =>
        p.locator('.paper canvas.onion').evaluate((c) => {
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
          return n;
        });
    await p.keyboard.press('Shift+O');
    await delay(150);
    assert.ok((await under()) > 0, 'neighbors drawn under the artwork');
    assert.equal(await paint(), art2, 'the light table is not artwork');
    await p.getByRole('button', { name: 'Light table settings' }).click();
    await p.locator('select[title="Light table view"]').selectOption('Side by side');
    await p.getByLabel('Midpoint outline').check();
    await p.locator('.lightsides canvas').nth(1).waitFor();
    await p.locator('svg.midline path').first().waitFor({ state: 'attached' });
    assert.equal(await under(), 0, 'side by side draws nothing under the artwork');
    assert.equal(await paint(), art2, 'side panels are not artwork');
    await shot('lighttable');
    // Onion skin takes over from the light table.
    await esc();
    await p.keyboard.press('o');
    await p.locator('.lightsides').waitFor({ state: 'detached' });
    await p.keyboard.press('o');
    await p.getByRole('button', { name: 'Light table settings' }).click();
    await p.locator('select[title="Light table view"]').selectOption('Overlaid');
    await p.getByLabel('Midpoint outline').uncheck();
    await esc();
    assert.equal(await paint(), art2);
    assert.deepEqual(await thumbs(), before, 'frames unchanged');
    // Close this project; the earlier one opens again on its second frame.
    await p.locator('.documents .chosen').getByRole('button', { name: 'Close document' }).click();
    await where('2/2');
  }
  // Tile map: painting a tile updates the map preview, and a linked map stroke is one undo step.
  {
    const menu = async (m, t) => {
      await p.locator('nav').getByText(m, { exact: true }).click();
      await p.locator('.dropdown button').filter({ hasText: t }).first().click();
    };
    const mini = () => p.locator('#othermini').evaluate((c) => c.toDataURL());
    await btn('New project');
    await p.locator('select[title=Preset]').selectOption('16 × 16');
    await p.getByLabel('Columns').fill('4');
    await p.getByLabel('Rows').fill('2');
    await click('Create project');
    await wait('64 × 32 px');
    await menu('Tiles', 'Tileset…');
    await p.getByRole('dialog').getByRole('button', { name: 'Turn on', exact: true }).click();
    await p.locator('#othermini').waitFor();
    const emptyMap = await mini();
    await p.keyboard.press('b');
    const art = p.locator('.paper canvas').first(),
      r = await art.boundingBox(),
      k = r.width / 64;
    // Tile 1, 0 is on the starter map and clear of the Preview window.
    await p.mouse.move(r.x + 26 * k, r.y + 3 * k);
    await p.mouse.down();
    await p.mouse.move(r.x + 30 * k, r.y + 9 * k, { steps: 4 });
    await p.mouse.up();
    await delay(120);
    assert.notEqual(await mini(), emptyMap, 'the map shows the painted tile');
    await p.keyboard.press('Shift+Tab');
    await p.locator('.viewswitch .active').filter({ hasText: 'Map' }).waitFor();
    // Each view keeps its own tool: Map view starts with the tile stamp.
    await p.keyboard.press('b');
    const m = await art.boundingBox(),
      mapBefore = await paint(),
      cell = m.width / 20;
    await p.mouse.move(m.x + cell * 4.2, m.y + cell * 4.2);
    await p.mouse.down();
    await p.mouse.move(m.x + cell * 4.8, m.y + cell * 4.6, { steps: 3 });
    await p.mouse.up();
    await delay(120);
    assert.notEqual(await paint(), mapBefore, 'a linked stroke paints the map');
    await btn('Undo');
    await delay(120);
    assert.equal(await paint(), mapBefore, 'map stroke undo');
    // Z turns the picked tile while placing tiles, and Z still chooses Zoom with other tools.
    // The starter map was laid out before tile 1, 0 was drawn, so it fills the odd cells.
    const tap = async (cx, cy, alt = false) => {
      if (alt) await p.keyboard.down('Alt');
      await p.mouse.click(m.x + cell * (cx + 0.5), m.y + cell * (cy + 0.5));
      if (alt) await p.keyboard.up('Alt');
      await delay(80);
    };
    await btn('Tile stamp (S)');
    await tap(11, 6, true);
    await p.keyboard.press('z');
    await wait('turned 90°');
    await tap(13, 6);
    assert.notEqual(await paint(), mapBefore, 'a turned tile shows turned');
    await p.mouse.move(m.x + cell * 15.5, m.y + cell * 9.5);
    await p.mouse.move(m.x + cell * 13.5, m.y + cell * 6.5);
    await p.locator('footer').getByText('turned 90°', { exact: false }).waitFor();
    await btn('Undo');
    await delay(120);
    assert.equal(await paint(), mapBefore, 'placing a turned tile undoes');
    // Terrain: a Sides set with a template, painted across three cells, picks the middle piece.
    const footerAt = async (cx, cy, text) => {
      await p.mouse.move(m.x + cell * 15.5, m.y + cell * 12.5);
      await p.mouse.move(m.x + cell * (cx + 0.5), m.y + cell * (cy + 0.5));
      await p.locator('footer').getByText(text, { exact: false }).waitFor();
    };
    await btn('Terrain sets');
    await click('New terrain set');
    await p.locator('select[title=Match]').selectOption('Sides');
    await click('New terrain template');
    await wait('16 of 16 covered');
    await btn('Terrain (T)');
    await p.mouse.move(m.x + cell * 14.5, m.y + cell * 8.5);
    await p.mouse.down();
    await p.mouse.move(m.x + cell * 16.5, m.y + cell * 8.5, { steps: 6 });
    await p.mouse.up();
    // The template went below the two tiles in use, so the left-right piece is tile 2, 3.
    await footerAt(15, 8, 'tile 2, 3');
    await btn('Undo');
    await footerAt(15, 8, 'tile 1, 0');
    await btn('Terrain sets');
    await btn('Pencil (B)');
    await p.keyboard.press('z');
    await p.getByRole('button', { name: 'Zoom (Z)' }).and(p.locator('.active')).waitFor();
    await shot('tilemap');
    await p.keyboard.press('Shift+Tab');
    await p.locator('.viewswitch .active').filter({ hasText: 'Tileset' }).waitFor();
  }
  // Brushes: a shaped tip paints its shape as one undo step, and a pattern skips pixels.
  {
    await btn('New project');
    await p.locator('select[title=Preset]').selectOption('64 × 64');
    await p.getByLabel('Columns').fill('1');
    await p.getByLabel('Rows').fill('1');
    await click('Create project');
    await wait('64 × 64 px');
    await p.waitForFunction(() => document.querySelector('.paper canvas')?.height === 64);
    await delay(100);
    const art = p.locator('.paper canvas').first(),
      alphaAt = (x, y) =>
        art.evaluate((c, [x, y]) => c.getContext('2d').getImageData(x, y, 1, 1).data[3], [x, y]),
      tap = async (x, y) => {
        const r = await art.boundingBox(),
          k = r.width / 64;
        await p.mouse.click(r.x + (x + 0.5) * k, r.y + (y + 0.5) * k);
        await delay(80);
      },
      empty = await paint();
    await btn('Brush (Shift+B)');
    await p.locator('.brushbutton > button').click();
    await p.getByRole('button', { name: 'Brush Pixa/Diamond' }).click();
    await tap(20, 20);
    assert.equal(await alphaAt(20, 18), 255, 'diamond tip top');
    assert.equal(await alphaAt(18, 18), 0, 'diamond tip corner stays empty');
    await btn('Undo');
    await delay(80);
    assert.equal(await paint(), empty, 'brush stroke undo');
    // Shift+] steps to the next brush in the folder.
    await p.locator('.stage').hover();
    await p.keyboard.press('Shift+]');
    await wait('Pixa/Checker 2×2');
    await p.locator('nav').getByText('Window', { exact: true }).click();
    await p.locator('.dropdown button').filter({ hasText: 'Brush settings' }).first().click();
    await p.locator('select[title=Pattern]').selectOption('50%');
    await esc();
    await btn('Pencil (B)');
    await p.locator('.context').getByLabel('Size').fill('4');
    await tap(40, 40);
    assert.equal(await alphaAt(40, 40), 255, 'pattern pixel painted');
    assert.equal(await alphaAt(41, 40), 0, 'pattern gap left alone');
    await shot('brushes');
    await btn('Undo');
    await p.locator('nav').getByText('Window', { exact: true }).click();
    await p.locator('.dropdown button').filter({ hasText: 'Brush settings' }).first().click();
    await p.locator('select[title=Pattern]').selectOption('None');
    await esc();
  }
  assert.deepEqual(errors, []);
  console.log('Browser checks passed');
  code = 0;
} catch (e) {
  console.error(
    e.stack
      ?.split('\n')
      .map((l) => l.slice(0, 160))
      .join('\n'),
  );
  if (p) await p.screenshot({ path: '.tools/error.png' }).catch(() => {});
} finally {
  await b?.close();
  child?.kill();
  process.exit(code);
}
