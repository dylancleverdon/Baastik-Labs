// Concrete for Mac: a small Electron shell around the web game.
//
// The game itself (one HTML file + your music) updates automatically: every hour the shell reads
// this repo's concrete-channel/manifest.json, downloads a newer game over HTTPS, checks its
// SHA-256 against the manifest, and swaps it in (reloading when you're on the title screen).
// The shell only needs replacing when shell-version changes; then it offers the new installer.
const { app, BrowserWindow, dialog, net, protocol, shell, Menu } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const REPO = "dylancleverdon/Baastik-Labs";
const MANIFEST_URL = process.env.CONCRETE_MANIFEST_URL || `https://github.com/${REPO}/releases/download/concrete-channel/manifest.json`;
const SHELL_VERSION = parseInt(fs.readFileSync(path.join(__dirname, "shell-version"), "utf8"), 10) || 1;
const HOUR = 60 * 60 * 1000;

protocol.registerSchemesAsPrivileged([
  { scheme: "concrete", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const bundledDir = () => (app.isPackaged ? path.join(process.resourcesPath, "game") : path.join(__dirname, "..", "dist", "app-game"));
const updatesRoot = () => path.join(app.getPath("userData"), "game");
const currentDir = () => path.join(updatesRoot(), "current");

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

/** The build number of the game we'd serve right now (downloaded copy wins if newer than bundled). */
function activeGame() {
  const bundled = readJson(path.join(bundledDir(), "version.json")) || { build: 0, version: "dev" };
  const downloaded = readJson(path.join(currentDir(), "version.json"));
  if (downloaded && downloaded.build > bundled.build && fs.existsSync(path.join(currentDir(), "index.html"))) {
    return { dir: currentDir(), ...downloaded };
  }
  return { dir: bundledDir(), ...bundled };
}

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 760, minWidth: 640, minHeight: 380, backgroundColor: "#000000",
    title: "Concrete", autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  win.loadURL("concrete://game/index.html");
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
}

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

// Plain HTTP is only ever allowed for a local test server (CONCRETE_MANIFEST_URL on localhost).
const allowLocalHttp = !!process.env.CONCRETE_MANIFEST_URL && /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(MANIFEST_URL);
if (process.env.CONCRETE_USER_DATA) app.setPath("userData", process.env.CONCRETE_USER_DATA);

async function download(url, expectedSha) {
  const local = allowLocalHttp && /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url);
  if (!url.startsWith("https://") && !local) throw new Error(`refusing non-HTTPS download: ${url}`);
  const res = await net.fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha256(buf) !== expectedSha) throw new Error(`${url}: SHA-256 mismatch`);
  return buf;
}

let checking = false;
let pendingReload = false;
let shellOffered = false;

async function checkForUpdates() {
  if (checking) return;
  checking = true;
  try {
    const res = await net.fetch(MANIFEST_URL, { redirect: "follow", cache: "no-store" });
    if (!res.ok) throw new Error(`manifest HTTP ${res.status}`);
    const m = await res.json();
    if (m.app !== "concrete") throw new Error("not a Concrete manifest");

    // 1. Game content.
    if (m.game && m.build > activeGame().build) {
      const staging = path.join(updatesRoot(), `staging-${m.build}`);
      fs.rmSync(staging, { recursive: true, force: true });
      fs.mkdirSync(path.join(staging, "music"), { recursive: true });
      try {
        fs.writeFileSync(path.join(staging, "index.html"), await download(m.game.url, m.game.sha256));
        for (const f of m.music || []) {
          if (!/^[\w.-]+$/.test(f.name)) continue;
          fs.writeFileSync(path.join(staging, "music", f.name), await download(f.url, f.sha256));
        }
      } catch (e) {
        fs.rmSync(staging, { recursive: true, force: true });
        throw e;
      }
      fs.writeFileSync(path.join(staging, "version.json"), JSON.stringify({ build: m.build, version: m.version }));
      fs.rmSync(currentDir(), { recursive: true, force: true });
      fs.renameSync(staging, currentDir());
      pendingReload = true;
      console.log(`Concrete game updated to ${m.version}`);
    }

    // 2. The shell itself (rare): offer the new installer.
    if (m.mac && m.mac.shell > SHELL_VERSION && m.mac.pkg && !shellOffered) {
      shellOffered = true;
      const { response } = await dialog.showMessageBox(win, {
        type: "info", buttons: ["Install update", "Later"], defaultId: 0,
        message: "A new version of the Concrete app is ready.",
        detail: `Version ${m.version}. The installer will open; Concrete will quit so it can be replaced.`,
      });
      if (response === 0) {
        const pkg = await download(m.mac.pkg.url, m.mac.pkg.sha256);
        const file = path.join(app.getPath("temp"), `Concrete-Installer-${m.version}.pkg`);
        fs.writeFileSync(file, pkg);
        await shell.openPath(file);
        app.quit();
      }
    }
  } catch (e) {
    console.log(`Update check failed: ${e.message}`);
  } finally {
    checking = false;
  }
}

/** Reload into a freshly downloaded game, but only between runs (on the title screen). */
async function maybeReload() {
  if (!pendingReload || !win) return;
  try {
    const screen = await win.webContents.executeJavaScript("window.concrete && window.concrete.app.screen");
    if (screen === "title" || screen === "gameover" || screen === "cleared") {
      pendingReload = false;
      win.webContents.reloadIgnoringCache();
    }
  } catch { /* page not ready */ }
}

app.whenReady().then(() => {
  protocol.handle("concrete", (req) => {
    const url = new URL(req.url);
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    const root = activeGame().dir;
    const file = path.resolve(root, rel);
    if (!file.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(file)) return new Response("not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: "appMenu" },
    { label: "View", submenu: [{ role: "togglefullscreen" }, { role: "reload" }, { role: "toggleDevTools" }] },
    { role: "windowMenu" },
  ]));

  createWindow();
  setTimeout(checkForUpdates, 5000);
  setInterval(checkForUpdates, HOUR);
  setInterval(maybeReload, 10000);
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => app.quit());
