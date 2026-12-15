# Changelog

## Unreleased

### Fixed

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
- Switching documents waits for a linked PNG export in progress, instead of releasing editing control mid-export.

### Added

- On-canvas transform with Ctrl+T or Edit → Transform: drag handles to scale (Shift keeps proportions), the round handle or outside the box to rotate (Shift steps by 15°) and inside to move. An options bar takes exact values. Enter or Apply commits one undo step, Esc or Cancel restores.
- RotSprite rotation keeps pixel art crisp at any angle using only the colors already in the artwork. It is the default for angles other than quarter turns, which stay exact. Nearest is still available.
- Undo history and named snapshots are kept after closing or reloading a project and move with it to another device. History → Clear steps forgets them.
- Gallery projects can be moved to `Pixa/Trash` on the PC.
- Each project keeps its 100 newest backups.
- Alt+N, Alt+T and Backspace alternatives for shortcuts that browsers or keyboards reserve.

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
