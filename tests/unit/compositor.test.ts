// The compositor keeps a steady frame rate on a still screen (Windows only sends frames when
// something changes, which used to cut recordings short), and passes frames straight through
// when there's nothing to draw. Browser video APIs are replaced by small fakes here.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

interface FakeFrame {
  displayWidth: number
  displayHeight: number
  timestamp: number
  close: () => void
}

let written: FakeFrame[] = []
const g = globalThis as Record<string, unknown>

/** A capture track whose frames we push by hand. */
function fakeTrack(width = 1920, height = 1080) {
  const queue: FakeFrame[] = []
  let waiting: ((r: { value?: FakeFrame; done: boolean }) => void) | null = null
  return {
    contentHint: '',
    getSettings: () => ({ width, height }),
    push(frame: Partial<FakeFrame> = {}) {
      const f = { displayWidth: width, displayHeight: height, timestamp: 0, close: () => undefined, ...frame }
      if (waiting) {
        const w = waiting
        waiting = null
        w({ value: f, done: false })
      } else queue.push(f)
    },
    reader: {
      read: () => (queue.length ? Promise.resolve({ value: queue.shift(), done: false }) : new Promise((r) => (waiting = r))),
      cancel: async () => waiting?.({ done: true })
    }
  }
}
type Track = ReturnType<typeof fakeTrack>

beforeEach(() => {
  written = []
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'] })
  g.MediaStreamTrackProcessor = class {
    readable: { getReader: () => Track['reader'] }
    constructor({ track }: { track: Track }) {
      this.readable = { getReader: () => track.reader }
    }
  }
  g.MediaStreamTrackGenerator = class {
    writable = { getWriter: () => ({ desiredSize: 1, write: async (f: FakeFrame) => void written.push(f), close: async () => undefined }) }
    stop(): void {}
  }
  g.VideoFrame = class {
    displayWidth: number
    displayHeight: number
    timestamp: number
    constructor(src: { displayWidth?: number; displayHeight?: number; width?: number; height?: number }, init: { timestamp: number }) {
      this.displayWidth = src.displayWidth ?? src.width ?? 0
      this.displayHeight = src.displayHeight ?? src.height ?? 0
      this.timestamp = init.timestamp
    }
    close(): void {}
  }
  const ctx = new Proxy({}, { get: () => () => undefined, set: () => true })
  g.OffscreenCanvas = class {
    constructor(
      public width: number,
      public height: number
    ) {}
    getContext() {
      return ctx
    }
  }
})

afterEach(() => {
  vi.useRealTimers()
  for (const k of ['MediaStreamTrackProcessor', 'MediaStreamTrackGenerator', 'VideoFrame', 'OffscreenCanvas']) delete g[k]
})

const { Compositor } = await import('../../src/renderer/src/recorder/compositor')

function make(screen: Track, opts: { fps?: number; crop?: { x: number; y: number; w: number; h: number } | null } = {}) {
  return new Compositor({
    screen: screen as unknown as MediaStreamTrack,
    cam: null,
    crop: opts.crop ?? null,
    maxHeight: 1080,
    fps: opts.fps ?? 30,
    layout: () => ({ visible: false, x: 0, y: 0, size: 10, shape: 'circle', mirror: false, frameColor: '' })
  })
}

describe('a still screen', () => {
  test('keeps producing frames at the chosen rate by repeating the last one', async () => {
    const screen = fakeTrack()
    const c = make(screen, { fps: 30 })
    screen.push()
    await vi.advanceTimersByTimeAsync(0)
    expect(written).toHaveLength(1)
    // No new frames for 2 seconds: the screen didn't change.
    await vi.advanceTimersByTimeAsync(2000)
    expect(written.length).toBeGreaterThanOrEqual(2 * 30 - 3)
    expect(written.length).toBeLessThanOrEqual(2 * 30 + 2)
    expect(c.stats.repeated).toBeGreaterThan(0)
    // Timestamps keep moving forward, so the recording's length is right.
    const ts = written.map((f) => f.timestamp)
    expect([...ts].sort((a, b) => a - b)).toEqual(ts)
    expect(ts[ts.length - 1] - ts[0]).toBeGreaterThan(1.8e6)
    c.stop()
  })

  test('also repeats when cropping to an area (the drawn path)', async () => {
    const screen = fakeTrack()
    const c = make(screen, { crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } })
    screen.push()
    await vi.advanceTimersByTimeAsync(1000)
    expect(c.stats.drawn).toBeGreaterThanOrEqual(28)
    expect(c.stats.passedThrough).toBe(0)
    c.stop()
  })

  test('stops repeating once stopped', async () => {
    const screen = fakeTrack()
    const c = make(screen)
    screen.push()
    await vi.advanceTimersByTimeAsync(200)
    c.stop()
    const n = written.length
    await vi.advanceTimersByTimeAsync(1000)
    expect(written.length).toBe(n)
  })
})

describe('a moving screen', () => {
  test('sends every new frame and repeats none', async () => {
    const screen = fakeTrack()
    const c = make(screen, { fps: 30 })
    for (let i = 0; i < 30; i++) {
      screen.push()
      await vi.advanceTimersByTimeAsync(1000 / 30)
    }
    expect(c.stats.repeated).toBe(0)
    expect(written.length).toBeGreaterThanOrEqual(28)
    c.stop()
  })

  test('passes frames through without drawing when nothing needs compositing', async () => {
    const screen = fakeTrack()
    const c = make(screen)
    screen.push()
    await vi.advanceTimersByTimeAsync(0)
    expect(c.stats).toMatchObject({ drawn: 0, passedThrough: 1 })
    c.stop()
  })

  test('draws (scales) when the screen is bigger than the chosen resolution', async () => {
    const screen = fakeTrack(2560, 1440)
    const c = make(screen)
    screen.push()
    await vi.advanceTimersByTimeAsync(0)
    expect(c.width).toBe(1920)
    expect(c.stats).toMatchObject({ drawn: 1, passedThrough: 0 })
    c.stop()
  })
})
