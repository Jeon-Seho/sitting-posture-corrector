// Preload for the posture alert popup window only (public/alert-popup.html).
// The popup can receive its text and ask to close or to bring the app forward; nothing else.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('posegoodPopup', {
  onShow: (listener) => ipcRenderer.on('popup:show', (_event, alert) => listener(alert)),
  onHide: (listener) => ipcRenderer.on('popup:hide', () => listener()),
  onProgress: (listener) => ipcRenderer.on('popup:progress', (_event, gauge) => listener(gauge)),
  onTheme: (listener) => ipcRenderer.on('popup:theme', (_event, theme) => listener(theme)),
  close: () => ipcRenderer.send('popup:close'),
  openApp: () => ipcRenderer.send('popup:open-app'),
})
