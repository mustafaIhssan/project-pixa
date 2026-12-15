# Implementation status

| Area | Delivered | Remaining limits |
|---|---|---|
| Workspace | Gallery, tabs, both layouts, detachable panels, settings, reference images | References and floating window positions are session-only. Dock arrangements use settings. |
| Drawing | Pixel tools, masks, filled rectangles and ellipses, shape outlines, pressure, gestures, symmetry, gradients and dither | Transform is numeric and nearest-neighbor. Brush stabilization is basic. Complex strokes can be slower at large dimensions. |
| Layers | Blend modes, nested visibility groups, labels, opacity, effects, clipping, history and snapshots | Group paths organize visibility. Group compositing and group transforms are limited. Undo history and named snapshots survive closing and reopening, within 64 MB of raw pixels for undo and redo steps. |
| Color | Live counts, scopes, replace, hue shift, named swaps, roles, ramps, nearest matching, filters, shared palettes | Master changes are offered on reopening a project. Palette and brush library edits made offline are device-local. Selection masks represent canvas coordinates. |
| Files | Native, common raster formats, layered PSD and first-frame Aseprite subset, batch ZIP, linked PNG, packed texture atlases, command-line export | Interchange is partial. Atlases never rotate sprites. The command line draws other blend modes as normal. Some operations expand indexed colors internally. Large imports are constrained by memory and archive limits. |
| Local network | Optional HTTPS, pairing, live preview, handoff, revision conflict checks, recovery, offline shell | Install the certificate on each iPad. Use the same host address. Linked outputs are per device. Opening an offline document syncs that draft. |
| Verification | Type check, server integration, Chromium desktop and tablet layouts, simulated pen and touch, offline boot | Physical Apple Pencil, Safari, cross-machine Wi-Fi, native Photoshop and Aseprite interoperability and sustained 60 FPS remain hardware or application checks. |
| Future | Sprite sheets are independent of animation | Timeline, playback, onion skinning and frame tags are deferred. |