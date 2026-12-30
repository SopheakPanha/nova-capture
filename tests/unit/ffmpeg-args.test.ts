import { describe, expect, test } from 'vitest'
import type { ExportOptions } from '@shared/types'
import { buildExportArgs, buildPaletteArgs, explainFailure, parseProbe, totalLength } from '../../src/main/ffmpeg'

const opts = (o: Partial<ExportOptions>): ExportOptions => ({
  id: 'x.webm',
  segments: [{ start: 0, end: 10 }],
  format: 'mp4',
  height: null,
  fps: null,
  fileName: 'x',
  ...o
})
const graphOf = (args: string[]): string => args[args.indexOf('-filter_complex') + 1]

describe('buildExportArgs', () => {
  test('reads the recording once, from the first clip to the last, and drops what is between them', () => {
    const args = buildExportArgs(opts({ segments: [{ start: 2, end: 5 }, { start: 8, end: 9 }], fps: 10 }), 'in.webm', 'out.mp4', true)
    expect(args.slice(0, 7)).toEqual(['-y', '-ss', '2', '-t', '7', '-i', 'in.webm'])
    const graph = graphOf(args)
    expect(graph).toContain("[0:v]fps=10:start_time=0,select='gte(t,0)*lt(t,2.95)+gte(t,5.95)*lt(t,6.95)',setpts=N/10/TB,fps=10[vc]")
    expect(graph).toContain("aselect='gte(t,0)*lt(t,2.9995)+gte(t,5.9995)*lt(t,6.9995)'")
    expect(args).toContain('[ac]')
    expect(args.at(-1)).toBe('out.mp4')
  })

  test('REGRESSION: no trim filter, which made ffmpeg 6.1 on Windows run out of memory', () => {
    const many = [{ start: 50, end: 60 }, { start: 90, end: 99 }, { start: 5, end: 9 }]
    for (const format of ['mp4', 'webm', 'gif'] as const) expect(graphOf(buildExportArgs(opts({ format, segments: many }), 'i', 'o', true, 'p.png'))).not.toMatch(/trim=/)
    // One pass that both picks a GIF's colors and uses them would hold the whole video in memory too.
    expect(graphOf(buildExportArgs(opts({ format: 'gif' }), 'i', 'o', true, 'p.png'))).not.toMatch(/split|palettegen/)
  })

  test('opens the file again where clips were moved out of order', () => {
    const args = buildExportArgs(opts({ segments: [{ start: 8, end: 9 }, { start: 2, end: 3 }, { start: 4, end: 5 }] }), 'in.webm', 'out.mp4', true)
    expect(args.slice(0, 13)).toEqual(['-y', '-ss', '8', '-t', '1', '-i', 'in.webm', '-ss', '2', '-t', '3', '-i', 'in.webm'])
    expect(graphOf(args)).toContain('[v0][a0][v1][a1]concat=n=2:v=1:a=1[vc][ac]')
  })

  test('leaves audio out when the recording has none', () => {
    const args = buildExportArgs(opts({}), 'in.webm', 'out.mp4', false)
    expect(graphOf(args)).not.toContain('[0:a]')
    expect(args).not.toContain('[ac]')
    expect(args).not.toContain('aac')
  })

  test('scales to the chosen height and frame rate, or keeps the original size', () => {
    const graph = graphOf(buildExportArgs(opts({ height: 720, fps: 24 }), 'i', 'o.mp4', true))
    expect(graph).toContain('fps=24')
    expect(graph).toContain('scale=-2:720:flags=lanczos[vc]')
    expect(graphOf(buildExportArgs(opts({}), 'i', 'o.mp4', true))).not.toContain('scale')
  })

  test('GIF: no audio, at most 15 FPS and 480p, with colors picked in a first pass', () => {
    const o = opts({ format: 'gif', height: 1080, fps: 60 })
    const args = buildExportArgs(o, 'i', 'o.gif', true, 'p.png')
    for (const graph of [graphOf(args), graphOf(buildPaletteArgs(o, 'i', 'p.png'))]) {
      expect(graph).toContain('fps=15')
      expect(graph).toContain('scale=-2:480:flags=lanczos')
      expect(graph).not.toContain('[0:a]')
    }
    expect(graphOf(args)).toContain('[vc][1:v]paletteuse')
    expect(args).toContain('-loop')
    expect(() => buildExportArgs(o, 'i', 'o.gif', true)).toThrow()
  })

  test.each([
    ['mp4', 'libx264', 'aac'],
    ['mov', 'libx264', 'aac'],
    ['webm', 'libvpx-vp9', 'libopus']
  ] as const)('%s uses %s video and %s audio', (format, video, audio) => {
    const args = buildExportArgs(opts({ format }), 'i', `o.${format}`, true)
    expect(args).toContain(video)
    expect(args).toContain(audio)
  })

  test('ignores clips shorter than 50 ms', () => {
    const args = buildExportArgs(opts({ segments: [{ start: 0, end: 0.01 }, { start: 1, end: 4 }] }), 'i', 'o.mp4', false)
    expect(args.slice(1, 5)).toEqual(['-ss', '1', '-t', '3'])
    expect(graphOf(args)).not.toContain('concat')
  })

  test('refuses to export when every clip has been removed', () => {
    expect(() => buildExportArgs(opts({ segments: [] }), 'i', 'o.mp4', true)).toThrow(/Nothing to export/)
  })

  test('reports progress on stdout for the progress bar', () => {
    expect(buildExportArgs(opts({}), 'i', 'o.mp4', true)).toEqual(expect.arrayContaining(['-progress', 'pipe:1']))
  })
})

describe('totalLength', () => {
  test('adds up the kept clips', () => {
    expect(totalLength(opts({ segments: [{ start: 2, end: 5 }, { start: 8, end: 9.5 }] }))).toBe(4.5)
  })
  test('treats reversed clips as zero length', () => {
    expect(totalLength(opts({ segments: [{ start: 5, end: 2 }] }))).toBe(0)
  })
})

describe('parseProbe', () => {
  test('reads a typical recording', () => {
    const banner = [
      "Input #0, matroska,webm, from 'x.webm':",
      '  Duration: 00:01:02.50, start: 0.000000, bitrate: 309 kb/s',
      '  Stream #0:0(eng): Audio: opus, 48000 Hz, stereo, fltp (default)',
      '  Stream #0:1(eng): Video: vp9 (Profile 0), yuv420p(tv), 1920x1080, SAR 1:1 DAR 16:9, 60 fps, 60 tbr, 1k tbn (default)'
    ].join('\n')
    expect(parseProbe(banner)).toEqual({ durationSec: 62.5, width: 1920, height: 1080, fps: 60, hasAudio: true })
  })

  test('falls back to tbr when fps is missing, and notices there is no audio', () => {
    const banner = '  Duration: 01:00:00.00\n  Stream #0:0: Video: h264, yuv420p, 2560x1440 [SAR 1:1 DAR 16:9], 30 tbr'
    expect(parseProbe(banner)).toEqual({ durationSec: 3600, width: 2560, height: 1440, fps: 30, hasAudio: false })
  })

  test('returns zeros for something that is not a video', () => {
    expect(parseProbe('Invalid data found when processing input')).toEqual({ durationSec: 0, width: 0, height: 0, fps: 0, hasAudio: false })
  })
})

describe('explainFailure', () => {
  test.each([
    ['[out#0] Error submitting a packet: Cannot allocate memory\nConversion failed!', /ran out of memory/],
    ['av_interleaved_write_frame(): No space left on device', /drive is full/],
    ['out.mp4: Permission denied', /did not allow/],
    ['[libx264 @ 000002112daef040] kb/s:5008.51\nConversion failed!', /Please try again/]
  ])('%j', (stderr, said) => {
    expect(explainFailure(stderr)).toMatch(said)
    expect(explainFailure(stderr)).not.toMatch(/libx264|0000/)
  })
})
