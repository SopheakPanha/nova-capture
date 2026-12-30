import { app } from 'electron'
import { EventEmitter } from 'events'
import fs from 'fs'
import path from 'path'
import type { DeepPartial, Settings } from '@shared/types'
import { deepMerge, sanitize } from '@shared/merge'

export { deepMerge }

export function defaultSettings(): Settings {
  return {
    capture: {
      mode: 'screen',
      displayId: '',
      windowName: '',
      windowId: '',
      area: null,
      resolution: '1080p',
      fps: 60,
      countdown: 3
    },
    audio: {
      micEnabled: true,
      micDeviceId: 'default',
      micVolume: 80,
      noiseSuppression: true,
      systemAudio: true,
      systemVolume: 65
    },
    webcam: {
      // Off until someone turns it on: a first recording should never show a face by surprise.
      enabled: false,
      deviceId: '',
      resolution: '720p',
      shape: 'circle',
      mirror: true,
      x: 78,
      y: 62,
      size: 17,
      frameColor: '#38CFFF'
    },
    general: {
      launchAtStartup: false,
      minimizeToTray: true,
      toolbar: 'recording',
      hideMainWhileRecording: true
    },
    recording: {
      hideToolbarFromCapture: true,
      rememberLast: true
    },
    output: {
      folder: path.join(app.getPath('videos'), 'Orbicap'),
      container: 'auto',
      quality: 'high',
      naming: 'datetime'
    },
    appearance: {
      accent: '#1677FF',
      transparency: true,
      reduceMotion: false,
      compactToolbar: false,
      zoom: 1
    },
    shortcuts: {
      toggleRecord: 'CommandOrControl+Shift+R',
      togglePause: 'CommandOrControl+Shift+P',
      screenshot: 'CommandOrControl+Shift+S',
      toggleMic: 'CommandOrControl+Shift+M',
      toggleCam: 'CommandOrControl+Shift+W',
      toggleToolbar: 'CommandOrControl+Shift+H'
    },
    advanced: {
      logging: false
    },
    tutorial: {
      start: false,
      editor: false
    }
  }
}

/**
 * Bumped when a default changes in a way existing settings files should pick up.
 * 2: the recording format default moved from VP9 (encoded on the CPU) to 'auto', which
 *    uses the graphics card's H.264 encoder — far lighter while gaming.
 */
export const SETTINGS_VERSION = 2

/** Upgrades settings saved by an older version. Exported for tests. */
export function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  const version = typeof raw.version === 'number' ? raw.version : 1
  if (version < 2) {
    const output = raw.output as Record<string, unknown> | undefined
    // Only the old default moves; a format someone picked on purpose stays.
    if (output && (output.container === 'webm-vp9' || output.container === undefined)) {
      return { ...raw, output: { ...output, container: 'auto' } }
    }
  }
  return raw
}

export const settingsEvents = new EventEmitter()
let current: Settings | null = null

function filePath(): string {
  return path.join(app.getPath('userData'), 'settings.json')
}

function save(s: Settings): void {
  const file = filePath()
  const tmp = file + '.tmp'
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify({ version: SETTINGS_VERSION, ...s }, null, 2), 'utf8')
    fs.renameSync(tmp, file)
  } catch (err) {
    console.error('[settings] could not save', err)
  }
}

export function loadSettings(): Settings {
  const defaults = defaultSettings()
  let loaded: Settings = defaults
  try {
    const raw = JSON.parse(fs.readFileSync(filePath(), 'utf8'))
    loaded = sanitize(defaults, raw && typeof raw === 'object' ? migrate(raw) : raw) as Settings
  } catch {
    // First run or unreadable file: use defaults.
  }
  if (!loaded.recording.rememberLast) {
    // Start each session from the defaults for the studio choices.
    loaded = { ...loaded, capture: defaults.capture, audio: defaults.audio, webcam: defaults.webcam }
  }
  current = loaded
  save(loaded)
  return loaded
}

export function getSettings(): Settings {
  return current ?? loadSettings()
}

export function updateSettings(patch: DeepPartial<Settings>): Settings {
  const prev = getSettings()
  const next = sanitize(defaultSettings(), deepMerge(prev, patch)) as Settings
  current = next
  save(next)
  settingsEvents.emit('change', next, prev)
  return next
}

/**
 * Back to the defaults, except the save folder: the Library shows what's in that folder, so
 * changing it would make every recording seem to disappear.
 */
export function resetSettings(): Settings {
  const prev = getSettings()
  const defaults = defaultSettings()
  const next = { ...defaults, output: { ...defaults.output, folder: prev.output.folder }, tutorial: prev.tutorial }
  current = next
  save(next)
  settingsEvents.emit('change', next, prev)
  return next
}
