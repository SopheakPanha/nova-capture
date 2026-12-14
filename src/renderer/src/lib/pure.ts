// Plain helper functions used by the screens. They have no React, DOM or Electron
// dependencies, so they can be unit tested directly (see tests/unit).
import type { Recording } from '@shared/types'

// ---------------------------------------------------------------------------
// Dates

/** "Today, 2:14 PM", "Yesterday, …", "Oct 12, …". `now` is injectable for tests. */
export function relativeDate(ts: number, now: Date = new Date()): string {
  const d = new Date(ts)
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(now) - day(d)) / 86400000)
  if (diff === 0) return `Today, ${time}`
  if (diff === 1) return `Yesterday, ${time}`
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })}, ${time}`
}


// ---------------------------------------------------------------------------
// Library

export function resLabel(r: Recording): string {
  if (!r.height) return '—'
  const std: Array<[number, string]> = [[2160, '4K'], [1440, '1440p'], [1080, '1080p'], [720, '720p']]
  const hit = std.find(([h]) => Math.abs(r.height - h) / h < 0.03)
  return hit ? hit[1] : `${r.height}p`
}


// ---------------------------------------------------------------------------
// Editor: the zoomable timeline. The timeline shows `span` seconds starting at `start`.

export interface View {
  start: number
  span: number
}

/** Smallest stretch of time the timeline can zoom in to (seconds). */
export const MIN_SPAN = 0.5

export function fitView(duration: number): View {
  return { start: 0, span: Math.max(duration, MIN_SPAN) }
}

export function clampView(v: View, duration: number): View {
  const span = Math.min(Math.max(v.span, Math.min(MIN_SPAN, duration || MIN_SPAN)), Math.max(duration, MIN_SPAN))
  const start = Math.max(0, Math.min(v.start, Math.max(0, duration - span)))
  return { start, span }
}

/** Zooms by `factor` (2 = twice as close) keeping the time under the cursor (`anchor`) in place. */
export function zoomView(v: View, factor: number, anchor: number, duration: number): View {
  const span = Math.min(Math.max(v.span / factor, MIN_SPAN), Math.max(duration, MIN_SPAN))
  const ratio = v.span > 0 ? (anchor - v.start) / v.span : 0
  return clampView({ start: anchor - ratio * span, span }, duration)
}

export function panView(v: View, seconds: number, duration: number): View {
  return clampView({ start: v.start + seconds, span: v.span }, duration)
}

/** Scrolls the view, if needed, so `t` is visible (used to follow the playhead). */
export function followView(v: View, t: number, duration: number): View {
  if (t >= v.start && t <= v.start + v.span) return v
  return clampView({ start: t - v.span * 0.1, span: v.span }, duration)
}

export const zoomLevel = (v: View, duration: number): number => (v.span > 0 ? Math.max(1, duration / v.span) : 1)

/** Moves `dir` frames from `t`, landing exactly on a frame. */
export function stepFrame(t: number, fps: number, dir: number, duration: number): number {
  const f = fps > 0 ? fps : 30
  const frame = Math.round(t * f) + dir
  return Math.max(0, Math.min(duration, frame / f))
}

/** Seconds between labelled ticks so about ten fit across `span` seconds of timeline. */
export function tickStep(span: number, zoom = 1): number {
  const target = span / (10 * zoom)
  return [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800].find((s) => s >= target) ?? 3600
}

// ---------------------------------------------------------------------------
// Settings: keyboard shortcuts

/** Converts a keydown event into an Electron accelerator, or null if it isn't a usable combination. */
export function toAccelerator(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): string | null {
  const mods: string[] = []
  if (e.ctrlKey) mods.push('CommandOrControl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push('Super')
  const k = e.key
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return null
  let key: string
  if (/^[a-z0-9]$/i.test(k)) key = k.toUpperCase()
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(k)) key = k
  else if (k === ' ') key = 'Space'
  else if (['PrintScreen', 'Insert', 'Delete', 'Home', 'End', 'PageUp', 'PageDown'].includes(k)) key = k
  else if (k.startsWith('Arrow')) key = k.slice(5)
  else return null
  // Global shortcuts need a modifier, except function keys and Print Screen.
  if (!mods.length && !/^F\d+$|^PrintScreen$/.test(key)) return null
  return [...mods, key].join('+')
}


// ---------------------------------------------------------------------------
// Recording: fitting a source frame into the output without stretching

/** Largest rectangle with the source's aspect ratio that fits inside W×H, centred. */
export function fitRect(srcW: number, srcH: number, W: number, H: number): { x: number; y: number; w: number; h: number } {
  const scale = Math.min(W / srcW, H / srcH)
  const w = srcW * scale
  const h = srcH * scale
  return { x: (W - w) / 2, y: (H - h) / 2, w, h }
}
