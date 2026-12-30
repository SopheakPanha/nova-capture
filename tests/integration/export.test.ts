// Editor exports, run through the real bundled ffmpeg.
import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import type { ExportOptions } from '@shared/types'
import { audioPeaks, buildExportArgs, buildPaletteArgs, makeThumbnail, probe, runFfmpeg } from '../../src/main/ffmpeg'
import { sampleVideo, tempDir } from './helpers'

let dir = ''
let input = ''
beforeAll(() => {
  dir = tempDir('nova-export-')
  input = path.join(dir, 'input.webm')
  fs.writeFileSync(input, sampleVideo('vp9', 6))
})

// Two clips: 0.5–1.8 s and 2.6–4.2 s → 2.9 s in total.
const twoClips = [
  { start: 0.5, end: 1.8 },
  { start: 2.6, end: 4.2 }
]

async function exportAs(format: ExportOptions['format'], o: Partial<ExportOptions> = {}) {
  const output = path.join(dir, `out-${format}-${Math.random().toString(36).slice(2)}.${format}`)
  const opts: ExportOptions = { id: 'input.webm', segments: twoClips, format, height: 120, fps: 30, fileName: 'x', ...o }
  const palette = `${output}.png`
  if (format === 'gif') expect((await runFfmpeg(buildPaletteArgs(opts, input, palette))).code).toBe(0)
  const args = buildExportArgs(opts, input, output, true, palette)
  const { code, stderr } = await runFfmpeg(args)
  expect(code, stderr.slice(-600)).toBe(0)
  return probe(output)
}

describe('exporting trimmed and split clips', () => {
  test.each(['mp4', 'mov', 'webm'] as const)('%s has the right length, size and audio', async (format) => {
    const p = await exportAs(format)
    expect(p.durationSec).toBeGreaterThan(2.7)
    expect(p.durationSec).toBeLessThan(3.1)
    expect(p.height).toBe(120)
    expect(p.width).toBe(160)
    expect(p.fps).toBe(30)
    expect(p.hasAudio).toBe(true)
  })

  test('GIF has the right length and no audio', async () => {
    const p = await exportAs('gif')
    expect(p.durationSec).toBeGreaterThan(2.6)
    expect(p.durationSec).toBeLessThan(3.1)
    expect(p.hasAudio).toBe(false)
  })

  test('a single clip in the middle exports just that part', async () => {
    const p = await exportAs('mp4', { segments: [{ start: 2, end: 3 }] })
    expect(p.durationSec).toBeGreaterThan(0.9)
    expect(p.durationSec).toBeLessThan(1.15)
  })

  test('moved clips come out in their new order', async () => {
    const p = await exportAs('mp4', { segments: [{ start: 4, end: 5.5 }, { start: 0, end: 1 }, { start: 2, end: 3 }] })
    expect(p.durationSec).toBeGreaterThan(3.3)
    expect(p.durationSec).toBeLessThan(3.7)
    expect(p.hasAudio).toBe(true)
  })

  test('picture and sound stay together after many cuts', async () => {
    // Every second has a white flash and a beep at the same moment.
    const src = path.join(dir, 'clap.mp4')
    const made = await runFfmpeg([
      '-y', '-f', 'lavfi', '-i', "color=black:s=160x120:r=30:d=30,drawbox=c=white:t=fill:enable='lt(mod(t,1),0.2)'",
      '-f', 'lavfi', '-i', "sine=f=1000:r=48000:d=30,volume=0:enable='gte(mod(t,1),0.2)'",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', src
    ])
    expect(made.code, made.stderr.slice(-500)).toBe(0)
    // Odd lengths, so any rounding would add up. The last clip was moved to the front.
    const segments = [{ start: 27.013, end: 29.9 }, ...Array.from({ length: 12 }, (_, i) => ({ start: i * 2 + 0.517, end: i * 2 + 1.871 }))]
    const out = path.join(dir, 'clap-out.mp4')
    const run = await runFfmpeg(buildExportArgs({ id: 'x', segments, format: 'mp4', height: null, fps: 30, fileName: 'x' }, src, out, true))
    expect(run.code, run.stderr.slice(-500)).toBe(0)
    const seen = await runFfmpeg(['-i', out, '-vf', 'blackdetect=d=0.1:pix_th=0.5', '-af', 'silencedetect=n=-30dB:d=0.1', '-f', 'null', '-'])
    const flashes = [...seen.stderr.matchAll(/black_end:([\d.]+)/g)].map((m) => Number(m[1]))
    const beeps = [...seen.stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]))
    const both = flashes.filter((t) => beeps.some((b) => Math.abs(b - t) < 0.06))
    expect(flashes.length).toBeGreaterThan(12)
    // The final black stretch ends with the video itself, not with a flash.
    expect(both.length).toBeGreaterThanOrEqual(flashes.length - 1)
  })

  test('original size is kept when no resolution is chosen', async () => {
    const p = await exportAs('mp4', { height: null })
    expect([p.width, p.height]).toEqual([320, 240])
  })

  test('cancelling stops ffmpeg', async () => {
    const ctrl = new AbortController()
    const args = buildExportArgs({ id: 'x', segments: [{ start: 0, end: 6 }], format: 'webm', height: null, fps: null, fileName: 'x' }, input, path.join(dir, 'cancel.webm'), true)
    const run = runFfmpeg(args, { signal: ctrl.signal })
    ctrl.abort()
    await expect(run).rejects.toThrow('cancelled')
  })
})

describe('other ffmpeg helpers', () => {
  test('probe reads a real file', async () => {
    const p = await probe(input)
    expect(p).toMatchObject({ width: 320, height: 240, fps: 30, hasAudio: true })
    expect(p.durationSec).toBeGreaterThan(5.5)
  })

  test('thumbnails are written as JPEG', async () => {
    const out = path.join(dir, 'thumb.jpg')
    expect(await makeThumbnail(input, out, 1)).toBe(true)
    expect(fs.readFileSync(out).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
  })

  test('audio peaks are normalised to 0..1 for the waveform', async () => {
    const peaks = await audioPeaks(input, 50)
    expect(peaks).toHaveLength(50)
    expect(Math.max(...peaks)).toBe(1)
    expect(Math.min(...peaks)).toBeGreaterThanOrEqual(0)
  })

  test('a file with no audio gives a flat waveform', async () => {
    const silent = path.join(dir, 'silent.webm')
    await runFfmpeg(['-y', '-i', input, '-an', '-c:v', 'copy', silent])
    expect(await audioPeaks(silent, 10)).toEqual(new Array(10).fill(0))
  })
})
