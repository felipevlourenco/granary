const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("profiles", {
  list: () => ipcRenderer.invoke("picker:list"),
  open: (id) => ipcRenderer.invoke("picker:open", id),
  create: (name, mode) => ipcRenderer.invoke("picker:create", name, mode),
  rename: (id, name) => ipcRenderer.invoke("picker:rename", id, name),
});
