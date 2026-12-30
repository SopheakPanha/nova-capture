// The Editor's model: a video is a row of clips, played one after the other. Each clip is a
// part of the recording (in seconds of the recording), so deleting one closes the gap and
// dragging its edge brings back what was trimmed. Plain functions with no React or Electron,
// shared by the Editor (renderer) and the library (main process); tests/unit/edit.test.ts.
//
// Two kinds of time are used: *source* time is a position in the recording, *video* time is
// a position in the edited video (what the timeline shows).
import type { Clip, EditState } from './types'

/** The shortest a clip can be, in seconds. */
export const MIN_CLIP = 0.1

const r3 = (n: number): number => Math.round(n * 1000) / 1000
const len = (c: Clip): number => c.end - c.start

export function defaultEdit(duration: number): EditState {
  return { clips: [{ start: 0, end: r3(Math.max(0, duration)) }] }
}

/** Length of the edited video. */
export function totalLength(e: EditState): number {
  return e.clips.reduce((a, c) => a + len(c), 0)
}

/** Video time at which clip `i` starts. */
export function clipStart(e: EditState, i: number): number {
  let t = 0
  for (let k = 0; k < i && k < e.clips.length; k++) t += len(e.clips[k])
  return t
}

/** The clip playing at video time `t`, and the matching position in the recording. */
export function locate(e: EditState, t: number): { index: number; source: number } {
  let left = Math.max(0, t)
  for (let i = 0; i < e.clips.length; i++) {
    const c = e.clips[i]
    // On the border between two clips, the later one is meant.
    if (left < len(c) - 1e-6 || i === e.clips.length - 1) return { index: i, source: Math.min(c.end, c.start + left) }
    left -= len(c)
  }
  return { index: 0, source: 0 }
}

/** Splits the clip at video time `t` in two. Null when too close to a clip's edge. */
export function splitAt(e: EditState, t: number): EditState | null {
  const { index, source } = locate(e, t)
  const c = e.clips[index]
  const at = r3(source)
  if (!c || at - c.start < MIN_CLIP || c.end - at < MIN_CLIP) return null
  const clips = [...e.clips]
  clips.splice(index, 1, { start: c.start, end: at }, { start: at, end: c.end })
  return { clips }
}

/** Removes clip `i`; the clips after it move up. Null for the last remaining clip. */
export function removeClip(e: EditState, i: number): EditState | null {
  if (e.clips.length < 2 || !e.clips[i]) return null
  return { clips: e.clips.filter((_, k) => k !== i) }
}

/** Moves the start of clip `i` to `source`, trimming it or bringing back what was trimmed. */
export function setClipStart(e: EditState, i: number, source: number): EditState {
  return { clips: e.clips.map((c, k) => (k === i ? { ...c, start: r3(Math.max(0, Math.min(source, c.end - MIN_CLIP))) } : c)) }
}

/** Moves the end of clip `i` to `source`, at most to the end of the recording. */
export function setClipEnd(e: EditState, i: number, source: number, duration: number): EditState {
  return { clips: e.clips.map((c, k) => (k === i ? { ...c, end: r3(Math.min(duration, Math.max(source, c.start + MIN_CLIP))) } : c)) }
}

/** Moves clip `from` so it ends up at position `to`. */
export function moveClip(e: EditState, from: number, to: number): EditState {
  const clips = [...e.clips]
  const [c] = clips.splice(from, 1)
  if (!c) return e
  clips.splice(Math.max(0, Math.min(clips.length, to)), 0, c)
  return { clips }
}

/** Trims the clip at video time `t` so it starts there ("delete left"). Null if nothing would change. */
export function trimLeftOf(e: EditState, t: number): EditState | null {
  const { index, source } = locate(e, t)
  const c = e.clips[index]
  if (!c || source - c.start < 0.01 || c.end - source < MIN_CLIP) return null
  return setClipStart(e, index, source)
}

/** Trims the clip at video time `t` so it ends there ("delete right"). Null if nothing would change. */
export function trimRightOf(e: EditState, t: number, duration: number): EditState | null {
  const { index, source } = locate(e, t)
  const c = e.clips[index]
  if (!c || c.end - source < 0.01 || source - c.start < MIN_CLIP) return null
  return setClipEnd(e, index, source, duration)
}

/** What gets exported: clips that simply continue the one before are joined back together. */
export function exportSegments(e: EditState): Clip[] {
  const out: Clip[] = []
  for (const c of e.clips) {
    const last = out[out.length - 1]
    if (last && Math.abs(c.start - last.end) < 0.002) last.end = c.end
    else out.push({ ...c })
  }
  return out
}

/** True when nothing has been changed, so there's nothing worth saving. */
export function isUnchanged(e: EditState, duration: number): boolean {
  return e.clips.length === 1 && e.clips[0].start < 0.01 && Math.abs(e.clips[0].end - duration) < 0.01
}

export function sameEdit(a: EditState, b: EditState): boolean {
  return a.clips.length === b.clips.length && a.clips.every((c, i) => c.start === b.clips[i].start && c.end === b.clips[i].end)
}

/** Edits saved by version 1.0: a trimmed range with parts cut out of it. */
function fromCuts(inT: number, outT: number, cuts: Clip[]): Clip[] {
  const out: Clip[] = []
  let t = inT
  for (const c of [...cuts].sort((a, b) => a.start - b.start)) {
    if (c.end <= t) continue
    if (c.start >= outT) break
    if (c.start > t) out.push({ start: t, end: c.start })
    t = c.end
  }
  if (outT > t) out.push({ start: t, end: outT })
  return out
}

/** Checks edit data read from disk (or sent over IPC); returns null if it isn't usable. */
export function sanitizeEdit(raw: unknown, duration: number): EditState | null {
  if (!raw || typeof raw !== 'object') return null
  const v = raw as Record<string, unknown>
  const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : NaN)
  const list = (x: unknown): Clip[] =>
    (Array.isArray(x) ? x : [])
      .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
      .map((c) => ({ start: num(c.start), end: num(c.end) }))
      .filter((c) => !Number.isNaN(c.start) && !Number.isNaN(c.end))
  const max = Number.isFinite(duration) && duration > 0 ? duration : Number.MAX_SAFE_INTEGER
  const clips = Array.isArray(v.clips)
    ? list(v.clips)
    : Number.isNaN(num(v.inT)) || Number.isNaN(num(v.outT))
      ? []
      : fromCuts(num(v.inT), num(v.outT), list(v.cuts).map((c) => ({ start: Math.min(c.start, c.end), end: Math.max(c.start, c.end) })))
  const clean = clips
    .map((c) => ({ start: r3(Math.max(0, Math.min(c.start, max))), end: r3(Math.max(0, Math.min(c.end, max))) }))
    .filter((c) => len(c) >= MIN_CLIP - 1e-6)
  return clean.length ? { clips: clean } : null
}
