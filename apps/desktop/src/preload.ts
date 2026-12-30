import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('meetingDesktop', {
  isElectron: true as const,
  readModelFile: (filename: string) => ipcRenderer.invoke('desktop:readModelFile', filename),
  readWasmFile: (filename: string) => ipcRenderer.invoke('desktop:readWasmFile', filename),
  toggleOverlay: (open?: boolean) => ipcRenderer.invoke('desktop:toggleOverlay', open),
  sendOverlayState: (payload: unknown) => ipcRenderer.send('desktop:overlayState', payload),
  onOverlayAction: (cb: (action: 'toggle-record' | 'bookmark' | 'focus-main') => void) => {
    const listener = (_ev: Electron.IpcRendererEvent, action: 'toggle-record' | 'bookmark' | 'focus-main') =>
      cb(action);
    ipcRenderer.on('desktop:overlayAction', listener);
    return () => ipcRenderer.removeListener('desktop:overlayAction', listener);
  },
  exportPdf: (html: string, defaultFileName: string) =>
    ipcRenderer.invoke('desktop:exportPdf', html, defaultFileName),
  saveMarkdown: (content: string, defaultFileName: string) =>
    ipcRenderer.invoke('desktop:saveMarkdown', content, defaultFileName),
});

contextBridge.exposeInMainWorld('meetingOverlayBridge', {
  onState: (cb: (state: unknown) => void) => {
    ipcRenderer.on('overlay:state', (_ev, state) => cb(state));
  },
  sendAction: (action: string) => ipcRenderer.send('desktop:overlayAction', action),
});
