import { describe, expect, test } from 'vitest'
import { acceleratorKeys, formatBytes, formatClock, formatDuration } from '@shared/types'

describe('formatDuration', () => {
  test.each([
    [0, '0:00'],
    [5, '0:05'],
    [65, '1:05'],
    [3599, '59:59'],
    [3600, '1:00:00'],
    [3725, '1:02:05']
  ])('%s s → %s', (sec, want) => expect(formatDuration(sec)).toBe(want))

  test('adds tenths when asked', () => {
    expect(formatDuration(12.34, true)).toBe('0:12.3')
    expect(formatDuration(0.05, true)).toBe('0:00.0')
  })

  test('never shows negative time', () => {
    expect(formatDuration(-4)).toBe('0:00')
  })
})

describe('formatClock', () => {
  test.each([
    [0, '00:00:00'],
    [999, '00:00:00'],
    [1000, '00:00:01'],
    [767_000, '00:12:47'],
    [3_661_000, '01:01:01']
  ])('%s ms → %s', (ms, want) => expect(formatClock(ms)).toBe(want))
})

describe('formatBytes', () => {
  test.each([
    [512, '512 B'],
    [2_048, '2 KB'],
    [612e6, '612 MB'],
    [1.43e9, '1.4 GB'],
    [2.5e12, '2.5 TB']
  ])('%s → %s', (n, want) => expect(formatBytes(n)).toBe(want))
})

describe('acceleratorKeys', () => {
  test('shows Ctrl for every spelling of the control key', () => {
    expect(acceleratorKeys('CommandOrControl+Shift+R')).toEqual(['Ctrl', 'Shift', 'R'])
    expect(acceleratorKeys('CmdOrCtrl+P')).toEqual(['Ctrl', 'P'])
    expect(acceleratorKeys('Control+Alt+F9')).toEqual(['Ctrl', 'Alt', 'F9'])
  })

  test('handles an empty shortcut', () => {
    expect(acceleratorKeys('')).toEqual([])
  })
})
