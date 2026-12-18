const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("profiles", {
  list: () => ipcRenderer.invoke("picker:list"),
  open: (id) => ipcRenderer.invoke("picker:open", id),
  create: (name, mode, source) => ipcRenderer.invoke("picker:create", name, mode, source),
  rename: (id, name) => ipcRenderer.invoke("picker:rename", id, name),
  sync: (id) => ipcRenderer.invoke("picker:sync", id),
  credential: (id, token) => ipcRenderer.invoke("picker:credential", id, token),
});
