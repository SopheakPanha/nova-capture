import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { deepMerge } from '@shared/merge'
import type { DeepPartial, Recording, RecorderState, Settings, StorageInfo } from '@shared/types'
import { recorder } from './recorder/client'

// ---------------------------------------------------------------------------
// Settings

interface SettingsCtx {
  settings: Settings
  update: (patch: DeepPartial<Settings>) => void
  replace: (s: Settings) => void
}

const SettingsContext = createContext<SettingsCtx | null>(null)

export function SettingsProvider({ initial, children }: { initial: Settings; children: ReactNode }): ReactElement {
  const [settings, setSettings] = useState(initial)
  const latest = useRef(initial)

  useEffect(
    () =>
      window.nova.settings.onChange((s) => {
        latest.current = s
        setSettings(s)
      }),
    []
  )

  const update = useCallback((patch: DeepPartial<Settings>) => {
    // Update instantly for responsive controls, then persist.
    const next = deepMerge(latest.current, patch)
    latest.current = next
    setSettings(next)
    void window.nova.settings.set(patch)
  }, [])

  const replace = useCallback((s: Settings) => {
    latest.current = s
    setSettings(s)
  }, [])

  const value = useMemo(() => ({ settings, update, replace }), [settings, update, replace])
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useSettings(): SettingsCtx {
  const ctx = useContext(SettingsContext)
  if (!ctx) throw new Error('useSettings must be used inside SettingsProvider')
  return ctx
}

// ---------------------------------------------------------------------------
// Navigation

export type Route =
  | { name: 'home' }
  | { name: 'studio' }
  | { name: 'library' }
  | { name: 'editor'; id?: string }
  | { name: 'settings'; section?: string }

export type TourName = 'start' | 'editor'

interface NavCtx {
  route: Route
  go: (r: Route) => void
  lastEditorId: string | undefined
  /** A recording got a new id (renaming changes its file name). */
  renamed: (from: string, to: string) => void
  /** The tutorial being shown, if any. */
  tour: TourName | null
  setTour: (t: TourName | null) => void
  /** The "allow your microphone and camera" window, and what to do after it. */
  access: { onContinue?: () => void } | null
  setAccess: (a: { onContinue?: () => void } | null) => void
}

const NavContext = createContext<NavCtx | null>(null)

export function NavProvider({ children }: { children: ReactNode }): ReactElement {
  const [route, setRoute] = useState<Route>({ name: 'home' })
  const [lastEditorId, setLastEditorId] = useState<string | undefined>()
  const go = useCallback((r: Route) => {
    if (r.name === 'editor' && r.id) setLastEditorId(r.id)
    setRoute(r)
  }, [])
  const [tour, setTour] = useState<TourName | null>(null)
  const [access, setAccess] = useState<NavCtx['access']>(null)
  const renamed = useCallback((from: string, to: string) => setLastEditorId((id) => (id === from ? to : id)), [])
  const value = useMemo(() => ({ route, go, lastEditorId, renamed, tour, setTour, access, setAccess }), [route, go, lastEditorId, renamed, tour, access])
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>
}

export function useNav(): NavCtx {
  const ctx = useContext(NavContext)
  if (!ctx) throw new Error('useNav must be used inside NavProvider')
  return ctx
}

/**
 * Runs `start` unless Windows is blocking a device this recording is meant to use. In that
 * case it asks first, instead of making a video with no voice.
 */
export function useGuardedStart(): (start: () => void) => void {
  const { settings } = useSettings()
  const { setAccess } = useNav()
  return useCallback(
    (start) => {
      void window.nova.app
        .mediaAccess()
        .catch(() => null)
        .then((a) => {
          const blocked = (settings.audio.micEnabled && a?.microphone === 'denied') || (settings.webcam.enabled && a?.camera === 'denied')
          if (!blocked) return start()
          setAccess({
            onContinue: () => {
              setAccess(null)
              start()
            }
          })
        })
    },
    [settings.audio.micEnabled, settings.webcam.enabled, setAccess]
  )
}

// ---------------------------------------------------------------------------
// Data hooks

export function useRecorder(): RecorderState {
  const [state, setState] = useState(recorder.state)
  useEffect(() => recorder.subscribe(setState), [])
  return state
}

export function useRecordings(): { recordings: Recording[]; loading: boolean; refresh: () => void } {
  const [recordings, setRecordings] = useState<Recording[]>([])
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(() => {
    window.nova.library
      .list()
      .then((r) => setRecordings(r))
      .catch(() => setRecordings([]))
      .finally(() => setLoading(false))
  }, [])
  useEffect(() => {
    refresh()
    return window.nova.library.onChanged(refresh)
  }, [refresh])
  return { recordings, loading, refresh }
}

export function useStorage(): StorageInfo | null {
  const [info, setInfo] = useState<StorageInfo | null>(null)
  useEffect(() => {
    const load = (): void => void window.nova.library.storage().then(setInfo).catch(() => undefined)
    load()
    return window.nova.library.onChanged(load)
  }, [])
  return info
}

export interface Devices {
  mics: MediaDeviceInfo[]
  cams: MediaDeviceInfo[]
  /** False until the user has granted access at least once (labels are hidden before that). */
  labelled: boolean
  refresh: () => void
}

export function useDevices(): Devices {
  const [list, setList] = useState<MediaDeviceInfo[]>([])
  const refresh = useCallback(() => {
    navigator.mediaDevices
      ?.enumerateDevices()
      .then(setList)
      .catch(() => setList([]))
  }, [])
  useEffect(() => {
    refresh()
    navigator.mediaDevices?.addEventListener('devicechange', refresh)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', refresh)
  }, [refresh])
  return {
    mics: list.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications'),
    cams: list.filter((d) => d.kind === 'videoinput'),
    labelled: list.some((d) => d.label),
    refresh
  }
}

export function deviceLabel(d: MediaDeviceInfo, fallback: string): string {
  if (d.deviceId === 'default') return `Default — ${d.label.replace(/^Default - /, '') || fallback}`
  return d.label || fallback
}
