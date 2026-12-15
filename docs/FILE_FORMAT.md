# PIXA archive version 1

PIXA is a ZIP container. project.json stores the version in format, a stable ID, dimensions, active layer, layer metadata in bottom-to-top order, palette, roles, maps, grid geometry, folder, guides and group visibility. The project filename on disk is its ID. Opening a portable file via import assigns a new ID.

The optional `selections` array holds named saved selections as `{ name, rle }`. rle lists run lengths of alternating unselected and selected pixels in row-major order, starting with unselected, so a selection starting at the first pixel begins with 0. The runs must total width × height. Entries that do not are dropped on open, and files without the field remain valid. Resizing or cropping resamples saved selections with the pixels.

Each layer uses its zero-based position. N.rgba is a row-major array of 8-bit R, G, B, A values. For indexed files N.idx uses little-endian 32-bit values with the palette index in the bottom 24 bits and alpha in the high byte. Fully transparent pixels have zero alpha. Optional N.mask holds RGBA mask bytes with visibility in alpha. The in-memory editing path expands indices and restricts brush output to palette colors.

## History sidecar version 1

Undo history is stored apart from the project as `Projects/<id>.history`, so portable PIXA copies and backups stay lean. It is a ZIP container with stored, uncompressed entries. history.json holds format 1, the project ID, a save time, the number of dropped steps, an `arrays` table of `{ type, length }` entries and the documents: head (the state when saved), undo (oldest first), redo (top of stack last) and snapshots. Each step has a label, a document and an optional selection. Documents use the project.json fields, but each layer's p and mask hold an index into `arrays` instead of pixels. N.z holds array N as a raw DEFLATE stream of little-endian 32-bit RGBA values (`u32`) or selection bytes (`u8`). Steps share unchanged layers, so each array is stored once. A history whose head differs from the opened project still restores, with one extra step back to its head. Unreadable histories are ignored.

## Repair

Pixa repairs missing or invalid metadata on open, such as group visibility, guides, variations, roles, layer opacity and duplicate layer IDs, rather than refusing the file.

Only native files preserve Pixa-specific metadata. PSD stores layer records bottom to top, like Pixa and Photoshop. PSD reads basic 8-bit RGB raster layers with raw, PackBits or supported ZIP channels. Output uses raw raster planes and a composite. Aseprite reads first-frame 32-bit raw and compressed raster cels. Output writes a single frame with compressed RGBA layers. Keep the source for documents with animation, groups, text, adjustment layers, effects, masks, profiles or advanced constructs.