import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RustBridge } from "./rustBridge.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const binary = process.platform === "win32" ? "openforge-sidecar.exe" : "openforge-sidecar";
const bridge = new RustBridge([
  join(root, "src-tauri", "target", "debug", binary),
  join(root, "src-tauri", "target", "release", binary),
  join(process.resourcesPath, "sidecar", binary)
]);

let window: BrowserWindow | null = null;

function createWindow() {
  window = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    titleBarStyle: "hidden",
    backgroundColor: "#0b0b0d",
    show: false,
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  window.once("ready-to-show", () => window?.show());
  window.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://")) void shell.openExternal(url); return { action: "deny" }; });
  if (app.isPackaged) void window.loadFile(join(root, "dist", "index.html"));
  else void loadDevelopmentPage(window);
}

async function loadDevelopmentPage(target: BrowserWindow) {
  for (let attempt = 0; attempt < 30; attempt++) {
    try { await target.loadURL("http://localhost:1420"); return; }
    catch { await new Promise((resolve) => setTimeout(resolve, 500)); }
  }
  throw new Error("Vite development server did not start");
}

app.whenReady().then(() => {
  process.env.OPENFORGE_DATA_DIR = app.getPath("userData");
  createWindow();
  bridge.on("event", (event, payload) => window?.webContents.send(`forge:event:${event}`, payload));
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => { bridge.stop(); if (process.platform !== "darwin") app.quit(); });

ipcMain.handle("forge:invoke", (_event, method: string, params: unknown) => bridge.invoke(method, params));
ipcMain.handle("forge:choose-workspace", async () => {
  const result = await dialog.showOpenDialog(window!, { properties: ["openDirectory", "createDirectory"] });
  return result.canceled ? null : result.filePaths[0] ?? null;
});
ipcMain.handle("forge:open-external", (_event, url: string) => {
  if (!url.startsWith("https://")) throw new Error("Only HTTPS links can be opened");
  return shell.openExternal(url);
});
ipcMain.handle("forge:window", (_event, action: string) => {
  if (action === "minimize") window?.minimize();
  if (action === "maximize") window?.isMaximized() ? window.unmaximize() : window?.maximize();
  if (action === "close") window?.close();
});
