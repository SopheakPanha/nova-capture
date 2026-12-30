import { app, desktopCapturer, screen, session, systemPreferences } from 'electron'
import fs from 'fs'
import path from 'path'
import type { AccessStatus, CaptureSource, DisplayInfo, MediaAccess } from '@shared/types'
import { allWindows, displayInfo } from './windows'
import { log } from './log'

let selected: { id: string } | null = null

export function listDisplays(): DisplayInfo[] {
  return screen.getAllDisplays().map((d, i) => displayInfo(d, i))
}

function ownWindowIds(): Set<string> {
  const ids = new Set<string>()
  for (const w of allWindows()) {
    try {
      ids.add(w.getMediaSourceId())
    } catch {
      // ignore windows that are closing
    }
  }
  return ids
}

export async function listSources(kind: 'screen' | 'window', thumbnails = true): Promise<CaptureSource[]> {
  // Thumbnails mean capturing every screen or window once; skip them when only names are needed.
  const sources = await desktopCapturer.getSources({
    types: [kind],
    thumbnailSize: thumbnails ? { width: 400, height: 225 } : { width: 0, height: 0 },
    fetchWindowIcons: thumbnails && kind === 'window'
  })
  const own = ownWindowIds()
  return sources
    .filter((s) => !own.has(s.id) && s.name.trim() !== '')
    .map((s) => ({
      id: s.id,
      name: s.name,
      kind,
      displayId: s.display_id,
      thumbnail: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
      appIcon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null
    }))
}

/** Remembers which source the next getDisplayMedia() call should capture. */
export function selectSource(id: string): void {
  selected = { id }
}

/** Answers the renderer's getDisplayMedia() with the source chosen in the Studio. */
export function installDisplayMediaHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
        const wanted = selected?.id
        const source = sources.find((s) => s.id === wanted)
        if (!source) {
          log('warn', `capture source ${wanted ?? '(none)'} is no longer available`)
          callback({})
          return
        }
        // Audio comes from each request itself, so the Studio preview (no audio) and the
        // recording (system audio on) can never pick up each other's choice.
        const audio = request.audioRequested && process.platform === 'win32' ? 'loopback' : undefined
        callback(audio ? { video: source, audio } : { video: source })
      } catch (err) {
        log('error', `display media handler: ${String(err)}`)
        callback({})
      }
    },
    { useSystemPicker: false }
  )
}

/** What Windows' privacy settings say about the microphone and camera. */
export function mediaAccess(): MediaAccess {
  const ask = (kind: 'microphone' | 'camera'): AccessStatus => {
    if (process.platform !== 'win32') return 'unknown'
    const s = systemPreferences.getMediaAccessStatus(kind)
    return s === 'restricted' ? 'denied' : s
  }
  return { microphone: ask('microphone'), camera: ask('camera') }
}

function stamp(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

/** Saves a full-resolution PNG of the display under the mouse cursor. */
export async function takeScreenshot(): Promise<string | null> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const size = {
    width: Math.round(display.size.width * display.scaleFactor),
    height: Math.round(display.size.height * display.scaleFactor)
  }
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size })
  const src = sources.find((s) => s.display_id === String(display.id)) ?? sources[0]
  if (!src || src.thumbnail.isEmpty()) return null
  const dir = path.join(app.getPath('pictures'), 'Orbicap')
  fs.mkdirSync(dir, { recursive: true })
  const base = path.join(dir, `Screenshot ${stamp()}`)
  let file = `${base}.png`
  // 'wx' refuses to replace a file: two screenshots in the same second are both kept.
  for (let n = 2; ; n++) {
    try {
      fs.writeFileSync(file, src.thumbnail.toPNG(), { flag: 'wx' })
      break
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      file = `${base} (${n}).png`
    }
  }
  log('info', `screenshot saved → ${file}`)
  return file
}
