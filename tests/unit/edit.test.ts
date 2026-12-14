// The Editor's model: trim points plus a list of cut-out parts (src/shared/edit.ts).
import { describe, expect, test } from 'vitest'
import {
  addCut,
  cutAt,
  defaultEdit,
  isRemovedAt,
  isUnchanged,
  keptLength,
  keptSegments,
  normalizeCuts,
  playableTime,
  restoreCutAt,
  sameEdit,
  sanitizeEdit,
  setIn,
  setOut
} from '../../src/shared/edit'
import type { EditState } from '../../src/shared/types'

const e = (inT: number, outT: number, cuts: Array<[number, number]> = []): EditState => ({ inT, outT, cuts: cuts.map(([start, end]) => ({ start, end })) })
const pairs = (segs: Array<{ start: number; end: number }>) => segs.map((s) => [s.start, s.end])

describe('keptSegments (what gets exported)', () => {
  test('the whole recording when nothing is cut', () => {
    expect(pairs(keptSegments(defaultEdit(10)))).toEqual([[0, 10]])
  })
  test('trim points shorten it', () => {
    expect(pairs(keptSegments(e(1.5, 8)))).toEqual([[1.5, 8]])
  })
  test('cuts leave gaps, in order', () => {
    expect(pairs(keptSegments(e(0, 10, [[2, 3], [6, 7.5]])))).toEqual([
      [0, 2],
      [3, 6],
      [7.5, 10]
    ])
  })
  test('cuts outside the trimmed range, or across its edges, are handled', () => {
    expect(pairs(keptSegments(e(2, 8, [[0, 3], [7, 9.5]])))).toEqual([[3, 7]])
    expect(pairs(keptSegments(e(2, 8, [[8.5, 9]])))).toEqual([[2, 8]])
  })
  test('slivers too short to matter are dropped', () => {
    expect(pairs(keptSegments(e(0, 10, [[0.02, 5]])))).toEqual([[5, 10]])
  })
  test('keptLength adds the kept parts up', () => {
    expect(keptLength(e(0, 10, [[2, 3], [6, 7.5]]))).toBeCloseTo(7.5)
  })
})

describe('normalizeCuts', () => {
  test('sorts, merges overlapping and touching cuts, and clamps to the recording', () => {
    expect(normalizeCuts([{ start: 6, end: 8 }, { start: -1, end: 2 }, { start: 1.5, end: 3 }, { start: 8.01, end: 12 }], 0, 10)).toEqual([
      { start: 0, end: 3 },
      { start: 6, end: 10 }
    ])
  })
  test('accepts a cut dragged right to left', () => {
    expect(normalizeCuts([{ start: 5, end: 2 }], 0, 10)).toEqual([{ start: 2, end: 5 }])
  })
  test('drops empty and broken cuts', () => {
    expect(normalizeCuts([{ start: 3, end: 3.01 }, { start: NaN, end: 4 }], 0, 10)).toEqual([])
  })
})

describe('cutting and restoring', () => {
  test('addCut removes a part; adding an overlapping one merges them', () => {
    const one = addCut(defaultEdit(10), { start: 2, end: 4 }, 10)!
    expect(one.cuts).toEqual([{ start: 2, end: 4 }])
    const two = addCut(one, { start: 3, end: 5 }, 10)!
    expect(two.cuts).toEqual([{ start: 2, end: 5 }])
  })
  test('refuses to cut everything', () => {
    expect(addCut(defaultEdit(10), { start: 0, end: 10 }, 10)).toBeNull()
    expect(addCut(e(2, 8), { start: 1, end: 9 }, 10)).toBeNull()
  })
  test('restoreCutAt brings back only the cut under the time given', () => {
    const ed = e(0, 10, [[2, 3], [6, 7]])
    expect(restoreCutAt(ed, 6.5).cuts).toEqual([{ start: 2, end: 3 }])
    expect(restoreCutAt(ed, 4)).toBe(ed)
  })
  test('cutAt and isRemovedAt', () => {
    const ed = e(1, 9, [[4, 5]])
    expect(cutAt(ed, 4.5)).toEqual({ start: 4, end: 5 })
    expect(cutAt(ed, 5)).toBeNull()
    expect([0.5, 1, 4.2, 5, 8.99, 9, 9.5].map((t) => isRemovedAt(ed, t))).toEqual([true, false, true, false, false, true, true])
  })
})

describe('playableTime (playback skips the cuts)', () => {
  const ed = e(1, 9, [[4, 5], [5.5, 6]])
  test('kept times play as they are', () => expect(playableTime(ed, 2)).toBe(2))
  test('inside a cut jumps to the end of it', () => expect(playableTime(ed, 4.2)).toBe(5))
  test('before the start jumps to the start', () => expect(playableTime(ed, 0.3)).toBe(1))
  test('after the end there is nothing left to play', () => expect(playableTime(ed, 9.2)).toBeNull())
})

describe('trim points', () => {
  test('stay inside the recording and at least half a second apart', () => {
    expect(setIn(e(0, 10), -3).inT).toBe(0)
    expect(setIn(e(0, 10), 9.9).inT).toBe(9.5)
    expect(setOut(e(0, 10), 42, 10).outT).toBe(10)
    expect(setOut(e(4, 10), 1, 10).outT).toBe(4.5)
  })
  test('moving a trim point never loses a cut', () => {
    const ed = setIn(e(0, 10, [[2, 3]]), 5)
    expect(ed.cuts).toEqual([{ start: 2, end: 3 }])
    expect(setIn(ed, 0).cuts).toEqual([{ start: 2, end: 3 }])
  })
})

describe('isUnchanged / sameEdit', () => {
  test('an untouched edit is unchanged (nothing to save)', () => {
    expect(isUnchanged(defaultEdit(12.5), 12.5)).toBe(true)
    expect(isUnchanged(e(0, 12.5, [[1, 2]]), 12.5)).toBe(false)
    expect(isUnchanged(e(0.5, 12.5), 12.5)).toBe(false)
  })
  test('sameEdit compares every field', () => {
    expect(sameEdit(e(0, 5, [[1, 2]]), e(0, 5, [[1, 2]]))).toBe(true)
    expect(sameEdit(e(0, 5, [[1, 2]]), e(0, 5, [[1, 2.5]]))).toBe(false)
  })
})

describe('sanitizeEdit (edits read from disk)', () => {
  test('keeps a valid edit', () => {
    expect(sanitizeEdit({ inT: 1, outT: 9, cuts: [{ start: 3, end: 4 }] }, 10)).toEqual(e(1, 9, [[3, 4]]))
  })
  test('clamps to the recording and repairs the cut list', () => {
    expect(sanitizeEdit({ inT: -2, outT: 50, cuts: [{ start: 5, end: 3 }, 'x', { start: 1 }] }, 10)).toEqual(e(0, 10, [[3, 5]]))
  })
  test('rejects anything unusable', () => {
    expect(sanitizeEdit(null, 10)).toBeNull()
    expect(sanitizeEdit('{"inT":0}', 10)).toBeNull()
    expect(sanitizeEdit({ inT: 'a', outT: 5 }, 10)).toBeNull()
    expect(sanitizeEdit({ inT: 5, outT: 5 }, 10)).toBeNull()
  })
})
