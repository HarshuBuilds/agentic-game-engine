// AGENTIC_ENGINE_MOD — secure preload exposing an in-process IPC bridge.
// Sandboxed .cjs preload: MUST use require() (import is not allowed).
// The renderer talks to the engine logic with NO HTTP server, NO port,
// NO separate backend process.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('engine', {
  invoke: (method, path, body) => ipcRenderer.invoke('engine:api', { method, path, body }),
  getPort: () => ipcRenderer.invoke('engine:port'),
  platform: () => ipcRenderer.invoke('engine:platform'),
});