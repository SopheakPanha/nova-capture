// The quick tutorials. Each step points at the real control on the real screen, and where it
// makes sense (the webcam colors, say) you can try it right there.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { shortcutText, type Settings } from '@shared/types'
import { useNav, useSettings, type Route, type TourName } from '../state'
import { AccessRows } from './Access'

interface Step {
  title: string
  body: ReactNode
  /** The control to point at: an element with this data-tour name. None = a card in the middle. */
  target?: string
  route?: Route
  /** Let people use the control while the step is shown. */
  live?: boolean
  next?: string
}

const start = (s: Settings): Step[] => [
  {
    title: 'Welcome to Orbicap',
    body: (
      <>
        <p>To record your voice and your face, Orbicap needs your microphone and camera. If Windows asks, choose Yes.</p>
        <AccessRows />
        <p className="small">They’re only used for the preview and while you record. Nothing leaves your PC, and you can turn either one off any time.</p>
      </>
    ),
    next: 'Show me around'
  },
  { title: 'Pick what to record', body: <p>Your whole screen, one window, or an area you draw yourself.</p>, target: 'source', route: { name: 'studio' }, live: true },
  {
    title: 'Make the webcam yours',
    body: <p>Turn your webcam on here, then pick a shape and a frame color. In the preview, drag the webcam to move it and drag its blue dot to resize it.</p>,
    target: 'webcam',
    route: { name: 'studio' },
    live: true
  },
  {
    title: 'Start and stop',
    body: (
      <p>
        Press the red button, or <kbd className="kbd-inline">{shortcutText(s.shortcuts.toggleRecord)}</kbd> from any app. A small bar with Pause and Stop shows on your screen. It isn’t in the video.
      </p>
    ),
    target: 'record',
    route: { name: 'studio' }
  },
  { title: 'Your videos are here', body: <p>Click a video once to open it in the editor, where you can cut it and save it.</p>, target: 'library', next: 'Got it' }
]

const editor = (): Step[] => [
  { title: 'This is your video', body: <p>Click the timeline to move the white line. That’s the moment you see above. Press Space to play.</p>, target: 'timeline' },
  {
    title: 'Cut a part out',
    body: (
      <ol>
        <li>Move the white line to where the bad part starts and press Split.</li>
        <li>Do the same where it ends.</li>
        <li>Click the piece in between and press Delete. The gap closes by itself.</li>
      </ol>
    ),
    target: 'tools'
  },
  { title: 'Drag to trim', body: <p>Click a clip, then drag its edge to make it shorter. Drag the edge back out to get that part back. Drag the whole clip to change the order.</p>, target: 'timeline' },
  { title: 'Save your video', body: <p>Pick a format and export. The original recording is never changed.</p>, target: 'export', next: 'Got it' }
]

const PAD = 8
const GAP = 14
interface Box {
  x: number
  y: number
  w: number
  h: number
}

export function Tour({ name, onClose }: { name: TourName; onClose: () => void }): ReactElement {
  const { settings } = useSettings()
  const { go } = useNav()
  const steps = name === 'start' ? start(settings) : editor()
  const [i, setI] = useState(0)
  const [box, setBox] = useState<Box | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const step = steps[i]
  const last = i === steps.length - 1

  // Go to the step's screen, then keep the highlight on its control as the page moves.
  useEffect(() => {
    if (step.route) go(step.route)
    if (!step.target) {
      setBox(null)
      return
    }
    let raf = 0
    let scrolled = false
    const follow = (): void => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`)
      if (el) {
        if (!scrolled) {
          scrolled = true
          el.scrollIntoView({ block: 'nearest' })
        }
        const r = el.getBoundingClientRect()
        setBox((b) => (b && b.x === r.x && b.y === r.y && b.w === r.width && b.h === r.height ? b : { x: r.x, y: r.y, w: r.width, h: r.height }))
      }
      raf = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i])

  // Put the card where it fits next to the highlighted control.
  useLayoutEffect(() => {
    const c = card.current
    if (!c || !box) {
      setPos(null)
      return
    }
    const W = window.innerWidth
    const H = window.innerHeight
    const { offsetWidth: w, offsetHeight: h } = c
    const cx = Math.max(12, Math.min(W - w - 12, box.x + box.w / 2 - w / 2))
    const cy = Math.max(52, Math.min(H - h - 12, box.y + box.h / 2 - h / 2))
    const off = PAD + GAP
    if (box.y + box.h + off + h < H) setPos({ x: cx, y: box.y + box.h + off })
    else if (box.y - off - h > 44) setPos({ x: cx, y: box.y - off - h })
    else if (box.x - off - w > 12) setPos({ x: box.x - off - w, y: cy })
    else if (box.x + box.w + off + w < W) setPos({ x: box.x + box.w + off, y: cy })
    else setPos({ x: cx, y: H - h - 12 })
  }, [box, i])

  const next = useCallback(() => (last ? onClose() : setI((n) => n + 1)), [last, onClose])

  // The screen behind must not react to keys meant for the tutorial.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'Tab') return
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  useEffect(() => {
    card.current?.querySelector<HTMLElement>('[data-next]')?.focus()
  }, [i])

  const hole = step.target && box ? { x: box.x - PAD, y: box.y - PAD, w: box.w + PAD * 2, h: box.h + PAD * 2 } : null
  return (
    <div className="tour">
      {hole ? (
        <>
          <span className="tour-block" style={{ left: 0, top: 0, right: 0, height: Math.max(0, hole.y) }} />
          <span className="tour-block" style={{ left: 0, top: hole.y + hole.h, right: 0, bottom: 0 }} />
          <span className="tour-block" style={{ left: 0, top: hole.y, width: Math.max(0, hole.x), height: hole.h }} />
          <span className="tour-block" style={{ left: hole.x + hole.w, top: hole.y, right: 0, height: hole.h }} />
          <span className="tour-hole" style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h, pointerEvents: step.live ? 'none' : 'auto' }} />
        </>
      ) : (
        <span className="tour-block" style={{ inset: 0 }} />
      )}
      <div
        ref={card}
        className="tour-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-h"
        style={
          step.target
            ? { left: pos?.x ?? 0, top: pos?.y ?? 0, visibility: pos ? 'visible' : 'hidden', width: 340 }
            : { left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 'min(520px, calc(100vw - 32px))' }
        }
      >
        <h2 id="tour-h">{step.title}</h2>
        <div className="tour-body">{step.body}</div>
        <div className="tour-foot">
          <span className="num" style={{ fontSize: 12, color: 'var(--muted-2)' }}>
            {i + 1} of {steps.length}
          </span>
          <div style={{ flex: 1 }} />
          {!last && (
            <button className="btn btn-sm btn-ghost t" onClick={onClose}>
              Skip
            </button>
          )}
          {i > 0 && (
            <button className="btn btn-sm t" onClick={() => setI((n) => n - 1)}>
              Back
            </button>
          )}
          <button data-next className="btn btn-sm btn-primary t" onClick={next}>
            {step.next ?? 'Next'}
          </button>
        </div>
      </div>
    </div>
  )
}
