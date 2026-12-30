// Asking for the microphone and camera. The Allow buttons really open the device, which is what
// makes Windows show its own question. When Windows has it switched off, only the person can
// turn it on in Windows Settings, so this opens the right page and notices by itself when it's done.
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import type { MediaAccess, Settings } from '@shared/types'
import { camConstraints, describeMediaError, isBlocked, micConstraints, privacyUrl, stopStream } from '../recorder/media'
import { useSettings } from '../state'
import { Icon } from './Icon'
import { Dialog } from './controls'

type Kind = 'microphone' | 'webcam'
type Status = { s: 'ask' | 'asking' | 'ok' | 'blocked' | 'problem'; text?: string }

const WAITING: MediaAccess = { microphone: 'unknown', camera: 'unknown' }

/** What Windows says about the devices, refreshed whenever you come back to the window. */
export function useMediaAccess(): MediaAccess {
  const [access, setAccess] = useState<MediaAccess>(WAITING)
  useEffect(() => {
    const load = (): void => void window.nova.app.mediaAccess().then(setAccess).catch(() => undefined)
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [])
  return access
}

async function tryDevice(kind: Kind, s: Settings): Promise<Status> {
  const constraints = kind === 'microphone' ? micConstraints(s) : camConstraints(s)
  try {
    stopStream(await navigator.mediaDevices.getUserMedia(constraints))
    return { s: 'ok' }
  } catch (err) {
    if (isBlocked(err)) return { s: 'blocked' }
    return { s: 'problem', text: describeMediaError(err, kind) }
  }
}

function AccessRow({ kind }: { kind: Kind }): ReactElement {
  const { settings, update } = useSettings()
  const [st, setSt] = useState<Status>({ s: 'ask' })
  const latest = useRef(settings)
  latest.current = settings
  const key = kind === 'microphone' ? 'microphone' : 'camera'
  const name = kind === 'microphone' ? 'Microphone' : 'Camera'

  // Already allowed or already blocked: show that straight away.
  useEffect(() => {
    let alive = true
    void window.nova.app.mediaAccess().then(async (a) => {
      if (!alive) return
      if (a[key] === 'denied') setSt({ s: 'blocked' })
      else if (a[key] === 'granted') {
        const list = await navigator.mediaDevices.enumerateDevices().catch(() => [])
        const found = list.some((d) => d.kind === (kind === 'microphone' ? 'audioinput' : 'videoinput'))
        if (alive) setSt((x) => (x.s === 'ask' ? (found ? { s: 'ok' } : { s: 'problem', text: describeMediaError(new DOMException('', 'NotFoundError'), kind) }) : x))
      }
    })
    return () => {
      alive = false
    }
  }, [key, kind])

  const allow = useCallback(async () => {
    setSt({ s: 'asking' })
    const next = await tryDevice(kind, latest.current)
    setSt(next)
    // Saying yes means wanting it in the recording.
    if (next.s === 'ok') update(kind === 'microphone' ? { audio: { micEnabled: true } } : { webcam: { enabled: true } })
  }, [kind, update])

  // While blocked, watch for the switch in Windows Settings being turned on.
  useEffect(() => {
    if (st.s !== 'blocked') return
    const check = async (coming: boolean): Promise<void> => {
      const a = await window.nova.app.mediaAccess()
      if (a[key] === 'granted' || (coming && a[key] !== 'denied')) void allow()
    }
    const timer = window.setInterval(() => void check(false), 1500)
    const onFocus = (): void => void check(true)
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [st.s, key, allow])

  return (
    <div className="access-row">
      <span className={`access-icon ${st.s}`}>
        <Icon name={st.s === 'blocked' ? (kind === 'microphone' ? 'micOff' : 'cameraOff') : kind === 'microphone' ? 'mic' : 'camera'} size={18} />
      </span>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>{name}</span>
        <span style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--muted)' }}>
          {st.s === 'blocked' ? (
            <>
              Windows is blocking it. Open the settings and turn on <b style={{ color: 'var(--text-2)' }}>{name} access</b>, <b style={{ color: 'var(--text-2)' }}>Let apps access your {name.toLowerCase()}</b> and <b style={{ color: 'var(--text-2)' }}>Orbicap</b>. This page updates by itself.
            </>
          ) : st.s === 'problem' ? (
            st.text
          ) : kind === 'microphone' ? (
            'Records your voice.'
          ) : (
            'Shows you in the corner of your videos.'
          )}
        </span>
      </div>
      {st.s === 'ok' ? (
        <span role="status" className="status ok" style={{ fontWeight: 600 }}>
          Allowed
        </span>
      ) : st.s === 'blocked' ? (
        <button className="btn btn-sm btn-primary t" onClick={() => window.nova.win.openExternal(privacyUrl(kind))}>
          Open settings
        </button>
      ) : (
        <button className="btn btn-sm btn-primary t" disabled={st.s === 'asking'} aria-label={`${st.s === 'problem' ? 'Try again' : 'Allow'}: ${name.toLowerCase()}`} onClick={() => void allow()}>
          {st.s === 'asking' ? 'Waiting…' : st.s === 'problem' ? 'Try again' : 'Allow'}
        </button>
      )}
    </div>
  )
}

export function AccessRows({ only }: { only?: Kind }): ReactElement {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {only !== 'webcam' && <AccessRow kind="microphone" />}
      {only !== 'microphone' && <AccessRow kind="webcam" />}
    </div>
  )
}

/** `onContinue` is set when this interrupted a recording that was about to start. */
export function AccessDialog({ onClose, onContinue }: { onClose: () => void; onContinue?: () => void }): ReactElement {
  return (
    <Dialog labelledBy="acc-h" wide="medium" onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <h2 id="acc-h" style={{ fontSize: 17, fontWeight: 600 }}>
          Allow your microphone and camera
        </h2>
        <p style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--muted)' }}>Orbicap only uses them for the preview and while you record. Nothing leaves your PC.</p>
      </div>
      <AccessRows />
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        {onContinue ? (
          <>
            <button className="btn t" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary t" onClick={onContinue}>
              Record anyway
            </button>
          </>
        ) : (
          <button className="btn t" onClick={onClose}>
            Done
          </button>
        )}
      </div>
    </Dialog>
  )
}
