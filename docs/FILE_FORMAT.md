# PIXA archive version 1

PIXA is a ZIP container. project.json stores the version in format, a stable ID, dimensions, active layer, layer metadata in bottom-to-top order, palette, roles, maps, grid geometry, folder, guides and group visibility. An optional `groups` object maps a group path to `{ opacity, blend }`, where opacity is 0 to 100 and blend is `Pass through` or a layer blend mode. Groups absent from it, or files without it, use Pass through at 100%. The project filename on disk is its ID. Opening a portable file via import assigns a new ID.

The optional `selections` array holds named saved selections as `{ name, rle }`. rle lists run lengths of alternating unselected and selected pixels in row-major order, starting with unselected, so a selection starting at the first pixel begins with 0. The runs must total width × height. Entries that do not are dropped on open, and files without the field remain valid. Resizing or cropping resamples saved selections with the pixels.

The optional `symmetry` object holds the drawing guide: `on`, `type` (`Vertical`, `Horizontal`, `Quadrant` or `Radial`), `segments` (2 to 16), `rotational`, `visible`, `angle` in degrees clockwise from straight up (0 to 360), and an optional center `x`, `y` in document pixels on a multiple of 0.5. Without a center the guide uses the middle of the sheet or isolated cell. A layer's optional `assist` flag turns drawing assist on, so symmetry applies to it.

Each layer uses its zero-based position. N.rgba is a row-major array of 8-bit R, G, B, A values. For indexed files N.idx uses little-endian 32-bit values with the palette index in the bottom 24 bits and alpha in the high byte. Fully transparent pixels have zero alpha. Optional N.mask holds RGBA mask bytes with visibility in alpha. The in-memory editing path expands indices and restricts brush output to palette colors.

## History sidecar version 1

Undo history is stored apart from the project as `Projects/<id>.history`, so portable PIXA copies and backups stay lean. It is a ZIP container with stored, uncompressed entries. history.json holds format 1, the project ID, a save time, the number of dropped steps, an `arrays` table of `{ type, length }` entries and the documents: head (the state when saved), undo (oldest first), redo (top of stack last) and snapshots. Each step has a label, a document and an optional selection. Documents use the project.json fields, but each layer's p and mask hold an index into `arrays` instead of pixels. N.z holds array N as a raw DEFLATE stream of little-endian 32-bit RGBA values (`u32`) or selection bytes (`u8`). Steps share unchanged layers, so each array is stored once. A history whose head differs from the opened project still restores, with one extra step back to its head. Unreadable histories are ignored.

## Indexed PNG and palette files

PNG (indexed) export writes color type 3 at 8 bits with PLTE and, when any entry is not opaque, tRNS. Entry i is palette entry i, after the active variation's color map. Duplicate palette colors keep their slots, and pixels use the first. Other composite colors follow in reading order: all fully transparent pixels share one entry, and translucent pixels get their own entries. Rows use filter 0.

Palette files store opaque RGB only. GPL and JASC-PAL use decimal RGB lines, .hex one `rrggbb` per line, the PNG strip one pixel per color in a single row and JSON an array of `#RRGGBB` strings. ASE export writes version 1.0 global RGB entries named by their hex value. ASE import reads RGB and Gray entries and skips CMYK and Lab.

## References version 1

Reference images live apart from the project in `References/<id>/`, so PIXA copies stay lean. references.json holds format 1, a save time and `refs`, in window order. Each entry has a 24-hex `id`, optional window `x`, `y`, `w` and `h` in CSS pixels, `zoom`, `opacity` (5–100) and `visible`. Each image is stored as `<ref id>.png`, `.jpg`, `.gif` or `.webp`, chosen from its content, never from a user-supplied filename. Other formats are converted to PNG. Images are limited to 32 MB and a project to 64 references. On opening, the newer of the host copy and the browser copy wins.

## Repair

Pixa repairs missing or invalid metadata on open, such as group visibility, group opacity and blend modes, guides, symmetry settings, variations, roles, layer opacity, drawing assist flags and duplicate layer IDs, rather than refusing the file.

Atlas exports pair a PNG with TexturePacker-style JSON. JSON Hash keys `frames` by name and JSON Array lists them with a `filename`. Each frame has `frame`, `rotated` (always false), `trimmed`, `spriteSourceSize`, `sourceSize` and `pivot` normalized to the cell, plus `scale9Borders` (the nine-slice center rectangle in cell pixels) when the sheet has an inset. `meta` holds `app` "Pixa", `image`, `format`, `size` and `scale` "1". Frame values are in output pixels, so scaled atlases report scaled sizes.

Only native files preserve Pixa-specific metadata. PSD stores layer records bottom to top, like Pixa and Photoshop. PSD reads basic 8-bit RGB raster layers with raw, PackBits or supported ZIP channels. Output uses raw raster planes and a composite. PSD and Aseprite output does not write groups: layers keep their own settings without their group's opacity and blend mode, while the PSD composite image includes them. Aseprite reads first-frame 32-bit raw and compressed raster cels. Output writes a single frame with compressed RGBA layers. Keep the source for documents with animation, groups, text, adjustment layers, effects, masks, profiles or advanced constructs.
