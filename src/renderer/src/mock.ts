// In-memory stand-in for the Electron preload API, used only when the UI runs in a
// plain browser (`npm run ui`). Electron always provides the real `window.nova`.
import { deepMerge } from '@shared/merge'
import { IDLE_STATE, type EditState, type NovaApi, type RecorderState, type Recording, type Settings } from '@shared/types'

function thumb(hue: number, kind: number): string {
  const c = document.createElement('canvas')
  c.width = 320
  c.height = 180
  const g = c.getContext('2d')!
  g.fillStyle = kind === 1 ? '#EEF3FF' : '#0B1426'
  g.fillRect(0, 0, 320, 180)
  g.fillStyle = `hsl(${hue} 90% 55%)`
  for (let i = 0; i < 6; i++) g.fillRect(30 + i * 44, 150 - (30 + ((i * 37) % 80)), 26, 30 + ((i * 37) % 80))
  g.fillStyle = kind === 1 ? '#0E1A2E' : '#2A3A58'
  g.fillRect(24, 20, 120, 14)
  return c.toDataURL('image/jpeg', 0.8)
}

export function installMock(): void {
  const listeners: Record<string, Array<(...a: unknown[]) => void>> = {}
  const on = (ch: string, cb: (...a: never[]) => void): (() => void) => {
    ;(listeners[ch] ??= []).push(cb as (...a: unknown[]) => void)
    return () => (listeners[ch] = listeners[ch].filter((x) => x !== cb))
  }
  const emit = (ch: string, ...a: unknown[]): void => listeners[ch]?.forEach((f) => f(...a))

  let settings: Settings = {
    capture: { mode: 'screen', displayId: '1', windowName: '', windowId: '', area: null, resolution: '1080p', fps: 60, countdown: 3 },
    audio: { micEnabled: true, micDeviceId: 'default', micVolume: 80, noiseSuppression: true, systemAudio: true, systemVolume: 65 },
    webcam: { enabled: true, deviceId: '', resolution: '720p', shape: 'circle', mirror: true, x: 78, y: 62, size: 17, frameColor: '#38CFFF' },
    general: { launchAtStartup: false, minimizeToTray: true, toolbar: 'recording', hideMainWhileRecording: true },
    recording: { hideToolbarFromCapture: true, rememberLast: true },
    output: { folder: 'C:\\Users\\You\\Videos\\Orbicap', container: 'webm-vp9', quality: 'high', naming: 'datetime' },
    appearance: { accent: '#1677FF', transparency: true, reduceMotion: false, compactToolbar: false, zoom: 1 },
    shortcuts: {
      toggleRecord: 'CommandOrControl+Shift+R',
      togglePause: 'CommandOrControl+Shift+P',
      screenshot: 'CommandOrControl+Shift+S',
      toggleMic: 'CommandOrControl+Shift+M',
      toggleCam: 'CommandOrControl+Shift+W',
      toggleToolbar: 'CommandOrControl+Shift+H'
    },
    advanced: { logging: false },
    tutorial: { start: false, editor: false }
  }
  const day = 86400000
  const now = Date.now()
  const sample = '/sample.webm'
  const edits = new Map<string, EditState>()
  let lastState: RecorderState = { ...IDLE_STATE }
  let recs: Recording[] = [
    ['Product demo — onboarding flow', 767, 0, 1080, 612e6, true, 210],
    ['API walkthrough — auth service', 1112, 1, 1440, 1.43e9, true, 190],
    ['Q4 roadmap review', 1930, 3, 1080, 1.12e9, true, 220],
    ['Analytics dashboard tour', 418, 5, 2160, 2.31e9, false, 200],
    ['Bug repro — checkout timeout', 161, 6, 1080, 128e6, false, 180],
    ['Design review — mobile nav', 1265, 8, 1440, 1.61e9, true, 230]
  ].map(([title, dur, d, h, size, cam, hue], i) => ({
    id: `${title}.webm`,
    title: title as string,
    createdAt: now - (d as number) * day - i * 3600000,
    durationSec: dur as number,
    width: Math.round(((h as number) * 16) / 9),
    height: h as number,
    fps: 60,
    sizeBytes: size as number,
    hasAudio: true,
    hasWebcam: cam as boolean,
    mode: 'screen' as const,
    edited: i === 1,
    thumbUrl: thumb(hue as number, i % 3),
    mediaUrl: sample
  }))

  const api: NovaApi = {
    platform: 'win32',
    app: {
      info: async () => ({ version: '1.1.1', store: false }),
      licenses: async () => 'Licenses are shown in the real app.',
      mediaAccess: async () => ({ microphone: 'unknown', camera: 'unknown' })
    },
    settings: {
      get: async () => settings,
      set: async (p) => {
        settings = deepMerge(settings, p)
        return settings
      },
      reset: async () => settings,
      onChange: (cb) => on('settings', cb),
      chooseFolder: async () => null
    },
    capture: {
      displays: async () => [{ id: '1', label: 'Display 1 — 2560 × 1440 (Primary)', bounds: { x: 0, y: 0, width: 1707, height: 960 }, scaleFactor: 1.5, primary: true }],
      sources: async (kind) =>
        kind === 'screen'
          ? [{ id: 'screen:1', name: 'Screen 1', kind, displayId: '1', thumbnail: '', appIcon: null }]
          : ['Visual Studio Code — nova-app', 'Microsoft Edge — Dashboard', 'Figma — Onboarding v3'].map((n, i) => ({ id: `window:${i}`, name: n, kind, displayId: '', thumbnail: '', appIcon: null })),
      select: async () => undefined,
      pickArea: async (displayId) => ({ x: 200, y: 120, width: 853, height: 480, displayId }),
      showAreaFrame: async () => undefined,
      screenshot: async () => null
    },
    files: {
      begin: async () => ({ token: 'mock' }),
      append: async (_t, c) => ({ bytes: c.byteLength, space: 'ok' as const }),
      finish: async () => recs[0],
      abort: async () => undefined
    },
    library: {
      list: async () => recs,
      get: async (id) => recs.find((r) => r.id === id) ?? null,
      rename: async (id, title) => {
        recs = recs.map((r) => (r.id === id ? { ...r, title } : r))
        return recs.find((r) => r.id === id)!
      },
      trash: async (id) => {
        recs = recs.filter((r) => r.id !== id)
      },
      reveal: async () => undefined,
      openFolder: async () => undefined,
      storage: async () => ({ folder: settings.output.folder, unavailable: null, freeBytes: 124.4e9, totalBytes: 512e9, recordingsBytes: 38.2e9 }),
      peaks: async (_id, n) => Array.from({ length: n }, (_, i) => Math.abs(Math.sin(i * 0.37) * 0.6 + Math.sin(i * 1.13) * 0.3)),
      getEdit: async (id) => edits.get(id) ?? null,
      saveEdit: async (id, e) => {
        if (e) edits.set(id, e)
        else edits.delete(id)
        recs = recs.map((r) => (r.id === id ? { ...r, edited: !!e } : r))
      },
      onChanged: (cb) => on('lib', cb)
    },
    editor: {
      export: async () => {
        let p = 0
        const t = setInterval(() => {
          p = Math.min(100, p + 10)
          emit('export', { jobId: 'j', percent: p, done: p >= 100, error: null, outputPath: p >= 100 ? 'C:\\out.mp4' : null })
          if (p >= 100) clearInterval(t)
        }, 300)
        return { jobId: 'j' }
      },
      cancelExport: async () => undefined,
      onProgress: (cb) => on('export', cb),
      revealPath: async () => undefined
    },
    recorder: {
      publish: (s) => {
        lastState = s
        emit('state', s)
      },
      onCommand: (cb) => on('cmd', cb),
      // In the preview the engine runs in the same page instead of its own window.
      command: (c) => void import('./recorder/engine').then((m) => m.engine.handleCommand(c)),
      getState: async () => lastState,
      ready: () => undefined,
      onState: (cb) => {
        const off = on('state', cb)
        const demo = new URLSearchParams(location.search).get('state')
        if (demo) cb({ ...IDLE_STATE, phase: demo as never, elapsedMs: 767000, micAvailable: true, camAvailable: true, camOn: true, micLevel: 0.5, outputSize: '1920 × 1080', bytesWritten: 612e6, countdown: 3 })
        return off
      },
      setToolbarVisible: () => undefined,
      setToolbarSize: () => undefined
    },
    win: { hideMain: () => undefined, showMain: () => undefined, openExternal: () => undefined, onNavigate: (cb) => on('nav', cb) },
    shortcuts: {
      status: async () => ({ toggleRecord: true, togglePause: true, screenshot: true, toggleMic: true, toggleCam: true, toggleToolbar: true }),
      suspend: async () => undefined
    },
    log: (l, m) => console.log(`[${l}] ${m}`)
  }
  ;(window as unknown as { nova: NovaApi }).nova = api
}
