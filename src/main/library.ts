import { app, shell } from 'electron'
import { EventEmitter } from 'events'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import type { AppendResult, BeginRecordingInfo, CaptureMode, EditState, Recording, StorageInfo } from '@shared/types'
import { sanitizeEdit } from '@shared/edit'
import { getSettings } from './settings'
import { makeThumbnail, probe, remux } from './ffmpeg'
import { log } from './log'
import { freeSpace, spaceLevel } from './space'

const VIDEO_EXT = /\.(webm|mp4|mkv|mov)$/i

interface Meta {
  title: string
  createdAt: number
  durationSec: number
  width: number
  height: number
  fps: number
  hasAudio: boolean
  hasWebcam: boolean
  mode: CaptureMode | 'unknown'
}

export const libraryEvents = new EventEmitter()

// ---------------------------------------------------------------------------
// The save folder. It can be missing (an unplugged USB drive) or refuse writes, and that
// must never stop Orbicap from opening or recording: a folder on this PC is used until
// the chosen one is back. The setting itself is left alone.

/** How long to use the fallback before trying the chosen folder again. */
const RETRY_FOLDER_MS = 10_000
let fallback: { wanted: string; dir: string; checkedAt: number } | null = null
/** Folders already proven writable this session, so normal use costs one mkdir. */
const writable = new Set<string>()

function usable(dir: string): boolean {
  try {
    if (writable.has(dir) && fs.existsSync(dir)) return true
    fs.mkdirSync(dir, { recursive: true })
    // Really write something: folder permissions and Windows' ransomware protection
    // (Controlled folder access) only show up on a write.
    const probeFile = path.join(dir, `.nova-write-test-${process.pid}`)
    fs.writeFileSync(probeFile, '')
    fs.rmSync(probeFile, { force: true })
    writable.add(dir)
    return true
  } catch (err) {
    writable.delete(dir)
    // A full disk is still the right folder: old recordings are there to watch or delete.
    if ((err as NodeJS.ErrnoException).code === 'ENOSPC') return true
    return false
  }
}

function pickFallback(wanted: string): string {
  const options = [path.join(app.getPath('videos'), 'Orbicap'), path.join(app.getPath('userData'), 'Recordings')]
  return options.find((d) => d !== wanted && usable(d)) ?? options[options.length - 1]
}

export function recordingsDir(): string {
  const wanted = getSettings().output.folder
  if (fallback && fallback.wanted === wanted && Date.now() - fallback.checkedAt < RETRY_FOLDER_MS) return fallback.dir
  if (usable(wanted)) {
    if (fallback) {
      const wasWaitingFor = fallback.wanted
      fallback = null
      if (wasWaitingFor === wanted) setImmediate(() => libraryEvents.emit('folder-restored'))
    }
    return wanted
  }
  if (fallback?.wanted !== wanted) log('warn', `save folder is not available: ${wanted}`)
  fallback = { wanted, dir: pickFallback(wanted), checkedAt: Date.now() }
  return fallback.dir
}

/** The chosen save folder when it can't be used right now, otherwise null. */
export function unavailableFolder(): string | null {
  recordingsDir()
  return fallback?.wanted ?? null
}

/** Forgets what is known about folders and stops watching. For tests. */
export function resetFolderState(): void {
  fallback = null
  writable.clear()
  watcher?.close()
  watcher = null
}

function metaDir(root = recordingsDir()): string {
  const dir = path.join(root, '.nova')
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
    if (process.platform === 'win32') {
      // Hide the metadata folder in Explorer; harmless if it fails.
      import('child_process').then(({ execFile }) => execFile('attrib', ['+h', dir], { windowsHide: true }, () => {}))
    }
  }
  return dir
}

export function exportsDir(): string {
  const dir = path.join(recordingsDir(), 'Exports')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const metaPath = (id: string, root?: string): string => path.join(metaDir(root), id + '.json')
const thumbPath = (id: string, root?: string): string => path.join(metaDir(root), id + '.jpg')
const editPath = (id: string): string => path.join(metaDir(), id + '.edit.json')

/** Resolves an id to a file path inside the recordings folder, rejecting anything that escapes it. */
export function resolveRecording(id: string): string | null {
  if (!id || id.includes('/') || id.includes('\\') || id.startsWith('.')) return null
  const p = path.join(recordingsDir(), id)
  return fs.existsSync(p) ? p : null
}

export function resolveThumb(name: string): string | null {
  if (!name || name.includes('/') || name.includes('\\') || name.startsWith('.')) return null
  const p = path.join(metaDir(), name)
  return fs.existsSync(p) ? p : null
}

export function sanitizeTitle(title: string): string {
  const clean = title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    // A leading dot would hide the file from the Library; Windows drops trailing dots.
    .replace(/^[. ]+/, '')
    .slice(0, 120)
    .replace(/[. ]+$/, '')
  // Names Windows reserves for devices can't be used for files.
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean)) return `Recording ${clean}`
  return clean || 'Recording'
}

function uniqueName(dir: string, base: string, ext: string, except?: string): string {
  let name = `${base}.${ext}`
  let n = 2
  // Windows ignores letter case in names, so "demo" → "Demo" is the same file, not a clash.
  const same = (a: string, b?: string): boolean => a === b || (process.platform === 'win32' && a.toLowerCase() === b?.toLowerCase())
  while (fs.existsSync(path.join(dir, name)) && !same(name, except)) {
    name = `${base} (${n++}).${ext}`
  }
  return name
}

function readMeta(id: string): Meta | null {
  try {
    return JSON.parse(fs.readFileSync(metaPath(id), 'utf8')) as Meta
  } catch {
    return null
  }
}

/** Details are a convenience: on a full disk the recording itself still counts as saved. */
function writeMeta(id: string, meta: Meta, root?: string): void {
  const file = metaPath(id, root)
  try {
    fs.writeFileSync(file, JSON.stringify(meta, null, 2), 'utf8')
  } catch (err) {
    log('warn', `could not save details for ${id}: ${String(err)}`)
    fs.rmSync(file, { force: true })
  }
}

function toRecording(id: string, meta: Meta, sizeBytes: number, mtimeMs: number): Recording {
  const hasThumb = fs.existsSync(thumbPath(id))
  return {
    id,
    title: meta.title,
    createdAt: meta.createdAt,
    durationSec: meta.durationSec,
    width: meta.width,
    height: meta.height,
    fps: meta.fps,
    sizeBytes,
    hasAudio: meta.hasAudio,
    hasWebcam: meta.hasWebcam,
    mode: meta.mode,
    thumbUrl: hasThumb ? `nova-media://thumb/${encodeURIComponent(id + '.jpg')}?v=${Math.round(mtimeMs)}` : null,
    mediaUrl: `nova-media://rec/${encodeURIComponent(id)}?v=${Math.round(mtimeMs)}`,
    edited: fs.existsSync(editPath(id))
  }
}

/** Creates metadata (and a thumbnail) for a video that was added to the folder outside the app. */
async function adopt(id: string, file: string, stat: fs.Stats): Promise<Meta> {
  let p = { durationSec: 0, width: 0, height: 0, fps: 0, hasAudio: false }
  try {
    p = await probe(file)
  } catch (err) {
    log('warn', `probe failed for ${id}: ${String(err)}`)
  }
  const meta: Meta = {
    title: id.replace(VIDEO_EXT, ''),
    createdAt: stat.birthtimeMs || stat.mtimeMs,
    durationSec: p.durationSec,
    width: p.width,
    height: p.height,
    fps: p.fps,
    hasAudio: p.hasAudio,
    hasWebcam: false,
    mode: 'unknown'
  }
  writeMeta(id, meta)
  if (!fs.existsSync(thumbPath(id))) {
    await makeThumbnail(file, thumbPath(id), Math.min(1, p.durationSec / 2)).catch(() => false)
  }
  return meta
}

export async function getRecording(id: string): Promise<Recording | null> {
  const file = resolveRecording(id)
  if (!file) return null
  const stat = await fsp.stat(file)
  const meta = readMeta(id) ?? (await adopt(id, file, stat))
  return toRecording(id, meta, stat.size, stat.mtimeMs)
}

export async function listRecordings(): Promise<Recording[]> {
  const dir = recordingsDir()
  const names = (await fsp.readdir(dir)).filter((n) => VIDEO_EXT.test(n) && !n.startsWith('.'))
  const out: Recording[] = []
  for (const id of names) {
    try {
      const rec = await getRecording(id)
      if (rec) out.push(rec)
    } catch (err) {
      log('warn', `could not read ${id}: ${String(err)}`)
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt)
}

export async function renameRecording(id: string, title: string): Promise<Recording> {
  const file = resolveRecording(id)
  if (!file) throw new Error('Recording not found')
  const ext = path.extname(id).slice(1)
  const base = sanitizeTitle(title)
  const newId = uniqueName(recordingsDir(), base, ext, id)
  const meta = readMeta(id) ?? (await adopt(id, file, await fsp.stat(file)))
  meta.title = title.trim() || base
  if (newId !== id) {
    await fsp.rename(file, path.join(recordingsDir(), newId))
    if (fs.existsSync(thumbPath(id))) await fsp.rename(thumbPath(id), thumbPath(newId))
    if (fs.existsSync(editPath(id))) await fsp.rename(editPath(id), editPath(newId))
    await fsp.rm(metaPath(id), { force: true })
  }
  writeMeta(newId, meta)
  libraryEvents.emit('changed')
  const rec = await getRecording(newId)
  if (!rec) throw new Error('Rename failed')
  return rec
}

export async function trashRecording(id: string): Promise<void> {
  const file = resolveRecording(id)
  if (!file) return
  await shell.trashItem(file)
  await fsp.rm(metaPath(id), { force: true })
  await fsp.rm(thumbPath(id), { force: true })
  await fsp.rm(editPath(id), { force: true })
  libraryEvents.emit('changed')
}

// ---------------------------------------------------------------------------
// Editor changes are kept next to the recording's details, never in the video itself.

export async function getEdit(id: string): Promise<EditState | null> {
  if (!resolveRecording(id)) return null
  try {
    const raw = JSON.parse(await fsp.readFile(editPath(id), 'utf8'))
    const meta = readMeta(id)
    return sanitizeEdit(raw, meta?.durationSec || Number.MAX_SAFE_INTEGER)
  } catch {
    return null
  }
}

export async function saveEdit(id: string, edit: EditState | null): Promise<void> {
  if (!resolveRecording(id)) throw new Error('Recording not found')
  const file = editPath(id)
  const had = fs.existsSync(file)
  if (!edit) {
    await fsp.rm(file, { force: true })
  } else {
    const clean = sanitizeEdit(edit, readMeta(id)?.durationSec || Number.MAX_SAFE_INTEGER)
    if (!clean) throw new Error('Invalid edit')
    const tmp = file + '.tmp'
    await fsp.writeFile(tmp, JSON.stringify(clean), 'utf8')
    await fsp.rename(tmp, file)
  }
  // The Library shows an "Edited" badge; only tell it when that changes.
  if (had !== !!edit) libraryEvents.emit('changed')
}

export function revealRecording(id: string): void {
  const file = resolveRecording(id)
  if (file) shell.showItemInFolder(file)
}

export async function storageInfo(): Promise<StorageInfo> {
  const dir = recordingsDir()
  let freeBytes = 0
  let totalBytes = 0
  try {
    const s = await fsp.statfs(dir)
    freeBytes = s.bavail * s.bsize
    totalBytes = s.blocks * s.bsize
  } catch {
    // statfs is unavailable on some file systems.
  }
  let recordingsBytes = 0
  for (const n of await fsp.readdir(dir)) {
    if (!VIDEO_EXT.test(n)) continue
    try {
      recordingsBytes += (await fsp.stat(path.join(dir, n))).size
    } catch {
      // ignore
    }
  }
  return { folder: dir, unavailable: unavailableFolder(), freeBytes, totalBytes, recordingsBytes }
}

// ---------------------------------------------------------------------------
// Writing new recordings. Chunks are streamed straight to disk so long
// recordings never sit in memory.

/** Thrown (by message) when there isn't enough room to start. The recorder shows it as is. */
export const NO_SPACE_MESSAGE = 'There is not enough free space to record. Free up some space, or choose another folder in Settings › Output and Storage.'

const MIN_RECORDING_BYTES = 1024

interface Pending {
  info: BeginRecordingInfo
  raw: string
  handle: fsp.FileHandle
  bytes: number
  createdAt: number
  queue: Promise<unknown>
  /** Set after a failed write: later chunks are refused so the file stays playable up to here. */
  failed: boolean
}

const pending = new Map<string, Pending>()

export async function beginRecording(info: BeginRecordingInfo): Promise<{ token: string }> {
  if (spaceLevel(await freeSpace(recordingsDir())) === 'full') throw new Error(NO_SPACE_MESSAGE)
  const token = crypto.randomBytes(8).toString('hex')
  const raw = path.join(metaDir(), `${token}.part.${info.rawExtension}`)
  const handle = await fsp.open(raw, 'w')
  pending.set(token, { info, raw, handle, bytes: 0, createdAt: Date.now(), queue: Promise.resolve(), failed: false })
  log('info', `recording started → ${raw}`)
  return { token }
}

export async function appendChunk(token: string, chunk: ArrayBuffer): Promise<AppendResult> {
  const p = pending.get(token)
  if (!p) throw new Error('Unknown recording')
  const buf = Buffer.from(chunk)
  const write = p.queue.then(async () => {
    if (p.failed) throw new Error('An earlier part could not be written')
    try {
      // appendFile keeps going until every byte is written; write() may stop early.
      await p.handle.appendFile(buf)
      p.bytes += buf.length
    } catch (err) {
      p.failed = true
      throw err
    }
  })
  // The queue itself never rejects, so finishing a recording after a failed write still works.
  p.queue = write.catch(() => undefined)
  await write
  return { bytes: p.bytes, space: spaceLevel(await freeSpace(path.dirname(p.raw))) }
}

/**
 * Turns a raw MediaRecorder file into a finished library recording: rewrites it with a proper
 * duration and seek index, writes its details and thumbnail, and only then moves it into the
 * recordings folder, so the Library never sees a half-written file.
 *
 * Everything stays in the folder the recording was started in, even if the save folder
 * setting changed or a drive came back meanwhile: moving between drives could fail.
 */
async function publish(
  raw: string,
  info: { title: string; extension: string; rawExtension: string; mode: CaptureMode | 'unknown'; hasWebcam: boolean; fps: number },
  createdAt: number,
  durationSec: number
): Promise<Recording> {
  const dir = path.dirname(path.dirname(raw))
  const staging = raw.replace(/\.part\.\w+$/, '') + `.final.${info.extension}`
  let ok = false
  // The rewrite needs room for a second copy. Without it, keep the original as it is.
  const roomForCopy = (await freeSpace(dir)) > (await fsp.stat(raw)).size + 20e6
  if (roomForCopy) {
    try {
      ok = await remux(raw, staging)
    } catch (err) {
      log('warn', `remux failed: ${String(err)}`)
    }
  } else {
    log('warn', 'not enough space to rewrite the recording; keeping it as recorded')
  }
  // If the rewrite fails, keep the raw file under its real container type so it still plays.
  const ext = ok ? info.extension : info.rawExtension
  const source = ok ? staging : raw
  if (ok) await fsp.rm(raw, { force: true })
  else await fsp.rm(staging, { force: true })

  let probed = { durationSec, width: 0, height: 0, fps: info.fps, hasAudio: false }
  try {
    const pr = await probe(source)
    probed = { ...pr, durationSec: pr.durationSec || durationSec, fps: pr.fps || info.fps }
  } catch (err) {
    log('warn', `probe failed: ${String(err)}`)
  }

  const id = uniqueName(dir, sanitizeTitle(info.title), ext)
  const meta: Meta = {
    title: info.title,
    createdAt,
    durationSec: probed.durationSec,
    width: probed.width,
    height: probed.height,
    fps: probed.fps,
    hasAudio: probed.hasAudio,
    hasWebcam: info.hasWebcam,
    mode: info.mode
  }
  writeMeta(id, meta, dir)
  await makeThumbnail(source, thumbPath(id, dir), Math.min(1.5, probed.durationSec / 2)).catch(() => false)
  const finalPath = path.join(dir, id)
  await fsp.rename(source, finalPath)
  log('info', `recording saved → ${finalPath} (${probed.durationSec.toFixed(1)}s)`)
  libraryEvents.emit('changed')
  const stat = await fsp.stat(finalPath)
  return toRecording(id, meta, stat.size, stat.mtimeMs)
}

/**
 * Closes and saves a recording, including one that was cut off by a failed write. A
 * recording is never deleted here: if saving fails, the file stays for recoverOrphans().
 */
export async function finishRecording(token: string, durationSec: number): Promise<Recording> {
  const p = pending.get(token)
  if (!p) throw new Error('Unknown recording')
  pending.delete(token)
  await p.queue
  await p.handle.close().catch((err) => log('warn', `closing the recording: ${String(err)}`))
  // Less than this is only a file header: writing failed before any video arrived.
  if (p.bytes < MIN_RECORDING_BYTES) {
    await fsp.rm(p.raw, { force: true }).catch(() => undefined)
    throw new Error('Nothing was recorded.')
  }
  return publish(p.raw, p.info, p.createdAt, durationSec)
}

/**
 * Finds recordings that never finished (the app crashed, the PC lost power or Windows shut
 * down mid-recording) and adds them to the Library as "Recovered recording …".
 */
export async function recoverOrphans(): Promise<number> {
  const dir = metaDir()
  let recovered = 0
  for (const name of await fsp.readdir(dir)) {
    const m = /^([0-9a-f]{16})\.(part|final)\.(webm|mp4)$/.exec(name)
    if (!m) continue
    const [, token, kind, ext] = m
    if (pending.has(token)) continue
    const file = path.join(dir, name)
    try {
      const stat = await fsp.stat(file)
      if (stat.size < MIN_RECORDING_BYTES) {
        await fsp.rm(file, { force: true })
        continue
      }
      const when = new Date(stat.mtimeMs)
      const p2 = (n: number): string => String(n).padStart(2, '0')
      const title = `Recovered recording ${when.getFullYear()}-${p2(when.getMonth() + 1)}-${p2(when.getDate())} ${p2(when.getHours())}-${p2(when.getMinutes())}`
      const raw = kind === 'part' ? file : file.replace('.final.', '.part.')
      if (kind === 'final') {
        // A half-finished rewrite next to its original: keep the original, drop the rewrite.
        if (fs.existsSync(raw)) {
          await fsp.rm(file, { force: true })
          continue
        }
        await fsp.rename(file, raw)
      }
      await publish(raw, { title, extension: ext, rawExtension: ext, mode: 'unknown', hasWebcam: false, fps: 0 }, stat.mtimeMs, 0)
      recovered++
    } catch (err) {
      log('warn', `could not recover ${name}: ${String(err)}`)
    }
  }
  return recovered
}

export async function abortRecording(token: string): Promise<void> {
  const p = pending.get(token)
  if (!p) return
  pending.delete(token)
  await p.queue.catch(() => undefined)
  await p.handle.close().catch(() => undefined)
  await fsp.rm(p.raw, { force: true })
}

/**
 * Closes every file still being written without deleting it (the recorder stopped
 * unexpectedly), so recoverOrphans() can add what was recorded to the Library.
 */
export async function releaseAllPending(): Promise<void> {
  for (const [token, p] of [...pending]) {
    pending.delete(token)
    await p.queue.catch(() => undefined)
    await p.handle.close().catch(() => undefined)
  }
}

/** Where an export is written until it's complete, so a half-finished one never looks like a video. */
export function exportStagingPath(jobId: string, format: string): string {
  return path.join(metaDir(), `export-${jobId}.${format}`)
}

/** Removes exports that never finished (the app or the PC stopped). */
export async function cleanUpExports(): Promise<void> {
  const dir = metaDir()
  for (const name of await fsp.readdir(dir)) {
    if (/^export-[0-9a-f]{12}\./.test(name)) await fsp.rm(path.join(dir, name), { force: true }).catch(() => undefined)
  }
}

export async function abortAll(): Promise<void> {
  for (const token of [...pending.keys()]) await abortRecording(token)
}

// Watch the folder so files added or removed in Explorer show up.
let watcher: fs.FSWatcher | null = null
let watchedDir = ''
let debounce: NodeJS.Timeout | null = null
export function watchFolder(): void {
  const dir = recordingsDir()
  if (watcher && watchedDir === dir) return
  watcher?.close()
  watcher = null
  watchedDir = dir
  try {
    watcher = fs.watch(dir, (_e, name) => {
      if (!name || !VIDEO_EXT.test(name.toString())) return
      if (debounce) clearTimeout(debounce)
      debounce = setTimeout(() => libraryEvents.emit('changed'), 600)
    })
    // Unplugging the drive ends the watch with an error, which would otherwise crash the app.
    watcher.on('error', (err) => {
      log('warn', `stopped watching ${dir}: ${String(err)}`)
      watcher?.close()
      watcher = null
      writable.delete(dir)
      libraryEvents.emit('changed')
    })
  } catch {
    watcher = null
  }
}
