import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from 'react'
import { acceleratorKeys, formatBytes, SHORTCUT_LABELS, type AppInfo, type Settings, type ShortcutAction } from '@shared/types'
import { PRIVACY_URL, SUPPORT_URL } from '@shared/links'
import { Icon, type IconName } from '../components/Icon'
import { Dialog, Segmented, Select, Switch } from '../components/controls'
import { pickMimeType } from '../recorder/codecs'
import { deviceLabel, useDevices, useNav, useSettings, useStorage } from '../state'
import { FrameColor } from '../components/FrameColor'
import { toAccelerator } from '../lib/pure'

type CatKey = 'general' | 'recording' | 'audio' | 'webcam' | 'keys' | 'storage' | 'appearance' | 'advanced' | 'about'

const CATS: Array<{ k: CatKey; label: string; icon: IconName; desc: string }> = [
  { k: 'general', label: 'General', icon: 'app', desc: 'Startup, the system tray and the floating toolbar.' },
  { k: 'recording', label: 'Recording', icon: 'record', desc: 'Defaults for every new recording. The Studio remembers your last choices.' },
  { k: 'audio', label: 'Microphone and Audio', icon: 'mic', desc: 'Input devices, levels and processing.' },
  { k: 'webcam', label: 'Webcam', icon: 'camera', desc: 'Which camera to use and how it looks in your videos.' },
  { k: 'keys', label: 'Keyboard Shortcuts', icon: 'keyboard', desc: 'Start / stop works in any app. The others work while you record, so they don’t get in the way of other apps.' },
  { k: 'storage', label: 'Output and Storage', icon: 'drive', desc: 'Where recordings go and how they are encoded.' },
  { k: 'appearance', label: 'Appearance', icon: 'palette', desc: 'Accent color, transparency, motion and scale.' },
  { k: 'advanced', label: 'Advanced', icon: 'chip', desc: 'Diagnostics and reset.' },
  { k: 'about', label: 'About and Privacy', icon: 'info', desc: 'Version, privacy, help and licenses.' }
]

interface Row {
  id: string
  cat: CatKey
  label: string
  desc?: string
  control: ReactNode
}

const ACCENTS = [
  { name: 'Electric blue', color: '#1677FF' },
  { name: 'Cyan', color: '#38CFFF' },
  { name: 'Violet', color: '#7B61FF' },
  { name: 'Teal', color: '#12B5A6' },
  { name: 'Amber', color: '#F5B544' }
]

function ShortcutRow({ action, value, ok, onChange, all }: { action: ShortcutAction; value: string; ok: boolean; onChange: (acc: string) => void; all: Record<ShortcutAction, string> }): ReactElement {
  const [capturing, setCapturing] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    if (!capturing) return
    void window.nova.shortcuts.suspend(true)
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setCapturing(false)
        return
      }
      const acc = toAccelerator(e)
      if (!acc) {
        setMsg('Use Ctrl, Alt or Shift with a letter, number or function key.')
        return
      }
      const clash = (Object.keys(all) as ShortcutAction[]).find((a) => a !== action && all[a] === acc)
      if (clash) {
        setMsg(`Already used for “${SHORTCUT_LABELS[clash]}”.`)
        return
      }
      setMsg(null)
      onChange(acc)
      setCapturing(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      void window.nova.shortcuts.suspend(false)
    }
  }, [capturing, action, all, onChange])
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {capturing ? (
          <span style={{ fontSize: 13, color: 'var(--cyan-2)' }}>Press the new shortcut… (Esc to cancel)</span>
        ) : (
          <span style={{ display: 'flex', gap: 4 }} aria-label={acceleratorKeys(value).join(' + ')}>
            {acceleratorKeys(value).map((k) => (
              <kbd key={k} className="kbd">{k}</kbd>
            ))}
          </span>
        )}
        <button className="btn btn-sm t" aria-label={`Change shortcut for ${SHORTCUT_LABELS[action]}`} onClick={() => setCapturing((c) => !c)}>
          {capturing ? 'Cancel' : 'Change'}
        </button>
      </div>
      {msg && capturing && <span style={{ fontSize: 12, color: 'var(--amber-text)' }}>{msg}</span>}
      {!ok && !capturing && <span style={{ fontSize: 12, color: 'var(--amber-text)' }}>Another app is using this shortcut. Choose a different one.</span>}
    </div>
  )
}

export function SettingsScreen(): ReactElement {
  const { settings: s, update, replace } = useSettings()
  const { route, setTour, setAccess } = useNav()
  const devices = useDevices()
  const storage = useStorage()
  const initial = route.name === 'settings' && route.section && CATS.some((c) => c.k === route.section) ? (route.section as CatKey) : 'recording'
  const [cat, setCat] = useState<CatKey>(initial)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<Record<ShortcutAction, boolean> | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [licenses, setLicenses] = useState<string | null>(null)

  useEffect(() => void window.nova.app.info().then(setInfo), [])
  // "Choose another folder" and similar links can jump to a section while Settings is already open.
  useEffect(() => {
    if (route.name !== 'settings' || !route.section || !CATS.some((c) => c.k === route.section)) return
    setCat(route.section as CatKey)
    setQ('')
  }, [route])

  useEffect(() => {
    void window.nova.shortcuts.status().then(setStatus)
  }, [s.shortcuts])

  const mp4ok = typeof MediaRecorder !== 'undefined' && pickMimeType('mp4').startsWith('video/mp4')
  const h264ok = typeof MediaRecorder !== 'undefined' && pickMimeType('webm-h264').includes('h264')

  const sw = (label: string, checked: boolean, patch: (v: boolean) => Parameters<typeof update>[0]): ReactNode => (
    <Switch label={label} checked={checked} onChange={(v) => update(patch(v))} />
  )

  const rows: Row[] = [
    // General
    info?.store
      ? {
          id: 'startup',
          cat: 'general',
          label: 'Launch at Windows startup',
          desc: 'Turn Orbicap on or off in Windows’ own list of startup apps.',
          control: (
            <button className="btn btn-sm t" onClick={() => window.nova.win.openExternal('ms-settings:startupapps')}>
              Open startup settings
            </button>
          )
        }
      : { id: 'startup', cat: 'general', label: 'Launch at Windows startup', desc: 'Starts minimized in the system tray when you sign in.', control: sw('Launch at Windows startup', s.general.launchAtStartup, (v) => ({ general: { launchAtStartup: v } })) },
    { id: 'tray', cat: 'general', label: 'Minimize to system tray on close', desc: 'Closing the window keeps Orbicap running in the tray, ready to record.', control: sw('Minimize to system tray', s.general.minimizeToTray, (v) => ({ general: { minimizeToTray: v } })) },
    {
      id: 'toolbar',
      cat: 'general',
      label: 'Floating toolbar',
      desc: 'The compact control center that appears while you record.',
      control: (
        <Select label="Floating toolbar" value={s.general.toolbar} onChange={(v) => update({ general: { toolbar: v as Settings['general']['toolbar'] } })} style={{ width: 260 }}>
          <option value="recording">Show while recording</option>
          <option value="hidden">Hide — use shortcuts and the tray</option>
        </Select>
      )
    },
    { id: 'hideMain', cat: 'general', label: 'Hide this window while recording', desc: 'Keeps Orbicap out of your recording. It comes back when you stop.', control: sw('Hide window while recording', s.general.hideMainWhileRecording, (v) => ({ general: { hideMainWhileRecording: v } })) },

    // Recording
    {
      id: 'mode',
      cat: 'recording',
      label: 'Capture mode',
      desc: 'What New Recording captures.',
      control: (
        <Segmented label="Capture mode" value={s.capture.mode} onChange={(v) => update({ capture: { mode: v } })} options={[{ value: 'screen', label: 'Full screen' }, { value: 'window', label: 'Window' }, { value: 'area', label: 'Custom area' }]} />
      )
    },
    {
      id: 'res',
      cat: 'recording',
      label: 'Resolution',
      desc: 'Recordings are never upscaled beyond your screen’s native size.',
      control: (
        <Select label="Resolution" value={s.capture.resolution} onChange={(v) => update({ capture: { resolution: v as Settings['capture']['resolution'] } })} style={{ width: 240 }}>
          <option value="720p">720p (1280 × 720)</option>
          <option value="1080p">1080p (1920 × 1080)</option>
          <option value="1440p">1440p (2560 × 1440)</option>
          <option value="4K">4K (3840 × 2160)</option>
        </Select>
      )
    },
    { id: 'fps', cat: 'recording', label: 'Frame rate', desc: '60 FPS keeps scrolling and cursor movement smooth.', control: <Segmented<30 | 60> label="Frame rate" value={s.capture.fps} onChange={(v) => update({ capture: { fps: v } })} options={[{ value: 30, label: '30 FPS' }, { value: 60, label: '60 FPS' }]} /> },
    {
      id: 'countdown',
      cat: 'recording',
      label: 'Countdown',
      desc: 'A short pause before recording starts.',
      control: <Segmented<0 | 3 | 5 | 10> label="Countdown" value={s.capture.countdown} onChange={(v) => update({ capture: { countdown: v } })} options={[{ value: 0, label: 'Off' }, { value: 3, label: '3s' }, { value: 5, label: '5s' }, { value: 10, label: '10s' }]} />
    },
    { id: 'hideTb', cat: 'recording', label: 'Hide toolbar from recordings', desc: 'You see the toolbar; your viewers don’t.', control: sw('Hide toolbar from recordings', s.recording.hideToolbarFromCapture, (v) => ({ recording: { hideToolbarFromCapture: v } })) },
    { id: 'remember', cat: 'recording', label: 'Remember last-used settings', desc: 'Reopen the Studio with your previous source, devices and quality.', control: sw('Remember last-used settings', s.recording.rememberLast, (v) => ({ recording: { rememberLast: v } })) },

    // Audio
    { id: 'micOn', cat: 'audio', label: 'Record microphone', control: sw('Record microphone', s.audio.micEnabled, (v) => ({ audio: { micEnabled: v } })) },
    {
      id: 'micDev',
      cat: 'audio',
      label: 'Microphone',
      desc: devices.mics.length ? undefined : 'No microphone found. Plug one in, or allow access in Windows Settings › Privacy & security › Microphone.',
      control: (
        <Select label="Microphone" value={s.audio.micDeviceId} onChange={(v) => update({ audio: { micDeviceId: v } })} style={{ width: 300 }}>
          {devices.mics.length === 0 && <option value="default">No microphone found</option>}
          {devices.mics.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {deviceLabel(d, 'Microphone')}
            </option>
          ))}
        </Select>
      )
    },
    {
      id: 'micVol',
      cat: 'audio',
      label: 'Microphone volume',
      desc: '80% records at your device’s natural level.',
      control: (
        <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <input aria-label="Microphone volume" className="range" type="range" min={0} max={100} value={s.audio.micVolume} onChange={(e) => update({ audio: { micVolume: Number(e.target.value) } })} style={{ width: 180 }} />
          <span className="num" style={{ width: 40, textAlign: 'right', fontSize: 13, color: 'var(--text-2)' }}>{s.audio.micVolume}%</span>
        </span>
      )
    },
    { id: 'noise', cat: 'audio', label: 'Noise suppression', desc: 'Reduces fans, keyboard clicks and background hum.', control: sw('Noise suppression', s.audio.noiseSuppression, (v) => ({ audio: { noiseSuppression: v } })) },
    { id: 'sys', cat: 'audio', label: 'Record system audio', desc: 'Everything playing through your speakers or headphones.', control: sw('Record system audio', s.audio.systemAudio, (v) => ({ audio: { systemAudio: v } })) },
    {
      id: 'sysVol',
      cat: 'audio',
      label: 'System audio volume',
      desc: 'Balance app sounds against your voice.',
      control: (
        <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <input aria-label="System audio volume" className="range" type="range" min={0} max={100} value={s.audio.systemVolume} onChange={(e) => update({ audio: { systemVolume: Number(e.target.value) } })} style={{ width: 180 }} />
          <span className="num" style={{ width: 40, textAlign: 'right', fontSize: 13, color: 'var(--text-2)' }}>{s.audio.systemVolume}%</span>
        </span>
      )
    },

    // Webcam
    { id: 'camOn', cat: 'webcam', label: 'Show webcam overlay', control: sw('Show webcam overlay', s.webcam.enabled, (v) => ({ webcam: { enabled: v } })) },
    {
      id: 'camDev',
      cat: 'webcam',
      label: 'Camera',
      desc: devices.cams.length ? undefined : 'No camera found. Plug one in, or allow access in Windows Settings › Privacy & security › Camera.',
      control: (
        <Select label="Camera" value={s.webcam.deviceId} onChange={(v) => update({ webcam: { deviceId: v } })} style={{ width: 300 }}>
          {devices.cams.length === 0 ? <option value="">No camera found</option> : <option value="">Default camera</option>}
          {devices.cams.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {deviceLabel(d, 'Camera')}
            </option>
          ))}
        </Select>
      )
    },
    { id: 'camRes', cat: 'webcam', label: 'Camera quality', desc: '1080p looks sharper in large overlays but uses more CPU.', control: <Segmented label="Camera quality" value={s.webcam.resolution} onChange={(v) => update({ webcam: { resolution: v } })} options={[{ value: '720p', label: '720p' }, { value: '1080p', label: '1080p' }]} /> },
    { id: 'shape', cat: 'webcam', label: 'Overlay shape', desc: 'Move and resize the overlay directly in the Studio preview.', control: <Segmented label="Overlay shape" value={s.webcam.shape} onChange={(v) => update({ webcam: { shape: v } })} options={[{ value: 'circle', label: 'Circle' }, { value: 'rounded', label: 'Rounded' }, { value: 'square', label: 'Square' }]} /> },
    { id: 'frame', cat: 'webcam', label: 'Frame color', desc: 'The border around your webcam.', control: <FrameColor value={s.webcam.frameColor} onChange={(v) => update({ webcam: { frameColor: v } })} /> },
    { id: 'mirror', cat: 'webcam', label: 'Mirror camera', desc: 'Flips the overlay horizontally, like a mirror.', control: sw('Mirror camera', s.webcam.mirror, (v) => ({ webcam: { mirror: v } })) },

    // Shortcuts
    ...(Object.keys(SHORTCUT_LABELS) as ShortcutAction[]).map<Row>((a) => ({
      id: `k-${a}`,
      cat: 'keys',
      label: SHORTCUT_LABELS[a],
      control: <ShortcutRow action={a} value={s.shortcuts[a]} ok={status ? status[a] : true} all={s.shortcuts} onChange={(acc) => update({ shortcuts: { [a]: acc } })} />
    })),

    // Microphone and camera access
    ...(['audio', 'webcam'] as const).map<Row>((cat) => ({
      id: `access-${cat}`,
      cat,
      label: 'Windows permission',
      desc: cat === 'audio' ? 'Check that Windows lets Orbicap use your microphone.' : 'Check that Windows lets Orbicap use your camera.',
      control: (
        <button className="btn btn-sm t" onClick={() => setAccess({})}>
          Check access
        </button>
      )
    })),

    // Storage
    {
      id: 'folder',
      cat: 'storage',
      label: 'Save location',
      desc: storage?.unavailable
        ? `This folder isn’t available right now, so recordings are saved to ${storage.folder}.`
        : 'New recordings are saved here. Exports go into an Exports folder inside it.',
      control: (
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <span title={s.output.folder} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 36, padding: '0 12px', borderRadius: 10, background: 'var(--field)', border: '1px solid var(--line)', fontSize: 13, color: 'var(--text-2)', maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            <Icon name="folder" size={15} style={{ color: '#6FB1FF', flexShrink: 0 }} />
            {s.output.folder}
          </span>
          <button
            className="btn btn-sm t"
            style={{ height: 36 }}
            onClick={async () => {
              const dir = await window.nova.settings.chooseFolder()
              if (dir) update({ output: { folder: dir } })
            }}
          >
            Change…
          </button>
          <button className="btn btn-sm t" style={{ height: 36 }} onClick={() => void window.nova.library.openFolder()}>
            Open
          </button>
        </span>
      )
    },
    {
      id: 'container',
      cat: 'storage',
      label: 'Recording format',
      desc: 'Automatic uses your graphics card to encode (H.264), so recording barely touches the CPU — best for games. VP9 is encoded on the CPU.',
      control: (
        <Select label="Recording format" value={s.output.container} onChange={(v) => update({ output: { container: v as Settings['output']['container'] } })} style={{ width: 260 }}>
          <option value="auto">Automatic — lightest (recommended)</option>
          <option value="webm-vp9">WebM (VP9, uses the CPU)</option>
          <option value="webm-h264" disabled={!h264ok}>WebM (H.264, hardware){h264ok ? '' : ' — not supported'}</option>
          <option value="mp4" disabled={!mp4ok}>MP4 (H.264){mp4ok ? '' : ' — not supported'}</option>
        </Select>
      )
    },
    { id: 'quality', cat: 'storage', label: 'Quality', desc: 'Max is best for editing later; it needs more space.', control: <Segmented label="Quality" value={s.output.quality} onChange={(v) => update({ output: { quality: v } })} options={[{ value: 'standard', label: 'Standard' }, { value: 'high', label: 'High' }, { value: 'max', label: 'Max' }]} /> },
    {
      id: 'naming',
      cat: 'storage',
      label: 'File names',
      desc: 'You can rename any recording from the Library.',
      control: (
        <Select label="File names" value={s.output.naming} onChange={(v) => update({ output: { naming: v as Settings['output']['naming'] } })} style={{ width: 260 }}>
          <option value="datetime">Orbicap 2026-10-15 22-30-05</option>
          <option value="source-datetime">Source name + date and time</option>
        </Select>
      )
    },
    {
      id: 'usage',
      cat: 'storage',
      label: 'Disk usage',
      desc: storage ? `Drive with ${s.output.folder.split(/[\\/]/)[0] || 'your recordings'}` : undefined,
      control: storage ? (
        <div style={{ width: 300, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ height: 8, borderRadius: 8, background: 'rgba(140,175,255,.12)', display: 'flex', overflow: 'hidden' }} role="img" aria-label={`${formatBytes(storage.freeBytes)} free`}>
            <span style={{ width: `${(storage.recordingsBytes / Math.max(1, storage.totalBytes)) * 100}%`, minWidth: storage.recordingsBytes ? 3 : 0, background: 'var(--cyan)' }} />
            <span style={{ width: `${Math.max(0, 1 - storage.freeBytes / Math.max(1, storage.totalBytes) - storage.recordingsBytes / Math.max(1, storage.totalBytes)) * 100}%`, background: '#3D5A8C' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--muted)' }}>
            <span>
              <span style={{ color: 'var(--cyan)' }}>●</span> Recordings {formatBytes(storage.recordingsBytes)}
            </span>
            <span>{formatBytes(storage.freeBytes)} free</span>
          </div>
        </div>
      ) : (
        <div className="spinner" />
      )
    },

    // Appearance
    {
      id: 'accent',
      cat: 'appearance',
      label: 'Accent color',
      desc: 'Used for selections and highlights. Recording controls always stay red.',
      control: (
        <div role="radiogroup" aria-label="Accent color" style={{ display: 'flex', gap: 10 }}>
          {ACCENTS.map((a) => {
            const on = s.appearance.accent === a.color
            return (
              <button
                key={a.color}
                role="radio"
                aria-checked={on}
                aria-label={a.name}
                title={a.name}
                className="t"
                onClick={() => update({ appearance: { accent: a.color } })}
                style={{ width: 28, height: 28, padding: 0, borderRadius: '50%', border: `2px solid ${on ? '#fff' : 'transparent'}`, background: a.color, boxShadow: on ? `0 0 0 3px ${a.color}55` : 'none' }}
              />
            )
          })}
        </div>
      )
    },
    { id: 'glass', cat: 'appearance', label: 'Transparency effects', desc: 'Frosted glass panels. Turn off for higher contrast.', control: sw('Transparency effects', s.appearance.transparency, (v) => ({ appearance: { transparency: v } })) },
    { id: 'motion', cat: 'appearance', label: 'Reduce motion', desc: 'Turns off animations and transitions.', control: sw('Reduce motion', s.appearance.reduceMotion, (v) => ({ appearance: { reduceMotion: v } })) },
    { id: 'compact', cat: 'appearance', label: 'Compact recording toolbar', desc: 'Shows only the timer, pause and stop while recording.', control: sw('Compact recording toolbar', s.appearance.compactToolbar, (v) => ({ appearance: { compactToolbar: v } })) },
    {
      id: 'zoom',
      cat: 'appearance',
      label: 'Interface scale',
      desc: 'On top of your Windows display scaling. Text stays sharp on high-DPI screens.',
      control: (
        <Select label="Interface scale" value={String(s.appearance.zoom)} onChange={(v) => update({ appearance: { zoom: Number(v) } })} style={{ width: 200 }}>
          <option value="0.9">90%</option>
          <option value="1">100% (default)</option>
          <option value="1.1">110%</option>
          <option value="1.25">125%</option>
        </Select>
      )
    },

    // Advanced
    { id: 'logs', cat: 'advanced', label: 'Diagnostic logging', desc: 'Saves details that help troubleshoot problems to a log file on this PC. Nothing is sent anywhere.', control: sw('Diagnostic logging', s.advanced.logging, (v) => ({ advanced: { logging: v } })) },
    {
      id: 'reset',
      cat: 'advanced',
      label: 'Reset all settings',
      desc: 'Restores every setting to its default. Your recordings and save folder stay as they are.',
      control: confirmReset ? (
        <span style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-sm t" onClick={() => setConfirmReset(false)}>
            Keep settings
          </button>
          <button
            className="btn btn-sm btn-danger t"
            onClick={async () => {
              replace(await window.nova.settings.reset())
              setConfirmReset(false)
            }}
          >
            Reset everything
          </button>
        </span>
      ) : (
        <button className="btn btn-sm btn-danger t" onClick={() => setConfirmReset(true)}>
          Reset…
        </button>
      )
    },

    // About
    { id: 'version', cat: 'about', label: 'Orbicap', desc: 'Screen recorder and editor for Windows.', control: <span className="num" style={{ fontSize: 13, color: 'var(--text-2)' }}>{info ? `Version ${info.version}` : ''}</span> },
    {
      id: 'privacy',
      cat: 'about',
      label: 'Privacy',
      desc: 'Your recordings stay on this PC. Orbicap has no account, no ads and no tracking, and never uploads anything. Your screen, microphone and webcam are only recorded when you start a recording; the Record screen shows a live preview.',
      control: (
        <button className="btn btn-sm t" onClick={() => window.nova.win.openExternal(PRIVACY_URL)}>
          Privacy policy
        </button>
      )
    },
    {
      id: 'tutorial',
      cat: 'about',
      label: 'Quick tutorial',
      desc: 'How to record, change your webcam’s look and find your videos. The editor has its own: press “?” there.',
      control: (
        <button className="btn btn-sm t" onClick={() => setTour('start')}>
          Show tutorial
        </button>
      )
    },
    {
      id: 'help',
      cat: 'about',
      label: 'Help and feedback',
      desc: 'Report a problem or suggest an idea on GitHub.',
      control: (
        <button className="btn btn-sm t" onClick={() => window.nova.win.openExternal(SUPPORT_URL)}>
          Get help
        </button>
      )
    },
    {
      id: 'licenses',
      cat: 'about',
      label: 'Open-source licenses',
      desc: 'Orbicap uses ffmpeg (GPL), Electron, React and other open-source software.',
      control: (
        <button className="btn btn-sm t" onClick={() => void window.nova.app.licenses().then(setLicenses)}>
          View licenses
        </button>
      )
    }
  ]

  const closeLicenses = useCallback(() => setLicenses(null), [])
  const needle = q.trim().toLowerCase()
  const sections = needle
    ? CATS.map((c) => ({ ...c, rows: rows.filter((r) => r.cat === c.k && `${r.label} ${r.desc ?? ''} ${c.label}`.toLowerCase().includes(needle)) })).filter((c) => c.rows.length)
    : CATS.filter((c) => c.k === cat).map((c) => ({ ...c, rows: rows.filter((r) => r.cat === c.k) }))

  return (
    <div className="page">
      {licenses !== null && (
        <Dialog labelledBy="lic-h" wide onClose={closeLicenses}>
          <h2 id="lic-h" style={{ fontSize: 16, fontWeight: 600 }}>Open-source licenses</h2>
          <pre tabIndex={0} className="licenses">{licenses}</pre>
          <button className="btn t" style={{ alignSelf: 'flex-end' }} onClick={closeLicenses}>
            Close
          </button>
        </Dialog>
      )}
      <div className="page-head">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-sub">Changes save automatically and apply to your next recording.</p>
        </div>
        <div className="search" style={{ flex: '0 1 340px' }}>
          <Icon name="search" size={16} stroke={2} />
          <label htmlFor="set-q" className="sr-only">
            Find a setting
          </label>
          <input id="set-q" className="input" type="search" placeholder="Find a setting" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <div role="tablist" aria-label="Settings categories" aria-orientation="vertical" className="glass" style={{ flex: '1 1 220px', maxWidth: 260, display: 'flex', flexDirection: 'column', gap: 2, padding: 8 }}>
          {CATS.map((c) => {
            const on = !needle && c.k === cat
            return (
              <button
                key={c.k}
                role="tab"
                aria-selected={on}
                className="nav t"
                aria-current={on ? 'page' : undefined}
                style={{ fontSize: 13 }}
                onClick={() => {
                  setCat(c.k)
                  setQ('')
                }}
              >
                <Icon name={c.icon} size={17} />
                {c.label}
              </button>
            )
          })}
        </div>

        <div style={{ flex: '999 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 24 }}>
          {sections.length === 0 && (
            <div style={{ padding: '48px 24px', borderRadius: 18, border: '1px dashed rgba(140,175,255,.2)', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>No settings match “{q}”</span>
              <span style={{ fontSize: 13, color: 'var(--muted)' }}>Try “microphone”, “shortcut” or “folder”.</span>
            </div>
          )}
          {sections.map((sec) => (
            <section key={sec.k} aria-labelledby={`sec-${sec.k}`} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <h2 id={`sec-${sec.k}`} style={{ fontSize: 20, fontWeight: 600 }}>{sec.label}</h2>
                <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4 }}>{sec.desc}</p>
              </div>
              <div className="glass" style={{ overflow: 'hidden', padding: 0 }}>
                {sec.rows.map((r, i) => (
                  <div key={r.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 24px', padding: '16px 20px', borderTop: i === 0 ? 0 : '1px solid rgba(140,175,255,.07)' }}>
                    <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <span style={{ fontSize: 14, fontWeight: 600 }}>{r.label}</span>
                      {r.desc && <span style={{ fontSize: 12, lineHeight: 1.45, color: 'var(--muted)' }}>{r.desc}</span>}
                    </div>
                    <div style={{ flex: '0 1 auto', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}>{r.control}</div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
