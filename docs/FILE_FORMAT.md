# PIXA archive version 1

PIXA is a ZIP container. project.json stores the version in format, a stable ID, dimensions, active layer, layer metadata in bottom-to-top order, palette, roles, maps, grid geometry, folder, guides and group visibility. The project filename on disk is its ID. Opening a portable file via import assigns a new ID.

Each layer uses its zero-based position. N.rgba is a row-major array of 8-bit R, G, B, A values. For indexed files N.idx uses little-endian 32-bit values with the palette index in the bottom 24 bits and alpha in the high byte. Fully transparent pixels have zero alpha. Optional N.mask holds RGBA mask bytes with visibility in alpha. The in-memory editing path expands indices and restricts brush output to palette colors.

Pixa repairs missing or invalid metadata on open, such as group visibility, guides, variations, roles, layer opacity and duplicate layer IDs, rather than refusing the file.

Only native files preserve Pixa-specific metadata. PSD stores layer records bottom to top, like Pixa and Photoshop. PSD reads basic 8-bit RGB raster layers with raw, PackBits or supported ZIP channels. Output uses raw raster planes and a composite. Aseprite reads first-frame 32-bit raw and compressed raster cels. Output writes a single frame with compressed RGBA layers. Keep the source for documents with animation, groups, text, adjustment layers, effects, masks, profiles or advanced constructs.