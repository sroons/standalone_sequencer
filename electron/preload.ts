import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("electronAPI", {
  platform: process.platform,
  saveProjectFile: (payload: string) => ipcRenderer.invoke("project:save", payload),
  loadProjectFile: () => ipcRenderer.invoke("project:load")
});

