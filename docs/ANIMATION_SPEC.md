# Animation

Decided with the project owner on 2026-12-16. Animation is core scope. Native PIXA files keep everything, frames included.

## Purpose

Game sprite animation first: short loops such as idle, walk and attack at one sprite size, exported to sprite sheets and engine data. GIF and APNG are secondary outputs for sharing. Canvas mode on iPad is fully supported from the first release.

## Model

- A project holds several **animations**, shown as rows. Each has a name, its own number of frames, a direction (Forward, Reverse, Ping-pong), Loop or Play once, and a pivot.
- All animations share the canvas size, the layer stack, the palette and the history.
- Each **frame** has a duration in milliseconds (default 100), an optional pivot override, and one **cel** per layer. A cel may be empty.
- A cel can be **linked** so several frames share it. Painting on a linked cel changes every frame that uses it. The layer setting **Same in every frame** keeps one cel throughout an animation. **Link cels** and **Unlink** handle other cases. Duplicating a frame makes unlinked copies.
- Layers stay shared. Layer settings, groups, Add, Delete, reorder, Merge down and Flatten apply across all frames; Merge down and Flatten merge cel by cel.
- The selected animation and frame are saved in the project. Moving between frames is not an undo step; frame and animation edits are.
- No fixed frame limit. Unique cel pixels above 256 MB show a warning. At 512 MB, adding frames or layers is refused with a message. Linked cels count once.
- The sprite sheet grid becomes rows = animations and columns = frames. **Image → Convert sheet to animation** turns each row of cells into an animation and each cell into a frame. The reverse conversion exists. Sprite names, pivots and nine-slice settings move onto frames and animations.

## File format

PIXA version 2. project.json gains `animations` with frames that reference cels per layer. Pixels are stored once per unique cel. Version 1 files open as one animation named "Animation 1" with one frame, and are saved as version 2 once edited. The `.history` sidecar stores cels the same way, with shared pixel arrays stored once.

## Editing

- **Timeline.** In Studio it's a collapsible dock panel under the canvas, with animation names on the left, frame thumbnails as columns and durations underneath. In Canvas mode it's a slim bottom strip that expands with a swipe. It hides with the other panels.
- **Rows:** add, rename, duplicate, delete, drag to reorder, and **Mirror animation**, which makes a one-time horizontally flipped copy.
- **Frames:** multi-select, drag to reorder, move or Alt-drag copy between rows, and copy and paste with Ctrl+C/V while the timeline has focus.
- **Onion skinning:** N frames before (red tint) and after (blue tint), with adjustable count and opacity. It can optionally include the loop's first frame.
- **Frame stepping:** `,`/`.` keys, arrow keys in the timeline, and a two-finger horizontal swipe in Canvas mode.
- **Play on canvas:** the canvas plays the animation, and drawing pauses it.
- **Preview window:** the existing floating Preview becomes the player. It has play/pause, an animation choice, 1–8× zoom, background, direction and loop. A frame strip edits durations by typing or dragging. An FPS field sets the duration of all selected frames.
- **Edits across frames:** Move, Offset, Flip and Recolor can apply to a range of selected frames in one undo step. The timeline shows how many frames edits apply to, with a toggle back to the current frame. Drawing strokes always change only the current frame.
- **Inbetween light table:** on a frame between two key frames, both neighbors are shown at 50%, side by side or overlaid, with an optional midpoint outline. It never creates pixels. Looping animations wrap at their ends, it hides during playback, and it takes turns with onion skin: turning one on turns the other off.
- **Color tools** (Replace colors, Hue shift, Palette swap, variations, Recolor) apply to all frames by default. A scope chooses All frames, This animation or This frame. Used Colors gains a **Frame** scope.
- **Viewing devices** see the editor's current frame, and can scrub and play the last saved version locally.

## Shortcuts

All are rebindable in Edit → Shortcuts.

| Key | Action |
|---|---|
| `,` / `.` | Previous / next frame |
| Alt+`,` / Alt+`.` | First / last frame |
| Enter | Play / pause, when the canvas has focus and no transform or dialog is active |
| Alt+F | New frame (copy of current) |
| Alt+Shift+F | New blank frame |
| Alt+Delete | Delete frame |
| O | Onion skin |
| Shift+O | Light table |
| Alt+↑ / Alt+↓ | Previous / next animation |

## Export and interchange

- A sprite sheet PNG plus JSON in TexturePacker style, with one frame tag per animation including direction and per-frame durations. The packed atlas can also be used.
- GIF per animation, with 1-bit transparency, its own palette, and durations rounded to 10 ms with a notice.
- APNG per animation, with full alpha and exact durations.
- One PNG per frame, as a ZIP.
- A linked PNG writes the whole sheet. PSD writes the current frame, with a notice.
- **Aseprite import:** all frames. Each tag becomes an animation; frames outside every tag go to "Untagged". Linked cels, durations and direction are kept, including ping-pong. Tilemap layers, slices other than nine-slice, and user data are dropped with a notice that names them.
- **Aseprite export:** each animation becomes a tag, linked cels are preserved, and every frame is written.
- No frame tag ranges inside a row; rows play that role.

## Out of scope for now

Hitboxes and collision boxes, automatically generated inbetween pixels, live linked mirror animations, and tweening.

## Stages

1. **Core:** model and PIXA version 2, timeline in Studio and Canvas, row and frame management, linked cels and Same in every frame, stepping, play on canvas, onion skinning, Preview player with durations, direction and loop, sheet conversion both ways, sprite sheet PNG + JSON export, memory budget, and cross-frame scope for color tools and layer commands.
2. **Interchange:** GIF, APNG, per-frame PNG ZIP, full Aseprite import and export.
3. **Helpers:** edits across frame ranges and the inbetween light table.
