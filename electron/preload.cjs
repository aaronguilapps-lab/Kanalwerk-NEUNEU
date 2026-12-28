const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("kanalwerkUpdates", {
  check: () => ipcRenderer.invoke("updates:check"),
  download: () => ipcRenderer.invoke("updates:download"),
  install: () => ipcRenderer.invoke("updates:install"),
  onProgress: callback => ipcRenderer.on("updates:progress", (_event, percent) => callback(percent)),
  onAvailable: callback => ipcRenderer.on("updates:available", (_event, info) => callback(info))
});
