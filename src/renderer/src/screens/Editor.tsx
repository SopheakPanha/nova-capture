import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { formatBytes, formatDuration, type Cut, type EditState, type ExportOptions, type ExportProgress, type Recording } from '@shared/types'
import {
  addCut,
  cutAt,
  defaultEdit,
  isRemovedAt,
  isUnchanged,
  keptLength,
  keptSegments,
  MIN_PART,
  playableTime,
  restoreCutAt,
  sameEdit,
  setIn,
  setOut
} from '@shared/edit'
import { Icon } from '../components/Icon'
import { Segmented, Select, Thumb } from '../components/controls'
import { useNav, useRecordings } from '../state'
import { clampView, fitView, followView, panView, relativeDate, stepFrame, tickStep, zoomLevel, zoomView, type View } from '../lib/pure'

const THUMBS = 24

/** Small frames along the recording for the filmstrip, grabbed with a hidden video. */
function useThumbnails(src: string | null, duration: number, count: number): string[] {
  const [frames, setFrames] = useState<string[]>([])
  useEffect(() => {
    setFrames([])
    if (!src || !duration) return
    let cancelled = false
    const v = document.createElement('video')
    v.muted = true
    v.preload = 'auto'
    // Needed to read the frames back as images (the media protocol allows it).
    v.crossOrigin = 'anonymous'
    v.src = src
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    const ctx = canvas.getContext('2d')
    const grab = async (): Promise<void> => {
      await new Promise<void>((res, rej) => {
        v.onloadeddata = () => res()
        v.onerror = () => rej(new Error('load'))
      })
      const out: string[] = []
      for (let i = 0; i < count && !cancelled; i++) {
        const t = Math.min(duration - 0.05, ((i + 0.5) / count) * duration)
        await new Promise<void>((res) => {
          v.onseeked = () => res()
          v.currentTime = t
        })
        if (!ctx) break
        const ar = v.videoWidth / v.videoHeight || 16 / 9
        ctx.fillStyle = '#050A16'
        ctx.fillRect(0, 0, 160, 90)
        const w = Math.min(160, 90 * ar)
        const h = w / ar
        ctx.drawImage(v, (160 - w) / 2, (90 - h) / 2, w, h)
        out.push(canvas.toDataURL('image/jpeg', 0.7))
        // Show frames as they arrive, a few at a time.
        if (!cancelled && (out.length % 4 === 0 || out.length === count)) setFrames([...out])
      }
    }
    grab().catch(() => undefined)
    return () => {
      cancelled = true
      v.removeAttribute('src')
      v.load()
    }
  }, [src, duration, count])
  return frames
}

/**
 * The frame under the mouse while hovering the timeline. A second, hidden video seeks to
 * the hovered time and draws into a canvas; it's only created once you hover.
 */
function useHoverFrame(src: string): { canvasRef: React.RefObject<HTMLCanvasElement | null>; request: (t: number) => void } {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const video = useRef<HTMLVideoElement | null>(null)
  const target = useRef<number | null>(null)
  const busy = useRef(false)

  useEffect(
    () => () => {
      const v = video.current
      video.current = null
      if (v) {
        v.removeAttribute('src')
        v.load()
      }
    },
    [src]
  )

  const pump = useCallback(() => {
    const v = video.current
    if (!v || busy.current || target.current === null || v.readyState < 1) return
    busy.current = true
    v.currentTime = target.current
    target.current = null
  }, [])

  const request = useCallback(
    (t: number) => {
      if (!video.current) {
        const v = document.createElement('video')
        v.muted = true
        v.preload = 'auto'
        v.src = src
        v.onloadedmetadata = () => pump()
        v.onerror = () => (busy.current = false)
        v.onseeked = () => {
          busy.current = false
          const c = canvasRef.current
          const ctx = c?.getContext('2d')
          if (c && ctx && v.videoWidth) {
            const ar = v.videoWidth / v.videoHeight
            ctx.fillStyle = '#050A16'
            ctx.fillRect(0, 0, c.width, c.height)
            const w = Math.min(c.width, c.height * ar)
            const h = w / ar
            ctx.drawImage(v, (c.width - w) / 2, (c.height - h) / 2, w, h)
          }
          pump()
        }
        video.current = v
      }
      target.current = t
      pump()
    },
    [src, pump]
  )
  return { canvasRef, request }
}

function Picker(): ReactElement {
  const { recordings, loading } = useRecordings()
  const { go } = useNav()
  return (
    <div className="page">
      <div>
        <h1 className="page-title">Editor</h1>
        <p className="page-sub">Choose a recording to trim, cut and export.</p>
      </div>
      {loading ? (
        <div className="spinner" />
      ) : recordings.length === 0 ? (
        <div className="glass" style={{ padding: 32, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, borderStyle: 'dashed' }}>
          <Icon name="editor" size={36} style={{ color: '#6FB1FF' }} />
          <div style={{ fontWeight: 600 }}>Nothing to edit yet</div>
          <button className="btn btn-primary t" onClick={() => go({ name: 'studio' })}>
            Make a recording
          </button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 16 }}>
          {recordings.map((r) => (
            <button key={r.id} className="glass card-hover t" onClick={() => go({ name: 'editor', id: r.id })} style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 10, textAlign: 'left', color: 'var(--text)' }}>
              <Thumb src={r.thumbUrl} style={{ width: '100%' }}>
                {r.edited && (
                  <span className="badge" style={{ left: 8, top: 8, fontSize: 11, fontWeight: 700, color: 'var(--cyan-2)' }}>
                    Edited
                  </span>
                )}
                <span className="badge" style={{ right: 8, bottom: 8 }}>{formatDuration(r.durationSec)}</span>
              </Thumb>
              <span style={{ fontWeight: 600, padding: '0 4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', width: '100%' }}>{r.title}</span>
              <span style={{ fontSize: 12, color: 'var(--muted-2)', padding: '0 4px 4px' }}>{relativeDate(r.createdAt)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function Editor({ id }: { id?: string }): ReactElement {
  const [rec, setRec] = useState<Recording | null | undefined>(undefined)
  useEffect(() => {
    if (!id) {
      setRec(null)
      return
    }
    setRec(undefined)
    window.nova.library
      .get(id)
      .then((r) => setRec(r))
      .catch(() => setRec(null))
  }, [id])
  if (!id) return <Picker />
  if (rec === undefined)
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}>
        <div className="spinner" />
      </div>
    )
  if (rec === null) return <Picker />
  return <EditorView key={rec.id} rec={rec} />
}

// ---------------------------------------------------------------------------
// Timeline layers. They only depend on the view and the edit, not on the playhead,
// so playing the video (which moves the playhead 60 times a second) doesn't redraw them.

const Ruler = memo(function Ruler({ view }: { view: View }): ReactElement {
  const step = tickStep(view.span)
  const ticks: number[] = []
  for (let x = Math.ceil(view.start / step - 1e-6) * step; x <= view.start + view.span + 1e-6; x += step) ticks.push(x)
  return (
    <div aria-hidden="true" style={{ position: 'relative', height: 22, overflow: 'hidden', cursor: 'pointer' }}>
      {ticks.map((x) => (
        <span key={x.toFixed(3)} style={{ position: 'absolute', left: `${((x - view.start) / view.span) * 100}%`, bottom: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}>
          <span className="num" style={{ fontSize: 11, color: 'var(--muted-2)', transform: x - view.start < view.span * 0.03 ? 'none' : 'translateX(-30%)', whiteSpace: 'nowrap' }}>{formatDuration(x, step < 1)}</span>
          <span style={{ width: 1, height: 5, background: 'rgba(140,175,255,.3)' }} />
        </span>
      ))}
    </div>
  )
})

const Filmstrip = memo(function Filmstrip({ thumbs, view, duration, width, aspect }: { thumbs: string[]; view: View; duration: number; width: number; aspect: number }): ReactElement {
  const tileW = Math.max(48, Math.round(60 * aspect))
  const n = width > 0 ? Math.ceil(width / tileW) : 0
  return (
    <div aria-hidden="true" style={{ height: 60, borderRadius: 10, overflow: 'hidden', display: 'flex', gap: 2, background: '#050A16' }}>
      {Array.from({ length: n }, (_, i) => {
        const t = view.start + (((i + 0.5) * tileW) / width) * view.span
        const k = Math.min(THUMBS - 1, Math.max(0, Math.floor((t / Math.max(duration, 0.001)) * THUMBS)))
        const src = thumbs[k]
        return <span key={i} style={{ flex: `0 0 ${tileW - 2}px`, background: src ? `center / cover no-repeat url(${src})` : 'linear-gradient(180deg, #13223F, #0B1426)' }} />
      })}
    </div>
  )
})

const Waveform = memo(function Waveform({ peaks, view, duration, edit, width, hasAudio }: { peaks: number[]; view: View; duration: number; edit: EditState; width: number; hasAudio: boolean }): ReactElement {
  const ref = useRef<HTMLCanvasElement>(null)
  const H = 36
  useLayoutEffect(() => {
    const c = ref.current
    if (!c || !width) return
    const dpr = window.devicePixelRatio || 1
    c.width = Math.round(width * dpr)
    c.height = Math.round(H * dpr)
    const g = c.getContext('2d')
    if (!g) return
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, width, H)
    if (!peaks.length || !duration) return
    const kept = getComputedStyle(c).getPropertyValue('--cyan').trim() || '#38CFFF'
    const bar = 2
    const gap = 1
    for (let x = 0; x < width; x += bar + gap) {
      const t0 = view.start + (x / width) * view.span
      const t1 = view.start + ((x + bar) / width) * view.span
      const i0 = Math.max(0, Math.floor((t0 / duration) * peaks.length))
      const i1 = Math.max(i0 + 1, Math.ceil((t1 / duration) * peaks.length))
      let p = 0
      for (let i = i0; i < i1 && i < peaks.length; i++) p = Math.max(p, peaks[i])
      const h = Math.max(2, p * (H - 8))
      g.fillStyle = isRemovedAt(edit, (t0 + t1) / 2) ? '#2A3A58' : kept
      g.fillRect(x, (H - h) / 2, bar, h)
    }
  }, [peaks, view, duration, edit, width])
  return (
    <div aria-hidden="true" style={{ marginTop: 6, height: H, borderRadius: 10, background: 'rgba(8,15,31,.6)', overflow: 'hidden', position: 'relative' }}>
      {hasAudio && peaks.length ? (
        <canvas ref={ref} style={{ width: '100%', height: H, display: 'block' }} />
      ) : (
        <span style={{ position: 'absolute', left: 12, top: 10, fontSize: 11, color: 'var(--muted-2)' }}>{hasAudio ? 'Loading audio…' : 'No audio in this recording'}</span>
      )}
    </div>
  )
})

const CutsLayer = memo(function CutsLayer({ edit, view }: { edit: EditState; view: View }): ReactElement {
  const pct = (x: number): number => ((x - view.start) / view.span) * 100
  const dim = 'rgba(4,8,18,.72)'
  return (
    <>
      <span aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.max(0, pct(edit.inT))}%`, background: dim, pointerEvents: 'none' }} />
      <span aria-hidden="true" style={{ position: 'absolute', left: `${Math.min(100, pct(edit.outT))}%`, right: 0, top: 0, bottom: 0, background: dim, pointerEvents: 'none' }} />
      {edit.cuts.map((c) => (
        <span
          key={`${c.start}-${c.end}`}
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: `${pct(c.start)}%`,
            width: `${((c.end - c.start) / view.span) * 100}%`,
            top: 0,
            bottom: 0,
            pointerEvents: 'none',
            background: 'repeating-linear-gradient(135deg, rgba(4,8,18,.8) 0 8px, rgba(217,48,74,.28) 8px 10px)',
            borderLeft: '1px solid rgba(255,120,140,.5)',
            borderRight: '1px solid rgba(255,120,140,.5)'
          }}
        />
      ))}
    </>
  )
})

// ---------------------------------------------------------------------------

type DragMode = 'pending' | 'select' | 'head' | 'in' | 'out' | 'selA' | 'selB' | 'overview'
interface Drag {
  mode: DragMode
  x0: number
  t0: number
  before: EditState
  view0: View
}

function EditorView({ rec }: { rec: Recording }): ReactElement {
  const { go } = useNav()
  const videoRef = useRef<HTMLVideoElement>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  const [duration, setDuration] = useState(rec.durationSec || 0)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [vol, setVol] = useState(0.9)
  const [rate, setRate] = useState('1')
  const [edit, setEdit] = useState<EditState>(() => defaultEdit(rec.durationSec || 0))
  const [hist, setHist] = useState<EditState[]>([])
  const [fut, setFut] = useState<EditState[]>([])
  const [sel, setSel] = useState<Cut | null>(null)
  const [view, setView] = useState<View>(() => fitView(rec.durationSec || 0))
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const [peaks, setPeaks] = useState<number[]>([])
  const [loaded, setLoaded] = useState(false)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'failed'>('saved')
  const [notice, setNotice] = useState<string | null>(null)
  const [fmt, setFmt] = useState<ExportOptions['format']>('mp4')
  const [height, setHeight] = useState<string>('orig')
  const [fps, setFps] = useState<string>('orig')
  const [fileName, setFileName] = useState(`${rec.title} (edited)`)
  const [job, setJob] = useState<{ id: string; p: ExportProgress | null } | null>(null)
  const drag = useRef<Drag | null>(null)
  const frameRate = rec.fps && rec.fps <= 240 ? rec.fps : 30

  const thumbs = useThumbnails(rec.mediaUrl, duration, THUMBS)
  const hoverFrame = useHoverFrame(rec.mediaUrl)
  useEffect(() => {
    void window.nova.library.peaks(rec.id, 2000).then(setPeaks).catch(() => setPeaks([]))
  }, [rec.id])

  // ----- Saved edits: load them, then save every change automatically.
  const lastSaved = useRef<string>('null')
  useEffect(() => {
    let alive = true
    window.nova.library
      .getEdit(rec.id)
      .then((e) => {
        if (!alive) return
        if (e) {
          setEdit(e)
          lastSaved.current = JSON.stringify(e)
        }
      })
      .catch(() => undefined)
      .finally(() => alive && setLoaded(true))
    return () => {
      alive = false
    }
  }, [rec.id])

  const pendingSave = useRef<(() => Promise<void>) | null>(null)
  useEffect(() => {
    if (!loaded || !duration) return
    const value = isUnchanged(edit, duration) ? null : edit
    const json = JSON.stringify(value)
    if (json === lastSaved.current) {
      pendingSave.current = null
      return
    }
    const save = async (): Promise<void> => {
      pendingSave.current = null
      setSaveState('saving')
      try {
        await window.nova.library.saveEdit(rec.id, value)
        lastSaved.current = json
        setSaveState('saved')
      } catch {
        setSaveState('failed')
      }
    }
    pendingSave.current = save
    setSaveState('saving')
    const timer = setTimeout(() => void save(), 400)
    return () => clearTimeout(timer)
  }, [edit, loaded, duration, rec.id])
  // Leaving the Editor saves straight away.
  useEffect(() => () => void pendingSave.current?.(), [])

  // ----- Undo history
  const commit = useCallback((next: EditState | null, prev: EditState) => {
    if (!next || sameEdit(next, prev)) return
    setHist((h) => [...h.slice(-199), prev])
    setFut([])
    setEdit(next)
  }, [])
  const undo = (): void => {
    if (!hist.length) return
    setFut((f) => [...f, edit])
    setEdit(hist[hist.length - 1])
    setHist((h) => h.slice(0, -1))
  }
  const redo = (): void => {
    if (!fut.length) return
    setHist((h) => [...h, edit])
    setEdit(fut[fut.length - 1])
    setFut((f) => f.slice(0, -1))
  }

  const kept = useMemo(() => keptSegments(edit), [edit])
  const keptLen = useMemo(() => keptLength(edit), [edit])

  // ----- Timeline width (for the filmstrip and waveform)
  useLayoutEffect(() => {
    const el = timelineRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  // ----- Playback
  const v = (): HTMLVideoElement | null => videoRef.current
  const seek = useCallback(
    (time: number) => {
      const el = videoRef.current
      const d = el?.duration && isFinite(el.duration) ? el.duration : duration
      const c = Math.max(0, Math.min(d, time))
      if (el) el.currentTime = c
      setT(c)
      setView((vw) => followView(vw, c, d))
    },
    [duration]
  )

  useEffect(() => {
    if (!playing) return
    let raf = 0
    const loop = (): void => {
      const el = videoRef.current
      if (el) {
        const now = el.currentTime
        // Skip over cut parts while playing, and stop at the end.
        const next = playableTime(edit, now)
        if (next === null) {
          el.pause()
          el.currentTime = Math.min(edit.outT, el.duration || edit.outT)
        } else if (next - now > 0.01) {
          el.currentTime = next
        }
        setT(el.currentTime)
        setView((vw) => followView(vw, el.currentTime, duration))
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing, edit, duration])

  const togglePlay = (): void => {
    const el = v()
    if (!el) return
    if (!el.paused) {
      el.pause()
      return
    }
    const from = playableTime(edit, el.currentTime)
    el.currentTime = from === null || el.currentTime >= edit.outT - 0.05 ? (kept[0]?.start ?? edit.inT) : from
    void el.play()
  }

  useEffect(() => {
    const el = v()
    if (el) el.volume = vol
  }, [vol])
  useEffect(() => {
    const el = v()
    if (el) el.playbackRate = Number(rate)
  }, [rate])

  // ----- Editing actions
  const selLen = sel ? sel.end - sel.start : 0
  const selIsCut = !!sel && edit.cuts.some((c) => Math.abs(c.start - sel.start) < 0.002 && Math.abs(c.end - sel.end) < 0.002)
  const flash = (msg: string): void => setNotice(msg)
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 3500)
    return () => clearTimeout(id)
  }, [notice])

  const cutSelection = (): void => {
    if (sel && selIsCut) {
      commit(restoreCutAt(edit, sel.start + 0.001), edit)
      setSel(null)
      return
    }
    if (!sel || selLen < MIN_PART) {
      // No selection: Delete inside a cut brings it back.
      if (cutAt(edit, t)) commit(restoreCutAt(edit, t), edit)
      else flash('Drag across the timeline to select the part you want to remove.')
      return
    }
    const next = addCut(edit, sel, duration)
    if (!next) {
      flash("That would remove everything. Keep at least a little of the video.")
      return
    }
    commit(next, edit)
    setSel(null)
    // Continue from just after the cut, so you can watch the result.
    seek(playableTime(next, sel.end) ?? sel.start)
  }
  const restoreAll = (): void => commit({ ...edit, cuts: [] }, edit)
  const reset = (): void => {
    commit(defaultEdit(duration), edit)
    setSel(null)
  }
  const trimStartHere = (): void => commit(setIn(edit, t), edit)
  const trimEndHere = (): void => commit(setOut(edit, t, duration), edit)
  const markIn = (): void => setSel((s) => ({ start: t, end: s && s.end > t ? s.end : t }))
  const markOut = (): void => setSel((s) => ({ start: s && s.start < t ? s.start : t, end: t }))
  const zoomBy = (factor: number, anchor = t): void => setView((vw) => zoomView(vw, factor, anchor, duration))

  // ----- Keyboard shortcuts while the editor is open
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
      // Segmented controls use the arrow keys themselves.
      if (e.key.startsWith('Arrow') && target?.closest?.('[role="radiogroup"], [role="tablist"]')) return
      const k = e.key.toLowerCase()
      const handled = (): void => e.preventDefault()
      if (e.ctrlKey && k === 'z' && !e.shiftKey) {
        handled()
        undo()
      } else if (e.ctrlKey && (k === 'y' || (e.shiftKey && k === 'z'))) {
        handled()
        redo()
      } else if (e.ctrlKey || e.altKey || e.metaKey) {
        return
      } else if ((e.key === ' ' && tag !== 'BUTTON') || k === 'k') {
        handled()
        togglePlay()
      } else if (k === 'j') seek(t - 5)
      else if (k === 'l') seek(t + 5)
      else if (e.key === 'ArrowLeft') {
        handled()
        seek(e.shiftKey ? t - 1 : stepFrame(t, frameRate, -1, duration))
      } else if (e.key === 'ArrowRight') {
        handled()
        seek(e.shiftKey ? t + 1 : stepFrame(t, frameRate, 1, duration))
      } else if (k === 'i') markIn()
      else if (k === 'o') markOut()
      else if (e.key === '[') trimStartHere()
      else if (e.key === ']') trimEndHere()
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        handled()
        cutSelection()
      } else if (e.key === 'Escape') setSel(null)
      else if (e.key === 'Home') seek(edit.inT)
      else if (e.key === 'End') seek(edit.outT)
      else if (e.key === '+' || e.key === '=') zoomBy(2)
      else if (e.key === '-' || e.key === '_') zoomBy(0.5)
      else if (e.key === '0') setView(fitView(duration))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ----- Timeline mouse handling
  const rect = (): DOMRect | null => timelineRef.current?.getBoundingClientRect() ?? null
  const timeAt = (clientX: number, vw: View = view): number => {
    const r = rect()
    if (!r || !duration) return 0
    return Math.max(0, Math.min(duration, vw.start + ((clientX - r.left) / r.width) * vw.span))
  }
  /**
   * Snaps to the playhead, trim points and cut edges when within a few pixels. A trim
   * handle being dragged doesn't snap to itself or the playhead (it would stick in place).
   */
  const snap = (time: number, skip?: 'in' | 'out'): number => {
    const r = rect()
    if (!r) return time
    const tolerance = (7 / r.width) * view.span
    let best = time
    let bestD = tolerance
    // While a trim handle is dragged the playhead follows it, so skip the playhead too.
    const targets = [...(skip ? [] : [t]), ...(skip === 'in' ? [] : [edit.inT]), ...(skip === 'out' ? [] : [edit.outT]), ...edit.cuts.flatMap((x) => [x.start, x.end])]
    for (const c of targets) {
      const d = Math.abs(c - time)
      if (d < bestD) {
        best = c
        bestD = d
      }
    }
    return best
  }

  const begin = (mode: DragMode) => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    v()?.pause()
    drag.current = { mode, x0: e.clientX, t0: timeAt(e.clientX), before: edit, view0: view }
    setHover(null)
    if (mode === 'head') seek(timeAt(e.clientX))
  }

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) {
      if (e.pointerType === 'mouse') {
        const time = timeAt(e.clientX)
        setHover(time)
        hoverFrame.request(time)
      }
      return
    }
    const time = timeAt(e.clientX)
    switch (d.mode) {
      case 'pending':
      case 'select': {
        // A drag (not just a click) selects the part between where it started and the pointer.
        if (d.mode === 'pending') {
          if (Math.abs(e.clientX - d.x0) < 4) return
          d.mode = 'select'
          d.t0 = snap(d.t0)
        }
        const end = snap(time)
        setSel({ start: Math.min(d.t0, end), end: Math.max(d.t0, end) })
        break
      }
      case 'selA':
      case 'selB':
        setSel((s) => {
          if (!s) return s
          const x = snap(time)
          const other = d.mode === 'selA' ? s.end : s.start
          return { start: Math.min(x, other), end: Math.max(x, other) }
        })
        break
      case 'head':
        seek(time)
        break
      case 'in': {
        const x = snap(time, 'in')
        setEdit((ed) => setIn(ed, x))
        seek(Math.max(0, Math.min(x, edit.outT - 0.5)))
        break
      }
      case 'out': {
        const x = snap(time, 'out')
        setEdit((ed) => setOut(ed, x, duration))
        seek(Math.min(duration, Math.max(x, edit.inT + 0.5)))
        break
      }
      case 'overview': {
        const r = rect()
        if (r) setView(panView(d.view0, ((e.clientX - d.x0) / r.width) * duration, duration))
        break
      }
    }
  }

  const onUp = (e: React.PointerEvent): void => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.mode === 'pending') {
      // A click: move the playhead there. Clicking a cut part selects it (Delete brings it back).
      const time = timeAt(e.clientX)
      const c = cutAt(edit, time)
      setSel(c ? { ...c } : null)
      seek(time)
    } else if ((d.mode === 'in' || d.mode === 'out') && !sameEdit(d.before, edit)) {
      setHist((h) => [...h.slice(-199), d.before])
      setFut([])
    } else if (d.mode === 'select' && sel && sel.end - sel.start < MIN_PART) {
      setSel(null)
    }
  }

  // Mouse wheel over the timeline: zoom around the pointer; Shift+wheel scrolls sideways.
  useEffect(() => {
    const el = timelineRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      setView((vw) => {
        const horizontal = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)
        if (horizontal) return panView(vw, ((e.shiftKey ? e.deltaY : e.deltaX) / r.width) * vw.span, duration)
        const anchor = vw.start + ((e.clientX - r.left) / r.width) * vw.span
        return zoomView(vw, Math.exp(-e.deltaY * 0.0015), anchor, duration)
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [duration])

  // ----- Export
  useEffect(
    () =>
      window.nova.editor.onProgress((p) => {
        setJob((j) => (j && j.id === p.jobId ? { ...j, p } : j))
      }),
    []
  )
  const exporting = !!job && !job.p?.done
  const doExport = async (): Promise<void> => {
    if (exporting) return
    const { jobId } = await window.nova.editor.export({
      id: rec.id,
      segments: kept.map((s) => ({ start: s.start, end: s.end })),
      format: fmt,
      height: height === 'orig' ? null : Number(height),
      fps: fps === 'orig' ? null : Number(fps),
      fileName: fileName.trim() || rec.title
    })
    setJob({ id: jobId, p: null })
  }
  const outH = height === 'orig' ? rec.height : Number(height)
  const rateMBs = (fmt === 'gif' ? 1.2 : fmt === 'webm' ? 0.55 : 0.75) * Math.max(0.15, (outH * outH * 16) / 9 / (1920 * 1080)) * (fps === '30' ? 0.75 : fps === '24' ? 0.65 : 1)
  const est = keptLen * rateMBs * 1e6

  const pct = (x: number): number => (view.span ? ((x - view.start) / view.span) * 100 : 0)
  const zoom = zoomLevel(view, duration)
  const heights = [2160, 1440, 1080, 720, 480].filter((h) => h < rec.height)
  const aspect = rec.width && rec.height ? rec.width / rec.height : 16 / 9
  const changed = !isUnchanged(edit, duration)

  return (
    <div style={{ padding: '16px 24px 20px', display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 1600, margin: '0 auto' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
          <button className="link" style={{ color: 'var(--muted)', fontSize: 14 }} onClick={() => go({ name: 'library' })}>
            Library
          </button>
          <Icon name="chevronRight" size={14} stroke={2} style={{ color: '#6F80A0' }} />
          <h1 style={{ fontSize: 16, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{rec.title}</h1>
          <span className="num" style={{ flexShrink: 0, padding: '2px 8px', borderRadius: 6, background: 'rgba(140,175,255,.08)', fontSize: 12, color: 'var(--muted)' }}>
            {rec.width && rec.height ? `${rec.width} × ${rec.height}` : 'Video'}
            {rec.fps ? ` · ${rec.fps} FPS` : ''}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: saveState === 'failed' ? 'var(--amber-text)' : 'var(--muted-2)', marginRight: 6 }}>
            {saveState === 'failed' ? (
              <>
                <Icon name="warning" size={14} /> Couldn’t save edits
              </>
            ) : saveState === 'saving' ? (
              'Saving…'
            ) : changed ? (
              <>
                <Icon name="check" size={14} stroke={2.2} style={{ color: 'var(--green)' }} /> Edits saved
              </>
            ) : (
              'No edits'
            )}
          </span>
          <button className="icon-btn bordered t" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!hist.length} onClick={undo}>
            <Icon name="undo" size={16} stroke={1.9} />
          </button>
          <button className="icon-btn bordered t" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!fut.length} onClick={redo}>
            <Icon name="redo" size={16} stroke={1.9} />
          </button>
          <span aria-hidden="true" style={{ width: 1, height: 24, margin: '0 6px', background: 'rgba(140,175,255,.14)' }} />
          <button className="btn btn-primary t" disabled={exporting || !kept.length} onClick={() => void doExport()}>
            <Icon name="export" size={16} stroke={2} /> Export Video
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <section aria-label="Preview" style={{ flex: '999 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ position: 'relative', width: '100%', aspectRatio: rec.width && rec.height ? `${rec.width} / ${rec.height}` : '16 / 9', maxHeight: 'calc(100vh - 500px)', minHeight: 200, borderRadius: 16, overflow: 'hidden', background: '#050A16', border: '1px solid rgba(140,175,255,.12)', boxShadow: '0 40px 80px -40px rgba(0,0,0,.9)' }}>
            <video
              ref={videoRef}
              src={rec.mediaUrl}
              preload="auto"
              onClick={togglePlay}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration
                if (isFinite(d) && d > 0 && Math.abs(d - duration) > 0.01) {
                  setDuration(d)
                  setEdit((x) => (Math.abs(x.outT - (rec.durationSec || 0)) < 0.5 || x.outT > d ? { ...x, outT: Math.round(d * 1000) / 1000 } : x))
                  setView((vw) => (zoomLevel(vw, duration) <= 1.001 ? fitView(d) : clampView(vw, d)))
                }
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onTimeUpdate={(e) => !playing && setT(e.currentTarget.currentTime)}
              style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', cursor: 'pointer' }}
            />
            {isRemovedAt(edit, t) && !(t >= edit.outT - 0.05 && t <= edit.outT + 0.05 && !cutAt(edit, t)) ? (
              <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', background: 'rgba(4,8,18,.6)', fontSize: 13, color: 'var(--text-2)', pointerEvents: 'none' }}>
                This part is cut and won’t be exported
              </div>
            ) : null}
            <span className="badge" style={{ left: 12, top: 12 }}>{formatDuration(t, true)}</span>
          </div>

          <div className="glass" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '8px 12px', borderRadius: 14 }}>
            <button className="icon-btn t" aria-label="Back 5 seconds" title="Back 5 s (J)" onClick={() => seek(t - 5)}>
              <Icon name="back" size={16} />
            </button>
            <button className="icon-btn t" aria-label="Previous frame" title="Previous frame (←)" onClick={() => seek(stepFrame(t, frameRate, -1, duration))}>
              <Icon name="chevronRight" size={16} stroke={2.2} style={{ transform: 'scaleX(-1)' }} />
            </button>
            <button className="icon-btn btn-primary t" style={{ width: 44, height: 44, borderRadius: '50%' }} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space or K)' : 'Play (Space or K)'} onClick={togglePlay}>
              <Icon name={playing ? 'pause' : 'play'} size={16} />
            </button>
            <button className="icon-btn t" aria-label="Next frame" title="Next frame (→)" onClick={() => seek(stepFrame(t, frameRate, 1, duration))}>
              <Icon name="chevronRight" size={16} stroke={2.2} />
            </button>
            <button className="icon-btn t" aria-label="Forward 5 seconds" title="Forward 5 s (L)" onClick={() => seek(t + 5)}>
              <Icon name="forward" size={16} />
            </button>
            <span className="num" style={{ fontSize: 13, color: 'var(--text-2)', padding: '0 6px' }}>
              <span style={{ color: '#fff', fontWeight: 600 }}>{formatDuration(t, true)}</span> / {formatDuration(duration, true)}
            </span>
            <div style={{ flex: 1 }} />
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="speaker" size={16} style={{ color: 'var(--muted)' }} />
              <span className="sr-only">Preview volume</span>
              <input className="range" type="range" min={0} max={1} step={0.05} value={vol} onChange={(e) => setVol(Number(e.target.value))} style={{ width: 90 }} />
            </label>
            <Select label="Playback speed" value={rate} onChange={setRate} style={{ width: 84 }}>
              <option value="0.5">0.5×</option>
              <option value="1">1×</option>
              <option value="1.5">1.5×</option>
              <option value="2">2×</option>
            </Select>
            <button className="icon-btn t" aria-label="Full screen" onClick={() => void v()?.requestFullscreen()}>
              <Icon name="fullscreen" size={16} />
            </button>
          </div>
        </section>

        <aside aria-label="Export options" className="glass" style={{ flex: '1 1 280px', maxWidth: 340, display: 'flex', flexDirection: 'column', gap: 12, padding: 16, borderRadius: 18 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600 }}>Output</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            {[
              ['Start', formatDuration(edit.inT, true)],
              ['End', formatDuration(edit.outT, true)],
              ['Length', formatDuration(keptLen, true)]
            ].map(([k, val], i) => (
              <div key={k} style={{ padding: 10, borderRadius: 10, background: i === 2 ? 'rgba(22,119,255,.12)' : 'rgba(8,15,31,.5)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 11, color: 'var(--muted-2)' }}>{k}</span>
                <span className="num" style={{ fontSize: 13, fontWeight: 600, color: i === 2 ? 'var(--cyan-2)' : undefined }}>{val}</span>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label htmlFor="ex-name" className="field-label">File name</label>
            <input id="ex-name" className="input" value={fileName} onChange={(e) => setFileName(e.target.value)} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span className="field-label">Format</span>
            <Segmented
              label="Format"
              value={fmt}
              onChange={setFmt}
              options={[
                { value: 'mp4', label: 'MP4' },
                { value: 'webm', label: 'WebM' },
                { value: 'mov', label: 'MOV' },
                { value: 'gif', label: 'GIF' }
              ]}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
              <label htmlFor="ex-res" className="field-label">Resolution</label>
              <Select id="ex-res" label="Resolution" value={height} onChange={setHeight}>
                <option value="orig">Original</option>
                {heights.map((h) => (
                  <option key={h} value={String(h)}>
                    {h === 2160 ? '4K' : `${h}p`} — {Math.round((rec.width * h) / rec.height / 2) * 2} × {h}
                  </option>
                ))}
              </Select>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
              <label htmlFor="ex-fps" className="field-label">Frame rate</label>
              <Select id="ex-fps" label="Frame rate" value={fps} onChange={setFps} disabled={fmt === 'gif'}>
                <option value="orig">{fmt === 'gif' ? '15 FPS' : 'Original'}</option>
                <option value="30">30 FPS</option>
                <option value="24">24 FPS</option>
              </Select>
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: 10, background: 'rgba(8,15,31,.45)', fontSize: 12, color: 'var(--muted)' }}>
            <span>Estimated size</span>
            <span className="num" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>≈ {formatBytes(est)}</span>
          </div>
          {job ? (
            <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="meter">
                <span style={{ width: `${job.p?.percent ?? 0}%`, background: job.p?.error ? 'var(--amber)' : 'linear-gradient(90deg, var(--accent), var(--cyan))' }} />
              </div>
              <span style={{ fontSize: 12, color: job.p?.error ? 'var(--amber-text)' : 'var(--muted)' }}>
                {job.p?.error ? job.p.error : job.p?.done ? 'Export finished.' : `Exporting… ${job.p?.percent ?? 0}% — you can keep editing.`}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                {exporting && (
                  <button className="btn btn-sm t" onClick={() => void window.nova.editor.cancelExport(job.id)}>
                    Cancel
                  </button>
                )}
                {job.p?.outputPath && (
                  <button className="btn btn-sm t" onClick={() => void window.nova.editor.revealPath(job.p!.outputPath!)}>
                    <Icon name="folder" size={14} /> Show in folder
                  </button>
                )}
                {job.p?.done && (
                  <button className="btn btn-sm btn-ghost t" onClick={() => setJob(null)}>
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          ) : (
            <button className="btn btn-primary t" style={{ height: 42 }} title="Saved to the Exports folder next to your recordings" disabled={!kept.length} onClick={() => void doExport()}>
              Export Video
            </button>
          )}
        </aside>
      </div>

      <section aria-label="Timeline" className="glass" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '14px 16px 14px', borderRadius: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <button className="btn btn-sm t" disabled={!selIsCut && selLen < MIN_PART && !cutAt(edit, t)} title={selIsCut ? 'Bring this part back (Delete)' : 'Remove the selected part (Delete)'} onClick={cutSelection}>
            <Icon name={selIsCut || (!sel && cutAt(edit, t)) ? 'undo' : 'trash'} size={15} stroke={2} /> {selIsCut || (!sel && cutAt(edit, t)) ? 'Restore part' : 'Cut selection'}
          </button>
          <button className="btn btn-sm t" title="Start the video at the playhead ([)" onClick={trimStartHere}>
            <Icon name="trim" size={15} stroke={2} /> Trim start here
          </button>
          <button className="btn btn-sm t" title="End the video at the playhead (])" onClick={trimEndHere}>
            <Icon name="trim" size={15} stroke={2} /> Trim end here
          </button>
          {edit.cuts.length > 1 && (
            <button className="btn btn-sm btn-ghost t" style={{ color: 'var(--muted)' }} onClick={restoreAll}>
              Restore all cuts
            </button>
          )}
          <button className="btn btn-sm btn-ghost t" style={{ color: 'var(--muted)' }} disabled={!changed} onClick={reset} title="Go back to the original recording (you can undo this)">
            Reset
          </button>
          <span role="status" style={{ fontSize: 12, color: notice ? 'var(--amber-text)' : 'var(--muted-2)', paddingLeft: 6 }}>
            {notice ??
              (sel && selLen >= MIN_PART
                ? `${formatDuration(selLen, true)} selected${selIsCut ? ' (cut)' : ''}`
                : `${edit.cuts.length} cut${edit.cuts.length === 1 ? '' : 's'} · ${formatDuration(keptLen, true)} kept`)}
          </span>
          <div style={{ flex: 1 }} />
          <span style={{ fontSize: 12, color: 'var(--muted-2)' }}>Zoom</span>
          <button className="icon-btn bordered t" style={{ width: 30, height: 30 }} aria-label="Zoom out" title="Zoom out (−)" disabled={zoom <= 1.001} onClick={() => zoomBy(0.5)}>
            <span aria-hidden="true" style={{ fontSize: 16, lineHeight: 1 }}>−</span>
          </button>
          <span className="num" style={{ minWidth: 40, textAlign: 'center', fontSize: 12, color: 'var(--text-2)' }}>{zoom < 10 ? zoom.toFixed(1) : Math.round(zoom)}×</span>
          <button className="icon-btn bordered t" style={{ width: 30, height: 30 }} aria-label="Zoom in" title="Zoom in (+), or scroll on the timeline" disabled={view.span <= 0.5 + 1e-6} onClick={() => zoomBy(2)}>
            <span aria-hidden="true" style={{ fontSize: 16, lineHeight: 1 }}>+</span>
          </button>
          <button className="btn btn-sm btn-ghost t" disabled={zoom <= 1.001} onClick={() => setView(fitView(duration))} title="Show the whole recording (0)">
            Fit
          </button>
        </div>

        <div style={{ padding: '0 14px' }}>
          <div
            ref={timelineRef}
            role="group"
            aria-label="Timeline: drag to select a part, then press Delete to cut it"
            style={{ position: 'relative', userSelect: 'none', touchAction: 'none' }}
            onPointerDown={begin('pending')}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onPointerLeave={() => setHover(null)}
          >
            <div onPointerDown={begin('head')}>
              <Ruler view={view} />
            </div>
            <div style={{ position: 'relative', cursor: 'crosshair' }}>
              <Filmstrip thumbs={thumbs} view={view} duration={duration} width={width} aspect={aspect} />
              <Waveform peaks={peaks} view={view} duration={duration} edit={edit} width={width} hasAudio={rec.hasAudio} />
              <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', borderRadius: 10, pointerEvents: 'none' }}>
                <CutsLayer edit={edit} view={view} />
              </div>

              {sel && (
                <>
                  <span
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      left: `${pct(sel.start)}%`,
                      width: `${Math.max(0.15, pct(sel.end) - pct(sel.start))}%`,
                      top: -3,
                      bottom: -3,
                      pointerEvents: 'none',
                      background: selIsCut ? 'rgba(255,120,140,.12)' : 'rgba(56,207,255,.16)',
                      border: `2px solid ${selIsCut ? '#FF8FA0' : '#fff'}`,
                      borderRadius: 6,
                      boxShadow: '0 0 0 1px rgba(0,0,0,.35)'
                    }}
                  />
                  {selLen >= MIN_PART && (
                    <>
                      <span aria-hidden="true" onPointerDown={begin('selA')} style={{ position: 'absolute', left: `calc(${pct(sel.start)}% - 6px)`, top: 18, height: 26, width: 12, borderRadius: 4, background: '#fff', cursor: 'ew-resize', zIndex: 2 }} />
                      <span aria-hidden="true" onPointerDown={begin('selB')} style={{ position: 'absolute', left: `calc(${pct(sel.end)}% - 6px)`, top: 18, height: 26, width: 12, borderRadius: 4, background: '#fff', cursor: 'ew-resize', zIndex: 2 }} />
                    </>
                  )}
                </>
              )}

              <button
                aria-label={`Trim start, ${formatDuration(edit.inT, true)}`}
                onPointerDown={begin('in')}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault()
                    e.stopPropagation()
                    const dir = e.key === 'ArrowLeft' ? -1 : 1
                    commit(setIn(edit, e.shiftKey ? edit.inT + dir : stepFrame(edit.inT, frameRate, dir, duration)), edit)
                  }
                }}
                style={{ position: 'absolute', left: `calc(${pct(edit.inT)}% - 12px)`, top: -2, bottom: -2, width: 14, padding: 0, border: 0, borderRadius: '8px 0 0 8px', background: 'var(--cyan)', cursor: 'ew-resize', display: pct(edit.inT) < -1 || pct(edit.inT) > 101 ? 'none' : 'grid', placeItems: 'center', boxShadow: '0 6px 18px -6px rgba(56,207,255,.8)', touchAction: 'none', zIndex: 2 }}
              >
                <span aria-hidden="true" style={{ width: 2, height: 22, borderRadius: 2, background: '#0B1426' }} />
              </button>
              <button
                aria-label={`Trim end, ${formatDuration(edit.outT, true)}`}
                onPointerDown={begin('out')}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault()
                    e.stopPropagation()
                    const dir = e.key === 'ArrowLeft' ? -1 : 1
                    commit(setOut(edit, e.shiftKey ? edit.outT + dir : stepFrame(edit.outT, frameRate, dir, duration), duration), edit)
                  }
                }}
                style={{ position: 'absolute', left: `calc(${pct(edit.outT)}% - 2px)`, top: -2, bottom: -2, width: 14, padding: 0, border: 0, borderRadius: '0 8px 8px 0', background: 'var(--cyan)', cursor: 'ew-resize', display: pct(edit.outT) < -1 || pct(edit.outT) > 101 ? 'none' : 'grid', placeItems: 'center', boxShadow: '0 6px 18px -6px rgba(56,207,255,.8)', touchAction: 'none', zIndex: 2 }}
              >
                <span aria-hidden="true" style={{ width: 2, height: 22, borderRadius: 2, background: '#0B1426' }} />
              </button>
            </div>

            {hover !== null && (
              <div aria-hidden="true" style={{ position: 'absolute', left: `${pct(hover)}%`, top: 22, bottom: 0, width: 0, pointerEvents: 'none', zIndex: 4 }}>
                <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, borderLeft: '1px dashed rgba(255,255,255,.55)' }} />
                <div style={{ position: 'absolute', bottom: 'calc(100% + 30px)', left: pct(hover) > 85 ? -168 : pct(hover) < 15 ? 8 : -80, width: 160, padding: 4, borderRadius: 10, background: '#0B1426', border: '1px solid rgba(140,175,255,.25)', boxShadow: '0 16px 40px -12px rgba(0,0,0,.9)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <canvas ref={hoverFrame.canvasRef} width={152} height={Math.round(152 / aspect)} style={{ width: 152, height: Math.round(152 / aspect), borderRadius: 6, background: '#050A16' }} />
                  <span className="num" style={{ fontSize: 11, textAlign: 'center', color: isRemovedAt(edit, hover) ? 'var(--red-text)' : 'var(--text-2)' }}>
                    {formatDuration(hover, true)}
                    {isRemovedAt(edit, hover) ? ' · cut' : ''}
                  </span>
                </div>
              </div>
            )}

            <div
              role="slider"
              tabIndex={0}
              aria-label="Playhead"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(t)}
              aria-valuetext={formatDuration(t, true)}
              onPointerDown={begin('head')}
              style={{ position: 'absolute', left: `${pct(t)}%`, top: 0, bottom: -6, width: 0, cursor: 'grab', zIndex: 3, touchAction: 'none', display: pct(t) < -0.5 || pct(t) > 100.5 ? 'none' : undefined }}
            >
              <span aria-hidden="true" style={{ position: 'absolute', left: -1, top: 18, bottom: 0, width: 2, background: '#fff', boxShadow: '0 0 12px rgba(255,255,255,.6)' }} />
              <span className="num" aria-hidden="true" style={{ position: 'absolute', left: -30, top: -4, width: 60, height: 20, borderRadius: 6, background: '#fff', color: '#0B1426', fontSize: 11, fontWeight: 700, display: 'grid', placeItems: 'center' }}>
                {formatDuration(t, view.span < 20)}
              </span>
              <span aria-hidden="true" style={{ position: 'absolute', left: -5, top: 12, width: 10, height: 10, background: '#fff', transform: 'rotate(45deg)', borderRadius: 2 }} />
            </div>
          </div>

          {/* Where the zoomed-in view is within the whole recording; drag to move along. */}
          <div aria-hidden="true" style={{ position: 'relative', height: 6, marginTop: 10, borderRadius: 3, background: zoom > 1.001 ? 'rgba(140,175,255,.1)' : 'transparent' }}>
            {zoom > 1.001 && (
              <span
                onPointerDown={(e) => {
                  e.preventDefault()
                  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
                  drag.current = { mode: 'overview', x0: e.clientX, t0: 0, before: edit, view0: view }
                }}
                onPointerMove={onMove}
                onPointerUp={onUp}
                style={{ position: 'absolute', left: `${(view.start / duration) * 100}%`, width: `${Math.max(2, (view.span / duration) * 100)}%`, top: 0, bottom: 0, borderRadius: 3, background: 'rgba(140,175,255,.45)', cursor: 'grab' }}
              />
            )}
          </div>
        </div>
        <div style={{ fontSize: 12, color: 'var(--muted-2)', lineHeight: 1.7 }}>
          <b style={{ color: 'var(--text-2)', fontWeight: 600 }}>Drag</b> across the timeline to select, then <kbd className="kbd-inline">Delete</kbd> to cut it · click a cut to select it, <kbd className="kbd-inline">Delete</kbd> brings it back · <b style={{ color: 'var(--text-2)', fontWeight: 600 }}>scroll</b> to zoom · <kbd className="kbd-inline">←</kbd> <kbd className="kbd-inline">→</kbd> one frame · <kbd className="kbd-inline">J</kbd> <kbd className="kbd-inline">K</kbd> <kbd className="kbd-inline">L</kbd> back / play / forward · <kbd className="kbd-inline">I</kbd> <kbd className="kbd-inline">O</kbd> mark a selection · <kbd className="kbd-inline">[</kbd> <kbd className="kbd-inline">]</kbd> trim · edits save automatically
        </div>
      </section>
    </div>
  )
}
