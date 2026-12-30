import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { formatClock, shortcutText, type CaptureSource, type DisplayInfo, type Resolution } from '@shared/types'
import { Icon } from '../components/Icon'
import { LevelBars, Segmented, Select, Switch } from '../components/controls'
import { recorder } from '../recorder/client'
import { CAM_FRAME } from '../recorder/compositor'
import { camConstraints, createLevelMeter, describeMediaError, isBlocked, micConstraints, resolveSource, stopStream } from '../recorder/media'
import { chooseArea } from '../recorder/quickStart'
import { FrameColor } from '../components/FrameColor'
import { matchWindow } from '../lib/pure'
import { deviceLabel, useDevices, useGuardedStart, useNav, useRecorder, useSettings } from '../state'

/** Keeps a preview MediaStream alive while `key` is stable, and stops it when released. */
function usePreview(
  key: string | null,
  open: () => Promise<MediaStream>,
  released: boolean
): { stream: MediaStream | null; error: unknown } {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState<unknown>(null)
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    if (!key || released) {
      setStream(null)
      setError(null)
      return
    }
    let cancelled = false
    let s: MediaStream | null = null
    openRef
      .current()
      .then((ms) => {
        if (cancelled) stopStream(ms)
        else {
          s = ms
          setStream(ms)
          setError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setStream(null)
          setError(err)
        }
      })
    return () => {
      cancelled = true
      stopStream(s)
      setStream(null)
    }
  }, [key, released])
  return { stream, error }
}

function Video({ stream, mirror, style }: { stream: MediaStream | null; mirror?: boolean; style?: React.CSSProperties }): ReactElement {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream
  }, [stream])
  return <video ref={ref} autoPlay muted playsInline style={{ display: 'block', transform: mirror ? 'scaleX(-1)' : undefined, ...style }} />
}

/** Why a device isn't working, with the way to fix it when Windows is blocking it. */
function DeviceProblem({ device, error }: { device: 'microphone' | 'webcam'; error: unknown }): ReactElement {
  const { setAccess } = useNav()
  const blocked = isBlocked(error)
  return (
    <div className="notice" role="status" style={{ fontSize: 12, alignItems: 'center' }}>
      <span style={{ flex: 1 }}>{blocked ? `Windows is blocking your ${device === 'webcam' ? 'camera' : 'microphone'}, so it won’t be recorded.` : describeMediaError(error, device)}</span>
      {blocked && (
        <button className="btn btn-sm btn-primary t" onClick={() => setAccess({})}>
          Allow access
        </button>
      )}
    </div>
  )
}

/** Shown while the preview really has the microphone or camera open. */
const InUse = (): ReactElement => (
  <span className="status ok" title="Being used for the preview. Nothing is recorded until you start.">
    In use
  </span>
)

function useMicLevel(stream: MediaStream | null): number {
  const [level, setLevel] = useState(0)
  useEffect(() => {
    if (!stream) {
      setLevel(0)
      return
    }
    const ctx = new AudioContext()
    const meter = createLevelMeter(ctx, ctx.createMediaStreamSource(stream))
    let raf = 0
    let last = 0
    const loop = (t: number): void => {
      if (t - last > 60) {
        setLevel(meter())
        last = t
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      void ctx.close()
    }
  }, [stream])
  return level
}

export function Studio(): ReactElement {
  const { settings: s, update } = useSettings()
  const rec = useRecorder()
  const devices = useDevices()
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [windows, setWindows] = useState<CaptureSource[]>([])
  const [loadingWindows, setLoadingWindows] = useState(false)
  const [released, setReleased] = useState(false)
  const idle = rec.phase === 'idle' || rec.phase === 'error'
  const active = rec.phase === 'recording' || rec.phase === 'paused'
  const mode = s.capture.mode
  const { access } = useNav()
  const guardedStart = useGuardedStart()

  // Hand the camera, microphone and screen over to the recorder when recording starts.
  useEffect(() => recorder.onBeforeStart(() => setReleased(true)), [])
  useEffect(() => {
    if (idle) setReleased(false)
  }, [idle])
  // The access window tries the devices itself, so let go of them meanwhile (and retry after).
  const off = released || !idle || !!access

  useEffect(() => {
    void window.nova.capture.displays().then(setDisplays)
  }, [])
  const refreshWindows = useCallback(() => {
    setLoadingWindows(true)
    window.nova.capture
      .sources('window')
      .then(setWindows)
      .finally(() => setLoadingWindows(false))
  }, [])
  useEffect(() => {
    if (mode === 'window') refreshWindows()
  }, [mode, refreshWindows])

  // ----- Live previews
  const sourceKey =
    mode === 'window' ? (s.capture.windowName ? `w:${s.capture.windowId}:${s.capture.windowName}` : null) : mode === 'area' ? `a:${s.capture.area?.displayId ?? ''}` : `s:${s.capture.displayId}`
  const screen = usePreview(
    sourceKey,
    async () => {
      const r = await resolveSource(s)
      if ('error' in r) throw new Error(r.error)
      await window.nova.capture.select(r.source.id)
      return navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 30 } }, audio: false })
    },
    off
  )
  const cam = usePreview(s.webcam.enabled ? `c:${s.webcam.deviceId}:${s.webcam.resolution}` : null, () => navigator.mediaDevices.getUserMedia(camConstraints(s)), off)
  const mic = usePreview(
    s.audio.micEnabled ? `m:${s.audio.micDeviceId}:${s.audio.noiseSuppression}` : null,
    () => navigator.mediaDevices.getUserMedia(micConstraints(s)),
    off
  )
  const micLevel = useMicLevel(mic.stream)
  const { refresh: refreshDevices } = devices
  useEffect(() => {
    if (mic.stream || cam.stream) refreshDevices()
  }, [mic.stream, cam.stream, refreshDevices])

  // ----- Preview geometry: the frame shows exactly what will be recorded.
  const display = displays.find((d) => d.id === (mode === 'area' ? s.capture.area?.displayId : s.capture.displayId)) ?? displays.find((d) => d.primary)
  const area = mode === 'area' ? s.capture.area : null
  const track = screen.stream?.getVideoTracks()[0]
  const ts = track?.getSettings()
  const srcAspect = ts?.width && ts?.height ? ts.width / ts.height : display ? display.bounds.width / display.bounds.height : 16 / 9
  const aspect = area ? area.width / area.height : srcAspect
  const crop = area && display ? { x: area.x / display.bounds.width, y: area.y / display.bounds.height, w: area.width / display.bounds.width, h: area.height / display.bounds.height } : null

  // ----- Draggable / resizable webcam overlay
  const frameRef = useRef<HTMLDivElement>(null)
  const [camLocal, setCamLocal] = useState<{ x: number; y: number; size: number } | null>(null)
  const camPos = camLocal ?? { x: s.webcam.x, y: s.webcam.y, size: s.webcam.size }
  const camAspect = s.webcam.shape === 'rounded' ? 4 / 3 : 1
  const camHeightPct = (camPos.size / camAspect) * aspect
  const drag = useRef<{ mode: 'move' | 'size'; sx: number; sy: number; o: typeof camPos; w: number; h: number } | null>(null)
  const onCamDown = (e: React.PointerEvent, m: 'move' | 'size'): void => {
    const r = frameRef.current?.getBoundingClientRect()
    if (!r) return
    e.preventDefault()
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { mode: m, sx: e.clientX, sy: e.clientY, o: camPos, w: r.width, h: r.height }
  }
  const onCamMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const dx = ((e.clientX - d.sx) / d.w) * 100
    const dy = ((e.clientY - d.sy) / d.h) * 100
    const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
    if (d.mode === 'move') {
      const hp = (d.o.size / camAspect) * aspect
      setCamLocal({ size: d.o.size, x: clamp(d.o.x + dx, 0, 100 - d.o.size), y: clamp(d.o.y + dy, 0, 100 - hp) })
    } else {
      const size = clamp(d.o.size + dx, 8, Math.min(45, 100 - d.o.x))
      const hp = (size / camAspect) * aspect
      if (d.o.y + hp <= 100) setCamLocal({ ...d.o, size })
    }
  }
  const onCamUp = (): void => {
    if (!drag.current) return
    drag.current = null
    if (camLocal) update({ webcam: camLocal })
    setCamLocal(null)
  }
  const nudgeCam = (e: React.KeyboardEvent): void => {
    const step = e.shiftKey ? 5 : 1
    const map: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const v = map[e.key]
    if (!v) return
    e.preventDefault()
    update({
      webcam: {
        x: Math.max(0, Math.min(100 - s.webcam.size, s.webcam.x + v[0])),
        y: Math.max(0, Math.min(100 - camHeightPct, s.webcam.y + v[1]))
      }
    })
  }

  // ----- Actions
  const needsWindow = mode === 'window' && !s.capture.windowName
  const startOrStop = async (): Promise<void> => {
    if (rec.phase === 'countdown') return recorder.cancelCountdown()
    if (active) return recorder.stop()
    if (needsWindow) return
    if (mode === 'area' && !s.capture.area && !(await chooseArea(s, update))) return
    guardedStart(() => recorder.start())
  }

  const chip = (() => {
    switch (rec.phase) {
      case 'recording':
        return { label: `REC ${formatClock(rec.elapsedMs)}`, cls: 'rec', bg: 'rgba(217,48,74,.14)', bd: 'rgba(217,48,74,.45)', c: '#FFB3BC' }
      case 'paused':
        return { label: `Paused ${formatClock(rec.elapsedMs)}`, cls: 'warn', bg: 'rgba(245,181,68,.12)', bd: 'rgba(245,181,68,.4)', c: 'var(--amber-text)' }
      case 'countdown':
        return { label: `Starting in ${rec.countdown}…`, cls: 'rec', bg: 'rgba(217,48,74,.12)', bd: 'rgba(217,48,74,.4)', c: 'var(--red-text)' }
      case 'preparing':
        return { label: 'Preparing…', cls: 'off', bg: 'rgba(140,175,255,.08)', bd: 'var(--line-2)', c: 'var(--muted)' }
      case 'saving':
        return { label: 'Saving…', cls: 'off', bg: 'rgba(140,175,255,.08)', bd: 'var(--line-2)', c: 'var(--muted)' }
      default:
        return { label: 'Ready', cls: 'ok', bg: 'rgba(47,209,139,.10)', bd: 'rgba(47,209,139,.28)', c: 'var(--green-text)' }
    }
  })()

  const outLabel = (() => {
    const maxH = { '720p': 720, '1080p': 1080, '1440p': 1440, '4K': 2160 }[s.capture.resolution]
    // Like the recorder, go by the shorter side (vertical areas and screens).
    const nativeH =
      area && display
        ? Math.round(Math.min(area.width, area.height) * display.scaleFactor)
        : ts?.width && ts.height
          ? Math.min(ts.width, ts.height)
          : display
            ? Math.min(display.bounds.width, display.bounds.height) * display.scaleFactor
            : maxH
    return nativeH < maxH ? `${Math.round(nativeH)}p (native)` : s.capture.resolution
  })()

  const openWindow = matchWindow(windows, s.capture.windowName, s.capture.windowId)
  const screenErr = screen.error ? (screen.error instanceof Error && !(screen.error instanceof DOMException) ? screen.error.message : describeMediaError(screen.error, 'screen')) : null

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 24, padding: 24, maxWidth: 1600, margin: '0 auto' }}>
      <section aria-label="Live preview" style={{ flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <div data-tour="source">
          <Segmented
            role="tablist"
            size="lg"
            label="Capture source"
            value={mode}
            disabled={!idle}
            onChange={(m) => update({ capture: { mode: m } })}
            options={[
              { value: 'screen', label: 'Screen', icon: 'monitor' },
              { value: 'window', label: 'Window', icon: 'window' },
              { value: 'area', label: 'Custom Area', icon: 'area' }
            ]}
          />
          </div>
          <div style={{ flex: '1 1 260px', maxWidth: 420, display: 'flex', gap: 8 }}>
            {mode === 'screen' && (
              <Select label="Display" value={display?.id ?? ''} disabled={!idle} onChange={(v) => update({ capture: { displayId: v } })} style={{ flex: 1 }}>
                {displays.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </Select>
            )}
            {mode === 'window' && (
              <>
                <Select
                  label="Window"
                  value={openWindow?.id ?? (s.capture.windowName ? 'closed' : '')}
                  disabled={!idle}
                  onChange={(v) => {
                    const w = windows.find((x) => x.id === v)
                    if (v !== 'closed') update({ capture: { windowName: w?.name ?? '', windowId: w?.id ?? '' } })
                  }}
                  style={{ flex: 1 }}
                >
                  <option value="">{loadingWindows ? 'Finding windows…' : windows.length ? 'Choose a window…' : 'No windows found'}</option>
                  {s.capture.windowName && !openWindow && (
                    <option value="closed">
                      {s.capture.windowName}
                      {loadingWindows ? '' : ' (not open)'}
                    </option>
                  )}
                  {windows.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </Select>
                <button className="icon-btn bordered t" style={{ height: 38, width: 38 }} aria-label="Refresh window list" onClick={refreshWindows} disabled={!idle}>
                  <Icon name="refresh" size={16} />
                </button>
              </>
            )}
            {mode === 'area' && (
              <button className="btn t" disabled={!idle} onClick={() => void chooseArea(s, update)}>
                <Icon name="area" size={16} />
                {area ? `Area ${Math.round(area.width * (display?.scaleFactor ?? 1))} × ${Math.round(area.height * (display?.scaleFactor ?? 1))} · Redraw` : 'Draw area'}
              </button>
            )}
          </div>
          <div style={{ flex: 1 }} />
          <span role="status" aria-live="polite" className="pill" style={{ background: chip.bg, border: `1px solid ${chip.bd}`, color: chip.c }}>
            <span className={rec.phase === 'recording' || rec.phase === 'countdown' ? 'blink' : ''} style={{ width: 8, height: 8, borderRadius: '50%', background: 'currentColor' }} />
            {chip.label}
          </span>
        </div>

        <div
          ref={frameRef}
          style={{
            position: 'relative',
            // Fit inside the viewport while keeping the exact output aspect ratio.
            width: `min(100%, calc((100vh - 300px) * ${aspect.toFixed(4)}))`,
            aspectRatio: String(aspect),
            margin: '0 auto',
            borderRadius: 16,
            overflow: 'hidden',
            background: '#050A16',
            border: `1px solid ${active ? 'rgba(255,84,104,.65)' : 'rgba(140,175,255,.14)'}`,
            boxShadow: active ? '0 0 0 4px rgba(217,48,74,.14), 0 40px 80px -40px rgba(0,0,0,.9)' : '0 40px 80px -40px rgba(0,0,0,.9)',
            touchAction: 'none'
          }}
        >
          {screen.stream && !off ? (
            crop ? (
              <Video
                stream={screen.stream}
                style={{ position: 'absolute', width: `${100 / crop.w}%`, height: `${100 / crop.h}%`, left: `${(-crop.x / crop.w) * 100}%`, top: `${(-crop.y / crop.h) * 100}%`, objectFit: 'fill' }}
              />
            ) : (
              <Video stream={screen.stream} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            )
          ) : (
            <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', background: 'radial-gradient(120% 90% at 20% 0%, #16305f 0%, #0b1426 55%, #060d1c 100%)', padding: 24 }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center', maxWidth: 420 }}>
                {active || rec.phase === 'countdown' || rec.phase === 'preparing' || rec.phase === 'saving' ? (
                  <>
                    <span className={rec.phase === 'recording' ? 'blink' : ''} style={{ width: 14, height: 14, borderRadius: '50%', background: rec.phase === 'paused' ? 'var(--amber)' : 'var(--red-2)' }} />
                    <span style={{ fontSize: 28, fontWeight: 600 }} className="num">
                      {rec.phase === 'countdown' ? rec.countdown : formatClock(rec.elapsedMs)}
                    </span>
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>
                      {rec.phase === 'saving'
                        ? 'Saving your recording…'
                        : rec.phase === 'preparing'
                          ? 'Getting your devices ready…'
                          : `Recording ${rec.sourceLabel} at ${rec.outputSize}. The preview pauses while you record to keep things smooth.`}
                    </span>
                  </>
                ) : needsWindow ? (
                  <>
                    <Icon name="window" size={32} style={{ color: '#6FB1FF' }} />
                    <span style={{ fontWeight: 600 }}>Choose a window to record</span>
                    <span style={{ fontSize: 13, color: 'var(--muted)' }}>Only that window is captured, even when other windows cover it.</span>
                  </>
                ) : mode === 'area' && !area ? (
                  <>
                    <Icon name="area" size={32} style={{ color: '#6FB1FF' }} />
                    <span style={{ fontWeight: 600 }}>Draw the area you want to record</span>
                    <button className="btn btn-primary t" onClick={() => void chooseArea(s, update)}>
                      Draw area
                    </button>
                  </>
                ) : screenErr ? (
                  <>
                    <Icon name="warning" size={30} style={{ color: 'var(--amber)' }} />
                    <span style={{ fontSize: 13, color: 'var(--text-2)' }}>{screenErr}</span>
                  </>
                ) : (
                  <div className="spinner" aria-label="Loading preview" />
                )}
              </div>
            </div>
          )}

          {s.webcam.enabled && !off && (
            <>
              <div
                role="slider"
                tabIndex={0}
                aria-label="Webcam overlay position. Drag, or use arrow keys to move."
                aria-valuetext={`${Math.round(camPos.x)}% from left, ${Math.round(camPos.y)}% from top`}
                onPointerDown={(e) => onCamDown(e, 'move')}
                onPointerMove={onCamMove}
                onPointerUp={onCamUp}
                onKeyDown={nudgeCam}
                style={{
                  position: 'absolute',
                  left: `${camPos.x}%`,
                  top: `${camPos.y}%`,
                  width: `${camPos.size}%`,
                  aspectRatio: String(camAspect),
                  borderRadius: s.webcam.shape === 'circle' ? '50%' : s.webcam.shape === 'rounded' ? '8%' : '3%',
                  overflow: 'hidden',
                  cursor: drag.current ? 'grabbing' : 'grab',
                  containerType: 'inline-size',
                  boxShadow: '0 16px 40px -12px rgba(0,0,0,.8)',
                  background: 'linear-gradient(165deg, #33507F 0%, #142440 100%)'
                }}
              >
                {cam.stream ? (
                  <Video stream={cam.stream} mirror={s.webcam.mirror} style={{ width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none' }} />
                ) : (
                  <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: cam.error ? 'var(--amber)' : '#6FB1FF', padding: 8, textAlign: 'center', fontSize: 11 }}>
                    <Icon name={cam.error ? 'cameraOff' : 'camera'} size={22} />
                  </div>
                )}
                {s.webcam.frameColor && (
                  // The same thickness, relative to the webcam, as in the recording.
                  <span data-testid="cam-frame" aria-hidden="true" style={{ position: 'absolute', inset: 0, borderRadius: 'inherit', border: `max(2px, ${CAM_FRAME * 100}cqw) solid ${s.webcam.frameColor}`, pointerEvents: 'none' }} />
                )}
              </div>
              <button
                aria-label="Resize webcam overlay"
                onPointerDown={(e) => onCamDown(e, 'size')}
                onPointerMove={onCamMove}
                onPointerUp={onCamUp}
                style={{
                  position: 'absolute',
                  left: `calc(${camPos.x + camPos.size}% - 14px)`,
                  top: `calc(${camPos.y + camHeightPct}% - 14px)`,
                  width: 22,
                  height: 22,
                  padding: 0,
                  borderRadius: '50%',
                  border: '2px solid #fff',
                  background: 'var(--accent)',
                  cursor: 'nwse-resize',
                  boxShadow: '0 4px 10px rgba(0,0,0,.5)',
                  touchAction: 'none'
                }}
              />
            </>
          )}
        </div>

        <div className="glass" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16, padding: '14px 18px' }}>
          <div style={{ flex: '1 1 220px', display: 'flex', alignItems: 'center', gap: 16 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 12, color: 'var(--muted-2)' }}>Duration</span>
              <span className="num" style={{ fontSize: 26, fontWeight: 600, color: rec.phase === 'paused' ? 'var(--amber-text)' : active ? '#fff' : 'var(--text-2)' }}>
                {formatClock(rec.elapsedMs)}
              </span>
            </div>
            {active ? (
              <button
                className="btn t"
                aria-pressed={rec.micMuted}
                disabled={!rec.micAvailable}
                onClick={() => recorder.toggleMic()}
                style={{ color: rec.micMuted ? 'var(--red-text)' : undefined }}
              >
                <Icon name={rec.micMuted || !rec.micAvailable ? 'micOff' : 'mic'} />
                {!rec.micAvailable ? 'No mic' : rec.micMuted ? 'Muted' : <LevelBars level={rec.micLevel} count={4} height={16} />}
              </button>
            ) : (
              s.audio.micEnabled && (
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--muted)' }} title="Microphone level">
                  <Icon name="mic" />
                  <LevelBars level={micLevel} count={4} height={16} />
                </span>
              )
            )}
          </div>

          <div data-tour="record" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {active && (
              <button
                className="icon-btn bordered t"
                style={{ width: 46, height: 46, borderRadius: '50%' }}
                aria-label={rec.phase === 'paused' ? 'Resume recording' : 'Pause recording'}
                onClick={() => (rec.phase === 'paused' ? recorder.resume() : recorder.pause())}
              >
                <Icon name={rec.phase === 'paused' ? 'play' : 'pause'} />
              </button>
            )}
            <button
              aria-label={active ? 'Stop recording' : rec.phase === 'countdown' ? 'Cancel countdown' : 'Start recording'}
              onClick={() => void startOrStop()}
              disabled={rec.phase === 'preparing' || rec.phase === 'saving' || (idle && needsWindow)}
              className="t"
              style={{
                width: 68,
                height: 68,
                borderRadius: '50%',
                border: '3px solid rgba(255,255,255,.9)',
                background: 'var(--red)',
                display: 'grid',
                placeItems: 'center',
                boxShadow: '0 0 0 5px rgba(217,48,74,.16), 0 12px 28px -10px rgba(217,48,74,.8)'
              }}
            >
              <span className="t" style={{ width: active ? 22 : 26, height: active ? 22 : 26, borderRadius: active ? 6 : '50%', background: '#fff' }} />
            </button>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 130 }}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>{active ? 'Stop recording' : rec.phase === 'countdown' ? 'Cancel' : 'Start recording'}</span>
              <span style={{ fontSize: 12, color: 'var(--muted-2)' }}>{idle && needsWindow ? 'Choose a window first' : shortcutText(s.shortcuts.toggleRecord)}</span>
            </div>
          </div>

          <div style={{ flex: '1 1 200px', display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 10 }}>
            <span className="pill" style={{ fontWeight: 500, background: 'rgba(140,175,255,.07)', color: 'var(--text-2)', borderRadius: 8, height: 30 }}>
              <Icon name="timer" size={14} />
              {s.capture.countdown ? `${s.capture.countdown}s countdown` : 'No countdown'}
            </span>
            <span className="pill num" style={{ fontWeight: 500, background: 'rgba(140,175,255,.07)', color: 'var(--text-2)', borderRadius: 8, height: 30 }}>
              {active ? rec.outputSize : outLabel} · {s.capture.fps} FPS
            </span>
          </div>
        </div>
        {(rec.lowSpace || rec.warning) && active && (
          <div className="notice" role="status">
            <Icon name="warning" size={16} style={{ color: 'var(--amber)', flexShrink: 0, marginTop: 1 }} />
            {rec.lowSpace ? 'Your drive is almost full. Recording stops and saves itself before it runs out.' : rec.warning}
          </div>
        )}
      </section>

      <aside
        aria-label="Recording settings"
        className="glass"
        style={{ flex: '1 1 320px', maxWidth: 380, display: 'flex', flexDirection: 'column', gap: 14, padding: 20, borderRadius: 20, boxShadow: 'var(--shadow)' }}
      >
        <h2 style={{ fontSize: 16, fontWeight: 600 }}>Recording settings</h2>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <label htmlFor="mic-dev" className="field-label">
              <Icon name="mic" size={16} style={{ color: '#6FB1FF' }} />
              Microphone
              {mic.stream && <InUse />}
            </label>
            <Switch label="Record microphone" checked={s.audio.micEnabled} onChange={(v) => update({ audio: { micEnabled: v } })} />
          </div>
          {s.audio.micEnabled && (
            <>
              <Select id="mic-dev" label="Microphone" value={s.audio.micDeviceId} onChange={(v) => update({ audio: { micDeviceId: v } })}>
                {devices.mics.length === 0 && <option value="default">No microphone found</option>}
                {devices.mics.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {deviceLabel(d, 'Microphone')}
                  </option>
                ))}
              </Select>
              {mic.error ? (
                <DeviceProblem device="microphone" error={mic.error} />
              ) : (
                <div className="meter" role="img" aria-label={`Microphone level ${Math.round((active ? rec.micLevel : micLevel) * 100)}%`}>
                  <span style={{ width: `${Math.round((active ? rec.micLevel : micLevel) * 100)}%` }} />
                </div>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <label htmlFor="mic-vol" style={{ fontSize: 12, color: 'var(--muted-2)', width: 50 }}>
                  Volume
                </label>
                <input id="mic-vol" className="range" type="range" min={0} max={100} value={s.audio.micVolume} onChange={(e) => update({ audio: { micVolume: Number(e.target.value) } })} />
                <span className="num" style={{ width: 38, textAlign: 'right', fontSize: 12, color: 'var(--text-2)' }}>{s.audio.micVolume}%</span>
              </div>
            </>
          )}
        </div>

        <div className="divider" />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="field-label">
              <Icon name="speaker" size={16} style={{ color: '#6FB1FF' }} />
              System audio
            </span>
            <Switch label="Record system audio" checked={s.audio.systemAudio} disabled={!idle} onChange={(v) => update({ audio: { systemAudio: v } })} />
          </div>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>Everything playing through your speakers or headphones.</span>
          {s.audio.systemAudio && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <label htmlFor="sys-vol" style={{ fontSize: 12, color: 'var(--muted-2)', width: 50 }}>
                Volume
              </label>
              <input id="sys-vol" className="range" type="range" min={0} max={100} value={s.audio.systemVolume} onChange={(e) => update({ audio: { systemVolume: Number(e.target.value) } })} />
              <span className="num" style={{ width: 38, textAlign: 'right', fontSize: 12, color: 'var(--text-2)' }}>{s.audio.systemVolume}%</span>
            </div>
          )}
        </div>

        <div className="divider" />

        <div data-tour="webcam" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <label htmlFor="cam-dev" className="field-label">
              <Icon name="camera" size={16} style={{ color: '#6FB1FF' }} />
              Webcam
              {cam.stream && <InUse />}
            </label>
            <Switch label="Webcam overlay" checked={s.webcam.enabled} disabled={!idle} onChange={(v) => update({ webcam: { enabled: v } })} />
          </div>
          {s.webcam.enabled && (
            <>
              <Select id="cam-dev" label="Webcam" value={s.webcam.deviceId} disabled={!idle} onChange={(v) => update({ webcam: { deviceId: v } })}>
                {devices.cams.length === 0 && <option value="">No webcam found</option>}
                {devices.cams.length > 0 && !s.webcam.deviceId && <option value="">Default camera</option>}
                {devices.cams.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {deviceLabel(d, 'Camera')}
                  </option>
                ))}
              </Select>
              {!!cam.error && <DeviceProblem device="webcam" error={cam.error} />}
              <Segmented
                label="Overlay shape"
                value={s.webcam.shape}
                onChange={(v) => update({ webcam: { shape: v } })}
                options={[
                  { value: 'circle', label: 'Circle' },
                  { value: 'rounded', label: 'Rounded' },
                  { value: 'square', label: 'Square' }
                ]}
              />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="field-label">Frame color</span>
                <FrameColor value={s.webcam.frameColor} onChange={(v) => update({ webcam: { frameColor: v } })} />
              </div>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Drag the webcam in the preview to move it. Drag its blue dot to resize it.</span>
            </>
          )}
        </div>

        <div className="divider" />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, opacity: idle ? 1 : 0.5 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span id="res-l" className="field-label">Resolution</span>
            <Segmented<Resolution>
              label="Resolution"
              value={s.capture.resolution}
              disabled={!idle}
              onChange={(v) => update({ capture: { resolution: v } })}
              options={(['720p', '1080p', '1440p', '4K'] as Resolution[]).map((r) => ({ value: r, label: r }))}
            />
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 110px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="field-label">Frame rate</span>
              <Segmented<30 | 60>
                label="Frame rate"
                value={s.capture.fps}
                disabled={!idle}
                onChange={(v) => update({ capture: { fps: v } })}
                options={[
                  { value: 30, label: '30' },
                  { value: 60, label: '60' }
                ]}
              />
            </div>
            <div style={{ flex: '2 1 170px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="field-label">Countdown</span>
              <Segmented<0 | 3 | 5 | 10>
                label="Countdown"
                value={s.capture.countdown}
                disabled={!idle}
                onChange={(v) => update({ capture: { countdown: v } })}
                options={[
                  { value: 0, label: 'Off' },
                  { value: 3, label: '3s' },
                  { value: 5, label: '5s' },
                  { value: 10, label: '10s' }
                ]}
              />
            </div>
          </div>
        </div>
        {!idle && <div style={{ fontSize: 12, color: 'var(--amber-text)' }}>Video settings are locked while recording.</div>}

        <div className="notice info" style={{ alignItems: 'center', fontSize: 12 }}>
          <Icon name="check" size={14} stroke={2.4} style={{ color: 'var(--cyan)' }} />
          {s.recording.rememberLast ? 'Your choices are remembered for next time.' : 'These choices reset when you restart Orbicap.'}
        </div>
      </aside>
    </div>
  )
}
