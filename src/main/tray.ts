import { app, Menu, nativeImage, Tray } from 'electron'
import { formatClock, type RecorderState, type ShortcutAction, type ToolbarCommand } from '@shared/types'
import { getSettings } from './settings'
import { resourcePath, showMain } from './windows'

let tray: Tray | null = null
let last: RecorderState | null = null
let sendCommand: (cmd: ToolbarCommand | ShortcutAction) => void = () => {}

const icon = (recording: boolean): Electron.NativeImage =>
  nativeImage.createFromPath(resourcePath(recording ? 'tray-rec.png' : 'tray.png'))

/** Rebuilds the menu (its status line, or a changed shortcut). */
export function build(): void {
  if (!tray) return
  const keys = getSettings().shortcuts
  const s = last
  const active = s && (s.phase === 'recording' || s.phase === 'paused' || s.phase === 'countdown')
  const status = !s || s.phase === 'idle'
    ? 'Ready to record'
    : s.phase === 'paused'
      ? `Paused · ${formatClock(s.elapsedMs)}`
      : s.phase === 'recording'
        ? `Recording · ${formatClock(s.elapsedMs)}`
        : s.phase === 'saving'
          ? 'Saving recording…'
          : s.phase === 'countdown'
            ? `Starting in ${s.countdown}…`
            : 'Preparing…'

  const menu = Menu.buildFromTemplate([
    { label: 'Orbicap', enabled: false },
    { label: status, enabled: false },
    { type: 'separator' },
    { label: 'Show Orbicap', click: () => showMain() },
    active
      ? { label: 'Stop recording', accelerator: keys.toggleRecord, click: () => sendCommand('stop') }
      : { label: 'Start recording', accelerator: keys.toggleRecord, click: () => sendCommand('toggleRecord') },
    {
      label: s?.phase === 'paused' ? 'Resume recording' : 'Pause recording',
      enabled: s?.phase === 'recording' || s?.phase === 'paused',
      click: () => sendCommand(s?.phase === 'paused' ? 'resume' : 'pause')
    },
    { label: 'Take screenshot', accelerator: active ? keys.screenshot : undefined, click: () => sendCommand('screenshot') },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() }
  ])
  tray.setContextMenu(menu)
  tray.setToolTip(`Orbicap — ${status}`)
}

export function createTray(onCommand: (cmd: ToolbarCommand | ShortcutAction) => void): Tray {
  sendCommand = onCommand
  tray = new Tray(icon(false))
  tray.on('click', () => showMain())
  build()
  return tray
}

let lastRecording = false
let lastLabel = ''
export function updateTray(state: RecorderState): void {
  last = state
  const recording = state.phase === 'recording' || state.phase === 'countdown'
  if (tray && recording !== lastRecording) {
    tray.setImage(icon(recording))
    lastRecording = recording
  }
  // Rebuild the menu at most once per second (the label shows whole seconds).
  const label = `${state.phase}:${Math.floor(state.elapsedMs / 1000)}:${state.countdown}`
  if (label !== lastLabel) {
    lastLabel = label
    build()
  }
}
