# Changelog

## Unreleased

### Fixed

- Escape closes the onion skin and animation menus in the timeline even while one of their fields has focus.
- Soft brush strokes keep full strength along their length instead of fading behind the last dab.
- Erasing at low opacity always reaches full transparency instead of leaving near-invisible pixels.
- PSD files store and read layers bottom to top, so exports open correctly in Photoshop and imports keep their stack order and clipping.
- Editing, extracting, importing or reducing a palette no longer scrambles indexed artwork.
- Only the device holding editing control can save a project. Other devices see a public tag instead of the private session ID.
- Saving a conflicting draft as a separate project no longer brings the conflict back each time the original opens.
- Saves fall back to the main thread when the background worker fails, instead of waiting forever.
- Ctrl+V imports images from other apps, and paste keeps the copied position.
- Flip, rotate, transform and resize copy exact pixels, preserving translucent colors and staying on the pixel grid.
- Merge down and Flatten no longer bake a previewed palette variation or silently drop hidden layers.
- Library palettes and brushes saved offline are merged when the host is reachable again.
- Dragging a color picker or typing a value creates one undo step instead of many.
- Edits kept while watching another device are saved once editing control arrives.
- Renaming an inactive document tab no longer renames the open document.
- The pairing QR code prefers the real Wi-Fi or Ethernet address over virtual adapters.
- Polygon select and Crop work on locked layers like the other selection tools.
- JPEG exports place transparency on white. Unsupported WebP encoding reports an error.
- Damaged project metadata is repaired on open.
- Command-line export applies group opacity and blend modes, and the on-canvas transform moves every layer of a selected group.
- Switching documents waits for a linked PNG export in progress, instead of releasing editing control mid-export.

### Added

- Autotiling and oriented tiles. Map cells show their tile in 8 orientations: X, Y, Z and Shift+Z flip and turn the tiles about to be placed in Map view, with buttons in the tool options and Canvas mode. Stamps and copied cells turn as a block, Tile pick keeps orientation, linked strokes on turned cells edit the tile where they show, and the status bar and cell grid show orientation. Terrain sets mark tile corners, sides and centers with up to 16 terrains and match by Corners, Sides or both (the 47-tile blob), with weights, allowed flips and turns, coverage counts, missing combinations and New terrain template. The Terrain tool (T) marks tiles in Tileset view and paints terrain in Map view, Terrain fill (Shift+T) fills an area, and cells without an exact tile get an orange marker. Maps with orientations or terrain sets save as PIXA version 4, and the Tiled export carries flip flags and Wang sets.
- Pixel brushes. Custom tips from a selection or PNG, painted as a shape in the current color or in their own colors, with an anchor and whole-number scale. Per-dab angle (fixed, following the stroke or random, with exact quarter turns and RotSprite otherwise), flips, scatter, size and opacity jitter, color variation along the palette ramp, spacing in percent, and pressure with a minimum size and Linear, Soft or Firm curves. Tips apply to the Brush, Eraser and shape outlines, with a silhouette under the pointer. Dither patterns (50%, 25%, 75% or from a selection) for the Pencil, brushes, shapes and Fill replace the Dither checkbox. Brushes live in the library in folders, with a read-only Pixa starter set, a thumbnail picker in the tool options, Canvas mode and an optional Brushes panel, a live preview in Brush settings, Save, Save as new and Revert, brush set ZIPs and Shift+[ / Shift+] to step through them. Saved presets and stamps convert automatically.
- Tile map editor. **Tiles → Tileset…** turns a project into a tileset of square tiles (2 to 256 px) with one map of up to 256 × 256 cells and a starter map built from the drawn tiles. Tileset and Map views switch with Shift+Tab, and the Preview window shows the other view live. A Tiles panel in Studio and Canvas mode picks tiles and rectangles, saves named stamps and swaps, inserts or deletes tiles while the map follows. Map tools stamp (S), erase, fill, pick and select cells with copy, paste and move. Pixel tools paint on the map: linked strokes edit the tile everywhere at 60 FPS and add a tile when painting an empty cell, and unlinked strokes (Shift, or the Unlinked toggle) change one cell, which can be relinked or made into a new tile. Tileset projects save as PIXA version 3, export a Map PNG or a Tiled `.tmj` map with its tileset PNG, and the command line gains `--map` and `--tiled`.
- Animation timeline: a collapsible panel under the canvas in Studio and a strip along the bottom in Canvas mode that a swipe up expands. Rows of frame thumbnails with durations, multi-select, drag to reorder, move between rows or Alt-copy, Ctrl+C/V while focused, inline rename and a row menu for duplicate, Mirror animation, delete, direction, loop and pivot. Buttons add, delete, link and unlink frames and set Same in every frame. Window → Timeline shows or hides it.
- Play on canvas with Enter or ▶, following frame durations, direction and loop. Drawing or any edit pauses it, and playback adds no undo steps or saves per frame.
- Frame stepping with `,` and `.`, Alt+`,` and Alt+`.` for the first and last frame, Alt+↑ and Alt+↓ for animations, arrow keys in the timeline and a two-finger swipe in Canvas mode. All are rebindable.
- Onion skinning with O: frames before in red and after in blue, 1 to 5 each side, adjustable opacity and an option to wrap a looping animation. It is drawn under the artwork and never exported.
- The Preview window is now a player with play and pause, an animation choice, direction, loop, 1–8× zoom, background choice, and a frame strip whose durations can be typed or dragged, with an FPS field for the selected frames.
- Used Colors counts all frames, This animation or This frame.
- Edits across frames: with several frames selected in the timeline, the Move tool (dragging and the new arrow-key nudges), Image → Offset…, Flip horizontal, Flip vertical and Rotate 90° change every selected frame in one undo step. Linked cels and Same in every frame layers change once, and locked layers are skipped. The timeline shows "Edits apply to N frames" with a toggle to edit one frame. Drawing always changes only the current frame.
- Replace colors and Hue shift gain a Selected frames scope, chosen by default while several frames are selected.
- Inbetween light table (Shift+O, Animation → Light table): the previous and next frames at 50%, overlaid under the artwork or side by side, with an optional dashed midpoint outline. Looping animations wrap at their ends. It is never artwork, hides during playback and takes turns with onion skin.
- With the Move tool, arrow keys move the layer's pixels (or the selected ones) by 1 pixel, or 10 with Shift.

- Animation foundation: projects hold several named animations of frames with their own durations, direction, loop and pivots. Frames can share linked cels, and Layer properties → Same in every frame keeps one cel throughout each animation. Adding, duplicating, deleting, merging and flattening layers work frame by frame.
- PIXA version 2 stores frames and each unique cel once. Version 1 projects open as one animation with one frame. Undo history keeps frames.
- Image → Convert sheet to animation turns each sprite sheet row into an animation and each cell into a frame. Image → Convert animation to sheet does the reverse.
- Export → Sprite sheet writes a PNG with one row per animation and one column per frame, plus TexturePacker JSON with frame durations and Aseprite-style frame tags. A linked PNG of a project with several frames writes the whole sheet.
- Export → GIF and APNG write each animation with its durations, direction and loop, and Export → Frames (ZIP) writes one PNG per frame with animation.json. With several animations, All animations exports them together. GIF rounds durations to 10 ms steps and reduces frames above 256 colors with a notice; APNG keeps full alpha and exact durations.
- Aseprite files open with every frame: tags become animations (frames outside every tag go into "Untagged"), linked cels stay linked, group layers become groups, and grayscale and indexed files convert to RGBA. A notice names dropped tilemap layers, user data and slices. Aseprite export writes every frame of every animation with a tag per animation, durations, linked cels and group layers.
- The command line gains `--sheet`, `--gif`, `--apng` and `--frames`.
- Replace colors and Hue shift choose All frames, This animation or This frame. Palette edits, swaps, reduction and color mode changes recolor every frame.
- Frames above 256 MB of unique pixels show a warning, and above 512 MB adding frames, animations or layers is refused.
- On-canvas transform with Ctrl+T or Edit → Transform: drag handles to scale (Shift keeps proportions), the round handle or outside the box to rotate (Shift steps by 15°) and inside to move. An options bar takes exact values. Enter or Apply commits one undo step, Esc or Cancel restores.
- RotSprite rotation keeps pixel art crisp at any angle using only the colors already in the artwork. It is the default for angles other than quarter turns, which stay exact. Nearest is still available.
- Symmetry drawing guides: Vertical, Horizontal, Quadrant and Radial (2–16 segments), mirrored or rotational. Drag the guide's center and angle handles on the canvas. Copies are pixel exact for axis-aligned mirrors and quarter turns, and apply to Pencil, Brush, Eraser, Line, Rectangle, Ellipse, Polygon and Fill on layers with drawing assist on. Edit → Symmetry options, tool options and Shift+S (Toggle symmetry). Guide settings are saved with the project.
- Undo history and named snapshots are kept after closing or reloading a project and move with it to another device. History → Clear steps forgets them.
- Gallery projects can be moved to `Pixa/Trash` on the PC.
- Reference images, with their window position, size, zoom, opacity and visibility, are kept with each project and restored when it opens. Preview, reference and panel windows remember where they were in each layout and stay on screen on smaller displays.
- Each project keeps its 100 newest backups.
- Export → Atlas trims and packs sprite cells into one texture with TexturePacker JSON Hash or Array data for Phaser, PixiJS and other engines.
- `npm run export` (`node cli.mjs`) exports PNG, sprites and atlases from the command line without the server.
- Alt+N, Alt+T and Backspace alternatives for shortcuts that browsers or keyboards reserve.
- Palette Studio imports and exports GIMP .gpl, JASC .pal, .hex, Adobe .ase swatches, PNG strips and JSON, and reads palettes from images.
- Export → PNG (indexed) writes 8-bit palette PNGs that keep palette slot order for palette-swap shaders. Batch exports can write indexed PNGs too.
- Pixel tools: with View → Tiling on, strokes, shapes and fills wrap across the sheet or isolated cell edges. Image → Offset… shifts layers with wraparound. Shade ink for Pencil and Brush steps colors along palette ramps. Layer → Outline… draws an inside or outside outline.
- Group layers have their own opacity and blend mode. Pass through keeps today's rendering; other settings blend the group as one image. Clicking a group header selects its layers, so Move, Transform, flips and rotation apply to the whole group in one undo step.
- Select menu operations: grow, shrink and border by 1 to 64 pixels with a square or diamond shape, smooth, select layer pixels (also Ctrl-click a layer thumbnail), numeric scaling of the outline, and named selections saved in the project. Arrow keys move the selection outline while a selection tool is active. Select all, Deselect, Invert and the new commands are undo steps.

### Performance

- Recovery drafts are written after a short pause instead of on every edit.
- Selection, color highlight and mask overlays are drawn as one image and only when they change.
- Rectangle and oval selections, fills and masked or recolored layers avoid redundant work while dragging.

## 1.0.0 · Public beta

### Editing

- Studio and Canvas workspaces with configurable shortcuts, touch gestures, and a radial menu.
- Pixel drawing tools, symmetry, custom stamps, masks, clipping, and blend modes.
- The editable Moonfall study, used-color analysis, hue shifting, and named palette variations.

### Sprites and files

- Sprite sheets with editable cells, pivots, nine-slice settings, and batch exports.
- Native PIXA archives, PNG linking, raster export, and partial PSD and Aseprite support.

### Local workflow

- Windows launchers, optional HTTPS pairing, live preview, editing handoff, local backups, and offline drafts.

See [beta limitations](docs/ROADMAP.md) for hardware testing and file compatibility boundaries.
