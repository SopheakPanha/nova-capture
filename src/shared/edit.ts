// The Editor's model: a recording keeps everything between `inT` and `outT`, except the
// parts in `cuts`. Plain functions with no React or Electron, shared by the Editor
// (renderer) and the library (main process), and unit tested in tests/unit/edit.test.ts.
import type { Cut, EditState } from './types'

/** Cuts and kept parts shorter than this (in seconds) are ignored. */
export const MIN_PART = 0.05

const r3 = (n: number): number => Math.round(n * 1000) / 1000

export function defaultEdit(duration: number): EditState {
  return { inT: 0, outT: r3(Math.max(0, duration)), cuts: [] }
}

/** Sorts, clamps to [min, max] and merges cuts so they never overlap or touch. */
export function normalizeCuts(cuts: Cut[], min: number, max: number): Cut[] {
  const list = cuts
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end))
    .map((c) => ({ start: Math.max(min, Math.min(c.start, c.end)), end: Math.min(max, Math.max(c.start, c.end)) }))
    .filter((c) => c.end - c.start >= MIN_PART)
    .sort((a, b) => a.start - b.start)
  const out: Cut[] = []
  for (const c of list) {
    const last = out[out.length - 1]
    if (last && c.start <= last.end + 0.02) last.end = Math.max(last.end, c.end)
    else out.push({ ...c })
  }
  return out.map((c) => ({ start: r3(c.start), end: r3(c.end) }))
}

/** The parts that end up in the exported video, in order. */
export function keptSegments(e: EditState): Cut[] {
  const out: Cut[] = []
  let t = e.inT
  for (const c of e.cuts) {
    if (c.end <= t) continue
    if (c.start >= e.outT) break
    if (c.start > t) out.push({ start: t, end: Math.min(c.start, e.outT) })
    t = Math.max(t, c.end)
  }
  if (e.outT > t) out.push({ start: t, end: e.outT })
  return out.filter((s) => s.end - s.start >= MIN_PART)
}

export function keptLength(e: EditState): number {
  return keptSegments(e).reduce((a, s) => a + s.end - s.start, 0)
}

/** The cut that contains time `t`, if any. */
export function cutAt(e: EditState, t: number): Cut | null {
  return e.cuts.find((c) => t >= c.start && t < c.end) ?? null
}

/** True when `t` won't be in the export: before the start, after the end or inside a cut. */
export function isRemovedAt(e: EditState, t: number): boolean {
  return t < e.inT - 0.001 || t >= e.outT - 0.001 || !!cutAt(e, t)
}

/**
 * Where playback should be at time `t`: `t` itself when it's kept, otherwise the start of
 * the next kept part, or null when nothing kept follows.
 */
export function playableTime(e: EditState, t: number): number | null {
  if (!isRemovedAt(e, t)) return t
  const next = keptSegments(e).find((s) => s.start >= t - 0.001 || (t >= s.start && t < s.end))
  return next ? next.start : null
}

/**
 * Removes [start, end] from the video. Returns null if that would leave nothing to export.
 * Cuts are clamped to the recording, not to the trim handles, so moving a handle later
 * never loses a cut.
 */
export function addCut(e: EditState, cut: Cut, duration: number): EditState | null {
  const next = { ...e, cuts: normalizeCuts([...e.cuts, cut], 0, duration) }
  return keptSegments(next).length ? next : null
}

/** Brings back the cut containing `t`. */
export function restoreCutAt(e: EditState, t: number): EditState {
  const c = cutAt(e, t)
  return c ? { ...e, cuts: e.cuts.filter((x) => x !== c) } : e
}

export function setIn(e: EditState, t: number): EditState {
  return { ...e, inT: r3(Math.max(0, Math.min(t, e.outT - 0.5))) }
}

export function setOut(e: EditState, t: number, duration: number): EditState {
  return { ...e, outT: r3(Math.min(duration, Math.max(t, e.inT + 0.5))) }
}

/** True when nothing has been changed, so there's nothing worth saving. */
export function isUnchanged(e: EditState, duration: number): boolean {
  return e.inT < 0.01 && Math.abs(e.outT - duration) < 0.01 && e.cuts.length === 0
}

export function sameEdit(a: EditState, b: EditState): boolean {
  return (
    a.inT === b.inT &&
    a.outT === b.outT &&
    a.cuts.length === b.cuts.length &&
    a.cuts.every((c, i) => c.start === b.cuts[i].start && c.end === b.cuts[i].end)
  )
}

/** Checks edit data read from disk (or sent over IPC); returns null if it isn't usable. */
export function sanitizeEdit(raw: unknown, duration: number): EditState | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as Record<string, unknown>
  const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
  const inT = num(v.inT)
  const outT = num(v.outT)
  if (inT === null || outT === null) return null
  const max = Number.isFinite(duration) && duration > 0 ? duration : Number.MAX_SAFE_INTEGER
  const i = Math.max(0, Math.min(inT, max))
  const o = Math.max(0, Math.min(outT, max))
  if (o - i < MIN_PART) return null
  const cuts = Array.isArray(v.cuts)
    ? normalizeCuts(
        v.cuts
          .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
          .map((c) => ({ start: num(c.start) ?? NaN, end: num(c.end) ?? NaN })),
        0,
        max
      )
    : []
  return { inT: r3(i), outT: r3(o), cuts }
}
