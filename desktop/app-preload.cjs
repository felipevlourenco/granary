const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("granary", {
  profile: () => ipcRenderer.invoke("profile:info"),
  manageProfiles: () => ipcRenderer.invoke("profile:manage"),
  importBudget: (year) => ipcRenderer.invoke("profile:budget", year),
});
