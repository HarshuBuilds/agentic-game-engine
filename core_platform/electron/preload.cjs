// AGENTIC_ENGINE_MOD — secure preload exposing an in-process IPC bridge.
// The renderer talks to the engine logic with NO HTTP server, NO port, NO separate backend.
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('engine', {
  invoke: (method, path, body) => ipcRenderer.invoke('engine:api', { method, path, body }),
  getPort: () => ipcRenderer.invoke('engine:port'),
  platform: () => ipcRenderer.invoke('engine:platform'),
});