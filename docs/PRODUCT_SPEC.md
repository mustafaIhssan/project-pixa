# Product decisions

Project Pixa is a free personal pixel and sprite editor for Windows and iPad. The studio centers on familiar Photoshop workflows. Custom pixel icons, charcoal surfaces and lavender highlights give Pixa its visual identity. Canvas mode prioritizes drawing space, touch and Apple Pencil.

1. A shared raster engine supports RGBA and indexed projects, pressure brushes, hard-edge defaults, pixel cleanup, symmetry, dithering, line and shape tools, masks, clipping, effects, selections, transformations and history.
2. The color workflow centers on live used colors, scopes, sampling and previewing replacements, hue shifts with constant saturation and value, ramps, indexed palettes, named swaps, custom roles, shared palettes and analysis.
3. Projects have custom dimensions, presets, multiplied sprite grids with padding and gaps, cell isolation, named sprites, pivots, nine-slice guides and game asset exports. Default blank size is 64 × 64. Design around sprites through 2048 × 2048.
4. Studio and Canvas are manually switchable on both devices. Priorities include configurable shortcuts, accessible tool options, floating references and preview, a quick menu, handedness, themes and saved layouts.
5. Local Windows storage, private LAN pairing, one editor per document, live preview, handoff, offline draft recovery, linked PNG destinations and conflict review are part of the core workflow. No accounts, advertising, subscription or internet runtime dependency.
6. The strongest preservation guarantee belongs to native projects, frames included. Interchange targets PNG, JPEG, WebP, GIF, APNG, layered PSD, Aseprite and JSON asset data.
7. Test real edits, saves and reopening. Target smooth 60 FPS interaction. Avoid simulated controls, fabricated gallery records and features that silently discard user files. See ROADMAP for current scope.
8. Game sprite animation is core scope: several named animations per project sharing layers and palette, per-frame durations, linked cels, onion skinning, a timeline in both layouts and sprite sheet exports. See ANIMATION_SPEC.