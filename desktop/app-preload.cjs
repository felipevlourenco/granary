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
});
