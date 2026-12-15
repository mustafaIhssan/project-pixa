# Contributing to Pixa

Pixa is a single-user editor for pixel artists and game developers. The core workflow should keep working on a private network without an account or a cloud service.

## Where to start

- [Report a bug or suggest a feature](https://github.com/mustafaIhssan/project-pixa/issues/new/choose). Include the task you were trying to complete and a minimal example.
- For brushes, palettes, sample sprites, or reference art, describe how to use them and confirm you have permission to share them under the project license.
- Documentation and translation suggestions are welcome. For a large change, consider opening an issue first to discuss scope.
- Follow the [code of conduct](CODE_OF_CONDUCT.md). For sensitive reports, use the [security policy](SECURITY.md).

## Development setup

Use Windows and Node.js 24. Open PowerShell in the repository root.

```powershell
npm ci
npm run check
npm test
npm run build
npm start
```

Open [Pixa](http://127.0.0.1:4273). The server serves the built app. Rebuild after changing the client. Press Ctrl+C to stop it.

For manual testing, keep test artwork out of your everyday workspace. In a separate PowerShell session, before starting the server, set a fresh data directory and port.

```powershell
$env:PIXA_HOME = Join-Path $PWD '.tools/manual'
$env:PORT = '4288'
npm start
```

Open [the test instance](http://127.0.0.1:4288). Close that PowerShell session when finished so the test variables stay separate.

## Checks

| Command | Coverage |
| --- | --- |
| `npm run check` | TypeScript |
| `npm test` | Raster operations, file formats, server, handoff, and revision conflicts |
| `npm run build` | Vite app, worker, and offline shell |
| `npm run test:browser` | Real editor interactions in Chromium, downloads, imports, and offline startup |
| `npm run package` | Packages the existing build as `Project-Pixa.zip` |

The browser suite needs Playwright and Chromium. To install the tools in an isolated directory without changing Pixa’s lockfile, run these commands after building.

```powershell
npm install --prefix .tools/browser playwright
& .\.tools\browser\node_modules\.bin\playwright.cmd install chromium
$env:PIXA_PLAYWRIGHT = (Resolve-Path .tools/browser/node_modules/playwright).Path
npm run test:browser
```

To exercise local certificate verification, one-time pairing and revocation, use a disposable test workspace. This requires Python 3.11+, cryptography 43+, and a private IPv4 address. The test server listens on loopback.

```powershell
$env:PIXA_HOME = Join-Path $PWD ('.tools/lan-' + [guid]::NewGuid())
python certificates.py
node tests/lan.mjs
Remove-Item Env:PIXA_HOME
```

## Pull requests

Explain the change from an artist’s perspective. Include checks you ran, any untested devices, and screenshots for visible changes. For raster edits, check undo, redo, and reopening a saved project. For file changes, test a disposable project and preserve older native archives.

Keep private workspaces, keys, certificates, test profiles, personal paths, and release ZIPs out of commits. Only contribute material you can license under the [MIT License](LICENSE).

[Architecture](docs/ARCHITECTURE.md) · [File format](docs/FILE_FORMAT.md) · [Current limitations](docs/ROADMAP.md)
