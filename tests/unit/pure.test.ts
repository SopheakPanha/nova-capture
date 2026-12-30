import { describe, expect, test } from 'vitest'
import { MIN_SPAN, clampView, cropFor, fitRect, fitSize, fitView, followView, matchWindow, panView, relativeDate, resLabel, stepFrame, tickStep, toAccelerator, zoomLevel, zoomView } from '../../src/renderer/src/lib/pure'

describe('tickStep (timeline labels)', () => {
  test.each([
    [60, 10],
    [272, 30],
    [68, 10],
    [5, 0.5],
    [0.8, 0.1],
    [100_000, 3600]
  ])('%s s visible → a label every %s s', (span, want) => expect(tickStep(span)).toBe(want))
})

describe('timeline zoom', () => {
  test('fit shows the whole recording', () => {
    expect(fitView(120)).toEqual({ start: 0, span: 120 })
    expect(zoomLevel(fitView(120), 120)).toBe(1)
  })
  test('zooming keeps the time under the mouse in place', () => {
    const v = zoomView(fitView(100), 4, 50, 100)
    expect(v.span).toBe(25)
    expect(v.start + (50 / 100) * v.span).toBeCloseTo(50)
    const edge = zoomView(fitView(100), 4, 90, 100)
    // 90 s was at 90% of the way across, and still is.
    expect((90 - edge.start) / edge.span).toBeCloseTo(0.9)
  })
  test('cannot zoom in past half a second, or out past the whole recording', () => {
    expect(zoomView(fitView(100), 1000, 10, 100).span).toBe(MIN_SPAN)
    expect(zoomView({ start: 40, span: 10 }, 0.001, 45, 100)).toEqual({ start: 0, span: 100 })
  })
  test('panning stops at both ends', () => {
    expect(panView({ start: 10, span: 20 }, -50, 100)).toEqual({ start: 0, span: 20 })
    expect(panView({ start: 10, span: 20 }, 500, 100)).toEqual({ start: 80, span: 20 })
    expect(clampView({ start: 95, span: 10 }, 100)).toEqual({ start: 90, span: 10 })
  })
  test('the view follows the playhead only when it leaves the screen', () => {
    const v = { start: 10, span: 20 }
    expect(followView(v, 15, 100)).toBe(v)
    expect(followView(v, 50, 100)).toEqual({ start: 48, span: 20 })
  })
})

describe('stepFrame (← and → in the Editor)', () => {
  test('moves exactly one frame and lands on frame boundaries', () => {
    expect(stepFrame(1, 30, 1, 10)).toBeCloseTo(1 + 1 / 30)
    // 1.01 s is nearest frame 61 at 60 FPS; one frame back is frame 60 = exactly 1 s.
    expect(stepFrame(1.01, 60, -1, 10)).toBe(1)
    expect(stepFrame(0, 30, -1, 10)).toBe(0)
    expect(stepFrame(10, 30, 1, 10)).toBe(10)
  })
  test('assumes 30 FPS when the frame rate is unknown', () => {
    expect(stepFrame(0, 0, 1, 10)).toBeCloseTo(1 / 30)
  })
})

describe('resLabel', () => {
  test.each([
    [2160, '4K'],
    [1440, '1440p'],
    [1080, '1080p'],
    [1050, '1080p'],
    [720, '720p'],
    [900, '900p'],
    [0, '—']
  ])('%sp → %s', (height, want) => expect(resLabel({ height } as never)).toBe(want))
})

describe('toAccelerator (recording a new shortcut)', () => {
  const key = (k: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean } = {}) =>
    toAccelerator({ key: k, ctrlKey: !!mods.ctrl, altKey: !!mods.alt, shiftKey: !!mods.shift, metaKey: !!mods.meta })

  test('turns key presses into Electron shortcuts', () => {
    expect(key('r', { ctrl: true, shift: true })).toBe('CommandOrControl+Shift+R')
    expect(key('5', { alt: true })).toBe('Alt+5')
    expect(key(' ', { ctrl: true })).toBe('CommandOrControl+Space')
    expect(key('ArrowUp', { ctrl: true, alt: true })).toBe('CommandOrControl+Alt+Up')
  })

  test('allows function keys and Print Screen on their own', () => {
    expect(key('F9')).toBe('F9')
    expect(key('PrintScreen')).toBe('PrintScreen')
  })

  test('rejects letters without a modifier (they would steal normal typing)', () => {
    expect(key('a')).toBeNull()
    expect(key('Delete')).toBeNull()
  })

  test('waits while only a modifier is held, and rejects unsupported keys', () => {
    expect(key('Control', { ctrl: true })).toBeNull()
    expect(key('Shift', { shift: true })).toBeNull()
    expect(key('/', { ctrl: true })).toBeNull()
  })
})

describe('relativeDate', () => {
  const now = new Date(2026, 9, 16, 15, 0)
  test('today and yesterday read naturally', () => {
    expect(relativeDate(new Date(2026, 9, 16, 9, 5).getTime(), now)).toMatch(/^Today, /)
    expect(relativeDate(new Date(2026, 9, 15, 23, 59).getTime(), now)).toMatch(/^Yesterday, /)
  })
  test('older dates show the day, and the year only when it differs', () => {
    expect(relativeDate(new Date(2026, 8, 3, 10, 0).getTime(), now)).not.toMatch(/2026/)
    expect(relativeDate(new Date(2025, 8, 3, 10, 0).getTime(), now)).toMatch(/2025/)
  })
})

describe('fitRect (no stretching when a window changes shape)', () => {
  test('a source with the same shape fills the frame', () => {
    expect(fitRect(1920, 1080, 1920, 1080)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 })
  })
  test('a square source is centred with bars on the sides', () => {
    expect(fitRect(1000, 1000, 1920, 1080)).toEqual({ x: 420, y: 0, w: 1080, h: 1080 })
  })
  test('a very wide source is centred with bars top and bottom', () => {
    expect(fitRect(3840, 1080, 1920, 1080)).toEqual({ x: 0, y: 270, w: 1920, h: 540 })
  })
})

describe('cropFor (the recorded area)', () => {
  test('a normal area', () => {
    expect(cropFor({ x: 192, y: 108, width: 960, height: 540 }, 1920, 1080)).toEqual({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 })
  })
  test('never reaches past a screen that got smaller', () => {
    const c = cropFor({ x: 1200, y: 600, width: 700, height: 400 }, 1280, 720)
    expect(c.x + c.w).toBeLessThanOrEqual(1)
    expect(c.y + c.h).toBeLessThanOrEqual(1)
  })
  test('records the whole screen when the area isn’t on it any more', () => {
    expect(cropFor({ x: 3000, y: 100, width: 700, height: 400 }, 1280, 720)).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('fitSize (area presets)', () => {
  test('a vertical preset stays vertical on a screen that’s too short for it', () => {
    const r = fitSize(1080, 1920, 1920, 1080)
    expect(r.h).toBe(1080)
    expect(r.w / r.h).toBeCloseTo(9 / 16)
  })
  test('never makes it bigger', () => expect(fitSize(1280, 720, 2560, 1440)).toEqual({ w: 1280, h: 720 }))
})

describe('matchWindow (finding the chosen window again)', () => {
  const w = (id: string, name: string) => ({ id, name })
  test('its id wins, even when the title changed', () => {
    expect(matchWindow([w('1', 'Docs - Google Chrome'), w('2', 'YouTube - Google Chrome')], 'Inbox - Google Chrome', '2')?.id).toBe('2')
  })
  test('an id Windows gave to a different app isn’t trusted', () => {
    expect(matchWindow([w('2', 'Notes - Notepad')], 'Inbox - Google Chrome', '2')).toBeNull()
  })
  test('after a restart: the same title, else the app’s only window', () => {
    expect(matchWindow([w('8', 'a - App'), w('9', 'b - App')], 'b - App', '1')?.id).toBe('9')
    expect(matchWindow([w('9', 'other.ts - Cursor')], 'main.ts - Cursor', '1')?.id).toBe('9')
  })
  test('doesn’t guess between several windows, or without a choice', () => {
    expect(matchWindow([w('8', 'x - App'), w('9', 'y - App')], 'b - App', '1')).toBeNull()
    expect(matchWindow([w('8', 'Game')], 'Other', '')).toBeNull()
    expect(matchWindow([w('8', 'Game')], '', '')).toBeNull()
  })
})
