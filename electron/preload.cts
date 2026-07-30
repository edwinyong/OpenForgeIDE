import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("openforge", {
  invoke: (method: string, params?: unknown) => ipcRenderer.invoke("forge:invoke", method, params ?? {}),
  chooseWorkspace: () => ipcRenderer.invoke("forge:choose-workspace"),
  openExternal: (url: string) => ipcRenderer.invoke("forge:open-external", url),
  window: {
    minimize: () => ipcRenderer.invoke("forge:window", "minimize"),
    maximize: () => ipcRenderer.invoke("forge:window", "maximize"),
    close: () => ipcRenderer.invoke("forge:window", "close")
  },
  on: (event: string, listener: (payload: unknown) => void) => {
    const channel = `forge:event:${event}`;
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => listener(payload);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  }
});
