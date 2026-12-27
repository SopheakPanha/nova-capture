// Free disk space, and what the recorder should do when it runs low.
import fsp from 'fs/promises'

/** Show a warning on the toolbar below this. */
export const LOW_SPACE_WARN = 2e9
/** Stop and save below this, while there is still room to finish the file. */
export const LOW_SPACE_STOP = 500e6

export type SpaceLevel = 'ok' | 'low' | 'full'

export function spaceLevel(freeBytes: number): SpaceLevel {
  if (freeBytes < LOW_SPACE_STOP) return 'full'
  if (freeBytes < LOW_SPACE_WARN) return 'low'
  return 'ok'
}

/** Free bytes on the drive holding `dir`. Infinity when it can't be read: never block recording on a guess. */
export async function freeSpace(dir: string): Promise<number> {
  try {
    const s = await fsp.statfs(dir)
    return s.bavail * s.bsize
  } catch {
    return Infinity
  }
}
