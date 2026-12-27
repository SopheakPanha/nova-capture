// When to warn about disk space and when to stop (src/main/space.ts).
import { describe, expect, test } from 'vitest'
import { freeSpace, LOW_SPACE_STOP, LOW_SPACE_WARN, spaceLevel } from '../../src/main/space'
import { errorMessage } from '../../src/renderer/src/recorder/engine'

describe('spaceLevel', () => {
  test.each([
    [100e9, 'ok'],
    [LOW_SPACE_WARN, 'ok'],
    [LOW_SPACE_WARN - 1, 'low'],
    [LOW_SPACE_STOP, 'low'],
    [LOW_SPACE_STOP - 1, 'full'],
    [0, 'full'],
    // Unknown free space never blocks a recording.
    [Infinity, 'ok']
  ] as const)('%s bytes free → %s', (free, want) => expect(spaceLevel(free)).toBe(want))
})

test('freeSpace reads a real drive, and is Infinity when it cannot', async () => {
  expect(await freeSpace(process.cwd())).toBeGreaterThan(0)
  expect(await freeSpace('/no/such/folder/anywhere')).toBe(Infinity)
})

test('errors from the main process are shown without Electron’s technical prefix', () => {
  expect(errorMessage(new Error("Error invoking remote method 'files:begin': Error: There is not enough free space"))).toBe('There is not enough free space')
  expect(errorMessage(new Error("Error invoking remote method 'x': TypeError: bad"))).toBe('bad')
  expect(errorMessage('plain')).toBe('plain')
})
