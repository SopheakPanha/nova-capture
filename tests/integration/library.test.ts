// Saving, recovering, renaming and deleting recordings, against real files and the real bundled ffmpeg.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { BeginRecordingInfo } from '@shared/types'
import { chunk, sampleVideo } from './helpers'

// Point Electron's folders at a throwaway directory, and make "Recycle Bin" a plain delete.
vi.mock('electron', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-lib-'))
  return {
    app: { getPath: (name: string) => path.join(root, name) },
    shell: { trashItem: async (p: string) => fs.rmSync(p), showItemInFolder: () => undefined }
  }
})

const lib = await import('../../src/main/library')
const { getSettings, updateSettings } = await import('../../src/main/settings')
const home = getSettings().output.folder
const { probe } = await import('../../src/main/ffmpeg')

const folder = (): string => getSettings().output.folder
const nova = (): string => path.join(folder(), '.nova')
const info = (o: Partial<BeginRecordingInfo> = {}): BeginRecordingInfo => ({
  title: 'Demo',
  rawExtension: 'webm',
  extension: 'webm',
  mode: 'screen',
  hasWebcam: true,
  fps: 30,
  ...o
})

/** Simulates a full recording: begin, stream chunks like MediaRecorder does, finish. */
async function record(buf: Buffer, o: Partial<BeginRecordingInfo> = {}, durationSec = 3) {
  const { token } = await lib.beginRecording(info(o))
  const step = Math.ceil(buf.length / 4)
  for (let i = 0; i < buf.length; i += step) await lib.appendChunk(token, chunk(buf, i, i + step))
  return lib.finishRecording(token, durationSec)
}

beforeEach(() => {
  vi.restoreAllMocks()
  updateSettings({ output: { folder: home } })
  lib.resetFolderState()
  // Each test starts with an empty recordings folder.
  fs.rmSync(folder(), { recursive: true, force: true })
})

describe('saving a recording', () => {
  test('produces a playable file with its details and thumbnail', async () => {
    const rec = await record(sampleVideo('vp9'))
    expect(rec.id).toBe('Demo.webm')
    expect(rec.title).toBe('Demo')
    expect(rec.durationSec).toBeGreaterThan(2.5)
    expect(rec.durationSec).toBeLessThan(3.5)
    expect([rec.width, rec.height]).toEqual([320, 240])
    expect(rec.hasAudio).toBe(true)
    expect(rec.hasWebcam).toBe(true)
    expect(rec.thumbUrl).toMatch(/^nova-media:\/\/thumb\//)
    expect(fs.existsSync(path.join(folder(), 'Demo.webm'))).toBe(true)
    expect(fs.existsSync(path.join(nova(), 'Demo.webm.jpg'))).toBe(true)
  })

  test('leaves no temporary files behind', async () => {
    await record(sampleVideo('vp9'))
    expect(fs.readdirSync(nova()).filter((f) => /\.(part|final)\./.test(f))).toEqual([])
  })

  test('the saved file has a seek index and duration (it was rewritten by ffmpeg)', async () => {
    const rec = await record(sampleVideo('vp9'))
    const p = await probe(path.join(folder(), rec.id))
    expect(p.durationSec).toBeGreaterThan(2.5)
  })

  test('H.264 recordings are saved as MP4, since WebM cannot hold H.264', async () => {
    const rec = await record(sampleVideo('h264'), { rawExtension: 'webm', extension: 'mp4' })
    expect(rec.id).toBe('Demo.mp4')
    expect(rec.durationSec).toBeGreaterThan(2.5)
  })

  test('a file ffmpeg cannot read is still kept, under its real container type', async () => {
    const junk = Buffer.alloc(64 * 1024, 7)
    const rec = await record(junk, { rawExtension: 'webm', extension: 'mp4' }, 12)
    expect(rec.id).toBe('Demo.webm')
    expect(rec.durationSec).toBe(12)
    expect(fs.statSync(path.join(folder(), rec.id)).size).toBe(junk.length)
  })

  test('two recordings with the same name do not overwrite each other', async () => {
    const a = await record(sampleVideo('vp9'))
    const b = await record(sampleVideo('vp9'))
    expect([a.id, b.id]).toEqual(['Demo.webm', 'Demo (2).webm'])
  })

  test('aborting deletes the unfinished file', async () => {
    const { token } = await lib.beginRecording(info())
    await lib.appendChunk(token, chunk(sampleVideo('vp9'), 0, 4096))
    await lib.abortRecording(token)
    expect(fs.readdirSync(nova()).filter((f) => f.includes('.part.'))).toEqual([])
    expect(await lib.listRecordings()).toEqual([])
  })

  test('chunks for an unknown recording are rejected', async () => {
    await expect(lib.appendChunk('nope', new ArrayBuffer(4))).rejects.toThrow(/Unknown recording/)
  })
})

describe('recovering after a crash', () => {
  const orphan = (name: string, data: Buffer): void => {
    fs.mkdirSync(nova(), { recursive: true })
    fs.writeFileSync(path.join(nova(), name), data)
  }

  test('a cut-off recording is added to the Library', async () => {
    const full = sampleVideo('vp9')
    orphan('0123456789abcdef.part.webm', full.subarray(0, Math.floor(full.length * 0.7)))
    expect(await lib.recoverOrphans()).toBe(1)
    const [rec] = await lib.listRecordings()
    expect(rec.title).toMatch(/^Recovered recording \d{4}-\d{2}-\d{2} \d{2}-\d{2}$/)
    expect(rec.durationSec).toBeGreaterThan(0.5)
    expect(fs.readdirSync(nova()).filter((f) => /\.(part|final)\./.test(f))).toEqual([])
  })

  test('a half-finished rewrite next to its original keeps the original', async () => {
    orphan('0123456789abcdef.part.webm', sampleVideo('vp9'))
    orphan('0123456789abcdef.final.webm', Buffer.alloc(20_000, 1))
    expect(await lib.recoverOrphans()).toBe(1)
    const [rec] = await lib.listRecordings()
    expect(rec.durationSec).toBeGreaterThan(2.5)
  })

  test('a finished rewrite whose original is gone is recovered', async () => {
    orphan('fedcba9876543210.final.webm', sampleVideo('vp9'))
    expect(await lib.recoverOrphans()).toBe(1)
  })

  test('empty leftovers are deleted, not recovered', async () => {
    orphan('0123456789abcdef.part.webm', Buffer.alloc(100))
    expect(await lib.recoverOrphans()).toBe(0)
    expect(fs.readdirSync(nova())).not.toContain('0123456789abcdef.part.webm')
  })

  test('other files in the hidden folder are left alone', async () => {
    orphan('notes.txt', Buffer.from('keep me'))
    expect(await lib.recoverOrphans()).toBe(0)
    expect(fs.readdirSync(nova())).toContain('notes.txt')
  })
})

describe('file safety', () => {
  test.each(['', '../secret.webm', '..\\secret.webm', 'a/b.webm', 'a\\b.webm', '.nova', '.hidden.webm'])(
    'refuses the path %j',
    async (id) => {
      fs.mkdirSync(folder(), { recursive: true })
      expect(lib.resolveRecording(id)).toBeNull()
    }
  )

  test('finds a recording that exists', async () => {
    const rec = await record(sampleVideo('vp9'))
    expect(lib.resolveRecording(rec.id)).toBe(path.join(folder(), rec.id))
  })

  test.each([
    ['My demo', 'My demo'],
    ['a:b?c*', 'a b c'],
    ['  spaced   out  ', 'spaced out'],
    ['trailing dots...', 'trailing dots'],
    ['', 'Recording'],
    ['///', 'Recording'],
    ['x'.repeat(200), 'x'.repeat(120)],
    // A leading dot used to hide the recording from the Library.
    ['.my clip', 'my clip'],
    ['... ', 'Recording'],
    ['con', 'Recording con'],
    ['Console demo', 'Console demo']
  ])('sanitizeTitle(%j) → %j', (input, want) => expect(lib.sanitizeTitle(input)).toBe(want))
})

describe('renaming and deleting', () => {
  test('rename changes the file name and keeps the details', async () => {
    const rec = await record(sampleVideo('vp9'))
    const renamed = await lib.renameRecording(rec.id, 'Final cut')
    expect(renamed.id).toBe('Final cut.webm')
    expect(renamed.title).toBe('Final cut')
    expect(renamed.hasWebcam).toBe(true)
    expect(fs.existsSync(path.join(folder(), 'Demo.webm'))).toBe(false)
    expect(fs.existsSync(path.join(nova(), 'Final cut.webm.jpg'))).toBe(true)
  })

  test('renaming onto an existing name adds a number', async () => {
    await record(sampleVideo('vp9'), { title: 'Taken' })
    const other = await record(sampleVideo('vp9'), { title: 'Other' })
    expect((await lib.renameRecording(other.id, 'Taken')).id).toBe('Taken (2).webm')
  })

  test('the title keeps characters Windows does not allow in file names', async () => {
    const rec = await record(sampleVideo('vp9'))
    const renamed = await lib.renameRecording(rec.id, 'Q4: what? next')
    expect(renamed.title).toBe('Q4: what? next')
    expect(renamed.id).toBe('Q4 what next.webm')
  })

  test('delete removes the file, its details and its thumbnail', async () => {
    const rec = await record(sampleVideo('vp9'))
    await lib.trashRecording(rec.id)
    expect(await lib.listRecordings()).toEqual([])
    expect(fs.readdirSync(nova()).filter((f) => f.startsWith('Demo.webm'))).toEqual([])
  })
})

describe('the Library list', () => {
  test('videos added in Explorer show up with a title and thumbnail', async () => {
    fs.mkdirSync(folder(), { recursive: true })
    fs.writeFileSync(path.join(folder(), 'From Explorer.webm'), sampleVideo('vp9'))
    const [rec] = await lib.listRecordings()
    expect(rec.title).toBe('From Explorer')
    expect(rec.durationSec).toBeGreaterThan(2.5)
    expect(rec.thumbUrl).not.toBeNull()
  })

  test('is sorted newest first and ignores non-video files', async () => {
    await record(sampleVideo('vp9'), { title: 'First' })
    await new Promise((r) => setTimeout(r, 20))
    await record(sampleVideo('vp9'), { title: 'Second' })
    fs.writeFileSync(path.join(folder(), 'readme.txt'), 'hi')
    expect((await lib.listRecordings()).map((r) => r.title)).toEqual(['Second', 'First'])
  })

  test('storage info counts only recordings', async () => {
    const rec = await record(sampleVideo('vp9'))
    fs.writeFileSync(path.join(folder(), 'big.txt'), Buffer.alloc(500_000))
    const s = await lib.storageInfo()
    expect(s.recordingsBytes).toBe(rec.sizeBytes)
    expect(s.totalBytes).toBeGreaterThan(0)
  })
})

describe('saved edits', () => {
  test('are kept next to the recording and mark it as edited', async () => {
    const rec = await record(sampleVideo('vp9'))
    expect(rec.edited).toBe(false)
    expect(await lib.getEdit(rec.id)).toBeNull()

    await lib.saveEdit(rec.id, { clips: [{ start: 1.5, end: 2.5 }, { start: 0.5, end: 1 }] })
    expect(await lib.getEdit(rec.id)).toEqual({ clips: [{ start: 1.5, end: 2.5 }, { start: 0.5, end: 1 }] })
    expect((await lib.getRecording(rec.id))!.edited).toBe(true)
    // The video file itself is never changed.
    expect(fs.statSync(path.join(folder(), rec.id)).size).toBe(rec.sizeBytes)
  })

  test('made with version 1.0 still open', async () => {
    const rec = await record(sampleVideo('vp9'))
    fs.writeFileSync(path.join(nova(), `${rec.id}.edit.json`), JSON.stringify({ inT: 0.5, outT: 2.5, cuts: [{ start: 1, end: 1.5 }] }))
    expect(await lib.getEdit(rec.id)).toEqual({ clips: [{ start: 0.5, end: 1 }, { start: 1.5, end: 2.5 }] })
  })

  test('saving null goes back to the original', async () => {
    const rec = await record(sampleVideo('vp9'))
    await lib.saveEdit(rec.id, { clips: [{ start: 0, end: 2 }] })
    await lib.saveEdit(rec.id, null)
    expect(await lib.getEdit(rec.id)).toBeNull()
    expect((await lib.getRecording(rec.id))!.edited).toBe(false)
  })

  test('are cleaned up before saving (bad values from a broken file never reach the Editor)', async () => {
    const rec = await record(sampleVideo('vp9'))
    await lib.saveEdit(rec.id, { clips: [{ start: -4, end: 1 }, { start: 2, end: 999 }] })
    const ed = await lib.getEdit(rec.id)
    expect(ed!.clips).toHaveLength(2)
    expect(ed!.clips[0]).toEqual({ start: 0, end: 1 })
    expect(ed!.clips[1].end).toBeLessThanOrEqual(rec.durationSec)

    fs.writeFileSync(path.join(nova(), `${rec.id}.edit.json`), '{ not json')
    expect(await lib.getEdit(rec.id)).toBeNull()
  })

  test('follow the recording when it is renamed, and go when it is deleted', async () => {
    const rec = await record(sampleVideo('vp9'))
    await lib.saveEdit(rec.id, { clips: [{ start: 0, end: 2 }] })
    const renamed = await lib.renameRecording(rec.id, 'Boss fight')
    expect(renamed.edited).toBe(true)
    expect(await lib.getEdit('Boss fight.webm')).toEqual({ clips: [{ start: 0, end: 2 }] })
    expect(fs.existsSync(path.join(nova(), `${rec.id}.edit.json`))).toBe(false)

    await lib.trashRecording(renamed.id)
    expect(fs.existsSync(path.join(nova(), 'Boss fight.webm.edit.json'))).toBe(false)
  })

  test('cannot be written for a file outside the recordings folder', async () => {
    await expect(lib.saveEdit('../escape.webm', { clips: [{ start: 0, end: 1 }] })).rejects.toThrow()
    expect(await lib.getEdit('../escape.webm')).toBeNull()
  })
})

describe('when the recorder stops unexpectedly', () => {
  test('what was written so far is closed and recovered into the Library', async () => {
    const buf = sampleVideo('vp9')
    const { token } = await lib.beginRecording(info({ title: 'Crashed' }))
    await lib.appendChunk(token, chunk(buf, 0, buf.length))
    await lib.releaseAllPending()
    expect(await lib.recoverOrphans()).toBe(1)
    const list = await lib.listRecordings()
    expect(list).toHaveLength(1)
    expect(list[0].title).toMatch(/^Recovered recording /)
  })
})

/** Pretends the drive has this much free space. */
const setFree = (bytes: number): void => {
  vi.spyOn(fsp, 'statfs').mockResolvedValue({ bavail: bytes, bsize: 1, blocks: 1e12 } as never)
}

describe('when the drive fills up', () => {
  test('each chunk reports how full the drive is', async () => {
    const buf = sampleVideo('vp9')
    const { token } = await lib.beginRecording(info())
    expect((await lib.appendChunk(token, chunk(buf, 0, 1000))).space).toBe('ok')
    setFree(1.5e9)
    expect((await lib.appendChunk(token, chunk(buf, 1000, 2000))).space).toBe('low')
    setFree(400e6)
    expect(await lib.appendChunk(token, chunk(buf, 2000, 3000))).toEqual({ bytes: 3000, space: 'full' })
    await lib.abortRecording(token)
  })

  test('a new recording is refused with a clear reason when there is no room', async () => {
    setFree(100e6)
    await expect(lib.beginRecording(info())).rejects.toThrow(/not enough free space/)
  })

  test('REGRESSION: a failed write never loses what was already recorded', async () => {
    const buf = sampleVideo('vp9')
    const { token } = await lib.beginRecording(info())
    const cut = Math.floor(buf.length * 0.7)
    await lib.appendChunk(token, chunk(buf, 0, cut))
    // From here on every write fails, like a full or disconnected drive.
    const handle = await fsp.open(__filename, 'r')
    const spy = vi.spyOn(Object.getPrototypeOf(handle), 'appendFile').mockRejectedValue(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }))
    await handle.close()
    await expect(lib.appendChunk(token, chunk(buf, cut, buf.length))).rejects.toThrow('ENOSPC')
    await expect(lib.appendChunk(token, chunk(buf, 0, 10))).rejects.toThrow()
    spy.mockRestore()
    const rec = await lib.finishRecording(token, 2)
    expect(rec.durationSec).toBeGreaterThan(1)
    expect(fs.existsSync(path.join(folder(), rec.id))).toBe(true)
    expect(fs.readdirSync(nova()).filter((f) => /\.(part|final)\./.test(f))).toEqual([])
  })

  test('without room for a rewritten copy, the original is kept as recorded', async () => {
    const buf = sampleVideo('vp9')
    const { token } = await lib.beginRecording(info())
    await lib.appendChunk(token, chunk(buf, 0, buf.length))
    setFree(1e6)
    const rec = await lib.finishRecording(token, 3)
    expect(rec.id).toBe('Demo.webm')
    expect(fs.readFileSync(path.join(folder(), rec.id)).equals(buf)).toBe(true)
  })

  test('the recording is saved even if its details cannot be written', async () => {
    const buf = sampleVideo('vp9')
    const { token } = await lib.beginRecording(info())
    await lib.appendChunk(token, chunk(buf, 0, buf.length))
    const real = fs.writeFileSync
    vi.spyOn(fs, 'writeFileSync').mockImplementation((file, ...rest) => {
      if (String(file).endsWith('.json')) throw new Error('ENOSPC')
      return (real as (...a: unknown[]) => void)(file, ...rest)
    })
    const rec = await lib.finishRecording(token, 3)
    expect(fs.existsSync(path.join(folder(), rec.id))).toBe(true)
  })

  test('an empty recording says so and leaves nothing behind', async () => {
    const { token } = await lib.beginRecording(info())
    await expect(lib.finishRecording(token, 0)).rejects.toThrow('Nothing was recorded.')
    expect(fs.readdirSync(nova())).toEqual([])
  })
})

describe('when the save folder is not available', () => {
  /** A path that can't be created because part of it is a file, like a drive that isn't there. */
  const missing = (): { dir: string; bringBack: () => void } => {
    const blocker = path.join(path.dirname(home), `usb-${Math.round(performance.now() * 1000)}`)
    fs.mkdirSync(path.dirname(blocker), { recursive: true })
    fs.writeFileSync(blocker, '')
    return { dir: path.join(blocker, 'Videos'), bringBack: () => fs.rmSync(blocker) }
  }

  test('REGRESSION: a folder on this PC is used instead of failing', async () => {
    const { dir } = missing()
    updateSettings({ output: { folder: dir } })
    expect(lib.recordingsDir()).toBe(home)
    expect(lib.unavailableFolder()).toBe(dir)
    expect(() => lib.watchFolder()).not.toThrow()
    const rec = await record(sampleVideo('vp9'))
    expect(fs.existsSync(path.join(home, rec.id))).toBe(true)
    // The choice in Settings is left alone.
    expect(folder()).toBe(dir)
    expect(await lib.storageInfo()).toMatchObject({ folder: home, unavailable: dir })
  })

  test('the chosen folder is used again once it is back', async () => {
    const { dir, bringBack } = missing()
    updateSettings({ output: { folder: dir } })
    expect(lib.recordingsDir()).toBe(home)
    const restored = new Promise((r) => lib.libraryEvents.once('folder-restored', () => r(true)))
    bringBack()
    // It's only checked again every few seconds.
    expect(lib.recordingsDir()).toBe(home)
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 11_000)
    expect(lib.recordingsDir()).toBe(dir)
    expect(lib.unavailableFolder()).toBeNull()
    await restored
  })

  test('a recording is finished in the folder it started in, even if the setting changes meanwhile', async () => {
    const buf = sampleVideo('vp9')
    const { token } = await lib.beginRecording(info())
    await lib.appendChunk(token, chunk(buf, 0, buf.length))
    updateSettings({ output: { folder: path.join(path.dirname(home), 'elsewhere') } })
    const rec = await lib.finishRecording(token, 3)
    expect(fs.existsSync(path.join(home, rec.id))).toBe(true)
    expect(fs.existsSync(path.join(home, '.nova', `${rec.id}.json`))).toBe(true)
  })
})
