import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { AreaRect } from '@shared/types'
import type { AreaInit } from '../../../preload/api'
import { Icon } from '../components/Icon'
import { fitSize } from '../lib/pure'

interface R {
  x: number
  y: number
  w: number
  h: number
}

const MIN = 48

export function AreaApp(): ReactElement | null {
  const [init, setInit] = useState<AreaInit | null>(null)
  const [rect, setRect] = useState<R | null>(null)
  const drag = useRef<{ mode: 'new' | 'move'; sx: number; sy: number; o: R | null } | null>(null)

  useEffect(() => {
    void window.novaArea?.getInit().then((i) => {
      if (!i) return
      setInit(i)
      if (i.mode === 'pick' && i.area && i.area.displayId === i.display.id) {
        const k = window.innerWidth / i.display.bounds.width
        setRect({ x: i.area.x * k, y: i.area.y * k, w: i.area.width * k, h: i.area.height * k })
      }
    })
  }, [])

  if (!init) return null
  // CSS pixels → display DIPs (they differ only when an interface zoom is set).
  const k = init.display.bounds.width / window.innerWidth
  const phys = (v: number): number => Math.round(v * k * init.display.scaleFactor)

  const finish = (r: R | null): void => {
    if (!r) {
      window.novaArea?.result(null)
      return
    }
    const area: AreaRect = { x: Math.round(r.x * k), y: Math.round(r.y * k), width: Math.round(r.w * k), height: Math.round(r.h * k), displayId: init.display.id }
    window.novaArea?.result(area)
  }

  if (init.mode === 'frame') {
    const a = init.area!
    const s = 1 / k
    return (
      <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}>
        <div style={{ position: 'absolute', left: a.x * s - 3, top: a.y * s - 3, width: a.width * s + 6, height: a.height * s + 6, border: '2px dashed rgba(255,84,104,.9)', borderRadius: 4, boxShadow: '0 0 0 1px rgba(0,0,0,.35)' }} />
      </div>
    )
  }

  const preset = (w: number, h: number): void => {
    // Presets are in physical pixels; convert to CSS px and centre on screen.
    // One that's bigger than the screen gets smaller but keeps its shape.
    const { w: W, h: H } = fitSize(w / init.display.scaleFactor / k, h / init.display.scaleFactor / k, window.innerWidth, window.innerHeight)
    setRect({ x: (window.innerWidth - W) / 2, y: (window.innerHeight - H) / 2, w: W, h: H })
  }

  const onDown = (e: React.PointerEvent): void => {
    if ((e.target as HTMLElement).closest('[data-ui]')) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const inside = rect && e.clientX >= rect.x && e.clientX <= rect.x + rect.w && e.clientY >= rect.y && e.clientY <= rect.y + rect.h
    drag.current = { mode: inside ? 'move' : 'new', sx: e.clientX, sy: e.clientY, o: rect }
    if (!inside) setRect({ x: e.clientX, y: e.clientY, w: 0, h: 0 })
  }
  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    if (d.mode === 'move' && d.o) {
      const x = Math.max(0, Math.min(window.innerWidth - d.o.w, d.o.x + e.clientX - d.sx))
      const y = Math.max(0, Math.min(window.innerHeight - d.o.h, d.o.y + e.clientY - d.sy))
      setRect({ ...d.o, x, y })
    } else {
      const x = Math.max(0, Math.min(d.sx, e.clientX))
      const y = Math.max(0, Math.min(d.sy, e.clientY))
      setRect({ x, y, w: Math.min(window.innerWidth, Math.max(d.sx, e.clientX)) - x, h: Math.min(window.innerHeight, Math.max(d.sy, e.clientY)) - y })
    }
  }
  const onUp = (): void => {
    drag.current = null
    if (rect && (rect.w < MIN || rect.h < MIN)) setRect(null)
  }

  const valid = !!rect && rect.w >= MIN && rect.h >= MIN
  const barTop = rect ? (rect.y + rect.h + 64 < window.innerHeight ? rect.y + rect.h + 12 : Math.max(12, rect.y - 56)) : 0

  return (
    <div
      tabIndex={-1}
      autoFocus
      onKeyDown={(e) => {
        if (e.key === 'Escape') finish(null)
        if (e.key === 'Enter' && valid) finish(rect)
      }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      style={{ position: 'fixed', inset: 0, cursor: 'crosshair', outline: 'none', fontFamily: 'var(--font)', color: '#fff', userSelect: 'none' }}
      ref={(el) => el?.focus()}
    >
      <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0 }} aria-hidden="true">
        <defs>
          <mask id="hole">
            <rect width="100%" height="100%" fill="#fff" />
            {rect && <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} fill="#000" />}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(4,8,18,.55)" mask="url(#hole)" />
      </svg>

      {!rect && (
        <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '18px 22px', borderRadius: 16, background: 'rgba(13,22,40,.9)', border: '1px solid rgba(140,175,255,.2)', pointerEvents: 'none' }}>
          <Icon name="area" size={28} style={{ color: 'var(--cyan)' }} />
          <span style={{ fontSize: 16, fontWeight: 600 }}>Drag to select the area to record</span>
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>Press Esc to cancel</span>
        </div>
      )}

      {rect && (
        <div style={{ position: 'absolute', left: rect.x, top: rect.y, width: rect.w, height: rect.h, border: '2px dashed var(--cyan)', cursor: 'move', pointerEvents: 'none' }}>
          {[
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1]
          ].map(([cx, cy]) => (
            <span key={`${cx}${cy}`} style={{ position: 'absolute', left: `calc(${cx * 100}% - 6px)`, top: `calc(${cy * 100}% - 6px)`, width: 10, height: 10, borderRadius: 2, background: '#fff', border: '2px solid var(--accent)' }} />
          ))}
          <span className="num" style={{ position: 'absolute', left: 0, top: -30, padding: '4px 10px', borderRadius: 7, background: 'var(--accent-btn)', fontSize: 12, fontWeight: 600 }}>
            {phys(rect.w)} × {phys(rect.h)}
          </span>
        </div>
      )}

      {(
        <div
          data-ui
          style={{
            position: 'absolute',
            left: rect ? Math.max(12, Math.min(window.innerWidth - 560, rect.x)) : '50%',
            top: rect ? barTop : 'auto',
            bottom: rect ? 'auto' : 32,
            transform: rect ? undefined : 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: 8,
            borderRadius: 14,
            background: 'rgba(13,22,40,.94)',
            border: '1px solid rgba(140,175,255,.2)',
            boxShadow: '0 16px 40px -12px rgba(0,0,0,.8)',
            cursor: 'default'
          }}
        >
          <span style={{ fontSize: 12, color: 'var(--muted)', padding: '0 6px' }}>Presets</span>
          <button className="btn btn-sm t" onClick={() => preset(1920, 1080)}>1920 × 1080</button>
          <button className="btn btn-sm t" onClick={() => preset(1280, 720)}>1280 × 720</button>
          <button className="btn btn-sm t" onClick={() => preset(1080, 1920)}>Vertical 9:16</button>
          <span style={{ width: 1, height: 22, background: 'rgba(140,175,255,.18)', margin: '0 4px' }} />
          <button className="btn btn-sm t" onClick={() => finish(null)}>Cancel</button>
          <button className="btn btn-sm btn-primary t" disabled={!valid} onClick={() => finish(rect)}>
            <Icon name="check" size={14} stroke={2.4} /> Use this area
          </button>
        </div>
      )}
    </div>
  )
}
