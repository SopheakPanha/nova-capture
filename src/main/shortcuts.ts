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
let lastSettings: Settings | null = null
let handler: (action: ShortcutAction) => void = () => {}

export function setShortcutHandler(fn: (action: ShortcutAction) => void): void {
  handler = fn
}

export function registerShortcuts(settings: Settings): Record<ShortcutAction, boolean> {
  lastSettings = settings
  globalShortcut.unregisterAll()
  const next = { ...status }
  for (const [action, acc] of Object.entries(settings.shortcuts) as Array<[ShortcutAction, string]>) {
    next[action] = false
    if (suspended || !acc) continue
    try {
      next[action] = globalShortcut.register(acc, () => handler(action))
      if (!next[action]) log('warn', `shortcut ${acc} is already used by another app`)
    } catch (err) {
      log('warn', `invalid shortcut ${acc}: ${String(err)}`)
    }
  }
  status = next
  return status
}

export function shortcutStatus(): Record<ShortcutAction, boolean> {
  return status
}

/** Temporarily releases all shortcuts so the Settings screen can record a new key combination. */
export function suspendShortcuts(value: boolean): void {
  suspended = value
  if (value) globalShortcut.unregisterAll()
  else if (lastSettings) registerShortcuts(lastSettings)
}
