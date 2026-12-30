import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { formatBytes, formatDuration, type Clip, type EditState, type ExportOptions, type ExportProgress, type Recording } from '@shared/types'
import {
  clipStart,
  defaultEdit,
  exportSegments,
  isUnchanged,
  locate,
  moveClip,
  removeClip,
  sameEdit,
  sanitizeEdit,
  setClipEnd,
  setClipStart,
  splitAt,
  totalLength,
  trimLeftOf,
  trimRightOf
} from '@shared/edit'
import { Icon } from '../components/Icon'
import { Segmented, Select, Thumb } from '../components/controls'
import { useNav, useRecordings, useSettings } from '../state'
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
        <p className="page-sub">Click a recording to cut it and export it.</p>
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

const WAVE_H = 30
const FILM_H = 58

/** The sound of the visible part of a clip. `from` and `to` are positions in the recording. */
const Wave = memo(function Wave({ peaks, from, to, duration, width }: { peaks: number[]; from: number; to: number; duration: number; width: number }): ReactElement {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const c = ref.current
    const w = Math.round(width)
    if (!c || w < 1) return
    const dpr = window.devicePixelRatio || 1
    c.width = Math.round(w * dpr)
    c.height = Math.round(WAVE_H * dpr)
    const g = c.getContext('2d')
    if (!g || !peaks.length || !duration) return
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.fillStyle = getComputedStyle(c).getPropertyValue('--cyan').trim() || '#38CFFF'
    const at = (x: number): number => ((from + (x / w) * (to - from)) / duration) * peaks.length
    for (let x = 0; x < w; x += 3) {
      const i0 = Math.max(0, Math.floor(at(x)))
      const i1 = Math.max(i0 + 1, Math.ceil(at(x + 2)))
      let p = 0
      for (let i = i0; i < i1 && i < peaks.length; i++) p = Math.max(p, peaks[i])
      const h = Math.max(2, p * (WAVE_H - 6))
      g.fillRect(x, (WAVE_H - h) / 2, 2, h)
    }
  }, [peaks, from, to, duration, width])
  return <canvas ref={ref} aria-hidden="true" style={{ display: 'block', width: '100%', height: WAVE_H }} />
})

/**
 * One clip on the timeline: its frames and its sound. `x` and `w` are its real position and
 * width in pixels; only the part inside the visible timeline is drawn, however long it is.
 */
const ClipView = memo(function ClipView({
  clip,
  x,
  w,
  secPerPx,
  viewW,
  thumbs,
  peaks,
  duration,
  aspect,
  hasAudio
}: {
  clip: Clip
  x: number
  w: number
  secPerPx: number
  viewW: number
  thumbs: string[]
  peaks: number[]
  duration: number
  aspect: number
  hasAudio: boolean
}): ReactElement | null {
  const L = Math.max(x, -40)
  const R = Math.min(x + w, viewW + 40)
  if (R - L < 0.5) return null
  const tile = Math.max(44, Math.round(FILM_H * aspect))
  const first = Math.floor((L - x) / tile)
  const count = Math.ceil((R - x) / tile) - first
  return (
    <div className="clip-inner" style={{ left: L - x, width: R - L }}>
      <div style={{ position: 'relative', height: FILM_H, overflow: 'hidden', background: '#050A16' }}>
        {Array.from({ length: count }, (_, k) => {
          const n = first + k
          const time = clip.start + (n + 0.5) * tile * secPerPx
          const src = thumbs[Math.min(THUMBS - 1, Math.max(0, Math.floor((time / Math.max(duration, 0.001)) * THUMBS)))]
          return <span key={n} style={{ position: 'absolute', top: 0, bottom: 0, left: x + n * tile - L, width: tile, background: src ? `center / cover no-repeat url(${src})` : 'linear-gradient(180deg, #13223F, #0B1426)' }} />
        })}
      </div>
      <div style={{ height: WAVE_H, background: 'rgba(22,60,120,.38)' }}>
        {hasAudio && peaks.length > 0 && <Wave peaks={peaks} from={clip.start + (L - x) * secPerPx} to={clip.start + (R - x) * secPerPx} duration={duration} width={R - L} />}
      </div>
    </div>
  )
})

// ---------------------------------------------------------------------------

/** The timeline shows a little room after the last clip, so its edge can be dragged out. */
const extent = (total: number): number => Math.max(total, 0.5) * 1.04

type DragMode = 'head' | 'clip' | 'move' | 'left' | 'right' | 'overview'
interface Drag {
  mode: DragMode
  x0: number
  /** The clip being dragged. */
  i: number
  before: EditState
  view0: View
  wasFit: boolean
}

function EditorView({ rec }: { rec: Recording }): ReactElement {
  const { go, tour, setTour } = useNav()
  const { settings } = useSettings()
  const videoRef = useRef<HTMLVideoElement>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  /** Length of the recording itself. */
  const [duration, setDuration] = useState(rec.durationSec || 0)
  /** The playhead, as a position in the edited video. */
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [vol, setVol] = useState(0.9)
  const [rate, setRate] = useState('1')
  const [edit, setEdit] = useState<EditState>(() => defaultEdit(rec.durationSec || 0))
  const [hist, setHist] = useState<EditState[]>([])
  const [fut, setFut] = useState<EditState[]>([])
  /** The selected clip. */
  const [sel, setSel] = useState<number | null>(null)
  const [view, setView] = useState<View>(() => fitView(extent(rec.durationSec || 0)))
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
  /** What a drag looks like right now: pixels moved, or seconds the left edge moved. */
  const [ghost, setGhost] = useState<{ mode: 'move' | 'left' | 'right'; i: number; dx: number; to: number; shift: number } | null>(null)
  /** The clip the player is in. */
  const cur = useRef(0)
  const reloads = useRef(0)
  const frameRate = rec.fps && rec.fps <= 240 ? rec.fps : 30
  const total = useMemo(() => totalLength(edit), [edit])

  const thumbs = useThumbnails(rec.mediaUrl, duration, THUMBS)
  const hoverFrame = useHoverFrame(rec.mediaUrl)
  useEffect(() => {
    void window.nova.library.peaks(rec.id, 4000).then(setPeaks).catch(() => setPeaks([]))
  }, [rec.id])

  // ----- Playback. The player shows the recording; `t` says where that is in the edited video.
  const v = (): HTMLVideoElement | null => videoRef.current
  const seekIn = useCallback((e: EditState, time: number) => {
    const all = totalLength(e)
    const to = Math.max(0, Math.min(all, time))
    const { index, source } = locate(e, to)
    cur.current = index
    if (videoRef.current) videoRef.current.currentTime = source
    setT(to)
    setView((vw) => followView(vw, to, extent(all)))
  }, [])
  const seek = (time: number): void => seekIn(edit, time)

  // ----- Saved edits: load them, then save every change automatically.
  const lastSaved = useRef<string>('null')
  useEffect(() => {
    let alive = true
    window.nova.library
      .getEdit(rec.id)
      .then((e) => {
        if (!alive || !e) return
        setEdit(e)
        lastSaved.current = JSON.stringify(e)
        setView(fitView(extent(totalLength(e))))
        seekIn(e, 0)
      })
      .catch(() => undefined)
      .finally(() => alive && setLoaded(true))
    return () => {
      alive = false
    }
  }, [rec.id, seekIn])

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
  // Leaving the Editor, or closing the window, saves straight away.
  useEffect(() => {
    const flush = (): void => void pendingSave.current?.()
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [])

  // The first time a video is opened here, show how editing works.
  const showTour = loaded && !settings.tutorial.editor && settings.tutorial.start
  useEffect(() => {
    if (showTour) setTour('editor')
  }, [showTour, setTour])

  // ----- Changing the edit, with undo
  const isFit = (vw: View, all: number): boolean => vw.start < 1e-6 && Math.abs(vw.span - extent(all)) < 1e-3
  /** Shows a changed edit: the timeline stays fitted if it was, and the playhead goes to `time`. */
  const show = (next: EditState, time: number, wasFit = isFit(view, total)): void => {
    const all = totalLength(next)
    setEdit(next)
    setView((vw) => (wasFit ? fitView(extent(all)) : clampView(vw, extent(all))))
    seekIn(next, time)
  }
  const commit = (next: EditState | null, time = t, before = edit, wasFit?: boolean): boolean => {
    if (!next || sameEdit(next, before)) return false
    setHist((h) => [...h.slice(-199), before])
    setFut([])
    show(next, time, wasFit)
    return true
  }
  const undo = (): void => {
    if (!hist.length) return
    setFut((f) => [...f, edit])
    setHist((h) => h.slice(0, -1))
    setSel(null)
    show(hist[hist.length - 1], t)
  }
  const redo = (): void => {
    if (!fut.length) return
    setHist((h) => [...h, edit])
    setFut((f) => f.slice(0, -1))
    setSel(null)
    show(fut[fut.length - 1], t)
  }

  // ----- Timeline width
  useLayoutEffect(() => {
    const el = timelineRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  /** Continues with the next clip; false when there is none. */
  const nextClip = useCallback((e: EditState): boolean => {
    const el = videoRef.current
    const n = e.clips[cur.current + 1]
    if (!el || !n) return false
    cur.current++
    // After a plain split the next clip simply goes on, so don't interrupt playback.
    if (Math.abs(n.start - el.currentTime) > 0.04) el.currentTime = n.start
    return true
  }, [])

  useEffect(() => {
    if (!playing) return
    let raf = 0
    const loop = (): void => {
      const el = videoRef.current
      const c = edit.clips[cur.current]
      if (el && c) {
        let now = clipStart(edit, cur.current) + Math.max(0, el.currentTime - c.start)
        if (el.currentTime >= c.end - 0.012) {
          if (nextClip(edit)) now = clipStart(edit, cur.current)
          else {
            el.pause()
            now = totalLength(edit)
          }
        }
        setT(now)
        setView((vw) => followView(vw, now, extent(totalLength(edit))))
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing, edit, nextClip])

  const togglePlay = (): void => {
    const el = v()
    if (!el) return
    if (!el.paused) {
      el.pause()
      return
    }
    // From the start again once it has played to the end.
    seek(t >= total - 0.05 ? 0 : t)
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
  const flash = (msg: string): void => setNotice(msg)
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(id)
  }, [notice])

  const split = (): void => {
    const next = splitAt(edit, t)
    if (!next) {
      flash('Move the white line to where you want to split.')
      return
    }
    commit(next)
    setSel(locate(next, t).index)
  }
  const remove = (): void => {
    if (edit.clips.length < 2) {
      flash('Split the video first, then delete the part you don’t want.')
      return
    }
    if (sel === null) {
      flash('Click the clip you want to delete first.')
      return
    }
    // Continue where the clip was, to see how the new join looks.
    commit(removeClip(edit, sel), clipStart(edit, sel))
    setSel(null)
  }
  const deleteLeft = (): void => {
    const { index } = locate(edit, t)
    if (!commit(trimLeftOf(edit, t), clipStart(edit, index))) flash('There’s nothing to the left of the white line in this clip.')
  }
  const deleteRight = (): void => {
    const next = trimRightOf(edit, t, duration)
    // Stay on the last frame that's left, not on the clip after it.
    if (!commit(next, next && t < totalLength(next) ? t : t - 1 / frameRate)) flash('There’s nothing to the right of the white line in this clip.')
  }
  const reset = (): void => {
    commit(defaultEdit(duration), 0)
    setSel(null)
  }
  const toEdge = (dir: -1 | 1): void => {
    const edges = [...edit.clips.map((_, i) => clipStart(edit, i)), total]
    const to = dir < 0 ? edges.filter((x) => x < t - 0.02).pop() : edges.find((x) => x > t + 0.02)
    if (to !== undefined) seek(to)
  }
  const zoomBy = (factor: number, anchor = t): void => setView((vw) => zoomView(vw, factor, anchor, extent(total)))

  // ----- Keyboard shortcuts while the editor is open
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || drag.current) return
      // Segmented controls use the arrow keys themselves.
      if (e.key.startsWith('Arrow') && target?.closest?.('[role="radiogroup"], [role="tablist"]')) return
      const k = e.key.toLowerCase()
      const run = (fn: () => void): void => {
        e.preventDefault()
        fn()
      }
      if (e.ctrlKey && k === 'z' && !e.shiftKey) run(undo)
      else if (e.ctrlKey && (k === 'y' || (e.shiftKey && k === 'z'))) run(redo)
      else if (e.ctrlKey && k === 'b') run(split)
      else if (e.ctrlKey || e.altKey || e.metaKey) return
      else if ((e.key === ' ' && tag !== 'BUTTON') || k === 'k') run(togglePlay)
      else if (k === 's') split()
      else if (k === 'q' || e.key === '[') deleteLeft()
      else if (k === 'w' || e.key === ']') deleteRight()
      else if (k === 'j') seek(t - 5)
      else if (k === 'l') seek(t + 5)
      else if (e.key === 'ArrowLeft') run(() => seek(e.shiftKey ? t - 1 : stepFrame(t, frameRate, -1, total)))
      else if (e.key === 'ArrowRight') run(() => seek(e.shiftKey ? t + 1 : stepFrame(t, frameRate, 1, total)))
      else if (e.key === 'ArrowUp') run(() => toEdge(-1))
      else if (e.key === 'ArrowDown') run(() => toEdge(1))
      else if (e.key === 'Delete' || e.key === 'Backspace') run(remove)
      else if (e.key === 'Escape') setSel(null)
      else if (e.key === 'Home') run(() => seek(0))
      else if (e.key === 'End') run(() => seek(total))
      else if (e.key === '+' || e.key === '=') zoomBy(2)
      else if (e.key === '-' || e.key === '_') zoomBy(0.5)
      else if (e.key === '0') setView(fitView(extent(total)))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ----- Timeline mouse handling
  const secPerPx = width ? view.span / width : 0
  const xOf = (time: number): number => (secPerPx ? (time - view.start) / secPerPx : 0)
  const timeAt = (clientX: number): number => {
    const r = timelineRef.current?.getBoundingClientRect()
    return r && r.width ? Math.max(0, Math.min(total, view.start + ((clientX - r.left) / r.width) * view.span)) : 0
  }
  /** Sticks to the borders between clips when within a few pixels. */
  const snap = (time: number): number => {
    const near = [...edit.clips.map((_, i) => clipStart(edit, i)), total].find((x) => Math.abs(x - time) < 6 * secPerPx)
    return near ?? time
  }

  const begin =
    (mode: DragMode, i = 0) =>
    (e: React.PointerEvent): void => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
      v()?.pause()
      drag.current = { mode, x0: e.clientX, i, before: edit, view0: view, wasFit: isFit(view, total) }
      setHover(null)
      if (mode === 'head') seek(snap(timeAt(e.clientX)))
      if (mode === 'left' || mode === 'right') setSel(i)
    }

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) {
      if (e.pointerType === 'mouse') {
        const time = timeAt(e.clientX)
        setHover(time)
        hoverFrame.request(locate(edit, time).source)
      }
      return
    }
    const dx = e.clientX - d.x0
    if (d.mode === 'clip') {
      // A click selects; dragging moves the clip, or the playhead when there's only one clip.
      if (Math.abs(dx) < 5) return
      d.mode = d.before.clips.length > 1 ? 'move' : 'head'
      if (d.mode === 'move') setSel(d.i)
    }
    const c = d.before.clips[d.i]
    if (d.mode === 'head') seek(snap(timeAt(e.clientX)))
    else if (d.mode === 'move') {
      const at = timeAt(e.clientX)
      const to = d.before.clips.reduce((n, k, i) => (i !== d.i && clipStart(d.before, i) + (k.end - k.start) / 2 < at ? n + 1 : n), 0)
      setGhost({ mode: 'move', i: d.i, dx, to, shift: 0 })
    } else if (d.mode === 'left') {
      const next = setClipStart(d.before, d.i, c.start + dx * secPerPx)
      setEdit(next)
      setGhost({ mode: 'left', i: d.i, dx: 0, to: 0, shift: next.clips[d.i].start - c.start })
      if (v()) v()!.currentTime = next.clips[d.i].start
    } else if (d.mode === 'right') {
      const next = setClipEnd(d.before, d.i, c.end + dx * secPerPx, duration)
      setEdit(next)
      setGhost({ mode: 'right', i: d.i, dx: 0, to: 0, shift: 0 })
      if (v()) v()!.currentTime = Math.max(c.start, next.clips[d.i].end - 1 / frameRate)
    } else if (d.mode === 'overview') {
      const r = timelineRef.current?.getBoundingClientRect()
      if (r) setView(panView(d.view0, (dx / r.width) * extent(total), extent(total)))
    }
  }

  const onUp = (e: React.PointerEvent): void => {
    const d = drag.current
    const g = ghost
    drag.current = null
    setGhost(null)
    if (!d) return
    if (d.mode === 'clip') {
      setSel(d.i)
      seek(timeAt(e.clientX))
    } else if (d.mode === 'move' && g) {
      const next = moveClip(d.before, d.i, g.to)
      if (commit(next, clipStart(next, g.to))) setSel(g.to)
    } else if (d.mode === 'left' || d.mode === 'right') {
      const edge = clipStart(edit, d.i) + (d.mode === 'left' ? 0 : edit.clips[d.i].end - edit.clips[d.i].start - 1 / frameRate)
      if (!commit(edit, edge, d.before, d.wasFit)) seek(edge)
    }
  }
  /** Windows took the mouse away mid-drag: put things back. */
  const onCancel = (): void => {
    const d = drag.current
    drag.current = null
    setGhost(null)
    if (d && (d.mode === 'left' || d.mode === 'right')) setEdit(d.before)
  }

  // Mouse wheel over the timeline: zoom around the pointer; Shift+wheel scrolls sideways.
  useEffect(() => {
    const el = timelineRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      if (drag.current) return
      const r = el.getBoundingClientRect()
      setView((vw) => {
        const horizontal = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)
        if (horizontal) return panView(vw, ((e.shiftKey ? e.deltaY : e.deltaX) / r.width) * vw.span, extent(total))
        const anchor = vw.start + ((e.clientX - r.left) / r.width) * vw.span
        return zoomView(vw, Math.exp(-e.deltaY * 0.0015), anchor, extent(total))
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [total])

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
    try {
      const { jobId } = await window.nova.editor.export({
        id: rec.id,
        segments: exportSegments(edit),
        format: fmt,
        height: height === 'orig' ? null : Number(height),
        fps: fps === 'orig' ? null : Number(fps),
        fileName: fileName.trim() || rec.title
      })
      setJob({ id: jobId, p: null })
    } catch (err) {
      const gone = /not found/i.test(String(err))
      setJob({
        id: '',
        p: { jobId: '', percent: 0, done: true, outputPath: null, error: gone ? 'This recording is no longer in your folder. It may have been moved or deleted.' : 'The export could not start. Check that your save folder is connected and has free space.' }
      })
    }
  }
  const outH = height === 'orig' ? rec.height : Number(height)
  const rateMBs = (fmt === 'gif' ? 1.2 : fmt === 'webm' ? 0.55 : 0.75) * Math.max(0.15, (outH * outH * 16) / 9 / (1920 * 1080)) * (fps === '30' ? 0.75 : fps === '24' ? 0.65 : 1)
  const est = total * rateMBs * 1e6

  const pct = (x: number): number => (view.span ? ((x - view.start) / view.span) * 100 : 0)
  const zoom = zoomLevel(view, extent(total))
  const heights = [2160, 1440, 1080, 720, 480].filter((h) => h < rec.height)
  const aspect = rec.width && rec.height ? rec.width / rec.height : 16 / 9
  const changed = !isUnchanged(edit, duration)
  const trimming = ghost?.mode === 'left' || ghost?.mode === 'right'

  return (
    // The whole editor fits the window: the preview takes the room that's left, the timeline is always in view.
    <div style={{ height: '100%', minHeight: 500, padding: '14px 24px 16px', display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 1800, margin: '0 auto' }}>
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
        <span role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: saveState === 'failed' ? 'var(--amber-text)' : 'var(--muted-2)' }}>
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
        <button className="btn btn-sm btn-primary t" disabled={exporting} onClick={() => void doExport()}>
          <Icon name="export" size={15} stroke={2} /> {exporting ? `Exporting… ${job?.p?.percent ?? 0}%` : 'Export Video'}
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 14 }}>
        <section aria-label="Preview" style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ position: 'relative', flex: 1, minHeight: 0, borderRadius: 14, overflow: 'hidden', background: '#050A16', border: '1px solid rgba(140,175,255,.12)' }}>
            <video
              ref={videoRef}
              src={rec.mediaUrl}
              preload="auto"
              onClick={togglePlay}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration
                if (isFinite(d) && d > 0 && Math.abs(d - duration) > 0.01) {
                  // The file knows its length best; the saved details can be slightly off.
                  const next = isUnchanged(edit, duration) ? defaultEdit(d) : (sanitizeEdit(edit, d) ?? defaultEdit(d))
                  setDuration(d)
                  setEdit(next)
                  setView(fitView(extent(totalLength(next))))
                }
                e.currentTarget.currentTime = locate(edit, t).source
              }}
              onError={(e) => {
                // The player can give up when the PC is very busy; load the video again, up to three times.
                const el = e.currentTarget
                if (reloads.current++ < 3) setTimeout(() => el.isConnected && el.load(), 1000)
              }}
              onPlay={() => setPlaying(true)}
              onPause={(e) => {
                // The recording ended, but a clip from earlier in it can still follow.
                if (e.currentTarget.ended && nextClip(edit)) void e.currentTarget.play()
                else setPlaying(false)
              }}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', display: 'block', cursor: 'pointer' }}
            />
          </div>

          <div className="glass" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 14 }}>
            <span className="num" style={{ fontSize: 13, color: 'var(--text-2)', minWidth: 116 }}>
              <span style={{ color: 'var(--cyan-2)', fontWeight: 600 }}>{formatDuration(t, true)}</span> / {formatDuration(total, true)}
            </span>
            <div style={{ flex: 1, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 6 }}>
              <button className="icon-btn t" aria-label="Back 5 seconds" title="Back 5 s (J)" onClick={() => seek(t - 5)}>
                <Icon name="back" size={16} />
              </button>
              <button className="icon-btn t" aria-label="Previous frame" title="Previous frame (←)" onClick={() => seek(stepFrame(t, frameRate, -1, total))}>
                <Icon name="chevronRight" size={16} stroke={2.2} style={{ transform: 'scaleX(-1)' }} />
              </button>
              <button className="icon-btn btn-primary t" style={{ width: 42, height: 42, borderRadius: '50%' }} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={togglePlay}>
                <Icon name={playing ? 'pause' : 'play'} size={16} />
              </button>
              <button className="icon-btn t" aria-label="Next frame" title="Next frame (→)" onClick={() => seek(stepFrame(t, frameRate, 1, total))}>
                <Icon name="chevronRight" size={16} stroke={2.2} />
              </button>
              <button className="icon-btn t" aria-label="Forward 5 seconds" title="Forward 5 s (L)" onClick={() => seek(t + 5)}>
                <Icon name="forward" size={16} />
              </button>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="speaker" size={16} style={{ color: 'var(--muted)' }} />
              <span className="sr-only">Preview volume</span>
              <input className="range" type="range" min={0} max={1} step={0.05} value={vol} onChange={(e) => setVol(Number(e.target.value))} style={{ width: 80 }} />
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

        <aside data-tour="export" aria-label="Export options" className="glass" style={{ flex: '0 0 clamp(250px, 22vw, 320px)', alignSelf: 'flex-start', maxHeight: '100%', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: 16, borderRadius: 18 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600 }}>Output</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            {[
              ['Clips', String(edit.clips.length)],
              ['Removed', formatDuration(Math.max(0, duration - total), true)],
              ['Length', formatDuration(total, true)]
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
            <button className="btn btn-primary t" style={{ height: 42 }} title="Saved to the Exports folder next to your recordings" onClick={() => void doExport()}>
              Export Video
            </button>
          )}
        </aside>
      </div>

      <section aria-label="Timeline" className="glass" style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 16px 12px', borderRadius: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <button className="icon-btn t" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!hist.length} onClick={undo}>
            <Icon name="undo" size={17} stroke={1.9} />
          </button>
          <button className="icon-btn t" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!fut.length} onClick={redo}>
            <Icon name="redo" size={17} stroke={1.9} />
          </button>
          <span aria-hidden="true" className="tl-sep" />
          <div data-tour="tools" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <button className="btn btn-sm t" title="Split at the white line (Ctrl+B or S)" onClick={split}>
              <Icon name="split" size={15} stroke={2} /> Split
            </button>
            <button className="btn btn-sm t" title="Remove everything before the white line in this clip (Q)" onClick={deleteLeft}>
              <Icon name="trimLeft" size={16} stroke={2} /> Delete left
            </button>
            <button className="btn btn-sm t" title="Remove everything after the white line in this clip (W)" onClick={deleteRight}>
              <Icon name="trimRight" size={16} stroke={2} /> Delete right
            </button>
            <button className="btn btn-sm t" title="Delete the selected clip (Delete)" onClick={remove} style={sel !== null && edit.clips.length > 1 ? { color: 'var(--red-text)', borderColor: 'rgba(255,84,104,.4)' } : undefined}>
              <Icon name="trash" size={15} stroke={2} /> Delete
            </button>
          </div>
          <button className="btn btn-sm btn-ghost t" style={{ color: 'var(--muted)' }} disabled={!changed} onClick={reset} title="Go back to the original recording (you can undo this)">
            Reset
          </button>
          <span role="status" style={{ fontSize: 12, color: notice ? 'var(--amber-text)' : 'var(--muted-2)', paddingLeft: 6 }}>
            {notice ?? `${edit.clips.length} clip${edit.clips.length === 1 ? '' : 's'} · ${formatDuration(total, true)}`}
          </span>
          <div style={{ flex: 1 }} />
          <button className="icon-btn t" style={{ width: 30, height: 30 }} aria-label="Zoom out" title="Zoom out (−)" disabled={zoom <= 1.001} onClick={() => zoomBy(0.5)}>
            <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1 }}>−</span>
          </button>
          <input
            className="range"
            aria-label="Timeline zoom"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={extent(total) > 0.51 ? Math.log(zoom) / Math.log(extent(total) / 0.5) : 0}
            onChange={(e) => {
              const span = extent(total) / Math.pow(extent(total) / 0.5, Number(e.target.value))
              setView((vw) => zoomView(vw, vw.span / span, t, extent(total)))
            }}
            style={{ width: 110 }}
          />
          <button className="icon-btn t" style={{ width: 30, height: 30 }} aria-label="Zoom in" title="Zoom in (+), or scroll on the timeline" disabled={view.span <= 0.5 + 1e-6} onClick={() => zoomBy(2)}>
            <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1 }}>+</span>
          </button>
          <button className="btn btn-sm btn-ghost t" disabled={zoom <= 1.001} onClick={() => setView(fitView(extent(total)))} title="Show the whole video (0)">
            Fit
          </button>
          <button className="icon-btn t" style={{ width: 30, height: 30, fontWeight: 700 }} aria-label="How editing works" title="How editing works" disabled={!!tour} onClick={() => setTour('editor')}>
            ?
          </button>
        </div>

        <div
          ref={timelineRef}
          data-tour="timeline"
          role="group"
          aria-label="Timeline"
          style={{ position: 'relative', userSelect: 'none', touchAction: 'none' }}
          onPointerDown={begin('head')}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onCancel}
          onPointerLeave={() => setHover(null)}
        >
          <Ruler view={view} />
          <div style={{ position: 'relative', height: FILM_H + WAVE_H + 4, overflow: 'hidden', borderRadius: 8, background: 'rgba(8,15,31,.6)' }}>
            {edit.clips.map((c, i) => {
              const moving = ghost?.mode === 'move' && ghost.i === i
              // While the left edge is dragged, the clip's right side stays where it is; the gap closes on release.
              const shift = ghost?.mode === 'left' && i >= ghost.i ? ghost.shift : 0
              const x = xOf(clipStart(edit, i) + shift)
              const w = secPerPx ? (c.end - c.start) / secPerPx : 0
              if (x + w < -60 || x > width + 60) return null
              const on = sel === i
              return (
                <div
                  key={i}
                  role="button"
                  tabIndex={-1}
                  aria-label={`Clip ${i + 1}, ${formatDuration(c.end - c.start, true)}`}
                  aria-pressed={on}
                  className={`clip ${on ? 'on' : ''} ${moving ? 'moving' : ''}`}
                  onPointerDown={begin('clip', i)}
                  style={{ left: x, width: Math.max(2, w - 2), transform: moving ? `translateX(${ghost.dx}px)` : undefined, zIndex: moving ? 4 : on ? 2 : 1 }}
                >
                  <ClipView clip={c} x={x} w={w - 2} secPerPx={secPerPx} viewW={width} thumbs={thumbs} peaks={peaks} duration={duration} aspect={aspect} hasAudio={rec.hasAudio} />
                  {w > 14 &&
                    (['left', 'right'] as const).map((side) => (
                      <span
                        key={side}
                        role="slider"
                        tabIndex={on ? 0 : -1}
                        aria-label={`${side === 'left' ? 'Start' : 'End'} of clip ${i + 1}`}
                        aria-valuemin={0}
                        aria-valuemax={Math.round(duration * 10) / 10}
                        aria-valuenow={Math.round((side === 'left' ? c.start : c.end) * 10) / 10}
                        aria-valuetext={formatDuration(side === 'left' ? c.start : c.end, true)}
                        className={`clip-edge ${side}`}
                        onPointerDown={begin(side, i)}
                        onKeyDown={(e) => {
                          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                          e.preventDefault()
                          e.stopPropagation()
                          const by = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / frameRate)
                          if (side === 'left') commit(setClipStart(edit, i, c.start + by), clipStart(edit, i))
                          else {
                            const next = setClipEnd(edit, i, c.end + by, duration)
                            commit(next, clipStart(next, i) + next.clips[i].end - next.clips[i].start - 1 / frameRate)
                          }
                        }}
                      />
                    ))}
                </div>
              )
            })}
            {ghost?.mode === 'move' && ghost.to !== ghost.i && (
              <span
                aria-hidden="true"
                className="clip-drop"
                style={{ left: xOf(ghost.to < ghost.i ? clipStart(edit, ghost.to) : clipStart(edit, ghost.to + 1)) - 2 }}
              />
            )}
            {!rec.hasAudio && <span style={{ position: 'absolute', zIndex: 3, left: 10, bottom: 9, fontSize: 11, color: 'var(--muted-2)', pointerEvents: 'none' }}>No sound in this recording</span>}
          </div>

          {hover !== null && (
            <div aria-hidden="true" style={{ position: 'absolute', left: `${pct(hover)}%`, top: 22, bottom: 0, width: 0, pointerEvents: 'none', zIndex: 5 }}>
              <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, borderLeft: '1px dashed rgba(255,255,255,.45)' }} />
              <div style={{ position: 'absolute', bottom: 'calc(100% + 26px)', left: pct(hover) > 85 ? -168 : pct(hover) < 15 ? 8 : -80, width: 160, padding: 4, borderRadius: 10, background: '#0B1426', border: '1px solid rgba(140,175,255,.25)', boxShadow: '0 16px 40px -12px rgba(0,0,0,.9)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <canvas ref={hoverFrame.canvasRef} width={152} height={Math.round(152 / aspect)} style={{ width: 152, height: Math.round(152 / aspect), borderRadius: 6, background: '#050A16' }} />
                <span className="num" style={{ fontSize: 11, textAlign: 'center', color: 'var(--text-2)' }}>{formatDuration(hover, true)}</span>
              </div>
            </div>
          )}

          <div
            role="slider"
            tabIndex={0}
            aria-label="Playhead"
            aria-valuemin={0}
            aria-valuemax={Math.round(total)}
            aria-valuenow={Math.round(t)}
            aria-valuetext={formatDuration(t, true)}
            onPointerDown={begin('head')}
            style={{ position: 'absolute', left: `${pct(t)}%`, top: 0, bottom: -4, width: 0, cursor: 'ew-resize', zIndex: 6, touchAction: 'none', display: trimming || pct(t) < -0.5 || pct(t) > 100.5 ? 'none' : undefined }}
          >
            {/* Only the flag can be grabbed; the line lets clicks through to the clips. */}
            <span aria-hidden="true" style={{ position: 'absolute', left: -1, top: 14, bottom: 0, width: 2, background: '#fff', boxShadow: '0 0 0 1px rgba(0,0,0,.35)', pointerEvents: 'none' }} />
            <span className="num" aria-hidden="true" style={{ position: 'absolute', left: -28, top: -2, width: 56, height: 18, borderRadius: 6, background: '#fff', color: '#0B1426', fontSize: 11, fontWeight: 700, display: 'grid', placeItems: 'center' }}>
              {formatDuration(t, true)}
            </span>
          </div>
        </div>

        {/* Where the zoomed-in view is within the whole video; drag to move along. */}
        {zoom > 1.001 && (
          <div aria-hidden="true" style={{ position: 'relative', height: 8, borderRadius: 4, background: 'rgba(140,175,255,.1)' }}>
            <span
              onPointerDown={begin('overview')}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onCancel}
              style={{ position: 'absolute', left: `${(view.start / extent(total)) * 100}%`, width: `${Math.max(2, (view.span / extent(total)) * 100)}%`, top: 0, bottom: 0, borderRadius: 4, background: 'rgba(140,175,255,.45)', cursor: 'grab' }}
            />
          </div>
        )}
      </section>
    </div>
  )
}
