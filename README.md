<p align="center">
  <img src="docs/assets/banner.png" width="100%" alt="Pixa. A pixel artist’s desk overlooking the mountains at night.">
</p>

<h1 align="center">Pixa</h1>
<p align="center"><strong>Photoshop muscle memory. Pixel art precision.</strong></p>
<p align="center">
  <a href="CHANGELOG.md"><img src="docs/assets/badges/beta.svg" alt="Public beta"></a>
  <a href="LICENSE"><img src="docs/assets/badges/mit.svg" alt="MIT license"></a>
  <a href="#installation"><img src="docs/assets/badges/windows.svg" alt="Windows"></a>
  <a href="#ipad-setup"><img src="docs/assets/badges/ipad.svg" alt="iPad preview"></a>
  <a href="docs/GUIDE.md"><img src="docs/assets/badges/pwa.svg" alt="Progressive web app"></a>
</p>
<p align="center">
  <a href="https://github.com/mustafaIhssan/project-pixa/releases"><strong>Download</strong></a> ·
  <a href="#features">Features</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#ipad-setup">iPad setup</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

**Pixa is a free, open-source pixel art, sprite and animation editor for artists who know Photoshop.** Draw in your browser, animate on a timeline, build a sprite sheet or atlas, and link a PNG directly to your game project. Your Windows PC stores the layered artwork. You can also paint from an iPad on your home network.

[![Pixa Studio with the five layers of Moonfall, a pixel-art cottage on a floating island](docs/assets/screenshots/studio.png)](docs/assets/screenshots/studio.png)

> **Try it on your first launch.** Open **Moonfall**, the included five-layer scene. In **Used Colors**, Shift-click a few purple sky swatches. Choose **Replace → Hue shift** and move the Hue slider. Press **Esc** to cancel or **Apply** to keep the new sky.

## Why I built Pixa

I kept reaching for the Photoshop shortcuts I already knew when I sat down to draw sprites. I wanted those shortcuts alongside pixel-perfect strokes, a palette I could swap, and a clean canvas for painting on my iPad.

I also wanted to change a sprite and see the updated PNG in my game project without exporting it by hand after every edit. That’s why Pixa keeps the layered project on my PC and lets me choose which files it updates.

## Installation

### Windows

1. Install [Node.js 24](https://nodejs.org/en/download) on your PC.
2. Go to [GitHub Releases](https://github.com/mustafaIhssan/project-pixa/releases) and look for **Project-Pixa.zip** under Assets. If the packaged ZIP is unavailable, use the source instructions below. GitHub’s **Source code (zip)** needs a build step.
3. Extract the packaged ZIP to a folder you can write to. Double-click **Project Pixa.cmd**.
4. Pixa opens at [127.0.0.1:4273](http://127.0.0.1:4273). Keep the console open while you draw. Press **Ctrl+C** in that window to stop the server.

<details>
<summary><strong>Build from source</strong></summary>

Download the repository using **Code → Download ZIP**, extract it, and open PowerShell in the folder containing `package.json`. With Node.js 24 installed, run the following commands.

```powershell
npm ci
npm run build
npm start
```

Open [Pixa on this PC](http://127.0.0.1:4273). After the first build you can also use the Windows launchers. See [CONTRIBUTING.md](CONTRIBUTING.md) for testing and packaging.

</details>

## Features

### Two ways to create

**Studio** keeps layers, swatches, tool options, and open documents within reach. **Canvas** gives the artwork more room, with brush size, opacity, undo, and quick colors along the edges. Switch from the top bar on either device without losing your selection, zoom, or undo history.

![Switching to Canvas, drawing a star with the pixel pencil, and returning to Studio](docs/assets/demonstrations/workspace.gif)

### Familiar by design

| Action | Keyboard or mouse | Touch or Pencil |
| --- | --- | --- |
| Draw | **B** for Pencil, **Shift+B** for Brush | Choose a tool and draw |
| Pan and zoom | Hold **Space** and drag, scroll to zoom | Drag with two fingers, pinch to zoom |
| Sample a color | **Alt** + click | Touch and hold |
| Undo and redo | **Ctrl+Z**, **Ctrl+Shift+Z** | Tap with two or three fingers |
| Hide panels | **Tab** | Tap with four fingers where supported |
| Transform | **Ctrl+T** (**Alt+T** in a browser tab), then drag the handles | **Edit → Transform**, then drag the handles |
| Play and step frames | **Enter**, **,** and **.** | Tap ▶, swipe with two fingers |

Open **Edit → Shortcuts** to rebind keys. Some combinations are reserved by your browser. [See all default shortcuts](docs/SHORTCUTS.md).

### Every pixel matters

Clean up corners as you draw with **Pixel perfect**. Use isometric lines, gradients, dithering, and shaped brushes to build a sprite. Check the result at **1×** in the floating preview.

**Paint with pixel brushes.** Pick a brush from the thumbnail grid in the tool options, or start from the **Pixa** set: grass, leaves, sparkles, checkers, specks, and more. Turn any selection into a brush that paints its shape in your color or keeps its own colors. Every brush stays on the pixel grid.

![Painting grass with color variation, sparkle stars, and a vine of leaves, then filling the sky with a 25% dither pattern](docs/assets/demonstrations/brushes.gif)

- **Shape every dab.** Set the angle (fixed, following the stroke, or random), flips, scatter, size and opacity jitter, and color variation along your palette ramp. Scale tips by whole numbers, and quarter turns stay exact.
- **Use pen pressure your way.** Choose a minimum size and a Linear, Soft, or Firm response.
- **Dither as you paint.** Choose a 50%, 25%, or 75% pattern, or make one from a selection, for the Pencil, brushes, shapes, and Fill. Patterns line up across strokes.
- **Keep your brushes.** Save, revert, and organize brushes in folders. They're available in every project, and you can share a brush set as a ZIP. Press **Shift+[** and **Shift+]** to step through them.

- **Transform without blur.** Press **Ctrl+T** to scale, rotate, and move with handles. **RotSprite** rotates pixel art at any angle using only the colors already in it, and quarter turns stay exact.
- **Symmetry guides.** Draw with vertical, horizontal, quadrant, or radial symmetry (2 to 16 segments), mirrored or rotational. Drag the guide's center and angle on the canvas. Symmetry applies only to the layers you choose.
- **Seamless tiles.** Turn on **View → Tiling** and your strokes and fills wrap across the edges. **Image → Offset** moves the seams to the middle so you can fix them.
- **Shading ink.** Check **Shade** and paint over a color to move it one step lighter or darker along its palette ramp.
- **Outlines and selections.** **Layer → Outline** adds a one-pixel outline inside or outside your artwork. Grow, shrink, border, smooth, and scale a selection, nudge it with the arrow keys, and save it by name in the project.

### Layers that stay organized

Use masks, clipping, blend modes, and layer effects to keep changes separate. Group layers into nested folders, each with its own opacity and blend mode, then move, flip, or transform the whole group at once. Undo history and named snapshots are saved with the project, so they're still there after you close it or continue on another device. Keep reference images beside the canvas to sample colors from; each project remembers them.

### Take control of color

**Used Colors** counts the colors you painted. Filter by layer or selection, highlight matching pixels, and shift several hues while keeping HSV saturation and brightness fixed. A confirmed replacement takes one undo step.

![The Hue slider changes the Moonfall sky while the cottage and trees keep their colors](docs/assets/demonstrations/hue.gif)

**Palette swap** saves named variations alongside the original. Map colors by hand, index, brightness, nearest color, or named role. Export the variations together as PNGs or use a palette texture in a shader.

![Previewing the Sunset and Glacier palette variations on one layered scene](docs/assets/demonstrations/palettes.gif)

### Bring sprites to life

A project can hold several animations, such as **Idle**, **Run**, and **Jump**, each a row of frames with its own durations, direction, loop, and pivot. Press **Alt+F** to add a frame, then work in the timeline under the canvas. Drag frames to reorder them, Alt-drag to copy them, and link cels so a change to one frame updates them all.

![Drawing a ball, adding frames that move it down and back up with onion skin showing the earlier frames, then playing the animation](docs/assets/demonstrations/animation.gif)

- **Play it back.** Press **Enter** to play on the canvas, and **,** and **.** to step frames. The floating **Preview** player plays an animation at 1× to 8× while you draw, and you can type durations or set an FPS.
- **See the motion.** **Onion skin** (**O**) shows earlier frames in red and later ones in blue. The **light table** (**Shift+O**) shows the neighbors at 50%, overlaid or side by side, with a midpoint outline to guide an inbetween.
- **Edit many frames at once.** Select frames in the timeline, then Move, Offset, Flip, Rotate 90°, or Replace colors in all of them as one undo step.
- **Export it your way.** Save GIF and APNG files, a ZIP of one PNG per frame, or a sprite sheet with TexturePacker JSON and frame tags. Open and save Aseprite files with every frame, tag, and linked cel.

In Canvas mode the timeline becomes a strip along the bottom. Swipe up to see every animation.

### Built for game development

Choose **8 × 8**, set **5 columns** and **1 row**, and Pixa creates a **40 × 8** sheet with zero spacing and padding. Double-click a cell to work on it in isolation. Move between cells with the arrow keys. Name sprites, set a pivot, add nine-slice guides, and export a range of cells.

![Creating five sprite cells and drawing a heart inside the first cell](docs/assets/demonstrations/sprites.gif)

**Pack an atlas.** **Export → Atlas** trims your sprite cells and packs them into one texture, with TexturePacker JSON for Phaser, PixiJS, and other engines. **Image → Convert sheet to animation** turns each row of cells into an animation, and back again.

**Export from the command line.** Run `npm run export -- Moonfall --atlas` to write PNGs, sprites, atlases, sheets, GIFs, APNGs, or frame ZIPs without opening the app. See the [user guide](docs/GUIDE.md#everyday-use) for every option.

### Build levels from your tiles

Turn any project into a tileset with **Tiles → Tileset…**. Pick a tile size and Pixa cuts the canvas into square tiles and builds a starter map from the tiles you've drawn. Paint a tile and every cell that uses it updates at once. Press **Shift+Tab** to switch between the **Tileset** and the **Map**, and the Preview window shows the other one live.

![Painting flowers on a grass tile while the map preview updates, then widening a pond with the water tile and drawing on the map in Map view](docs/assets/demonstrations/tilemap.gif)

- **Lay out a level.** Stamp tiles or a rectangle of them from the **Tiles** panel, then erase, fill or pick cells. Save a stamp by name to reuse it. **Cell select** copies, pastes and moves cells.
- **Paint on the map.** A pencil stroke on a cell edits its tile everywhere it appears. Hold **Shift**, or switch the toolbar to **Unlinked**, to change only that cell. **Relink** drops the change and **Make into new tiles** keeps it as a tile of its own.
- **Reorder tiles safely.** Swap, insert and delete tiles in the Tiles panel and the map follows.

**Paint terrain, not tiles.** Mark the corners and sides of your tiles with terrains like grass and dirt, then paint with the **Terrain** tool (**T**). Pixa picks the tile that fits each cell and its neighbors, so edges round off by themselves.

![Painting a meadow with the Terrain tool, cutting a dirt path through it, then placing a signpost flipped and turned](docs/assets/demonstrations/autotiling.gif)

- **Choose how tiles match.** Match by **Corners** for ground that blends, **Sides** for paths and fences, or **Corners and sides** for the 47-tile blob used for walls and cliffs.
- **Start from a template.** **New terrain template** adds empty tiles already marked for the whole set, so you only draw into them. The Tiles panel shows which combinations are still missing, and the map marks cells without an exact tile in orange.
- **Add variety.** Tiles with the same marks are mixed at random by weight, and the mix stays put when you paint again.
- **Flip and turn tiles.** Press **X** and **Y** to flip the tiles you're about to place and **Z** to turn them, or use the buttons in the tool options. A set can also allow flips and turns, so one corner tile covers all four corners.
- **Take it to your engine.** Export a **Map PNG** or a **Tiled map** (`.tmj` with its tileset PNG), from the app or with `npm run export -- <project> --map --tiled`.

**Keep a game asset in sync.** On your PC, open **File → Devices**, register an asset folder, and enable **Allow PNG exports**. Choose **File → Linked PNG** and give the file a name. Pixa updates it after you pause drawing. If another program changes that PNG, Pixa pauses automatic export so you can review both versions.

### Paint from anywhere at home

Open the same project on the PC and iPad. One device edits while the other shows a live preview. Use **Take control** to switch. Canvas mode has reversible controls for left-handed drawing, adjustable pen pressure settings, and a radial menu.

<details>
<summary>View Canvas mode at tablet size</summary>

![Canvas layout with brush controls on the left and quick swatches along the bottom](docs/assets/screenshots/canvas.png)

</details>

### Your artwork belongs to you

Pixa runs locally without an account. Your PC keeps projects and backups in the `Pixa` folder beside the launcher by default. Use **Export → PIXA** for a portable, layered copy. The browser keeps recovery drafts on each device. Save a copy before clearing site data.

| Format | What Pixa supports |
| --- | --- |
| `.pixa` | Native layers, groups, masks, guides, sprite definitions, palette variations, animations, frames, linked cels, and tile maps |
| PNG, JPEG, WebP | Raster import and export. PNG also supports live updates. JPEG places transparency on white. |
| Indexed PNG, GPL, PAL, HEX, ASE swatches | 8-bit palette PNG export in palette order. Palette import and export in Palette Studio. |
| PSD | Basic 8-bit RGB raster layers of the current frame, without groups. Keep the original for advanced Photoshop features. |
| ASE, ASEPRITE | Import and export with every frame, tags, durations, linked cels, and group layers. Tilemaps, user data, and most slices are dropped. |
| GIF, APNG | Animation export with durations, direction, and loop. GIF holds 256 colors per frame and 1-bit transparency. |
| Tiled (`.tmj`) | Tile map export as Tiled JSON with its tileset PNG, flip flags and terrain sets as Wang sets. Each distinct unlinked cell adds a tile to the exported tileset. |
| ZIP, JSON | Sprite sheets, packed atlases, one PNG per frame, and batch exports for sprites, layers, scales, and variants, with metadata |

[File format details](docs/FILE_FORMAT.md) · [Beta limitations](docs/ROADMAP.md) · [User guide](docs/GUIDE.md)

## iPad setup

**Optional preview.** The PC hosts Pixa on your private Wi-Fi. Automated checks cover simulated pen and touch input in Chromium. Physical Apple Pencil and iPad Safari testing is still pending.

1. On Windows, install Python 3.11 or later and run `python -m pip install "cryptography>=43"`.
2. Stop the desktop server and double-click **Pixa LAN.cmd**. Keep its window open.
3. Transfer only `Pixa/Settings/Pixa.cer` from your own PC to the iPad over a trusted channel. Follow [Apple’s certificate instructions](https://support.apple.com/en-us/102390) to trust that certificate. Keep `server.key` and `server.json` private.
4. On the PC, open **File → Devices → Pair a device**. Scan the QR code on your iPad and enter the one-time code within five minutes.
5. Open a project while connected. For offline use, let the app finish caching first. When you reconnect, open each edited draft and wait for **Saved** before switching devices.

<details>
<summary><strong>Troubleshooting</strong></summary>

- **The browser is blank or the launcher exits.** Check `node --version`, extract the ZIP fully, and confirm that `dist/index.html` exists. For a source download, run the build steps above.
- **The iPad cannot connect.** Use the current HTTPS address shown on the PC. Check that both devices share a trusted private network and Windows permits the server on that network. Keep port 4274 off the public internet.
- **The certificate changed.** A new PC address or an expired certificate may require a replacement. Check the newly generated certificate on the host before updating the iPad profile.
- **A linked PNG stopped updating.** Check the folder’s write permission and look for a pending conflict. Each browser remembers its own linked destinations.

See the [setup and recovery guide](docs/GUIDE.md) for more detail.

</details>

## Roadmap

The public beta covers static and animated sprites and pixel art. Checked items are built; the others are directions for future releases, with timing still open.

- [x] Animation timeline, onion skinning, tags, playback, animated GIF and APNG export, edits across frames and an inbetween light table
- [ ] Broader PSD and Aseprite compatibility
- [x] Tile map editor with live map preview, linked and unlinked map painting, stamps and Tiled export
- [x] Autotiling with terrain sets, and flipped and turned tiles
- [x] Pixel brushes with shaped tips, angle, flips, scatter, jitter, color variation, pressure curves and dither patterns
- [ ] Arabic localization
- [ ] Standalone Windows installer

[Changelog](CHANGELOG.md) · [Implementation status](docs/ROADMAP.md)

## Contributing

I’d love to hear what you’re making with Pixa. If a tool gets in your way, [report a bug or suggest a feature](https://github.com/mustafaIhssan/project-pixa/issues/new/choose). Brushes, palettes, documentation, translations, and code contributions are welcome.

[Contribution guide](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security reporting](SECURITY.md)

## Credits and license

Created by [@mustafaIhssan](https://github.com/mustafaIhssan) with development assistance from OpenAI Codex. The banner was generated with OpenAI image generation. The screenshots and demonstrations were captured in Pixa.

[Adobe Photoshop](https://www.adobe.com/products/photoshop.html) inspired the shortcuts, [Aseprite](https://www.aseprite.org/) the pixel tools, and [Procreate](https://procreate.com/ipad) the touch workspace. Pixa is an independent project and has no affiliation with those products or their developers.

Released under the [MIT License](LICENSE).

<p align="center">
  <img src="docs/assets/logo.png" width="40" alt=""><br>
  <strong>If Pixa helped you make something you love, I’d be happy to see it.</strong><br>
  Share your artwork, star the project, or help improve the next release.
</p>
