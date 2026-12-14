import { describe, expect, test, vi } from 'vitest'

// protocol.ts imports Electron; only the pure range parser is tested here.
vi.mock('electron', () => ({ protocol: {}, shell: {}, app: {} }))
const { parseRange } = await import('../../src/main/protocol')

describe('parseRange (lets the video player seek)', () => {
  test.each([
    ['bytes=0-99', { start: 0, end: 99 }],
    ['bytes=900-', { start: 900, end: 999 }],
    ['bytes=-100', { start: 900, end: 999 }],
    ['bytes=500-5000', { start: 500, end: 999 }],
    ['  bytes=0-0 ', { start: 0, end: 0 }]
  ])('%s', (header, want) => expect(parseRange(header, 1000)).toEqual(want))

  test.each([null, '', 'bytes=2000-', 'bytes=50-10', 'bytes=-0', 'items=0-1', 'bytes=0-1,5-9'])('rejects %s', (header) =>
    expect(parseRange(header, 1000)).toBeNull()
  )
})
