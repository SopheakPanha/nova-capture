// Shared helpers for integration tests: they use the real bundled ffmpeg to make sample videos.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ffmpegPath } from '../../src/main/ffmpeg'

export function tempDir(prefix = 'nova-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function ffmpeg(args: string[]): void {
  const bin = ffmpegPath()
  if (!bin) throw new Error('ffmpeg is missing. Run "npm run setup" first.')
  execFileSync(bin, ['-hide_banner', '-loglevel', 'error', '-y', ...args])
}

const cache = new Map<string, Buffer>()

/**
 * A short test video, shaped like MediaRecorder output.
 * - `vp9`:  VP9 video + Opus audio in WebM (the default recording format)
 * - `h264`: H.264 video + Opus audio in Matroska (what "WebM (H.264, hardware)" produces)
 */
export function sampleVideo(kind: 'vp9' | 'h264', seconds = 3): Buffer {
  const key = `${kind}-${seconds}`
  const hit = cache.get(key)
  if (hit) return hit
  const out = path.join(tempDir('nova-sample-'), kind === 'vp9' ? 'sample.webm' : 'sample.mkv')
  const src = ['-f', 'lavfi', '-i', `testsrc=size=320x240:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`]
  if (kind === 'vp9') ffmpeg([...src, '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-shortest', out])
  else ffmpeg([...src, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-shortest', out])
  const buf = fs.readFileSync(out)
  cache.set(key, buf)
  return buf
}

/** Copies an ArrayBuffer slice of a Buffer, the way chunks arrive over IPC. */
export function chunk(buf: Buffer, start: number, end: number): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset + start, buf.byteOffset + Math.min(end, buf.length)) as ArrayBuffer
}
