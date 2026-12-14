import { describe, expect, test } from 'vitest'
import type { ExportOptions } from '@shared/types'
import { buildExportArgs, parseProbe, totalLength } from '../../src/main/ffmpeg'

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
  test('seeks to the first kept clip and trims the rest relative to it', () => {
    const args = buildExportArgs(opts({ segments: [{ start: 2, end: 5 }, { start: 8, end: 9 }], fps: 30 }), 'in.webm', 'out.mp4', true)
    expect(args.slice(0, 5)).toEqual(['-y', '-ss', '2', '-i', 'in.webm'])
    const graph = graphOf(args)
    expect(graph).toContain('[0:v]trim=start=0:end=3,setpts=PTS-STARTPTS[v0]')
    expect(graph).toContain('[0:v]trim=start=6:end=7,setpts=PTS-STARTPTS[v1]')
    expect(graph).toContain('[0:a]atrim=start=0:end=3')
    expect(graph).toContain('[v0][a0][v1][a1]concat=n=2:v=1:a=1[vc][ac]')
    expect(args).toContain('[ac]')
    expect(args.at(-1)).toBe('out.mp4')
  })

  test('leaves audio out when the recording has none', () => {
    const args = buildExportArgs(opts({}), 'in.webm', 'out.mp4', false)
    expect(graphOf(args)).toContain('concat=n=1:v=1:a=0[vc]')
    expect(args).not.toContain('[ac]')
    expect(args).not.toContain('aac')
  })

  test('scales to the chosen height and frame rate', () => {
    const graph = graphOf(buildExportArgs(opts({ height: 720, fps: 30 }), 'i', 'o.mp4', true))
    expect(graph).toContain('[vc]fps=30,scale=-2:720:flags=lanczos,format=yuv420p[vout]')
  })

  test('keeps the original size and frame rate by default', () => {
    expect(graphOf(buildExportArgs(opts({}), 'i', 'o.mp4', true))).toContain('[vc]format=yuv420p[vout]')
  })

  test('GIF: no audio, at most 15 FPS and 480p, with a generated palette', () => {
    const args = buildExportArgs(opts({ format: 'gif', height: 1080, fps: 60 }), 'i', 'o.gif', true)
    const graph = graphOf(args)
    expect(graph).toContain('fps=15,scale=-2:480:flags=lanczos')
    expect(graph).toContain('palettegen')
    expect(graph).not.toContain('[0:a]')
    expect(args).toContain('-loop')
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
    expect(args.slice(1, 3)).toEqual(['-ss', '1'])
    expect(graphOf(args)).toContain('concat=n=1')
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
