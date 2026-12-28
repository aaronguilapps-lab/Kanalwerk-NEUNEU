const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const { autoUpdater } = require("electron-updater");

let win;
let updateDownloaded = false;

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 620,
    title: "Kanalwerk",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  win.webContents.once("did-finish-load", () => {
    if (app.isPackaged) autoUpdater.checkForUpdates().catch(error => console.error("Update-Prüfung:", error));
  });
}
app.whenReady().then(() => {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

autoUpdater.on("update-available", info => {
  if (win && !win.isDestroyed()) win.webContents.send("updates:available", { version: info.version, releaseNotes: info.releaseNotes || "" });
});
autoUpdater.on("update-not-available", info => {
  if (win && !win.isDestroyed()) win.webContents.send("updates:none", { version: info.version });
});

ipcMain.handle("updates:check", async () => {
  if (!app.isPackaged) return { status: "dev" };
  try {
    const result = await autoUpdater.checkForUpdates();
    if (!result || !result.updateInfo || result.updateInfo.version === app.getVersion()) return { status: "current", version: app.getVersion() };
    return { status: "available", version: result.updateInfo.version, releaseNotes: result.updateInfo.releaseNotes || "" };
  } catch (error) {
    return { status: "error", message: error.message || "Update-Prüfung fehlgeschlagen." };
  }
});
ipcMain.handle("updates:download", async () => {
  try {
    await autoUpdater.downloadUpdate();
    updateDownloaded = true;
    return { status: "downloaded" };
  } catch (error) {
    return { status: "error", message: error.message || "Download fehlgeschlagen." };
  }
});
ipcMain.handle("updates:install", async () => {
  if (!updateDownloaded) return { status: "error", message: "Das Update wurde noch nicht heruntergeladen." };
  autoUpdater.quitAndInstall();
  return { status: "installing" };
});
autoUpdater.on("download-progress", progress => {
  if (win && !win.isDestroyed()) win.webContents.send("updates:progress", Math.round(progress.percent));
});
