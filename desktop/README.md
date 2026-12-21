# OpenWork Desktop App (Windows, macOS, Linux)

Standalone Electron desktop wrapper for OpenWork (`https://openwork.aanandham.in`), kept isolated from `frontend/` so production Docker builds remain lean.

## Quick Run

```bash
cd desktop
npm install
npm start
```

To point at a staging or local server:

```bash
OPENWORK_URL=http://localhost:3000 npm start
```

## Build Native Installers (`.exe`, `.dmg`, `.AppImage` / `.deb`)

```bash
cd desktop
npm install
npm run dist
```

Output installers are written to `desktop/dist/`.

## Browser One-Click Install (Zero Download Alternative)

Open `https://openwork.aanandham.in` in Chrome, Edge, or Safari:
- **Android / Chrome / Edge**: Click **Install App** in OpenWork's sidebar or mobile header.
- **iPhone / iPad (Safari)**: Tap **Share -> Add to Home Screen**.
- **macOS (Safari)**: Click **File -> Add to Dock**.
