import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { formatBytes, formatClock, IDLE_STATE, shortcutText, type RecorderState, type Settings, type ToolbarCommand } from '@shared/types'
import { Icon, type IconName } from '../components/Icon'
import { LevelBars } from '../components/controls'
import './toolbar.css'

const send = (cmd: ToolbarCommand): void => window.nova.recorder.command(cmd)

function TbButton({ icon, label, onClick, tone, pressed }: { icon: IconName; label: string; onClick: () => void; tone?: 'muted' | 'off'; pressed?: boolean }): ReactElement {
  return (
    <button className={`tb-btn ${tone ?? ''}`} aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}>
      <Icon name={icon} size={18} />
    </button>
  )
}

export function ToolbarApp(): ReactElement {
  const [s, setS] = useState<RecorderState>(IDLE_STATE)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [flash, setFlash] = useState(0)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  useEffect(() => {
    // The toolbar is created when a recording starts; catch up on the current state first.
    void window.nova.recorder.getState().then(setS)
    return window.nova.recorder.onState(setS)
  }, [])
  useEffect(() => {
    void window.nova.settings.get().then(setSettings)
    return window.nova.settings.onChange(setSettings)
  }, [])
  useEffect(() => {
    if (s.screenshotAt) setFlash(s.screenshotAt)
  }, [s.screenshotAt])
  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(0), 1800)
    return () => clearTimeout(t)
  }, [flash])
  useEffect(() => {
    if (s.phase === 'idle') {
      setExpanded(false)
      setConfirmDiscard(false)
    }
  }, [s.phase])
  // Report our exact size so the window can match it (transparent margins would block clicks).
  const observer = useRef<ResizeObserver | null>(null)
  const rootRef = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!el) return
    const report = (): void => {
      const r = el.getBoundingClientRect()
      window.nova.recorder.setToolbarSize(Math.ceil(r.width), Math.ceil(r.height))
    }
    observer.current = new ResizeObserver(report)
    observer.current.observe(el)
    report()
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', !!settings?.appearance.reduceMotion)
  }, [settings?.appearance.reduceMotion])

  const paused = s.phase === 'paused'
  const compact = !!settings?.appearance.compactToolbar
  // Something the person turned on isn't being recorded: say so where they can't miss it.
  const problem = s.warning ? { short: /voice/.test(s.warning) ? 'NO MICROPHONE' : /webcam/i.test(s.warning) ? 'NO WEBCAM' : 'NO PC SOUND', text: s.warning } : null
  const keys = settings?.shortcuts

  if (s.phase === 'countdown' || s.phase === 'preparing') {
    return (
      <div className="tb-root" ref={rootRef}>
        <div className="tb-pill" role="toolbar" aria-label="Recording is about to start">
          <span className="tb-grip" aria-hidden="true">
            <Icon name="grip" size={16} />
          </span>
          <span className="tb-time" role="timer" aria-live="assertive">
            <span className="dot blink" />
            <span className="tb-clock">{s.phase === 'countdown' ? `Starting in ${s.countdown}` : 'Getting ready…'}</span>
          </span>
          <button className="tb-text" onClick={() => send('cancelCountdown')}>
            Cancel
          </button>
        </div>
      </div>
    )
  }

  if (s.phase === 'saving') {
    return (
      <div className="tb-root" ref={rootRef}>
        <div className="tb-pill" role="status">
          <span className="spinner" />
          <span className="tb-clock" style={{ paddingRight: 12 }}>Saving recording…</span>
        </div>
      </div>
    )
  }

  if (compact) {
    return (
      <div className="tb-root" ref={rootRef}>
        <div className="tb-pill compact" role="toolbar" aria-label="Recording controls">
          <span className={`dot ${paused ? 'paused' : 'blink'}`} />
          {(s.lowSpace || problem) && (
            <span role="img" aria-label={s.lowSpace ? 'Drive almost full' : problem!.text} title={s.lowSpace ? 'Drive almost full. Recording stops and saves itself before it runs out.' : problem!.text} style={{ display: 'flex', color: 'var(--amber)' }}>
              <Icon name="warning" size={15} />
            </span>
          )}
          <span className="tb-clock" role="timer">{formatClock(s.elapsedMs)}</span>
          <TbButton icon={paused ? 'play' : 'pause'} label={paused ? 'Resume recording' : 'Pause recording'} onClick={() => send(paused ? 'resume' : 'pause')} />
          <button className="tb-stop round" aria-label="Stop recording" title="Stop recording" onClick={() => send('stop')}>
            <Icon name="stop" size={12} />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="tb-root" ref={rootRef}>
      <div className="tb-pill" role="toolbar" aria-label="Recording controls">
        <span className="tb-grip" aria-hidden="true" title="Drag to move">
          <Icon name="grip" size={16} />
        </span>
        <span className={`tb-time ${paused ? 'paused' : ''}`} role="timer" aria-label="Recording time">
          <span className={`dot ${paused ? 'paused' : 'blink'}`} />
          <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}>
            <span className="tb-clock">{formatClock(s.elapsedMs)}</span>
            <span className="tb-state" style={flash ? { color: 'var(--green-text)' } : s.lowSpace || (problem && !paused) ? { color: 'var(--amber-text)' } : undefined} aria-live="polite">
              {flash ? 'SCREENSHOT SAVED' : s.lowSpace ? 'DRIVE ALMOST FULL' : paused ? 'PAUSED' : problem ? problem.short : 'RECORDING'}
            </span>
          </span>
        </span>
        <span className="tb-sep" aria-hidden="true" />
        <TbButton icon={paused ? 'play' : 'pause'} label={paused ? 'Resume recording' : 'Pause recording'} onClick={() => send(paused ? 'resume' : 'pause')} />
        <button className="tb-stop" title="Stop recording" onClick={() => send('stop')}>
          <Icon name="stop" size={14} />
          Stop
        </button>
        <span className="tb-sep" aria-hidden="true" />
        <button
          className={`tb-btn wide ${s.micMuted ? 'muted' : ''}`}
          aria-pressed={s.micMuted}
          aria-label={s.micAvailable ? (s.micMuted ? 'Unmute microphone' : 'Mute microphone') : 'Microphone unavailable'}
          title={s.micAvailable ? (s.micMuted ? 'Unmute microphone' : 'Mute microphone') : 'Microphone unavailable'}
          disabled={!s.micAvailable}
          onClick={() => send('toggleMic')}
        >
          <Icon name={s.micMuted || !s.micAvailable ? 'micOff' : 'mic'} size={18} />
          {s.micAvailable && !s.micMuted && <LevelBars level={s.micLevel} count={3} height={14} />}
        </button>
        <button
          className={`tb-btn ${!s.camOn ? 'off' : ''}`}
          aria-pressed={!s.camOn}
          aria-label={s.camAvailable ? (s.camOn ? 'Turn webcam off' : 'Turn webcam on') : 'Webcam unavailable'}
          title={s.camAvailable ? (s.camOn ? 'Turn webcam off' : 'Turn webcam on') : 'Webcam unavailable'}
          disabled={!s.camAvailable}
          onClick={() => send('toggleCam')}
        >
          <Icon name={s.camOn ? 'camera' : 'cameraOff'} size={18} />
        </button>
        <TbButton icon="screenshot" label="Take screenshot" onClick={() => send('screenshot')} />
        <span className="tb-sep" aria-hidden="true" />
        <button className={`tb-btn ${expanded ? 'on' : ''}`} aria-expanded={expanded} aria-label="More controls" title="More controls" onClick={() => setExpanded((e) => !e)}>
          <Icon name="chevronDown" size={16} stroke={2.2} style={{ transform: expanded ? 'rotate(180deg)' : undefined, transition: 'transform .2s ease' }} />
        </button>
      </div>

      {expanded && (
        <div className="tb-panel">
          <div className="tb-tools">
            <button className="tb-tool" onClick={() => send('restart')}>
              <Icon name="restart" size={18} />
              Restart
            </button>
            {confirmDiscard ? (
              <button className="tb-tool danger" onClick={() => send('discard')}>
                <Icon name="trash" size={18} />
                Confirm
              </button>
            ) : (
              <button className="tb-tool danger" onClick={() => setConfirmDiscard(true)}>
                <Icon name="trash" size={18} />
                Discard
              </button>
            )}
            <button className="tb-tool" onClick={() => send('openMain')}>
              <Icon name="app" size={18} />
              Open app
            </button>
            <button className="tb-tool" onClick={() => window.nova.recorder.setToolbarVisible(false)}>
              <Icon name="close" size={18} />
              Hide
            </button>
          </div>
          <div className="tb-info">
            {s.lowSpace || s.warning ? (
              <span className="warn">
                <Icon name="warning" size={13} /> {s.lowSpace ? 'Drive almost full. Recording stops and saves itself before it runs out.' : s.warning}
              </span>
            ) : (
              <span>
                <Icon name="check" size={13} stroke={2.4} style={{ color: 'var(--cyan)' }} />
                {settings?.recording.hideToolbarFromCapture ? 'Toolbar is hidden from the recording' : 'Toolbar is visible in the recording'}
              </span>
            )}
            <span className="num">
              {s.outputSize} · {s.fps} FPS · {formatBytes(s.bytesWritten)}
            </span>
          </div>
          {keys && (
            <div className="tb-info hint">
              Show or hide this toolbar with {shortcutText(keys.toggleToolbar)} · Stop with {shortcutText(keys.toggleRecord)}
            </div>
          )}
        </div>
      )}

    </div>
  )
}
