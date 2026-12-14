// Saving, recovering, renaming and deleting recordings, against real files and the real bundled ffmpeg.
import fs from 'node:fs'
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
const { getSettings } = await import('../../src/main/settings')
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
    ['x'.repeat(200), 'x'.repeat(120)]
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

    await lib.saveEdit(rec.id, { inT: 0.5, outT: 2.5, cuts: [{ start: 1, end: 1.5 }] })
    expect(await lib.getEdit(rec.id)).toEqual({ inT: 0.5, outT: 2.5, cuts: [{ start: 1, end: 1.5 }] })
    expect((await lib.getRecording(rec.id))!.edited).toBe(true)
    // The video file itself is never changed.
    expect(fs.statSync(path.join(folder(), rec.id)).size).toBe(rec.sizeBytes)
  })

  test('saving null goes back to the original', async () => {
    const rec = await record(sampleVideo('vp9'))
    await lib.saveEdit(rec.id, { inT: 0, outT: 2, cuts: [] })
    await lib.saveEdit(rec.id, null)
    expect(await lib.getEdit(rec.id)).toBeNull()
    expect((await lib.getRecording(rec.id))!.edited).toBe(false)
  })

  test('are cleaned up before saving (bad values from a broken file never reach the Editor)', async () => {
    const rec = await record(sampleVideo('vp9'))
    await lib.saveEdit(rec.id, { inT: -4, outT: 999, cuts: [{ start: 2, end: 1 }] })
    const ed = await lib.getEdit(rec.id)
    expect(ed!.inT).toBe(0)
    expect(ed!.outT).toBeLessThanOrEqual(rec.durationSec)
    expect(ed!.cuts).toEqual([{ start: 1, end: 2 }])

    fs.writeFileSync(path.join(nova(), `${rec.id}.edit.json`), '{ not json')
    expect(await lib.getEdit(rec.id)).toBeNull()
  })

  test('follow the recording when it is renamed, and go when it is deleted', async () => {
    const rec = await record(sampleVideo('vp9'))
    await lib.saveEdit(rec.id, { inT: 0, outT: 2, cuts: [] })
    const renamed = await lib.renameRecording(rec.id, 'Boss fight')
    expect(renamed.edited).toBe(true)
    expect(await lib.getEdit('Boss fight.webm')).toEqual({ inT: 0, outT: 2, cuts: [] })
    expect(fs.existsSync(path.join(nova(), `${rec.id}.edit.json`))).toBe(false)

    await lib.trashRecording(renamed.id)
    expect(fs.existsSync(path.join(nova(), 'Boss fight.webm.edit.json'))).toBe(false)
  })

  test('cannot be written for a file outside the recordings folder', async () => {
    await expect(lib.saveEdit('../escape.webm', { inT: 0, outT: 1, cuts: [] })).rejects.toThrow()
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
