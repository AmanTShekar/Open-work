const fs = require("fs");
const path = require("path");
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  session,
  shell,
} = require("electron");

const DEFAULT_URL = process.env.OPENWORK_URL || "https://openwork.aanandham.in";
const TARGET_ORIGIN = (() => {
  try {
    return new URL(DEFAULT_URL).origin;
  } catch {
    return "https://openwork.aanandham.in";
  }
})();

let mainWindow = null;
let tray = null;
let isQuitting = false;

function getStateFile() {
  return path.join(app.getPath("userData"), "window-state.json");
}

function loadWindowState() {
  try {
    const raw = fs.readFileSync(getStateFile(), "utf8");
    const parsed = JSON.parse(raw);
    return {
      width: Number(parsed.width) >= 480 ? Number(parsed.width) : 1280,
      height: Number(parsed.height) >= 480 ? Number(parsed.height) : 820,
      isMaximized: Boolean(parsed.isMaximized),
    };
  } catch {
    return { width: 1280, height: 820, isMaximized: false };
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.getNormalBounds();
    fs.writeFileSync(
      getStateFile(),
      JSON.stringify({
        width: bounds.width,
        height: bounds.height,
        isMaximized: win.isMaximized(),
      }),
      "utf8"
    );
  } catch {
    // Ignore non-critical disk state persistence failures
  }
}

function configurePermissions() {
  const allowedPermissions = new Set([
    "media",
    "mediaKeySystem",
    "display-capture",
    "notifications",
    "clipboard-read",
    "clipboard-sanitized-write",
    "fullscreen",
  ]);

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    try {
      const origin = new URL(webContents.getURL()).origin;
      if (origin === TARGET_ORIGIN && allowedPermissions.has(permission)) {
        return callback(true);
      }
    } catch {
      // Ignore malformed origin
    }
    return callback(false);
  });
}

function createTray(iconPath) {
  if (tray) return;
  try {
    const img = nativeImage.createFromPath(iconPath).resize({ width: 18, height: 18 });
    tray = new Tray(img);
    tray.setToolTip("OpenWork");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: "Show OpenWork",
          click: () => {
            if (!mainWindow) return;
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
          },
        },
        {
          label: "Reload Workspace",
          click: () => {
            mainWindow?.webContents.reload();
          },
        },
        { type: "separator" },
        {
          label: "Quit OpenWork",
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ])
    );
    tray.on("double-click", () => {
      if (!mainWindow) return;
      mainWindow.show();
      mainWindow.focus();
    });
  } catch {
    // Tray may be unsupported on some headless Linux environments
  }
}

function renderOfflineFallback(win, failedUrl, reason) {
  const safeUrl = String(failedUrl || DEFAULT_URL).replace(/[<>"'&]/g, "");
  const safeReason = String(reason || "Unable to reach workspace server").replace(/[<>"'&]/g, "");
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>OpenWork — Offline</title>
<style>
  body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#09090b; color:#f4f4f5; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; }
  .card { max-width:420px; width:100%; border:1px solid #27272a; border-radius:16px; background:#111115; padding:24px; text-align:center; }
  h1 { font-size:18px; margin:0 0 8px; }
  p { font-size:13px; color:#a1a1aa; line-height:1.5; margin:0 0 18px; word-break:break-word; }
  button { background:#ffffff; color:#09090b; border:0; border-radius:10px; padding:10px 18px; font-weight:600; font-size:13px; cursor:pointer; }
</style>
</head>
<body>
  <div class="card">
    <h1>Connection Unavailable</h1>
    <p>Could not connect to <strong>${safeUrl}</strong> (${safeReason}). Check your internet connection and retry.</p>
    <button onclick="window.location.href='${safeUrl}'">Retry Connection</button>
  </div>
</body>
</html>`;
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

function createWindow() {
  const iconPath = path.join(__dirname, "icon.png");
  const state = loadWindowState();

  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    minWidth: 420,
    minHeight: 580,
    backgroundColor: "#09090b",
    title: "OpenWork",
    icon: iconPath,
    autoHideMenuBar: true,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (state.isMaximized) {
    mainWindow.maximize();
  }

  const ua = mainWindow.webContents.getUserAgent();
  mainWindow.webContents.setUserAgent(`${ua} OpenWorkDesktop/1.0`);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.origin === TARGET_ORIGIN) {
        mainWindow.loadURL(url);
        return { action: "deny" };
      }
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        shell.openExternal(url);
      }
    } catch {
      // Ignore invalid external URLs
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDesc, validatedUrl, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    renderOfflineFallback(mainWindow, validatedUrl, errorDesc);
  });

  mainWindow.on("close", (event) => {
    saveWindowState(mainWindow);
    if (!isQuitting && process.platform === "darwin") {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  createTray(iconPath);
  mainWindow.loadURL(DEFAULT_URL);
}

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    configurePermissions();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      } else {
        mainWindow?.show();
      }
    });
  });

  app.on("before-quit", () => {
    isQuitting = true;
    saveWindowState(mainWindow);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
