// The main process side of recording. The engine itself runs in a hidden recorder window
// (src/renderer/src/recorder) that exists only while recording; this module creates it,
// routes commands to it, and keeps the last known state for the app, toolbar and tray.
//
// Keeping the engine out of the main window means the main window can be closed to the
// tray (freeing its memory) or throttled while you play, without touching the recording.
import { ipcMain, powerSaveBlocker } from 'electron'
import { IDLE_STATE, IPC, type RecorderCommand, type RecorderState } from '@shared/types'
import {
  createRecorderWindow,
  destroyRecorderWindow,
  destroyToolbarWindow,
  getMainWindow,
  getRecorderWindow,
  getToolbarWindow,
  onMainWindow,
  setToolbarVisible,
  showAreaFrame,
  showMain
} from './windows'
import { takeScreenshot } from './capture'
import { updateTray } from './tray'
import { log } from './log'
import { recoverOrphans, releaseAllPending } from './library'

let state: RecorderState = { ...IDLE_STATE }
let engineReady = false
let waiting: Array<() => void> = []
let closeTimer: NodeJS.Timeout | null = null
const listeners = new Set<(s: RecorderState) => void>()

/** How long an idle recorder window is kept in case another recording follows straight away. */
export const RECORDER_LINGER_MS = 4000

export const getRecorderState = (): RecorderState => state
export const isRecorderActive = (): boolean => !['idle', 'error'].includes(state.phase)
export function onRecorderState(fn: (s: RecorderState) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Fields that change several times a second while recording. */
const TICKING: Array<keyof RecorderState> = ['elapsedMs', 'micLevel', 'bytesWritten']
function onlyTicked(a: RecorderState, b: RecorderState): boolean {
  for (const k of Object.keys(b) as Array<keyof RecorderState>) {
    if (TICKING.includes(k)) continue
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false
  }
  return true
}

function setState(next: RecorderState): void {
  const prev = state
  state = next
  getToolbarWindow()?.webContents.send(IPC.recState, next)
  // A hidden main window only needs real changes, not the clock ticking 5 times a second.
  const main = getMainWindow()
  if (main && (main.isVisible() || !onlyTicked(prev, next))) main.webContents.send(IPC.recState, next)
  updateTray(next)
  keepAwake(['countdown', 'recording', 'saving'].includes(next.phase))
  for (const l of listeners) l(next)
  if (isRecorderActive()) cancelClose()
  else scheduleClose()
}

/** While recording, the PC doesn't sleep and the screen doesn't turn off (which would record black). */
let awake: number | null = null
function keepAwake(on: boolean): void {
  if (on && awake === null) awake = powerSaveBlocker.start('prevent-display-sleep')
  else if (!on && awake !== null) {
    powerSaveBlocker.stop(awake)
    awake = null
  }
}

function cancelClose(): void {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = null
}

/** Frees the recorder (and the toolbar) once a recording is over. */
function scheduleClose(): void {
  cancelClose()
  if (!getRecorderWindow() && !getToolbarWindow()) return
  closeTimer = setTimeout(() => {
    closeTimer = null
    if (isRecorderActive()) return
    engineReady = false
    destroyRecorderWindow()
    destroyToolbarWindow()
  }, RECORDER_LINGER_MS)
}

function ensureEngine(): Promise<void> {
  cancelClose()
  if (getRecorderWindow() && engineReady) return Promise.resolve()
  if (!getRecorderWindow()) {
    engineReady = false
    const win = createRecorderWindow()
    const id = win.webContents.id
    win.webContents.on('render-process-gone', (_e, details) => void onEngineGone(id, details.reason))
    // Windows is signing out or shutting down: save what we can. Anything cut off is recovered next start.
    win.on('session-end', () => {
      if (isRecorderActive()) toEngine('stop')
    })
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting = waiting.filter((w) => w !== done)
      reject(new Error('The recorder did not start. Please try again.'))
    }, 20_000)
    const done = (): void => {
      clearTimeout(timer)
      resolve()
    }
    waiting.push(done)
  })
}

async function onEngineGone(webContentsId: number, reason: string): Promise<void> {
  const win = getRecorderWindow()
  if (win && win.webContents.id !== webContentsId) return
  log('error', `recorder process ended (${reason})`)
  const wasRecording = isRecorderActive()
  engineReady = false
  destroyRecorderWindow()
  setToolbarVisible(false)
  void showAreaFrame(null)
  if (!wasRecording) {
    setState({ ...IDLE_STATE })
    return
  }
  // Keep what was recorded: close the half-written file and add it to the Library.
  await releaseAllPending()
  const n = await recoverOrphans().catch(() => 0)
  showMain()
  setState({
    ...IDLE_STATE,
    phase: 'error',
    errorTitle: 'Recording stopped',
    error: n
      ? 'Recording stopped unexpectedly. What was recorded until then is saved in your Library.'
      : 'Recording stopped unexpectedly. Please try again.'
  })
}

function toEngine(cmd: RecorderCommand): void {
  const win = getRecorderWindow()
  if (win && engineReady) win.webContents.send(IPC.recCommandToEngine, cmd)
}

async function start(): Promise<void> {
  // Show "preparing" right away: the Studio lets go of the camera and screen previews.
  setState({ ...IDLE_STATE, phase: 'preparing' })
  try {
    await ensureEngine()
    toEngine('start')
  } catch (err) {
    log('error', String(err))
    setState({ ...IDLE_STATE, phase: 'error', error: err instanceof Error ? err.message : String(err) })
  }
}

/** Every command from the app, the toolbar, the tray and global shortcuts arrives here. */
export function recorderCommand(cmd: RecorderCommand): void {
  switch (cmd) {
    case 'openMain':
      showMain()
      return
    case 'toggleToolbar': {
      const tb = getToolbarWindow()
      if (isRecorderActive()) setToolbarVisible(!(tb && tb.isVisible()))
      return
    }
    case 'dismiss':
      if (state.phase === 'error' || state.lastSaved) {
        toEngine('dismiss')
        setState({ ...IDLE_STATE })
      }
      return
    case 'start':
      if (!isRecorderActive()) void start()
      return
    case 'toggleRecord':
      if (!isRecorderActive()) void start()
      else toEngine(cmd)
      return
    case 'screenshot':
      if (!isRecorderActive()) {
        void takeScreenshot()
          .then((file) => file && setState({ ...state, screenshotAt: Date.now() }))
          .catch((err) => log('error', `screenshot failed: ${String(err)}`))
        return
      }
      toEngine(cmd)
      return
    default:
      toEngine(cmd)
  }
}

export function registerRecorderIpc(): void {
  ipcMain.on(IPC.recCommand, (_e, cmd: RecorderCommand) => recorderCommand(cmd))
  ipcMain.handle(IPC.recGetState, () => state)
  ipcMain.on(IPC.recReady, (e) => {
    if (e.sender !== getRecorderWindow()?.webContents) return
    engineReady = true
    const w = waiting
    waiting = []
    w.forEach((fn) => fn())
  })
  ipcMain.on(IPC.recPublish, (e, next: RecorderState) => {
    if (e.sender !== getRecorderWindow()?.webContents) return
    setState(next)
  })
  // A main window that was hidden (or just created) catches up when it appears.
  onMainWindow((win) => win.on('show', () => win.webContents.send(IPC.recState, state)))
}
