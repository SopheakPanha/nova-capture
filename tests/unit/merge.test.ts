import { describe, expect, test } from 'vitest'
import { deepMerge, sanitize } from '@shared/merge'

describe('deepMerge', () => {
  test('merges nested objects without touching the original', () => {
    const base = { a: 1, nested: { x: 1, y: 2 } }
    const out = deepMerge(base, { nested: { y: 3 } })
    expect(out).toEqual({ a: 1, nested: { x: 1, y: 3 } })
    expect(base.nested.y).toBe(2)
  })

  test('skips undefined values but applies null', () => {
    expect(deepMerge({ a: 1, b: { c: 2 } }, { a: undefined, b: null })).toEqual({ a: 1, b: null })
  })

  test('replaces arrays instead of merging them', () => {
    expect(deepMerge({ list: [1, 2, 3] }, { list: [9] })).toEqual({ list: [9] })
  })

  test('an undefined patch returns the base', () => {
    const base = { a: 1 }
    expect(deepMerge(base, undefined)).toBe(base)
  })
})

describe('sanitize (used to load settings.json safely)', () => {
  const defaults = { fps: 60, mode: 'screen', area: null as null | object, audio: { mic: true, volume: 80 } }

  test('fills in missing keys from the defaults', () => {
    expect(sanitize(defaults, { fps: 30 })).toEqual({ fps: 30, mode: 'screen', area: null, audio: { mic: true, volume: 80 } })
  })

  test('drops keys the app does not know about', () => {
    expect(sanitize(defaults, { fps: 30, hacked: true, audio: { mic: false, extra: 1 } })).toEqual({
      fps: 30,
      mode: 'screen',
      area: null,
      audio: { mic: false, volume: 80 }
    })
  })

  test('replaces values of the wrong type with the default', () => {
    expect(sanitize(defaults, { fps: 'sixty', mode: 7, audio: 'loud' })).toEqual(defaults)
  })

  test('accepts any value where the default is null', () => {
    const area = { x: 1, y: 2, width: 3, height: 4, displayId: '1' }
    expect((sanitize(defaults, { area }) as typeof defaults).area).toEqual(area)
  })

  test('returns the defaults for a corrupted (non-object) file', () => {
    expect(sanitize(defaults, 'not json at all')).toEqual(defaults)
    expect(sanitize(defaults, null)).toEqual(defaults)
  })
})
