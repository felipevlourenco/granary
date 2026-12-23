const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("granary", {
  profile: () => ipcRenderer.invoke("profile:info"),
  manageProfiles: () => ipcRenderer.invoke("profile:manage"),
  onResume: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("profile:resume", listener);
    return () => { ipcRenderer.removeListener("profile:resume", listener); };
  },
  saveBackup: () => ipcRenderer.invoke("profile:backup"),
  importBudget: (year) => ipcRenderer.invoke("profile:budget", year),
  appUpdateInfo: () => ipcRenderer.invoke("updates:info"),
  checkAppUpdate: () => ipcRenderer.invoke("updates:check"),
  onAppUpdateStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("updates:status", listener);
    return () => { ipcRenderer.removeListener("updates:status", listener); };
  },
  fxStatus: () => ipcRenderer.invoke("fx:status"),
  setFxKey: (key) => ipcRenderer.invoke("fx:set-key", key),
  onFxUpdated: (callback) => {
    const listener = (_event, status, changed) => callback(status, changed);
    ipcRenderer.on("fx:updated", listener);
    return () => { ipcRenderer.removeListener("fx:updated", listener); };
  },
});
