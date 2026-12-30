import { globalShortcut } from 'electron'
import type { Settings, ShortcutAction } from '@shared/types'
import { log } from './log'

let status: Record<ShortcutAction, boolean> = {
  toggleRecord: false,
  togglePause: false,
  screenshot: false,
  toggleMic: false,
  toggleCam: false,
  toggleToolbar: false
}
let suspended = false
let recording = false
let current: Settings | null = null
let handler: (action: ShortcutAction) => void = () => {}

/**
 * A global shortcut takes the keys away from every other app (Ctrl+Shift+S is "Save as" in
 * many of them). So only starting a recording is held all the time; the rest are taken
 * while recording and given back afterwards.
 */
const ALWAYS: ShortcutAction[] = ['toggleRecord']

export function setShortcutHandler(fn: (action: ShortcutAction) => void): void {
  handler = fn
}

function apply(): void {
  globalShortcut.unregisterAll()
  if (!current || suspended) return
  for (const [action, acc] of Object.entries(current.shortcuts) as Array<[ShortcutAction, string]>) {
    status[action] = false
    if (!acc) continue
    try {
      status[action] = globalShortcut.register(acc, () => handler(action))
      if (!status[action]) log('warn', `shortcut ${acc} is already used by another app`)
      // Registering it for a moment shows whether another app has it; then let go again.
      else if (!recording && !ALWAYS.includes(action)) globalShortcut.unregister(acc)
    } catch (err) {
      log('warn', `invalid shortcut ${acc}: ${String(err)}`)
    }
  }
}

export function registerShortcuts(settings: Settings): void {
  current = settings
  apply()
}

/** Takes or releases the shortcuts that are only useful during a recording. */
export function setShortcutsRecording(value: boolean): void {
  if (value === recording) return
  recording = value
  apply()
}

/** False for a shortcut that another app is using. */
export function shortcutStatus(): Record<ShortcutAction, boolean> {
  return { ...status }
}

/** Temporarily releases all shortcuts so the Settings screen can record a new key combination. */
export function suspendShortcuts(value: boolean): void {
  if (value === suspended) return
  suspended = value
  apply()
}
