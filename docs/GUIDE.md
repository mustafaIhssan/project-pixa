# Pixa user guide

[Back to the README](../README.md) · [Keyboard shortcuts](SHORTCUTS.md) · [Beta limitations](ROADMAP.md)

## Start on this PC

Double-click **Project Pixa.cmd**. It starts the local Node server and opens [Pixa](http://127.0.0.1:4273). Leave the console open. Press Ctrl+C there to stop the server. For optional sign-in launch, run `./Startup.ps1 Install` in PowerShell. Use `./Startup.ps1 Remove` to undo that choice. Pixa does not change Windows startup settings automatically.

The portable Windows ZIP includes the built interface and runtime packages. Extract it to a writable directory. Use an installed Node.js 24 runtime. For a source checkout, follow the [build instructions](../CONTRIBUTING.md#development-setup) first. Normal painting uses no public services.

The first launch opens **Moonfall**, an original editable five-layer study. Click the Pixa logo for the gallery. Click **+** beside the document tab for a blank project. Set 8 × 8 with 10 columns and 1 row to create an 80 × 8 sheet. Double-click a cell to isolate it. Arrow keys change cells. Use **Image → Sprite sheet** for names, pivots, nine-slice settings and rearranging cells.

## Connect an iPad

1. Stop the desktop-only server and double-click **Pixa LAN.cmd** on the PC. It starts both desktop and HTTPS listeners. This launcher uses Python with the cryptography package. It prints LAN addresses and creates a device-specific certificate under `Pixa/Settings`. For a fresh environment use Python 3.11+ with cryptography 43+.
2. Transfer only **Pixa/Settings/Pixa.cer** to your iPad over a trusted channel. Keep server.key and server.json private. Verify the certificate came from your own PC. Install the profile and follow [Apple’s certificate trust instructions](https://support.apple.com/en-us/102390) for that Project Pixa certificate only. The CA signing key exists only while the certificates are generated. If the Windows IP changes or the certificate expires, the launcher creates a replacement. Remove the old trust profile and install the new certificate.
3. On the desktop choose **File → Devices → Pair a device**. Scan the QR code from the iPad or use the displayed Wi-Fi HTTPS address. Use a trusted private Wi-Fi network. If Windows requests a firewall decision, limit access to your private network. Pixa uses TCP 4274 for HTTPS and 4273 for the PC loopback interface. No port forwarding is needed.
4. Enter the six-digit code within five minutes. A code works once. Pair again from the standalone app if needed after using Safari's Add to Home Screen. Choose Canvas for the painting layout. Open the same project on both devices to see a live preview. Choose **Take control** to move editing to the other device. File → Devices can revoke paired sessions.
5. Open a document once online before taking it offline. Browser storage keeps a draft of each opened document on that device. The cached app can open without the PC once installation finishes. Reconnect to the same address and wait for Saved before switching devices. Reopen any other offline drafts to synchronize them. Clearing website data or removing the app can remove unsynced work. Download a PIXA copy before doing either.

## Everyday use

- Hold Space to pan. Scroll to zoom and hold Alt to sample. On iPad use pinch, rotate, long-press sample, two-finger undo and three-finger redo. Four fingers hide panels where the OS permits. Q opens the radial menu. The top bar switches workspaces.
- Double-click a used color or select several with Shift and click Replace. Choose Hue shift to preserve brightness and saturation. The original artwork remains intact until Apply. The Palette Studio menu includes extraction, ramp colors, reduction and analysis. Swatches represent painted colors before blending. Swap saves named variations. Choose Original to display the base again.
- Double-click a layer for group paths, labels, masks and effects. Shift-click layers for multiple selection. Mask editing uses erasing to hide and painting to reveal. A slash in a group path creates nested visibility groups.
- The default workspace is `Pixa` next to the launcher. Set PIXA_HOME to a different absolute path before launch to relocate it. The gallery organizes projects into virtual folders. The Projects directory uses stable IDs with JSON sidecars. Use Export → PIXA for a named standalone copy. Back up your workspace separately.
- **File → Devices** on the PC registers an existing asset folder. Check Allow PNG exports to enable writing there. Use File → Linked PNG to select the folder and filename. Pixa checks the existing file revision before writing. External edits pause automatic export for review. The layered file remains separate. Each browser remembers its own PNG links.
- Recovery drafts are written shortly after edits and whenever the app is hidden or switches documents. Project saving defaults to three seconds of inactivity and PNG export to one second. A save after the configured backup interval snapshots the prior disk version. Manual Save also snapshots the previous file, at most once a minute, and named snapshots always do. Pixa keeps the 100 newest backups of each project. History → Backups restores an earlier project.
- Undo steps, redo steps and named snapshots are kept after closing, reloading or handing a project to another device. Pixa stores them in `Projects/<id>.history` beside the project and in browser storage for offline use. If the project changed outside that history, the first undo returns to where the history ended. Undo and redo steps beyond 64 MB of raw pixels are dropped oldest first, and the History panel says how many. **Clear steps** forgets undo and redo steps but keeps snapshots. Exported PIXA copies and backups never include history.
- Choose the trash icon on a gallery project to remove it. The PC moves the project to `Pixa/Trash` instead of deleting it. A project must be closed on every device first. To restore one, move both files back into `Pixa/Projects` without their trash timestamp.
- Ctrl+C and Ctrl+V paste in place on a new layer. Ctrl+V also imports an image copied from another app. Merge down needs both layers visible. Flatten combines the visible layers and keeps hidden ones separate. Both merge the original colors, not a previewed palette variation.
- On indexed projects, editing a palette entry recolors its pixels. Extracting, importing or reducing a palette keeps colors that remain and moves the others to their nearest new entry.
- Export includes PNG, WebP, JPEG, native PIXA, basic PSD and Aseprite, scaled PNG batches, sprites, layers, variants, palette textures and JSON. JPEG places transparent areas on white. Browsers that cannot encode WebP, such as Safari, report an error instead of saving a mislabeled file. Use PIXA for full fidelity.

## Development

On Windows with Node 24 run `npm ci`, `npm run check`, `npm test`, `npm run build` and `npm start`. The build uses local TypeScript and Vite. Browser checks use `npm run test:browser` with Playwright for Node and its Chromium installed separately. PIXA_PLAYWRIGHT can point to a local Playwright package and PIXA_CHROME to an installed headless shell. Tests create isolated temporary workspaces. For the HTTPS integration test set PIXA_HOME to a disposable subfolder of .tools, run python certificates.py and then node tests/lan.mjs. Run `npm run package` after building to create Project-Pixa.zip.

See [scope and limitations](ROADMAP.md), [shortcuts](SHORTCUTS.md) and [file format](FILE_FORMAT.md).