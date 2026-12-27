import { app, BrowserWindow, screen } from 'electron'
import path from 'path'
import type { AreaRect, DisplayInfo } from '@shared/types'
import { getSettings } from './settings'

export function resourcePath(...parts: string[]): string {
  const base = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'resources')
    : path.join(app.getAppPath(), 'resources')
  return path.join(base, ...parts)
}

const preload = (): string => path.join(__dirname, '../preload/index.js')

function load(win: BrowserWindow, route: string): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) win.loadURL(`${devUrl}#${route}`)
  else win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: route })
}

/**
 * `throttle` lets Chromium slow a window down while it's hidden or minimized. Only the
 * recorder window, which must keep encoding while nobody looks at it, turns it off.
 */
const webPreferences = (throttle = true): Electron.WebPreferences => ({
  preload: preload(),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  backgroundThrottling: throttle,
  spellcheck: false
})

export function applyZoom(win: BrowserWindow | null): void {
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor(getSettings().appearance.zoom || 1)
}

// ---------------------------------------------------------------------------
// Main window

let mainWin: BrowserWindow | null = null
export const getMainWindow = (): BrowserWindow | null => (mainWin && !mainWin.isDestroyed() ? mainWin : null)

/** The main window is created when first needed and destroyed when closed to the tray, so it costs no memory there. */
export function createMainWindow(opts: { show: boolean } = { show: true }): BrowserWindow {
  // Never bigger than the screen: a 1080p laptop at 150% scaling only has 1280 × 672 to give.
  const work = screen.getPrimaryDisplay().workAreaSize
  const win = new BrowserWindow({
    width: Math.min(1440, work.width),
    height: Math.min(920, work.height),
    minWidth: Math.min(960, work.width),
    minHeight: Math.min(560, work.height),
    show: false,
    title: 'Nova Capture',
    backgroundColor: '#080F1F',
    icon: resourcePath('icon.png'),
    titleBarStyle: 'hidden',
    // Native Windows 11 caption buttons (with Snap Layouts) drawn over our own title bar.
    titleBarOverlay: process.platform === 'win32' ? { color: '#080F1F', symbolColor: '#C9D3E6', height: 40 } : undefined,
    webPreferences: webPreferences()
  })
  win.once('ready-to-show', () => {
    applyZoom(win)
    if (opts.show) win.show()
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  load(win, '/home')
  mainWin = win
  mainWindowListeners.forEach((fn) => fn(win))
  return win
}

const mainWindowListeners: Array<(win: BrowserWindow) => void> = []
/** Runs `fn` for every main window, including ones created later (after closing to the tray). */
export function onMainWindow(fn: (win: BrowserWindow) => void): void {
  mainWindowListeners.push(fn)
}

export function showMain(): void {
  const win = getMainWindow()
  if (!win) {
    createMainWindow({ show: true })
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// ---------------------------------------------------------------------------
// Recorder: a hidden window with no visible page that runs the recording engine.
// It exists only while recording, so idle Nova Capture uses no memory for it and every
// recording starts with a fresh, small process.

let recorderWin: BrowserWindow | null = null
export const getRecorderWindow = (): BrowserWindow | null =>
  recorderWin && !recorderWin.isDestroyed() ? recorderWin : null

export function createRecorderWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 320,
    height: 200,
    show: false,
    skipTaskbar: true,
    focusable: false,
    title: 'Nova Capture recorder',
    webPreferences: { ...webPreferences(false), autoplayPolicy: 'no-user-gesture-required' }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  load(win, '/recorder')
  recorderWin = win
  return win
}

export function destroyRecorderWindow(): void {
  const win = getRecorderWindow()
  recorderWin = null
  win?.destroy()
}

// ---------------------------------------------------------------------------
// Floating recording toolbar. It is excluded from screen capture with
// setContentProtection, so viewers never see it in the recording.
//
// Transparent parts of a window still catch clicks on Windows, so the window is
// sized to exactly fit the visible pill (the toolbar reports its content size).

let toolbarWin: BrowserWindow | null = null
let toolbarSize = { width: 620, height: 84 }
export const getToolbarWindow = (): BrowserWindow | null =>
  toolbarWin && !toolbarWin.isDestroyed() ? toolbarWin : null

export function createToolbarWindow(): BrowserWindow {
  const { width, height } = toolbarSize
  const work = screen.getPrimaryDisplay().workArea
  const win = new BrowserWindow({
    width,
    height,
    x: Math.round(work.x + (work.width - width) / 2),
    y: work.y + 16,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    title: 'Nova Capture toolbar',
    backgroundColor: '#00000000',
    // It must keep updating while other apps (a game) are in front.
    webPreferences: webPreferences(false)
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setContentProtection(getSettings().recording.hideToolbarFromCapture)
  load(win, '/toolbar')
  toolbarWin = win
  return win
}

export function destroyToolbarWindow(): void {
  const win = getToolbarWindow()
  toolbarWin = null
  win?.destroy()
}

export function setToolbarVisible(visible: boolean): void {
  const win = getToolbarWindow() ?? (visible ? createToolbarWindow() : null)
  if (!win) return
  if (visible) {
    applyToolbarBounds()
    if (win.webContents.isLoading()) win.once('ready-to-show', () => win.showInactive())
    else win.showInactive()
  } else {
    win.hide()
  }
}

/** Called by the toolbar with its content size in CSS pixels. */
export function setToolbarContentSize(cssWidth: number, cssHeight: number): void {
  const win = getToolbarWindow()
  if (!win || !(cssWidth > 0) || !(cssHeight > 0)) return
  const zoom = win.webContents.getZoomFactor() || 1
  toolbarSize = { width: Math.ceil(cssWidth * zoom), height: Math.ceil(cssHeight * zoom) }
  applyToolbarBounds()
}

export function applyToolbarBounds(): void {
  const win = getToolbarWindow()
  if (!win) return
  const { width, height } = toolbarSize
  const b = win.getBounds()
  if (b.width !== width || b.height !== height) {
    // Keep the toolbar centred on where the user dragged it, and on screen.
    const work = screen.getDisplayMatching(b).workArea
    const x = Math.round(b.x + b.width / 2 - width / 2)
    win.setBounds({
      x: Math.max(work.x, Math.min(work.x + work.width - width, x)),
      y: Math.max(work.y, Math.min(work.y + work.height - height, b.y)),
      width,
      height
    })
  }
  win.setContentProtection(getSettings().recording.hideToolbarFromCapture)
}

// ---------------------------------------------------------------------------
// Area picker: a transparent window over one display where the user drags a
// rectangle. After picking it can stay as a click-through frame while recording.

let areaWin: BrowserWindow | null = null
let areaResolve: ((r: AreaRect | null) => void) | null = null
let areaInitData: { mode: 'pick' | 'frame'; display: DisplayInfo; area: AreaRect | null } | null = null

/** The area window asks for its setup data once React has mounted (avoids a load-order race). */
export function getAreaInit(): typeof areaInitData {
  return areaInitData
}

export function displayInfo(d: Electron.Display, index: number): DisplayInfo {
  const w = Math.round(d.size.width * d.scaleFactor)
  const h = Math.round(d.size.height * d.scaleFactor)
  const primary = d.id === screen.getPrimaryDisplay().id
  return {
    id: String(d.id),
    label: `Display ${index + 1} — ${w} × ${h}${primary ? ' (Primary)' : ''}`,
    bounds: d.bounds,
    scaleFactor: d.scaleFactor,
    primary
  }
}

export function findDisplay(id: string): Electron.Display {
  return screen.getAllDisplays().find((d) => String(d.id) === id) ?? screen.getPrimaryDisplay()
}

function createAreaWindow(display: Electron.Display): BrowserWindow {
  const win = new BrowserWindow({
    ...display.bounds,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: webPreferences()
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setContentProtection(true)
  load(win, '/area')
  return win
}

function closeArea(): void {
  if (areaWin && !areaWin.isDestroyed()) areaWin.close()
  areaWin = null
}

export function pickArea(displayId: string): Promise<AreaRect | null> {
  closeArea()
  areaResolve?.(null)
  const display = findDisplay(displayId)
  const info = displayInfo(display, screen.getAllDisplays().indexOf(display))
  areaInitData = { mode: 'pick', display: info, area: getSettings().capture.area }
  const win = createAreaWindow(display)
  areaWin = win
  win.webContents.once('did-finish-load', () => {
    win.setBounds(display.bounds)
    win.show()
    win.focus()
  })
  let resolveThis: (r: AreaRect | null) => void = () => {}
  const result = new Promise<AreaRect | null>((resolve) => (resolveThis = resolve))
  areaResolve = resolveThis
  win.on('closed', () => {
    if (areaWin === win) areaWin = null
    // Only cancel this picker's own request, never a newer one.
    if (areaResolve === resolveThis) {
      areaResolve = null
      resolveThis(null)
    }
  })
  return result
}

export function finishAreaPick(rect: AreaRect | null): void {
  const r = areaResolve
  areaResolve = null
  closeArea()
  r?.(rect)
}

/** Shows (or hides with null) a dashed click-through frame around the area being recorded. */
export function showAreaFrame(area: AreaRect | null): void {
  closeArea()
  if (!area) return
  const display = findDisplay(area.displayId)
  const info = displayInfo(display, screen.getAllDisplays().indexOf(display))
  areaInitData = { mode: 'frame', display: info, area }
  const win = createAreaWindow(display)
  areaWin = win
  win.setIgnoreMouseEvents(true)
  win.setFocusable(false)
  win.webContents.once('did-finish-load', () => {
    win.setBounds(display.bounds)
    win.showInactive()
  })
}

export function allWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
}
