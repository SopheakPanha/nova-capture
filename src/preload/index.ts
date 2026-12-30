import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type NovaApi } from '@shared/types'

function listen<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const fn = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as T))
  ipcRenderer.on(channel, fn)
  return () => ipcRenderer.removeListener(channel, fn)
}

const api: NovaApi = {
  platform: process.platform,
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
    licenses: () => ipcRenderer.invoke(IPC.appLicenses),
    mediaAccess: () => ipcRenderer.invoke(IPC.appMediaAccess)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    set: (patch) => ipcRenderer.invoke(IPC.settingsSet, patch),
    reset: () => ipcRenderer.invoke(IPC.settingsReset),
    onChange: (cb) => listen(IPC.settingsChanged, cb),
    chooseFolder: () => ipcRenderer.invoke(IPC.settingsChooseFolder)
  },
  capture: {
    displays: () => ipcRenderer.invoke(IPC.captureDisplays),
    sources: (kind, thumbnails = true) => ipcRenderer.invoke(IPC.captureSources, kind, thumbnails),
    select: (id) => ipcRenderer.invoke(IPC.captureSelect, id),
    pickArea: (displayId) => ipcRenderer.invoke(IPC.capturePickArea, displayId),
    showAreaFrame: (area) => ipcRenderer.invoke(IPC.captureAreaFrame, area),
    screenshot: () => ipcRenderer.invoke(IPC.captureScreenshot)
  },
  files: {
    begin: (info) => ipcRenderer.invoke(IPC.filesBegin, info),
    append: (token, chunk) => ipcRenderer.invoke(IPC.filesAppend, token, chunk),
    finish: (token, duration) => ipcRenderer.invoke(IPC.filesFinish, token, duration),
    abort: (token) => ipcRenderer.invoke(IPC.filesAbort, token)
  },
  library: {
    list: () => ipcRenderer.invoke(IPC.libList),
    get: (id) => ipcRenderer.invoke(IPC.libGet, id),
    rename: (id, title) => ipcRenderer.invoke(IPC.libRename, id, title),
    trash: (id) => ipcRenderer.invoke(IPC.libTrash, id),
    reveal: (id) => ipcRenderer.invoke(IPC.libReveal, id),
    openFolder: () => ipcRenderer.invoke(IPC.libOpenFolder),
    storage: () => ipcRenderer.invoke(IPC.libStorage),
    peaks: (id, count) => ipcRenderer.invoke(IPC.libPeaks, id, count),
    getEdit: (id) => ipcRenderer.invoke(IPC.libGetEdit, id),
    saveEdit: (id, edit) => ipcRenderer.invoke(IPC.libSaveEdit, id, edit),
    onChanged: (cb) => listen(IPC.libChanged, cb)
  },
  editor: {
    export: (opts) => ipcRenderer.invoke(IPC.exportStart, opts),
    cancelExport: (jobId) => ipcRenderer.invoke(IPC.exportCancel, jobId),
    onProgress: (cb) => listen(IPC.exportProgress, cb),
    revealPath: (p) => ipcRenderer.invoke(IPC.revealPath, p)
  },
  recorder: {
    command: (cmd) => ipcRenderer.send(IPC.recCommand, cmd),
    getState: () => ipcRenderer.invoke(IPC.recGetState),
    onState: (cb) => listen(IPC.recState, cb),
    publish: (state) => ipcRenderer.send(IPC.recPublish, state),
    onCommand: (cb) => listen(IPC.recCommandToEngine, cb),
    ready: () => ipcRenderer.send(IPC.recReady),
    setToolbarVisible: (v) => ipcRenderer.send(IPC.toolbarVisible, v),
    setToolbarSize: (w, h) => ipcRenderer.send(IPC.toolbarSize, w, h)
  },
  win: {
    hideMain: () => ipcRenderer.send(IPC.winHideMain),
    showMain: () => ipcRenderer.send(IPC.winShowMain),
    openExternal: (url) => ipcRenderer.send(IPC.winOpenExternal, url),
    onNavigate: (cb) => listen(IPC.winNavigate, cb)
  },
  shortcuts: {
    status: () => ipcRenderer.invoke(IPC.shortcutsStatus),
    suspend: (v) => ipcRenderer.invoke(IPC.shortcutsSuspend, v)
  },
  log: (level, message) => ipcRenderer.send(IPC.log, level, message)
}

contextBridge.exposeInMainWorld('nova', api)

// The area picker needs a couple of extra channels that the main app never uses.
contextBridge.exposeInMainWorld('novaArea', {
  getInit: () => ipcRenderer.invoke(IPC.areaInit),
  result: (rect: unknown) => ipcRenderer.send(IPC.areaResult, rect)
})
