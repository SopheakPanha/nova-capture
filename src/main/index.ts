import { app, dialog, globalShortcut, ipcMain, session, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import os from 'os'
import {
  IPC,
  type AreaRect,
  type BeginRecordingInfo,
  type DeepPartial,
  type AppInfo,
  type EditState,
  type ExportOptions,
  type ExportProgress,
  type Settings
} from '@shared/types'
import { getSettings, loadSettings, resetSettings, settingsEvents, updateSettings } from './settings'
import { log, logDir } from './log'
import { handleMediaProtocol, registerSchemePrivileges } from './protocol'
import {
  abortRecording,
  appendChunk,
  beginRecording,
  cleanUpExports,
  exportsDir,
  exportStagingPath,
  finishRecording,
  getEdit,
  getRecording,
  libraryEvents,
  listRecordings,
  recordingsDir,
  recoverOrphans,
  renameRecording,
  resolveRecording,
  revealRecording,
  sanitizeTitle,
  saveEdit,
  storageInfo,
  trashRecording,
  watchFolder
} from './library'
import { audioPeaks, buildExportArgs, buildPaletteArgs, explainFailure, runFfmpeg, totalLength } from './ffmpeg'
import { installDisplayMediaHandler, listDisplays, listSources, mediaAccess, selectSource, takeScreenshot } from './capture'
import {
  allWindows,
  applyToolbarBounds,
  applyZoom,
  createMainWindow,
  finishAreaPick,
  getAreaInit,
  getMainWindow,
  getToolbarWindow,
  onMainWindow,
  pickArea,
  resourcePath,
  setToolbarContentSize,
  setToolbarVisible,
  showAreaFrame,
  showMain
} from './windows'
import { build as refreshTray, createTray } from './tray'
import { carryOverSettings } from './formerName'
import { getRecorderState, isRecorderActive, onRecorderState, recorderCommand, registerRecorderIpc } from './recorder'
import { registerShortcuts, setShortcutHandler, setShortcutsRecording, shortcutStatus, suspendShortcuts } from './shortcuts'

registerSchemePrivileges()

// Orbicap works entirely on this PC, and this enforces it: the app itself can't look up
// any internet address (links open in your browser instead). The privacy policy relies on it.
// tests/e2e/privacy.spec.ts checks it. The dev server (npm run dev) is on this PC too.
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')

// Automated tests run the app against a throwaway profile folder instead of your real one.
if (process.env.NOVA_USER_DATA) app.setPath('userData', process.env.NOVA_USER_DATA)
if (process.env.NOVA_VIDEOS) app.setPath('videos', process.env.NOVA_VIDEOS)

// Only one copy runs. A second launch just brings the first one to the front and exits
// before doing any startup work (windows, tray, settings).
const isPrimaryInstance = app.requestSingleInstanceLock()
if (!isPrimaryInstance) app.exit(0)
else app.on('second-instance', () => showMain())

/** Installed from the Microsoft Store: Windows then manages the app's identity, startup and updates. */
const isStoreBuild = !!process.windowsStore
if (process.platform === 'win32' && !isStoreBuild) app.setAppUserModelId('com.orbicap.app')

let quitting = false

// Quitting during a recording first stops and saves it, then quits.
// Choosing Quit a second time while it saves quits immediately.
let stoppingForQuit = false
let quitFallback: NodeJS.Timeout | null = null
const mustSaveBeforeQuit = (): boolean => ['countdown', 'recording', 'paused', 'saving'].includes(getRecorderState().phase)
function finishQuitIfSaved(): void {
  if (!stoppingForQuit || mustSaveBeforeQuit()) return
  if (quitFallback) clearTimeout(quitFallback)
  setImmediate(() => app.quit())
}

function broadcast(channel: string, ...args: unknown[]): void {
  for (const w of allWindows()) w.webContents.send(channel, ...args)
}

function applySettingsEffects(next: Settings, prev?: Settings): void {
  if (!prev || JSON.stringify(prev.shortcuts) !== JSON.stringify(next.shortcuts)) {
    registerShortcuts(next)
    refreshTray()
  }
  // Store apps are started by Windows' own startup list instead (see store/startup.xml).
  if (app.isPackaged && !isStoreBuild && (!prev || prev.general.launchAtStartup !== next.general.launchAtStartup)) {
    app.setLoginItemSettings({ openAtLogin: next.general.launchAtStartup, args: ['--hidden'] })
  }
  if (prev && prev.appearance.zoom !== next.appearance.zoom) for (const w of allWindows()) applyZoom(w)
  if (prev && prev.output.folder !== next.output.folder) {
    watchFolder()
    libraryEvents.emit('changed')
  }
  applyToolbarBounds()
}

// ---------------------------------------------------------------------------
// IPC

function registerIpc(): void {
  ipcMain.handle(IPC.appInfo, (): AppInfo => ({ version: app.getVersion(), store: isStoreBuild }))
  ipcMain.handle(IPC.appLicenses, () =>
    fs.promises.readFile(resourcePath('THIRD-PARTY-NOTICES.txt'), 'utf8').catch(() => 'The license file is missing from this copy of Orbicap.')
  )
  ipcMain.handle(IPC.appMediaAccess, () => mediaAccess())
  ipcMain.handle(IPC.settingsGet, () => getSettings())
  ipcMain.handle(IPC.settingsSet, (_e, patch: DeepPartial<Settings>) => updateSettings(patch))
  ipcMain.handle(IPC.settingsReset, () => resetSettings())
  ipcMain.handle(IPC.settingsChooseFolder, async () => {
    const win = getMainWindow()
    const opts: Electron.OpenDialogOptions = {
      title: 'Choose where to save recordings',
      defaultPath: getSettings().output.folder,
      properties: ['openDirectory', 'createDirectory']
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled || !res.filePaths[0] ? null : res.filePaths[0]
  })

  ipcMain.handle(IPC.captureDisplays, () => listDisplays())
  ipcMain.handle(IPC.captureSources, (_e, kind: 'screen' | 'window', thumbnails = true) => listSources(kind, thumbnails !== false))
  ipcMain.handle(IPC.captureSelect, (_e, id: string) => selectSource(id))
  ipcMain.handle(IPC.capturePickArea, async (_e, displayId: string) => {
    const main = getMainWindow()
    const wasVisible = !!main?.isVisible()
    main?.hide()
    try {
      return await pickArea(displayId)
    } finally {
      if (wasVisible) showMain()
    }
  })
  ipcMain.on(IPC.areaResult, (_e, rect: AreaRect | null) => finishAreaPick(rect))
  ipcMain.handle(IPC.areaInit, () => getAreaInit())
  ipcMain.handle(IPC.captureAreaFrame, (_e, area: AreaRect | null) => showAreaFrame(area))
  ipcMain.handle(IPC.captureScreenshot, () => takeScreenshot())

  ipcMain.handle(IPC.filesBegin, (_e, info: BeginRecordingInfo) => beginRecording(info))
  ipcMain.handle(IPC.filesAppend, (_e, token: string, chunk: ArrayBuffer) => appendChunk(token, chunk))
  ipcMain.handle(IPC.filesFinish, (_e, token: string, duration: number) => finishRecording(token, duration))
  ipcMain.handle(IPC.filesAbort, (_e, token: string) => abortRecording(token))

  ipcMain.handle(IPC.libList, () => listRecordings())
  ipcMain.handle(IPC.libGet, (_e, id: string) => getRecording(id))
  ipcMain.handle(IPC.libRename, (_e, id: string, title: string) => renameRecording(id, title))
  ipcMain.handle(IPC.libTrash, (_e, id: string) => trashRecording(id))
  ipcMain.handle(IPC.libReveal, (_e, id: string) => revealRecording(id))
  ipcMain.handle(IPC.libOpenFolder, async () => {
    await shell.openPath(recordingsDir())
  })
  ipcMain.handle(IPC.libStorage, () => storageInfo())
  ipcMain.handle(IPC.libPeaks, async (_e, id: string, count: number) => {
    const file = resolveRecording(id)
    return file ? audioPeaks(file, Math.max(10, Math.min(4000, count))) : []
  })
  ipcMain.handle(IPC.libGetEdit, (_e, id: string) => getEdit(id))
  ipcMain.handle(IPC.libSaveEdit, (_e, id: string, edit: EditState | null) => saveEdit(id, edit))

  ipcMain.handle(IPC.exportStart, (e, opts: ExportOptions) => startExport(e.sender, opts))
  ipcMain.handle(IPC.exportCancel, (_e, jobId: string) => jobs.get(jobId)?.abort())
  ipcMain.handle(IPC.revealPath, (_e, p: string) => {
    const rel = path.relative(path.resolve(recordingsDir()), path.resolve(p))
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) shell.showItemInFolder(p)
  })

  registerRecorderIpc()
  ipcMain.on(IPC.toolbarVisible, (_e, visible: boolean) => {
    setToolbarVisible(visible)
    if (visible) getToolbarWindow()?.webContents.send(IPC.recState, getRecorderState())
  })
  ipcMain.on(IPC.toolbarSize, (_e, w: number, h: number) => setToolbarContentSize(w, h))

  ipcMain.on(IPC.winHideMain, () => getMainWindow()?.hide())
  ipcMain.on(IPC.winShowMain, () => showMain())
  ipcMain.on(IPC.winOpenExternal, (_e, url: string) => {
    if (/^(https:|ms-settings:)/.test(url)) shell.openExternal(url)
  })

  ipcMain.handle(IPC.shortcutsStatus, () => shortcutStatus())
  ipcMain.handle(IPC.shortcutsSuspend, (_e, value: boolean) => suspendShortcuts(value))
  ipcMain.on(IPC.log, (_e, level: 'info' | 'warn' | 'error', msg: string) => log(level, `[renderer] ${msg}`))
}

// ---------------------------------------------------------------------------
// Export jobs (Editor → ffmpeg)

const jobs = new Map<string, AbortController>()
let quitWhileExporting = false

function startExport(sender: Electron.WebContents, opts: ExportOptions): { jobId: string } {
  const input = resolveRecording(opts.id)
  if (!input) throw new Error('Recording not found')
  const jobId = crypto.randomBytes(6).toString('hex')
  const ctrl = new AbortController()
  jobs.set(jobId, ctrl)
  const dir = exportsDir()
  const base = sanitizeTitle(opts.fileName)
  // Written under a temporary name and moved into Exports only when complete.
  const staging = exportStagingPath(jobId, opts.format)
  const script = `${staging}.txt`
  const palette = `${staging}.png`
  const total = Math.max(0.1, totalLength(opts))

  const send = (p: Omit<ExportProgress, 'jobId'>): void => {
    if (!sender.isDestroyed()) sender.send(IPC.exportProgress, { jobId, ...p })
  }

  ;(async () => {
    try {
      const rec = await getRecording(opts.id)
      const full = { ...opts, fps: opts.fps ?? (rec?.fps && rec.fps <= 120 ? rec.fps : 30) }
      const run = async (args: string[], onStdout?: (text: string) => void): Promise<void> => {
        // Windows limits how long a command can be; hundreds of cuts need more room than that.
        const g = args.indexOf('-filter_complex')
        if (args[g + 1].length > 8000) {
          fs.writeFileSync(script, args[g + 1], 'utf8')
          args.splice(g, 2, '-filter_complex_script', script)
        }
        // Exports run in the background: let games and other apps go first.
        const { code, stderr } = await runFfmpeg(args, { signal: ctrl.signal, priority: os.constants.priority.PRIORITY_BELOW_NORMAL, onStdout })
        if (code === 0) return
        saveExportReport(code, stderr)
        throw new Error(explainFailure(stderr))
      }
      log('info', `export ${opts.format} started`)
      if (opts.format === 'gif') await run(buildPaletteArgs(full, input, palette))
      let lastPct = -1
      await run(
        buildExportArgs(full, input, staging, !!rec?.hasAudio, palette),
        (text) => {
          const m = /out_time_us=(\d+)/.exec(text) ?? /out_time_ms=(\d+)/.exec(text)
          if (!m) return
          const pct = Math.min(99, Math.round((Number(m[1]) / 1e6 / total) * 100))
          if (pct !== lastPct) {
            lastPct = pct
            send({ percent: pct, done: false, error: null, outputPath: null })
          }
        }
      )
      let name = `${base}.${opts.format}`
      for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `${base} (${n}).${opts.format}`
      const output = path.join(dir, name)
      fs.renameSync(staging, output)
      log('info', `exported → ${output}`)
      send({ percent: 100, done: true, error: null, outputPath: output })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      log('error', `export failed: ${msg}`)
      send({ percent: 0, done: true, error: msg === 'cancelled' ? 'Export cancelled' : msg, outputPath: null })
    } finally {
      for (const f of [staging, script, palette]) await fs.promises.rm(f, { force: true }).catch(() => undefined)
      jobs.delete(jobId)
      if (quitWhileExporting && !jobs.size) app.quit()
    }
  })()
  return { jobId }
}

/** Keeps the technical details of the last failed export, for support. Never shown in the app. */
function saveExportReport(code: number, stderr: string): void {
  try {
    fs.mkdirSync(logDir(), { recursive: true })
    fs.writeFileSync(path.join(logDir(), 'last-export-error.txt'), `Orbicap ${app.getVersion()} · code ${code}\n${stderr.slice(-20_000)}`)
  } catch {
    // Only a help for later; the export's own message matters more.
  }
}

/** Quitting would stop an export halfway, so ask first. */
async function confirmQuitWhileExporting(): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: 'Orbicap',
    message: 'A video is still being exported.',
    detail: 'If you quit now, the export stops and has to be started again. Your recording and edits are safe.',
    buttons: ['Keep exporting', 'Quit anyway'],
    defaultId: 0,
    cancelId: 0
  })
  if (response !== 1) return
  if (!jobs.size) return app.quit()
  // Each job cleans up after itself; the last one then quits the app.
  quitWhileExporting = true
  for (const job of jobs.values()) job.abort()
}

// ---------------------------------------------------------------------------
// App lifecycle

if (isPrimaryInstance) app.whenReady().then(() => {
  // Skipped for tests, which use a throwaway profile.
  const carriedOver = !process.env.NOVA_USER_DATA && carryOverSettings(app.getPath('appData'), app.getPath('userData'))
  const settings = loadSettings()
  if (carriedOver) log('info', 'carried over settings from the app\'s former name')
  // Chromium's spell checker downloads dictionaries from Google in the background. It isn't used.
  session.defaultSession.setSpellCheckerLanguages([])
  session.defaultSession.setSpellCheckerEnabled(false)
  handleMediaProtocol()
  installDisplayMediaHandler()
  registerIpc()

  // Automatically grant camera/microphone/screen permission requests from our own pages.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) =>
    cb(['media', 'display-capture', 'clipboard-sanitized-write'].includes(permission))
  )

  setShortcutHandler((action) => recorderCommand(action))
  onRecorderState(() => {
    setShortcutsRecording(isRecorderActive())
    finishQuitIfSaved()
  })
  applySettingsEffects(settings)
  settingsEvents.on('change', (next: Settings, prev: Settings) => {
    applySettingsEffects(next, prev)
    broadcast(IPC.settingsChanged, next)
  })
  libraryEvents.on('changed', () => getMainWindow()?.webContents.send(IPC.libChanged))
  libraryEvents.on('folder-restored', () => {
    log('info', 'the chosen save folder is available again')
    watchFolder()
    libraryEvents.emit('changed')
    void recoverOrphans()
  })
  watchFolder()
  // Rescue recordings left unfinished by a crash, power loss or forced shutdown.
  void recoverOrphans().then((n) => n && log('info', `recovered ${n} unfinished recording(s)`))
  void cleanUpExports().catch(() => undefined)

  // Closing the window to the tray destroys it, so a tray-only Orbicap uses as
  // little memory as possible. It's recreated (in a moment) when you open it again.
  onMainWindow((win) => {
    win.on('closed', () => {
      // It may have been closed while waiting for a new shortcut to be pressed.
      suspendShortcuts(false)
      if (quitting) return
      if (getSettings().general.minimizeToTray || isRecorderActive()) log('info', 'main window closed to the tray')
      else app.quit()
    })
  })
  // Started with Windows: stay in the tray until opened.
  if (!process.argv.includes('--hidden')) createMainWindow()
  createTray((cmd) => recorderCommand(cmd))
}).catch((err) => {
  // Never fail silently: say what went wrong instead of just not opening.
  log('error', `startup failed: ${String(err)}`)
  dialog.showErrorBox('Orbicap could not start', String(err instanceof Error ? err.message : err))
  app.exit(1)
})

// Our windows only ever show Orbicap's own pages.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-navigate', (e, url) => {
    const devUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
    if (!url.startsWith('file:') && !(devUrl && url.startsWith(devUrl))) e.preventDefault()
  })
})

app.on('before-quit', (e) => {
  if (mustSaveBeforeQuit() && !stoppingForQuit) {
    e.preventDefault()
    stoppingForQuit = true
    log('info', 'quit requested during a recording — saving it first')
    recorderCommand(getRecorderState().phase === 'countdown' ? 'cancelCountdown' : 'stop')
    // Never hang forever: quit anyway after 10 minutes (the unfinished file is recovered next start).
    quitFallback = setTimeout(() => app.quit(), 10 * 60 * 1000)
    return
  }
  if (jobs.size && !quitWhileExporting) {
    e.preventDefault()
    void confirmQuitWhileExporting()
    return
  }
  quitting = true
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  // Unfinished recordings are left on disk on purpose; recoverOrphans() rescues them next start.
})

// Orbicap keeps running in the tray when its windows are closed; quitting is explicit.
app.on('window-all-closed', () => {
  if (!getSettings().general.minimizeToTray && !isRecorderActive() && !getMainWindow()) app.quit()
})
