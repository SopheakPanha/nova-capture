import type { CSSProperties, ReactElement } from 'react'
import { formatDuration, shortcutText, type CaptureMode } from '@shared/types'
import { Icon, type IconName } from '../components/Icon'
import { Thumb } from '../components/controls'
import { quickStart } from '../recorder/quickStart'
import { useMediaAccess } from '../components/Access'
import { deviceLabel, useDevices, useGuardedStart, useNav, useRecorder, useRecordings, useSettings } from '../state'
import { relativeDate } from '../lib/pure'

const MODES: Array<{ mode: CaptureMode; title: string; desc: string; icon: IconName }> = [
  { mode: 'screen', title: 'Full Screen', desc: 'Your entire display, with every window and the taskbar.', icon: 'monitor' },
  { mode: 'window', title: 'Window', desc: 'A single app window. Other windows stay private.', icon: 'window' },
  { mode: 'area', title: 'Custom Area', desc: 'Drag to select any region of your screen.', icon: 'area' }
]

// The glow and the dotted ring animate once when Home opens, then stay still: an endless
// animation would keep the graphics card busy for as long as the window is open. They are
// separate layers animated only with opacity and rotation, which needs no redrawing.
const heroLayer: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: 'auto', overflow: 'visible' }

function HeroVisual(): ReactElement {
  return (
    <div aria-hidden="true" style={{ position: 'relative', width: 420, maxWidth: '100%', aspectRatio: '440 / 300' }}>
      <svg viewBox="0 0 440 300" className="hero-anim" style={{ ...heroLayer, animation: 'hero-glow 2.4s ease-out both' }}>
        <defs>
          <radialGradient id="hgGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0" stopColor="#1677FF" stopOpacity=".55" />
            <stop offset=".55" stopColor="#1677FF" stopOpacity=".12" />
            <stop offset="1" stopColor="#1677FF" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="250" cy="150" r="150" fill="url(#hgGlow)" />
      </svg>
      <HeroStatic />
      <svg viewBox="0 0 440 300" className="hero-anim" style={{ ...heroLayer, transformOrigin: '56.818% 50%', animation: 'hero-ring 2.4s cubic-bezier(.2,.7,.2,1) both' }}>
        <circle cx="250" cy="150" r="96" fill="none" stroke="rgba(56,207,255,.32)" strokeDasharray="2 9" strokeWidth="2" />
      </svg>
    </div>
  )
}

function HeroStatic(): ReactElement {
  return (
    <svg viewBox="0 0 440 300" style={heroLayer}>
      <defs>
        <radialGradient id="hgCore" cx="40%" cy="38%" r="70%">
          <stop offset="0" stopColor="#F2FBFF" />
          <stop offset=".35" stopColor="#7FE0FF" />
          <stop offset=".75" stopColor="#1677FF" />
          <stop offset="1" stopColor="#0B3E9C" />
        </radialGradient>
        <linearGradient id="hgArc" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#38CFFF" />
          <stop offset="1" stopColor="#1677FF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="hgPane" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1A2B4A" stopOpacity=".9" />
          <stop offset="1" stopColor="#0E1A2E" stopOpacity=".7" />
        </linearGradient>
      </defs>
      <g opacity=".9">
        <rect x="18" y="52" width="150" height="96" rx="12" fill="url(#hgPane)" stroke="rgba(140,175,255,.22)" />
        <rect x="18" y="52" width="150" height="16" rx="8" fill="rgba(140,175,255,.08)" />
        <circle cx="30" cy="60" r="2.5" fill="#3D5A8C" />
        <circle cx="39" cy="60" r="2.5" fill="#3D5A8C" />
        <rect x="32" y="82" width="62" height="6" rx="3" fill="#38CFFF" opacity=".75" />
        <rect x="32" y="96" width="98" height="6" rx="3" fill="#5B8CFF" opacity=".55" />
        <rect x="32" y="110" width="78" height="6" rx="3" fill="#5B8CFF" opacity=".4" />
        <rect x="32" y="124" width="46" height="6" rx="3" fill="#2FD18B" opacity=".45" />
      </g>
      <g opacity=".8">
        <rect x="322" y="196" width="108" height="74" rx="12" fill="url(#hgPane)" stroke="rgba(140,175,255,.2)" />
        <rect x="336" y="240" width="10" height="18" rx="2" fill="#1677FF" opacity=".8" />
        <rect x="352" y="228" width="10" height="30" rx="2" fill="#38CFFF" opacity=".8" />
        <rect x="368" y="234" width="10" height="24" rx="2" fill="#1677FF" opacity=".8" />
        <rect x="384" y="218" width="10" height="40" rx="2" fill="#38CFFF" opacity=".8" />
        <rect x="400" y="226" width="10" height="32" rx="2" fill="#1677FF" opacity=".8" />
      </g>
      <ellipse cx="250" cy="150" rx="196" ry="56" fill="none" stroke="rgba(140,175,255,.16)" transform="rotate(-16 250 150)" />
      <circle cx="250" cy="150" r="118" fill="none" stroke="rgba(56,207,255,.16)" />
      <path d="M250 32 A118 118 0 0 1 362 112" fill="none" stroke="url(#hgArc)" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="250" cy="150" r="70" fill="rgba(8,15,31,.55)" stroke="rgba(56,207,255,.45)" />
      <path d="M200 112v-12h12M288 100h12v12M300 188v12h-12M212 200h-12v-12" fill="none" stroke="#38CFFF" strokeWidth="2" strokeLinecap="round" />
      <circle cx="250" cy="150" r="36" fill="url(#hgCore)" />
      <circle cx="241" cy="141" r="9" fill="#FFFFFF" opacity=".55" />
      <circle cx="64" cy="210" r="3" fill="#38CFFF" opacity=".8" />
      <circle cx="430" cy="80" r="2.5" fill="#38CFFF" opacity=".7" />
      <circle cx="425" cy="128" r="4" fill="#1677FF" />
    </svg>
  )
}

function DeviceCard({
  icon,
  title,
  device,
  status,
  tone,
  children
}: {
  icon: IconName
  title: string
  device: string
  status: string
  tone: 'ok' | 'warn' | 'off'
  children?: ReactElement | false
}): ReactElement {
  const warn = tone === 'warn'
  return (
    <div
      className="glass"
      style={{
        display: 'flex',
        gap: 14,
        alignItems: 'flex-start',
        padding: 18,
        background: warn ? 'rgba(245,181,68,.06)' : undefined,
        borderColor: warn ? 'rgba(245,181,68,.3)' : undefined
      }}
    >
      <span
        style={{
          flexShrink: 0,
          width: 44,
          height: 44,
          borderRadius: 12,
          display: 'grid',
          placeItems: 'center',
          background: warn ? 'rgba(245,181,68,.12)' : 'rgba(22,119,255,.14)',
          color: warn ? 'var(--amber)' : '#6FB1FF'
        }}
      >
        <Icon name={icon} size={20} />
      </span>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontSize: 14, fontWeight: 600 }}>{title}</div>
        <div style={{ fontSize: 13, color: warn ? 'var(--text-2)' : 'var(--muted)', lineHeight: 1.45, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: warn ? 'normal' : 'nowrap' }}>
          {device}
        </div>
        <span className={`status ${tone}`}>{status}</span>
        {children}
      </div>
    </div>
  )
}

export function Home(): ReactElement {
  const { settings, update } = useSettings()
  const { go, setAccess } = useNav()
  const access = useMediaAccess()
  const guardedStart = useGuardedStart()
  const rec = useRecorder()
  const devices = useDevices()
  const { recordings } = useRecordings()
  const busy = rec.phase !== 'idle' && rec.phase !== 'error'

  const mic = devices.mics.find((d) => d.deviceId === settings.audio.micDeviceId) ?? devices.mics[0]
  const cam = devices.cams.find((d) => d.deviceId === settings.webcam.deviceId) ?? devices.cams[0]
  const camMissing = settings.webcam.enabled && devices.cams.length === 0
  const micMissing = settings.audio.micEnabled && devices.mics.length === 0
  // Windows still lists a device it won't let us use, so "found" doesn't mean "working".
  const micBlocked = settings.audio.micEnabled && access.microphone === 'denied'
  const camBlocked = settings.webcam.enabled && access.camera === 'denied'
  const allReady = !camMissing && !micMissing && !micBlocked && !camBlocked

  const modeLabel = { screen: 'Full screen', window: 'Window', area: 'Custom area' }[settings.capture.mode]
  const lastUsed = [
    settings.capture.mode === 'window' && settings.capture.windowName ? `Window: ${settings.capture.windowName}` : modeLabel,
    settings.capture.resolution,
    `${settings.capture.fps} FPS`,
    [settings.audio.micEnabled && 'Mic', settings.audio.systemAudio && 'System audio'].filter(Boolean).join(' + ') || 'No audio',
    settings.webcam.enabled ? 'Webcam' : null
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="page">
      <section
        aria-labelledby="hero-h"
        className="glass"
        style={{
          position: 'relative',
          borderRadius: 20,
          padding: '40px 44px',
          background: 'linear-gradient(135deg, rgba(17,29,50,.82), rgba(13,24,44,.62))',
          borderColor: 'rgba(140,175,255,.12)',
          boxShadow: '0 1px 0 rgba(255,255,255,.04) inset, 0 30px 60px -30px rgba(0,0,0,.7)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 32,
          overflow: 'hidden'
        }}
      >
        <div style={{ flex: '1 1 400px', display: 'flex', flexDirection: 'column', gap: 18 }}>
          <span
            className="pill"
            style={{
              alignSelf: 'flex-start',
              fontWeight: 600,
              background: allReady ? 'rgba(47,209,139,.10)' : 'rgba(245,181,68,.10)',
              border: `1px solid ${allReady ? 'rgba(47,209,139,.25)' : 'rgba(245,181,68,.3)'}`,
              color: allReady ? 'var(--green-text)' : 'var(--amber-text)'
            }}
          >
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: allReady ? 'var(--green)' : 'var(--amber)' }} />
            {allReady ? 'All devices ready' : 'A device needs attention'}
          </span>
          <h1 id="hero-h" style={{ fontFamily: 'var(--font-display)', fontSize: 48, lineHeight: 1.08, fontWeight: 700, letterSpacing: '-0.02em' }}>
            Ready to Record?
          </h1>
          <p style={{ fontSize: 16, lineHeight: 1.6, color: 'var(--muted)', maxWidth: 470 }}>
            Capture your screen, voice, system audio and webcam in one take — then trim it and share it in seconds.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, paddingTop: 6 }}>
            <button className="btn btn-lg btn-primary t" disabled={busy} onClick={() => guardedStart(() => void quickStart(settings, update, go))}>
              <Icon name="record" size={18} stroke={2} />
              New Recording
              <span style={{ marginLeft: 4, padding: '2px 7px', borderRadius: 6, background: 'rgba(255,255,255,.16)', fontSize: 12, fontWeight: 500 }}>
                {shortcutText(settings.shortcuts.toggleRecord)}
              </span>
            </button>
            <button className="btn btn-lg t" style={{ fontWeight: 500 }} onClick={() => go({ name: 'studio' })}>
              <Icon name="sliders" size={18} /> Set up in Studio
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', fontSize: 13, color: 'var(--muted-2)' }}>
            <span>Remembered settings:</span>
            <span style={{ color: 'var(--text-2)' }}>{lastUsed}</span>
          </div>
        </div>
        <div style={{ flex: '1 1 340px', display: 'flex', justifyContent: 'center' }}>
          <HeroVisual />
        </div>
      </section>

      <section aria-labelledby="modes-h">
        <div className="section-head">
          <h2 id="modes-h" className="section-title">What do you want to capture?</h2>
          <span style={{ fontSize: 13, color: 'var(--muted-2)' }}>Pick a mode, then hit New Recording</span>
        </div>
        <div role="radiogroup" aria-labelledby="modes-h" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
          {MODES.map((m) => {
            const on = settings.capture.mode === m.mode
            const detail =
              m.mode === 'window'
                ? settings.capture.windowName || 'Choose the window in the Studio'
                : m.mode === 'area'
                  ? settings.capture.area
                    ? `Last area · ${Math.round(settings.capture.area.width)} × ${Math.round(settings.capture.area.height)}`
                    : 'You’ll draw the area when you start'
                  : 'Follows your chosen display'
            return (
              <button
                key={m.mode}
                role="radio"
                aria-checked={on}
                className="glass card-hover t"
                onClick={() => update({ capture: { mode: m.mode } })}
                style={{
                  position: 'relative',
                  textAlign: 'left',
                  display: 'flex',
                  gap: 16,
                  alignItems: 'flex-start',
                  padding: 20,
                  color: 'var(--text)',
                  borderColor: on ? 'rgba(56,207,255,.55)' : undefined,
                  background: on ? 'rgba(22,119,255,.12)' : undefined,
                  boxShadow: on ? '0 0 0 1px rgba(56,207,255,.18), 0 16px 36px -16px rgba(22,119,255,.7)' : undefined
                }}
              >
                <span
                  style={{
                    flexShrink: 0,
                    width: 48,
                    height: 48,
                    borderRadius: 12,
                    display: 'grid',
                    placeItems: 'center',
                    background: on ? 'var(--accent-btn)' : 'rgba(140,175,255,.10)',
                    color: '#fff'
                  }}
                >
                  <Icon name={m.icon} size={22} />
                </span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
                  <span style={{ fontSize: 15, fontWeight: 600 }}>{m.title}</span>
                  <span style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--muted)' }}>{m.desc}</span>
                  <span style={{ fontSize: 12, color: 'var(--muted-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{detail}</span>
                </span>
                {on && (
                  <span aria-hidden="true" style={{ position: 'absolute', top: 14, right: 14, width: 22, height: 22, borderRadius: '50%', background: 'var(--accent)', display: 'grid', placeItems: 'center', color: '#fff' }}>
                    <Icon name="check" size={13} stroke={3} />
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </section>

      <section aria-labelledby="dev-h">
        <div className="section-head">
          <h2 id="dev-h" className="section-title">Devices</h2>
          <button className="link" onClick={() => go({ name: 'settings', section: 'audio' })}>
            Audio &amp; webcam settings
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
          {!settings.audio.micEnabled ? (
            <DeviceCard icon="micOff" title="Microphone" device="Turned off for recordings" status="Off" tone="off" />
          ) : micMissing || micBlocked ? (
            <DeviceCard
              icon="micOff"
              title={micBlocked ? 'Microphone blocked' : 'No microphone found'}
              device={micBlocked ? 'Windows isn’t letting Orbicap use it, so your voice won’t be recorded.' : 'Plug in a microphone, or allow Orbicap to use yours.'}
              status={micBlocked ? 'Needs your permission' : 'Not detected'}
              tone="warn"
            >
              <div style={{ display: 'flex', gap: 8, paddingTop: 6 }}>
                <button className="btn btn-sm btn-primary t" onClick={() => setAccess({})}>Allow access</button>
                {!micBlocked && <button className="btn btn-sm t" onClick={devices.refresh}>Try again</button>}
              </div>
            </DeviceCard>
          ) : (
            <DeviceCard icon="mic" title="Microphone" device={mic ? deviceLabel(mic, 'Microphone') : 'Default microphone'} status="Ready" tone="ok" />
          )}

          {!settings.webcam.enabled ? (
            <DeviceCard icon="cameraOff" title="Webcam" device="Turned off for recordings" status="Off" tone="off" />
          ) : camMissing || camBlocked ? (
            <DeviceCard
              icon="cameraOff"
              title={camBlocked ? 'Camera blocked' : 'Webcam not detected'}
              device={camBlocked ? 'Windows isn’t letting Orbicap use it, so you won’t be in the video.' : 'Plug in a camera, or allow Orbicap to use yours. You can still record without it.'}
              status={camBlocked ? 'Needs your permission' : 'Not detected'}
              tone="warn"
            >
              <div style={{ display: 'flex', gap: 8, paddingTop: 6 }}>
                <button className="btn btn-sm btn-primary t" onClick={() => setAccess({})}>Allow access</button>
                {!camBlocked && <button className="btn btn-sm t" onClick={devices.refresh}>Try again</button>}
              </div>
            </DeviceCard>
          ) : (
            <DeviceCard icon="camera" title="Webcam" device={cam ? deviceLabel(cam, 'Camera') : 'Camera'} status={`Ready · ${settings.webcam.resolution}`} tone="ok" />
          )}

          <DeviceCard
            icon="speaker"
            title="System audio"
            device={settings.audio.systemAudio ? 'Everything you hear on this PC' : 'Turned off for recordings'}
            status={settings.audio.systemAudio ? 'Ready' : 'Off'}
            tone={settings.audio.systemAudio ? 'ok' : 'off'}
          />
        </div>
      </section>

      <section aria-labelledby="rec-h">
        <div className="section-head">
          <h2 id="rec-h" className="section-title">Recent recordings</h2>
          {recordings.length > 0 && (
            <button className="link" onClick={() => go({ name: 'library' })}>
              View all in Library
            </button>
          )}
        </div>
        {recordings.length === 0 ? (
          <div className="glass" style={{ padding: '28px 24px', display: 'flex', alignItems: 'center', gap: 16, borderStyle: 'dashed' }}>
            <Icon name="record" size={28} style={{ color: '#6FB1FF' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontWeight: 600 }}>No recordings yet</span>
              <span style={{ fontSize: 13, color: 'var(--muted)' }}>Your recordings will appear here, ready to trim and export.</span>
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 16 }}>
            {recordings.slice(0, 4).map((r) => (
              <button
                key={r.id}
                className="glass card-hover t"
                onClick={() => go({ name: 'editor', id: r.id })}
                style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '10px 10px 14px', textAlign: 'left', color: 'var(--text)' }}
              >
                <Thumb src={r.thumbUrl} style={{ width: '100%' }}>
                  <span className="badge" style={{ right: 8, bottom: 8 }}>{formatDuration(r.durationSec)}</span>
                </Thumb>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '0 4px', minWidth: 0, width: '100%' }}>
                  <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</span>
                  <span style={{ fontSize: 12, color: 'var(--muted-2)' }}>{relativeDate(r.createdAt)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
