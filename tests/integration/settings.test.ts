// Loading and saving settings.json, including damaged or hand-edited files.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('electron', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-settings-'))
  return { app: { getPath: (name: string) => path.join(root, name) } }
})

const { app } = await import('electron')
const settings = await import('../../src/main/settings')

const file = (): string => path.join(app.getPath('userData'), 'settings.json')
const write = (data: string): void => {
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  fs.writeFileSync(file(), data)
}
/** The saved file, without its format version number. */
const onDisk = () => {
  const { version, ...rest } = JSON.parse(fs.readFileSync(file(), 'utf8'))
  expect(version).toBe(settings.SETTINGS_VERSION)
  return rest
}

beforeEach(() => fs.rmSync(file(), { force: true }))

describe('upgrading from an older version', () => {
  test('the old VP9 default becomes Automatic (hardware H.264)', () => {
    write(JSON.stringify({ output: { container: 'webm-vp9', quality: 'max' } }))
    const s = settings.loadSettings()
    expect(s.output.container).toBe('auto')
    expect(s.output.quality).toBe('max')
  })

  test('a format picked on purpose is kept', () => {
    write(JSON.stringify({ output: { container: 'mp4' } }))
    expect(settings.loadSettings().output.container).toBe('mp4')
  })

  test('happens once: choosing VP9 again after upgrading sticks', () => {
    write(JSON.stringify({ version: 2, output: { container: 'webm-vp9' } }))
    expect(settings.loadSettings().output.container).toBe('webm-vp9')
  })

  test('new installs default to Automatic', () => {
    expect(settings.defaultSettings().output.container).toBe('auto')
  })
})

describe('loading', () => {
  test('first run uses the defaults and saves them', () => {
    const s = settings.loadSettings()
    expect(s).toEqual(settings.defaultSettings())
    expect(onDisk()).toEqual(s)
  })

  test('a corrupted file falls back to the defaults instead of crashing', () => {
    write('{ this is not json')
    expect(settings.loadSettings()).toEqual(settings.defaultSettings())
  })

  test('keeps valid choices, fixes wrong types and drops unknown keys', () => {
    write(JSON.stringify({ capture: { mode: 'window', fps: 'sixty' }, hacked: true, audio: { micVolume: 42 } }))
    const s = settings.loadSettings()
    expect(s.capture.mode).toBe('window')
    expect(s.capture.fps).toBe(60)
    expect(s.audio.micVolume).toBe(42)
    expect(s.audio.systemAudio).toBe(true)
    expect('hacked' in s).toBe(false)
  })

  test('with "remember last-used settings" off, studio choices reset on start', () => {
    write(JSON.stringify({ recording: { rememberLast: false }, capture: { mode: 'area', resolution: '4K' }, appearance: { accent: '#7B61FF' } }))
    const s = settings.loadSettings()
    expect(s.capture.mode).toBe('screen')
    expect(s.capture.resolution).toBe('1080p')
    // Other preferences are still kept.
    expect(s.appearance.accent).toBe('#7B61FF')
  })
})

describe('saving', () => {
  test('updates merge into the current settings and are written to disk', () => {
    settings.loadSettings()
    const s = settings.updateSettings({ webcam: { shape: 'rounded' }, shortcuts: { screenshot: 'F9' } })
    expect(s.webcam.shape).toBe('rounded')
    expect(s.webcam.mirror).toBe(true)
    expect(s.shortcuts.screenshot).toBe('F9')
    expect(s.shortcuts.toggleRecord).toBe('CommandOrControl+Shift+R')
    expect(onDisk().webcam.shape).toBe('rounded')
  })

  test('tells the rest of the app what changed', () => {
    settings.loadSettings()
    const seen = vi.fn()
    settings.settingsEvents.once('change', seen)
    settings.updateSettings({ capture: { fps: 30 } })
    const [next, prev] = seen.mock.calls[0]
    expect(prev.capture.fps).toBe(60)
    expect(next.capture.fps).toBe(30)
  })

  test('reset restores every default', () => {
    settings.loadSettings()
    settings.updateSettings({ capture: { countdown: 10 }, appearance: { zoom: 1.25 } })
    expect(settings.resetSettings()).toEqual(settings.defaultSettings())
    expect(onDisk()).toEqual(settings.defaultSettings())
  })

  test('reset keeps the save folder, so recordings stay in the Library', () => {
    settings.updateSettings({ output: { folder: '/tmp/my videos', quality: 'max' }, webcam: { frameColor: '#FF0000' } })
    const s = settings.resetSettings()
    expect(s.output).toMatchObject({ folder: '/tmp/my videos', quality: 'high' })
    expect(s.webcam.frameColor).toBe('#38CFFF')
  })
})

test('new users start with the webcam off and the microphone on', () => {
  const d = settings.defaultSettings()
  expect(d.webcam.enabled).toBe(false)
  expect(d.audio.micEnabled).toBe(true)
})

test('someone who already uses the webcam keeps it on after updating', () => {
  write(JSON.stringify({ version: 2, webcam: { enabled: true } }))
  expect(settings.loadSettings().webcam.enabled).toBe(true)
})
