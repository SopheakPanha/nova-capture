// The Editor's model: a row of clips (src/shared/edit.ts).
import { describe, expect, test } from 'vitest'
import {
  clipStart,
  defaultEdit,
  exportSegments,
  isUnchanged,
  locate,
  MIN_CLIP,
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
} from '../../src/shared/edit'
import type { EditState } from '../../src/shared/types'

const e = (...clips: Array<[number, number]>): EditState => ({ clips: clips.map(([start, end]) => ({ start, end })) })
const pairs = (x: EditState | null) => x && x.clips.map((c) => [c.start, c.end])

describe('split, then delete (how a part is cut out)', () => {
  test('two splits and a delete close the gap', () => {
    const a = splitAt(defaultEdit(10), 3)!
    const b = splitAt(a, 5)!
    expect(pairs(b)).toEqual([[0, 3], [3, 5], [5, 10]])
    const c = removeClip(b, 1)!
    expect(pairs(c)).toEqual([[0, 3], [5, 10]])
    expect(totalLength(c)).toBe(8)
    expect(clipStart(c, 1)).toBe(3)
  })
  test('splitting uses the edited video’s time, not the recording’s', () => {
    expect(pairs(splitAt(e([0, 3], [5, 10]), 4))).toEqual([[0, 3], [5, 6], [6, 10]])
  })
  test('refuses to split at a clip’s very edge, or to delete the only clip', () => {
    expect(splitAt(defaultEdit(10), 0)).toBeNull()
    expect(splitAt(defaultEdit(10), 10)).toBeNull()
    expect(splitAt(e([0, 3], [5, 10]), 3)).toBeNull()
    expect(removeClip(defaultEdit(10), 0)).toBeNull()
    expect(removeClip(e([0, 1], [2, 3]), 7)).toBeNull()
  })
})

describe('locate (video time → recording time)', () => {
  const ed = e([4, 6], [0, 1], [8, 10])
  test.each([
    [0, 0, 4],
    [1.5, 0, 5.5],
    [2, 1, 0], // a border belongs to the clip after it
    [2.5, 1, 0.5],
    [4, 2, 9],
    [5, 2, 10], // the very end
    [99, 2, 10],
    [-1, 0, 4]
  ])('%s s', (t, index, source) => expect(locate(ed, t)).toEqual({ index, source }))
})

describe('dragging edges', () => {
  test('trims, and brings back what was trimmed', () => {
    const a = setClipStart(e([2, 8]), 0, 3)
    expect(pairs(a)).toEqual([[3, 8]])
    expect(pairs(setClipStart(a, 0, 0.5))).toEqual([[0.5, 8]])
    expect(pairs(setClipEnd(e([2, 8]), 0, 9, 10))).toEqual([[2, 9]])
  })
  test('stays inside the recording and never makes a clip vanish', () => {
    expect(pairs(setClipStart(e([2, 8]), 0, -5))).toEqual([[0, 8]])
    expect(pairs(setClipEnd(e([2, 8]), 0, 50, 10))).toEqual([[2, 10]])
    expect(pairs(setClipStart(e([2, 8]), 0, 9))).toEqual([[8 - MIN_CLIP, 8]])
    expect(pairs(setClipEnd(e([2, 8]), 0, 1, 10))).toEqual([[2, 2 + MIN_CLIP]])
  })
  test('delete left / delete right only touch the clip under the playhead', () => {
    const ed = e([0, 3], [5, 10])
    expect(pairs(trimLeftOf(ed, 4))).toEqual([[0, 3], [6, 10]])
    expect(pairs(trimRightOf(ed, 4, 10))).toEqual([[0, 3], [5, 6]])
    expect(trimLeftOf(ed, 3)).toBeNull()
    expect(trimRightOf(ed, 8, 10)).toBeNull()
  })
})

describe('changing the order', () => {
  test('moves a clip to its new place', () => {
    const ed = e([0, 1], [2, 3], [4, 5])
    expect(pairs(moveClip(ed, 0, 2))).toEqual([[2, 3], [4, 5], [0, 1]])
    expect(pairs(moveClip(ed, 2, 0))).toEqual([[4, 5], [0, 1], [2, 3]])
    expect(sameEdit(moveClip(ed, 1, 1), ed)).toBe(true)
  })
})

describe('exportSegments', () => {
  test('joins clips that were split but not changed, so the join can’t be noticed', () => {
    expect(exportSegments(e([0, 3], [3, 5], [6, 8], [0, 1]))).toEqual([
      { start: 0, end: 5 },
      { start: 6, end: 8 },
      { start: 0, end: 1 }
    ])
  })
})

describe('isUnchanged', () => {
  test('only for the whole recording in one piece', () => {
    expect(isUnchanged(defaultEdit(12.5), 12.5)).toBe(true)
    expect(isUnchanged(e([0, 5], [5, 12.5]), 12.5)).toBe(false)
    expect(isUnchanged(e([0.5, 12.5]), 12.5)).toBe(false)
  })
})

describe('sanitizeEdit (edits read from disk)', () => {
  test('keeps valid clips, in their order', () => {
    expect(sanitizeEdit({ clips: [{ start: 5, end: 9 }, { start: 1, end: 2 }] }, 10)).toEqual(e([5, 9], [1, 2]))
  })
  test('edits saved by version 1.0 (trim points and cuts) still open', () => {
    expect(sanitizeEdit({ inT: 1, outT: 9, cuts: [{ start: 3, end: 4 }] }, 10)).toEqual(e([1, 3], [4, 9]))
    expect(sanitizeEdit({ inT: 2, outT: 8, cuts: [{ start: 7, end: 9.5 }, { start: 0, end: 3 }] }, 10)).toEqual(e([3, 7]))
    expect(sanitizeEdit({ inT: 0, outT: 6, cuts: [] }, 10)).toEqual(e([0, 6]))
  })
  test('clamps to the recording and drops broken clips', () => {
    expect(sanitizeEdit({ clips: [{ start: -2, end: 50 }, 'x', { start: 1 }, { start: 4, end: 4 }, { start: 20, end: 30 }] }, 10)).toEqual(e([0, 10]))
    expect(sanitizeEdit({ inT: -2, outT: 50, cuts: [{ start: 5, end: 3 }, 'x', { start: 1 }] }, 10)).toEqual(e([0, 3], [5, 10]))
  })
  test('rejects anything unusable', () => {
    for (const bad of [null, '{"clips":[]}', {}, { clips: [] }, { clips: [{ start: 5, end: 5 }] }, { inT: 'a', outT: 5 }, { inT: 5, outT: 5 }]) expect(sanitizeEdit(bad, 10)).toBeNull()
  })
})
