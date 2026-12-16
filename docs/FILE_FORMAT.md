# PIXA archive version 4

Version 4 is version 3 for a tile map with flipped or turned cells or terrain sets, which older builds would draw as empty cells or drop. A tile map without them is still written as version 3, with `format: 3`, and the rest of this section applies to both.

- A cell or stamp value of 0 or more is a tile reference plus `orientation × 2^29`. The orientation's bits are Tiled's flip flags: 4 flips horizontally, 2 vertically and 1 swaps x and y, which is applied first. So a reference turned 90° clockwise has orientation 5. Values of 8 × 2^29 and over are not tiles.
- `terrains` is optional: up to 8 sets `{ name, mode, terrains, flips, turns, tiles }`. `mode` is `Corners`, `Sides` or `Both`. `terrains` lists 1 to 16 `{ name, color }` with colors as `#RRGGBB`, and marks number them from 1, with 0 for no terrain. `flips` and `turns` are true when the set may place tiles flipped or turned. `tiles` maps a tile reference, without orientation, to `{ m, w }`: `m` holds 9 marks for the top, top right, right, bottom right, bottom, bottom left, left and top left, as Tiled orders Wang IDs, then the center, and `w` is the weight from 0 to 100, 1 when missing.

On opening, sets with an unknown mode or no terrains are dropped, marks out of range become 0, entries that are not 9 marks are dropped and weights out of range become 1.

# PIXA archive version 3

Version 3 is version 2 with a tile map. Pixa writes it only for projects that have one, including a tile map whose Tileset switch is off, so older builds refuse those files instead of dropping the map. Every other project is still written as version 2.

project.json has `format: 3` and a `tilemap` object:

- `on` is false while the Tileset switch is off. The map is kept and comes back when the switch is turned on again.
- `size` is the tile size in pixels, 2 to 256. Tiles are square and the canvas is cut into them from the top left with no spacing or padding.
- `cols` and `rows` are the map size in cells, 1 to 256 each, and at most 4096 pixels a side.
- `cells` lists the map in row-major order. -1 is an empty cell. Any other value is `row × 65536 + column` of a tile in the tileset.
- `stamps` is optional: each is `{ name, w, h, cells }`, a named rectangle of cells with the same values.
- `overrides` lists the cell indices that hold unlinked changes. Each has `tilemap/<index>.rgba`, size × size RGBA bytes even in indexed projects, and `tilemap/<index>.set`, size × size bytes where a nonzero byte means the override sets that pixel. A set pixel with zero alpha cuts a hole. Pixels that are not set show the tile. Overrides are the same on every frame.

On opening, a tile map with an invalid size is dropped. Invalid `cols` or `rows` become 20 and 15 (or fewer to fit), cell values that are not tile references become empty, malformed stamps are dropped, and overrides that are missing, the wrong size or on an empty cell are skipped. References to tiles outside the tileset draw as empty.

# PIXA archive version 2

Pixa writes version 2 and reads versions 1, 2 and 3. A version 1 file opens as one animation named "Animation 1" with one 100 ms frame and is saved as version 2 once edited.

project.json has `format: 2` and the version 1 fields below, but layers hold metadata only, without pixels. A layer may have `still: true` (Same in every frame). Two fields describe animation:

- `animations` lists the rows in order. Each has an `id`, a `name`, a `direction` (`Forward`, `Reverse` or `Ping-pong`), `loop` (true to loop, false to play once), an optional `pivot` `[x, y]` in canvas pixels and `frames`. Each frame has an `id`, a `duration` in milliseconds (1 to 65535), an optional `pivot` override and `cels`, an object that maps every layer ID to a cel ID or null for an empty cel. Frames that use the same cel ID are linked and share its pixels.
- `at` is `{ a, f }`, the selected animation and frame, which the editor shows on opening.

Each cel referenced by a frame is stored once as `cels/<cel id>.rgba`, or `cels/<cel id>.idx` for indexed files, with the same encoding as version 1 layer pixels below, plus an optional `cels/<cel id>.mask`. Cel IDs use letters, digits, `_` and `-`, at most 64 characters. Layer IDs follow the same rule.

On opening, Pixa repairs rather than refuses: references to missing, unreadable or wrongly sized cels become empty cels, invalid durations become 100 ms, unknown directions become Forward, a non-boolean loop becomes true, invalid pivots are dropped, duplicate or invalid animation and frame IDs are replaced, animations without frames get one empty frame, a file without animations gets one, and `at` is clamped to existing frames. Archives may hold at most 576 MB uncompressed, which fits the 512 MB animation memory budget.

# PIXA archive version 1

PIXA is a ZIP container. project.json stores the version in format, a stable ID, dimensions, active layer, layer metadata in bottom-to-top order, palette, roles, maps, grid geometry, folder, guides and group visibility. An optional `groups` object maps a group path to `{ opacity, blend }`, where opacity is 0 to 100 and blend is `Pass through` or a layer blend mode. Groups absent from it, or files without it, use Pass through at 100%. The project filename on disk is its ID. Opening a portable file via import assigns a new ID.

The optional `selections` array holds named saved selections as `{ name, rle }`. rle lists run lengths of alternating unselected and selected pixels in row-major order, starting with unselected, so a selection starting at the first pixel begins with 0. The runs must total width × height. Entries that do not are dropped on open, and files without the field remain valid. Resizing or cropping resamples saved selections with the pixels.

The optional `symmetry` object holds the drawing guide: `on`, `type` (`Vertical`, `Horizontal`, `Quadrant` or `Radial`), `segments` (2 to 16), `rotational`, `visible`, `angle` in degrees clockwise from straight up (0 to 360), and an optional center `x`, `y` in document pixels on a multiple of 0.5. Without a center the guide uses the middle of the sheet or isolated cell. A layer's optional `assist` flag turns drawing assist on, so symmetry applies to it.

Each layer uses its zero-based position. N.rgba is a row-major array of 8-bit R, G, B, A values. For indexed files N.idx uses little-endian 32-bit values with the palette index in the bottom 24 bits and alpha in the high byte. Fully transparent pixels have zero alpha. Optional N.mask holds RGBA mask bytes with visibility in alpha. The in-memory editing path expands indices and restricts brush output to palette colors.

## History sidecar version 1

Undo history is stored apart from the project as `Projects/<id>.history`, so portable PIXA copies and backups stay lean. It is a ZIP container with stored, uncompressed entries. history.json holds format 1, the project ID, a save time, the number of dropped steps, an `arrays` table of `{ type, length }` entries and the documents: head (the state when saved), undo (oldest first), redo (top of stack last) and snapshots. Each step has a label, a document and an optional selection. Documents use the project.json fields, but each layer's p and mask hold an index into `arrays` instead of pixels. N.z holds array N as a raw DEFLATE stream of little-endian 32-bit RGBA values (`u32`) or selection bytes (`u8`). Documents also carry `animations` and `at` like project.json, and `cels` maps each cel ID to `{ p, mask }` array indices. Steps share unchanged layers and cels, so each array is stored once. Histories written before animation have no cels and restore as one frame. A history whose head differs from the opened project still restores, with one extra step back to its head. Unreadable histories are ignored.

## Indexed PNG and palette files

PNG (indexed) export writes color type 3 at 8 bits with PLTE and, when any entry is not opaque, tRNS. Entry i is palette entry i, after the active variation's color map. Duplicate palette colors keep their slots, and pixels use the first. Other composite colors follow in reading order: all fully transparent pixels share one entry, and translucent pixels get their own entries. Rows use filter 0.

Palette files store opaque RGB only. GPL and JASC-PAL use decimal RGB lines, .hex one `rrggbb` per line, the PNG strip one pixel per color in a single row and JSON an array of `#RRGGBB` strings. ASE export writes version 1.0 global RGB entries named by their hex value. ASE import reads RGB and Gray entries and skips CMYK and Lab.

## References version 1

Reference images live apart from the project in `References/<id>/`, so PIXA copies stay lean. references.json holds format 1, a save time and `refs`, in window order. Each entry has a 24-hex `id`, optional window `x`, `y`, `w` and `h` in CSS pixels, `zoom`, `opacity` (5–100) and `visible`. Each image is stored as `<ref id>.png`, `.jpg`, `.gif` or `.webp`, chosen from its content, never from a user-supplied filename. Other formats are converted to PNG. Images are limited to 32 MB and a project to 64 references. On opening, the newer of the host copy and the browser copy wins.

## Repair

Pixa repairs missing or invalid metadata on open, such as group visibility, group opacity and blend modes, guides, symmetry settings, variations, roles, layer opacity, drawing assist flags and duplicate layer IDs, rather than refusing the file.

Atlas exports pair a PNG with TexturePacker-style JSON. JSON Hash keys `frames` by name and JSON Array lists them with a `filename`. Each frame has `frame`, `rotated` (always false), `trimmed`, `spriteSourceSize`, `sourceSize` and `pivot` normalized to the cell, plus `scale9Borders` (the nine-slice center rectangle in cell pixels) when the sheet has an inset. `meta` holds `app` "Pixa", `image`, `format`, `size` and `scale` "1". Frame values are in output pixels, so scaled atlases report scaled sizes.

Only native files preserve Pixa-specific metadata. PSD stores layer records bottom to top, like Pixa and Photoshop. PSD reads basic 8-bit RGB raster layers with raw, PackBits or supported ZIP channels. Output uses raw raster planes and a composite. PSD output does not write groups: layers keep their own settings without their group's opacity and blend mode, while the PSD composite image includes them. PSD export writes the current frame.

Sprite sheet exports pair a PNG, with one row per animation and one column per frame at canvas size, with TexturePacker JSON Hash. Frames are keyed `<animation>_<frame index from 0>` and have `frame`, `rotated` (false), `trimmed` (false), `spriteSourceSize`, `sourceSize`, `pivot` normalized to the frame and `duration` in milliseconds. `meta` holds `app`, `image`, `format` "RGBA8888", `size`, `scale` and `frameTags`, one `{ name, from, to, direction, loop }` per animation in Aseprite's style, where direction is `forward`, `reverse` or `pingpong`, plus a normalized `pivot` when the animation has one. Keep the source for documents with animation, groups, text, adjustment layers, effects, masks, profiles or advanced constructs.

## Aseprite

Pixa reads and writes Aseprite files (`.aseprite`, `.ase`) with every frame.

**Import.** RGBA, grayscale and indexed files are read; grayscale and indexed pixels are converted to RGBA, and indexed files use the header's transparent index on layers other than the background. The palette chunk (or an old palette chunk) becomes the project palette. Normal layers keep their name, opacity (when the header marks it valid), blend mode, visibility and lock. Group layers become group paths (a `/` inside a group name becomes `-`). A hidden group is added to the hidden groups, and when the header marks group blending as valid, a group with another blend mode or opacity gets those settings, otherwise it is Pass through. Raw and compressed cels are placed on the canvas with their position and cel opacity, and linked cels share one Pixa cel. Each frame keeps its duration. Each tag becomes an animation with its frame range, direction and loop: Forward, Reverse and Ping-pong map directly, Ping-pong reverse becomes Ping-pong with a notice, and a repeat count of 0 loops while any other count plays once. Frames outside every tag go into an animation named "Untagged"; without tags all frames form one animation named after the file. A frame in two tags appears in both animations with linked cels. A nine-slice slice that covers the whole canvas with equal insets becomes the sheet's nine-slice inset. Tilemap layers, tilesets, user data with text or properties, and other slices are dropped, and a notice names each of them. Color-only user data, color profiles, external files, cel extras and masks are ignored. Addition, Subtract and Divide blending is drawn as Normal with a notice, and cel z-index ordering is not kept.

**Export.** The file is 32-bit RGBA. Frames are written in row order, animation after animation, each with its duration, and each animation becomes a tag with its name, first and last frame, direction (Forward, Reverse or Ping-pong) and a repeat count of 0 when it loops, or 1 when it plays once (2 for Ping-pong, since Aseprite counts each direction as a pass). A cel used by several frames on the same layer is written once, as a compressed cel cropped to its pixels, and later frames refer to it as linked cels. Empty cels are not written. Groups are written as Aseprite group layers before their members, with child levels, and Pixa layers of one group that are not adjacent become separate groups with the same name. Hidden groups are written hidden. When any group has its own blend mode or opacity, the header marks group blending valid and those groups carry it; Pass through groups are then Normal at 100%. Layers keep opacity, blend mode, visibility and lock (as not editable). Masks are applied to the pixels. Clipping, layer effects, palette variations and pivots are not written, with notices. The palette is written as a palette chunk. A sprite sheet grid becomes the Aseprite grid, and a single-cell sheet's nine-slice inset becomes a nine-slice slice named "Nine-slice".

## GIF, APNG and frame ZIP

Each animation exports on its own, playing in its direction: Reverse writes the frames backwards, and Ping-pong writes them forward and then back without repeating the end frames (0 1 2 3 2 1). Frames are full-canvas images, scaled by a whole number from 1 to 16.

**GIF** files are GIF89a. A looping animation has a NETSCAPE2.0 extension that loops forever; one that plays once has none. Delays are in hundredths of a second: each duration is rounded to the nearest 10 ms with a minimum of 20 ms, because browsers slow down shorter delays, and a notice says when any duration changed. Pixels with alpha below 128 are transparent and the rest are opaque. One global color table is written when all frames together need at most 256 entries, counting one for transparency; otherwise each frame gets a local table. A frame with more opaque colors than its table holds is reduced: to the nearest project palette colors when the palette fits, otherwise by a deterministic median cut, with a notice. A frame is disposed to the background (method 2) when the next frame has transparent pixels, and left in place (method 1) otherwise. Image data uses LZW with growing code sizes up to 12 bits and a clear code whenever the table fills.

**APNG** files hold acTL, then fcTL and IDAT for the first frame and fcTL and fdAT for each later frame, with one sequence counter across fcTL and fdAT. Each delay is the exact duration as a fraction of a second in lowest terms (100 ms is 1/10). Frames replace the whole canvas (dispose NONE, blend SOURCE), so 8-bit alpha is exact. num_plays is 0 to loop and 1 to play once.

**Frames (ZIP)** holds `<animation>/<animation>_<frame index from 0>.png` for each frame in frame order, plus `animation.json` with `app`, `name`, `size` (output pixels), `scale` and `animations`. Each animation lists `name`, `direction` (`forward`, `reverse` or `pingpong`), `loop`, an optional normalized `pivot` and `frames`, each with `file`, `duration` in milliseconds and the frame's normalized `pivot`. Animation names are made file-safe and unique.

## Map PNG and Tiled

Export → **Map PNG** draws the current frame's map, unlinked cells included, at a whole-number scale. Export → **Tiled map** downloads a ZIP with `<name>.tmj`, a Tiled 1.10 JSON map with one orthogonal tile layer named Tiles, and `<name>_tileset.png`, embedded as the map's only tileset with `firstgid` 1. A cell's value is its tile index plus 1, counting tiles left to right and top to bottom, and 0 for an empty cell. The tileset PNG is the flattened canvas trimmed to whole tiles. Each distinct unlinked cell adds one tile after the canvas tiles, in extra rows of the exported PNG only, and cells with the same pixels share it. Flipped and turned cells keep their tile index with Tiled's flip flags added; unlinked ones are drawn as shown in their extra tile. Terrain sets become the tileset's `wangsets`: `corner`, `edge` or `mixed` by mode, a color per terrain and a `wangtiles` entry per marked tile with its first 8 marks as the Wang ID (corner sets keep only corners and edge sets only sides). Weights other than 1 become tile `probability`, and sets that allow flips or turns set the tileset's `transformations`. The command line writes the same files with `--map` and `--tiled`.

## Brushes

Brushes are kept in the library, not in projects. Each entry has `v: 2` and the settings named in `src/brushes.ts`: `stroke`, `colors` (`Shape` or `Own`), `anchor` `[x, y]` or null, `size`, `scale` (1 to 8), `opacity`, `spacing` (pixels), `gap` (percent), `smooth`, `perfect`, `angleMode`, `angle`, `angleSteps` (8, 16 or 24), `flipX`, `flipY`, `randomFlip`, `scatter`, `sizeJitter`, `opacityJitter`, `colorJitter` (0 to 4 steps), `pressureSize`, `pressureOpacity`, `minSize`, `curve` (`Linear`, `Soft` or `Firm`), `pattern` (`None`, `50%`, `25%`, `75%` or `Custom`), `patternTile` and `patternGaps`. `tip` is null or `{ w, h, png }` with an 8-bit RGBA PNG in base64, at most 128 × 128. `patternTile` is null or `{ w, h, m }`, where `m` is a string of `0` and `1` in row order, at most 32 × 32. Values out of range fall back to defaults. Entries without `v` come from earlier versions: their `stamp` of pixel numbers becomes an Own colors tip and `dither` becomes the 50% pattern.

A brush set is a ZIP with `brushes.json`, `{ format: "pixa-brushes", version: 1, brushes: [...] }`, where each brush is an entry as above plus its `name` (a slash makes folders), and `tip` names a PNG file in the ZIP such as `tips/0.png`.
