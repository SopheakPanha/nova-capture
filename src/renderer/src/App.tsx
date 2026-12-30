import { useCallback, useEffect, useState, type ReactElement } from 'react'
import { formatBytes, formatClock, formatDuration, shortcutText } from '@shared/types'
import { Icon, Logo, type IconName } from './components/Icon'
import { Dialog, Toast } from './components/controls'
import { AccessDialog } from './components/Access'
import { Tour } from './components/Tour'
import { recorder } from './recorder/client'
import { useNav, useRecorder, useSettings, useStorage, type Route } from './state'
import { Home } from './screens/Home'
import { Studio } from './screens/Studio'
import { Library } from './screens/Library'
import { Editor } from './screens/Editor'
import { SettingsScreen } from './screens/Settings'

const NAV: Array<{ name: Route['name']; label: string; icon: IconName }> = [
  { name: 'home', label: 'Home', icon: 'home' },
  { name: 'studio', label: 'Record', icon: 'record' },
  { name: 'library', label: 'Library', icon: 'library' },
  { name: 'editor', label: 'Editor', icon: 'editor' },
  { name: 'settings', label: 'Settings', icon: 'settings' }
]

function Sidebar(): ReactElement {
  const { route, go, lastEditorId } = useNav()
  const { settings } = useSettings()
  const rec = useRecorder()
  const storage = useStorage()
  const active = rec.phase === 'recording' || rec.phase === 'paused'
  const used = storage && storage.totalBytes ? 1 - storage.freeBytes / storage.totalBytes : 0
  const recShare = storage && storage.totalBytes ? storage.recordingsBytes / storage.totalBytes : 0

  return (
    <nav className="sidebar" aria-label="Main">
      {NAV.map((n) => (
        <button
          key={n.name}
          className="nav t"
          data-tour={n.name}
          aria-current={route.name === n.name ? 'page' : undefined}
          onClick={() => go(n.name === 'editor' ? { name: 'editor', id: lastEditorId } : ({ name: n.name } as Route))}
        >
          <Icon name={n.icon} />
          {n.label}
          {n.name === 'studio' && active && <span className="rec-dot" aria-label="Recording" />}
        </button>
      ))}

      <div style={{ flex: 1, minHeight: 24 }} />

      {active && (
        <div className="glass" style={{ padding: 12, display: 'flex', alignItems: 'center', gap: 10, borderColor: 'rgba(217,48,74,.4)' }}>
          <span className={rec.phase === 'recording' ? 'blink' : ''} style={{ width: 9, height: 9, borderRadius: '50%', background: rec.phase === 'recording' ? 'var(--red-2)' : 'var(--amber)' }} />
          <span className="num" style={{ fontWeight: 600, flex: 1 }}>{formatClock(rec.elapsedMs)}</span>
          <button className="icon-btn btn-rec" style={{ width: 30, height: 30, borderRadius: 8 }} aria-label="Stop recording" onClick={() => recorder.stop()}>
            <Icon name="stop" size={12} />
          </button>
        </div>
      )}

      {storage && (
        <div className="glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, borderRadius: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
            <Icon name="drive" size={16} style={{ color: 'var(--muted-2)' }} />
            Storage
          </div>
          <div
            role="img"
            aria-label={`${formatBytes(storage.freeBytes)} free of ${formatBytes(storage.totalBytes)}`}
            style={{ height: 6, borderRadius: 6, background: 'rgba(140,175,255,.12)', display: 'flex', overflow: 'hidden' }}
          >
            <span style={{ width: `${recShare * 100}%`, background: 'var(--cyan)', minWidth: recShare > 0 ? 3 : 0 }} />
            <span style={{ width: `${Math.max(0, used - recShare) * 100}%`, background: '#3D5A8C' }} />
          </div>
          <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>
            {formatBytes(storage.freeBytes)} free of {formatBytes(storage.totalBytes)}
            <br />
            <span style={{ color: 'var(--cyan)' }}>●</span> Recordings {formatBytes(storage.recordingsBytes)}
          </div>
        </div>
      )}
      <div style={{ padding: '10px 4px 2px', fontSize: 12, color: 'var(--muted-2)' }}>
        Press <kbd className="kbd-inline">{shortcutText(settings.shortcuts.toggleRecord)}</kbd> anywhere to record
      </div>
    </nav>
  )
}

/** Shown while the chosen save folder can't be used and recordings go somewhere else. */
function FolderBanner(): ReactElement | null {
  const storage = useStorage()
  const { go } = useNav()
  if (!storage?.unavailable) return null
  return (
    <div role="status" className="folder-banner">
      <Icon name="warning" size={18} style={{ color: 'var(--amber)', flexShrink: 0 }} />
      <span style={{ flex: '1 1 320px', minWidth: 0 }}>
        <b>Your save folder isn’t available:</b> {storage.unavailable}. Until it’s back, recordings are saved to {storage.folder}.
      </span>
      <button className="btn btn-sm t" onClick={() => go({ name: 'settings', section: 'storage' })}>
        Choose another folder
      </button>
    </div>
  )
}

function Screen(): ReactElement {
  const { route } = useNav()
  switch (route.name) {
    case 'home':
      return <Home />
    case 'studio':
      return <Studio />
    case 'library':
      return <Library />
    case 'editor':
      return <Editor id={route.id} />
    case 'settings':
      return <SettingsScreen />
  }
}

export function App(): ReactElement {
  const { settings, update } = useSettings()
  const { go, tour, setTour, access, setAccess } = useNav()
  const rec = useRecorder()
  const [shot, setShot] = useState<number>(0)

  useEffect(() => window.nova.win.onNavigate((r) => go({ name: r } as Route)), [go])
  // The first time Orbicap opens, ask for the microphone and camera and show the basics.
  const showStart = !settings.tutorial.start
  useEffect(() => {
    if (showStart) setTour('start')
  }, [showStart, setTour])
  const closeTour = useCallback(() => {
    if (tour) update({ tutorial: { [tour]: true } })
    setTour(null)
  }, [tour, update, setTour])
  const closeAccess = useCallback(() => setAccess(null), [setAccess])

  // Pause decorative animations while another app (say, a game) is in front.
  useEffect(() => {
    const root = document.documentElement
    const sync = (): void => {
      root.classList.toggle('app-inactive', !document.hasFocus() || document.hidden)
    }
    sync()
    window.addEventListener('focus', sync)
    window.addEventListener('blur', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.removeEventListener('focus', sync)
      window.removeEventListener('blur', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])
  useEffect(() => {
    if (rec.screenshotAt && rec.phase === 'idle') setShot(rec.screenshotAt)
  }, [rec.screenshotAt, rec.phase])

  // Appearance settings.
  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--accent', settings.appearance.accent)
    root.style.setProperty('--cyan', settings.appearance.accent === '#1677FF' ? '#38CFFF' : settings.appearance.accent)
    root.classList.toggle('no-glass', !settings.appearance.transparency)
    root.classList.toggle('reduce-motion', settings.appearance.reduceMotion)
  }, [settings.appearance])

  const saved = rec.phase === 'idle' ? rec.lastSaved : null

  return (
    <div className="app">
      <header className="titlebar">
        <Logo />
        <span>Orbicap</span>
      </header>
      <div className="body">
        <Sidebar />
        <main className="main" id="main">
          <FolderBanner />
          <Screen />
        </main>
      </div>

      {access && <AccessDialog onClose={closeAccess} onContinue={access.onContinue} />}
      {tour && !saved && rec.phase !== 'error' && <Tour key={tour} name={tour} onClose={closeTour} />}

      {saved && (
        <Dialog labelledBy="saved-h" onClose={() => recorder.dismiss()}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
            <span style={{ width: 44, height: 44, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'rgba(47,209,139,.12)', color: 'var(--green)' }}>
              <Icon name="check" size={20} stroke={2.4} />
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
              <h2 id="saved-h" style={{ fontSize: 16, fontWeight: 600 }}>Recording saved</h2>
              <span className="num" style={{ fontSize: 13, color: 'var(--muted)' }}>
                {formatDuration(saved.durationSec)} · {saved.height ? `${saved.width} × ${saved.height}` : ''} · {formatBytes(saved.sizeBytes)}
              </span>
            </div>
          </div>
          <div style={{ fontSize: 13, color: 'var(--text-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{saved.title}</div>
          {rec.notice && (
            <p role="status" style={{ display: 'flex', gap: 8, fontSize: 13, lineHeight: 1.5, color: 'var(--amber-text)' }}>
              <Icon name="warning" size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              {rec.notice}
            </p>
          )}
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              className="btn btn-primary t"
              style={{ flex: 1 }}
              onClick={() => {
                recorder.dismiss()
                go({ name: 'editor', id: saved.id })
              }}
            >
              <Icon name="editor" size={16} /> Open in Editor
            </button>
            <button className="btn t" style={{ flex: 1 }} onClick={() => void window.nova.library.reveal(saved.id)}>
              <Icon name="folder" size={16} /> Show in folder
            </button>
          </div>
          <button className="link" style={{ alignSelf: 'center' }} onClick={() => recorder.dismiss()}>
            Close
          </button>
        </Dialog>
      )}

      {rec.phase === 'error' && rec.error && (
        <Dialog labelledBy="err-h" onClose={() => recorder.dismiss()}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
            <span style={{ flexShrink: 0, width: 44, height: 44, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'rgba(245,181,68,.12)', color: 'var(--amber)' }}>
              <Icon name="warning" size={20} />
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <h2 id="err-h" style={{ fontSize: 16, fontWeight: 600 }}>{rec.errorTitle ?? "Couldn't start recording"}</h2>
              <p style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-2)' }}>{rec.error}</p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button
              className="btn t"
              onClick={() => {
                recorder.dismiss()
                go({ name: 'studio' })
              }}
            >
              Open Studio
            </button>
            <button className="btn btn-primary t" onClick={() => recorder.dismiss()}>
              OK
            </button>
          </div>
        </Dialog>
      )}

      {shot > 0 && (
        <Toast key={shot} onDone={() => setShot(0)}>
          <Icon name="check" size={16} stroke={2.2} style={{ color: 'var(--green)' }} />
          Screenshot saved to Pictures\Orbicap
        </Toast>
      )}
    </div>
  )
}
