import { contextBridge, ipcRenderer } from 'electron';

/**
 * Narrow, read-mostly bridge exposed to the renderer.
 * The renderer talks to the local API over http://127.0.0.1 — this preload only
 * exposes the port, remote-sync status, and explicit backup/restore actions.
 */
const api = {
  getApiBase: (): Promise<string> => ipcRenderer.invoke('desktop:get-api-base'),
  getRemoteState: (): Promise<unknown> => ipcRenderer.invoke('desktop:get-remote-state'),
  backup: (): Promise<{ ok: boolean; path?: string; error?: string }> => ipcRenderer.invoke('desktop:backup'),
  pickRestore: (): Promise<{ ok: boolean; path?: string; cancelled?: boolean }> => ipcRenderer.invoke('desktop:pick-restore'),
  restore: (srcPath: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('desktop:restore', srcPath),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('desktop:open-external', url),
};

contextBridge.exposeInMainWorld('sapienDesktop', api);
export type SapienDesktopApi = typeof api;
