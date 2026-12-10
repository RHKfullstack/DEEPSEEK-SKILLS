// The screens' only door to the desktop. It runs sandboxed, so it can reach contextBridge and
// ipcRenderer and nothing else. Expose one named function per job, never ipcRenderer itself or a
// function that takes a channel name: that would hand every IPC handler to any script on the page.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  saveTextFile: (suggestedName, text, filters) => ipcRenderer.invoke("file:save", { suggestedName, text, filters }),
  openTextFile: (filters) => ipcRenderer.invoke("file:open", { filters }),
  openExternal: (url) => ipcRenderer.invoke("external:open", url),
  info: () => ipcRenderer.invoke("app:info"),
  onMenu: (handler) => {
    const listener = (_event, command) => handler(command);
    ipcRenderer.on("menu", listener);
    return () => ipcRenderer.removeListener("menu", listener);
  },
});
