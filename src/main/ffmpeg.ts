import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import ffmpegStatic from 'ffmpeg-static'
import type { ExportOptions } from '@shared/types'

let cachedPath: string | null | undefined

/** Path to the bundled ffmpeg binary (unpacked from the asar archive when packaged). */
export function ffmpegPath(): string | null {
  if (cachedPath !== undefined) return cachedPath
  const candidates: string[] = []
  if (typeof ffmpegStatic === 'string') {
    candidates.push(ffmpegStatic.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep))
    candidates.push(ffmpegStatic)
  }
  cachedPath = candidates.find((p) => fs.existsSync(p)) ?? null
  return cachedPath
}

export interface RunResult {
  code: number
  stderr: string
  stdout: Buffer
}

export function runFfmpeg(
  args: string[],
  opts: { signal?: AbortSignal; onStdout?: (text: string) => void; collectStdout?: boolean; priority?: number } = {}
): Promise<RunResult> {
  const bin = ffmpegPath()
  if (!bin) return Promise.reject(new Error('ffmpeg is not available. Reinstall dependencies with "npm install".'))
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-hide_banner', '-nostdin', ...args], { windowsHide: true })
    if (opts.priority !== undefined && child.pid) {
      try {
        os.setPriority(child.pid, opts.priority)
      } catch {
        // Not allowed on this system; run at normal priority.
      }
    }
    let stderr = ''
    const chunks: Buffer[] = []
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString()
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000)
    })
    child.stdout.on('data', (d: Buffer) => {
      if (opts.collectStdout) chunks.push(d)
      opts.onStdout?.(d.toString())
    })
    const onAbort = (): void => {
      child.kill('SIGKILL')
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (err) => {
      opts.signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort)
      if (opts.signal?.aborted) reject(new Error('cancelled'))
      else resolve({ code: code ?? -1, stderr, stdout: Buffer.concat(chunks) })
    })
  })
}

export interface ProbeResult {
  durationSec: number
  width: number
  height: number
  fps: number
  hasAudio: boolean
}

/** Parses ffmpeg's "-i" banner. Exported for tests. */
export function parseProbe(stderr: string): ProbeResult {
  const res: ProbeResult = { durationSec: 0, width: 0, height: 0, fps: 0, hasAudio: false }
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
  if (d) res.durationSec = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3])
  const videoLine = stderr.split('\n').find((l) => /Stream #.*Video:/.test(l))
  if (videoLine) {
    const size = /\s(\d{2,5})x(\d{2,5})[\s,\[]/.exec(videoLine)
    if (size) {
      res.width = Number(size[1])
      res.height = Number(size[2])
    }
    const fps = /(\d+(?:\.\d+)?)\s*fps/.exec(videoLine) ?? /(\d+(?:\.\d+)?)\s*tbr/.exec(videoLine)
    if (fps) res.fps = Math.round(Number(fps[1]))
  }
  res.hasAudio = /Stream #.*Audio:/.test(stderr)
  return res
}

export async function probe(file: string): Promise<ProbeResult> {
  const { stderr } = await runFfmpeg(['-i', file])
  return parseProbe(stderr)
}

/** Rewrites the container so it has a duration and seek index (MediaRecorder output has neither). */
export async function remux(input: string, output: string): Promise<boolean> {
  const isMp4 = /\.(mp4|mov)$/i.test(output)
  const args = ['-y', '-fflags', '+genpts', '-i', input, '-map', '0', '-c', 'copy']
  if (isMp4) args.push('-movflags', '+faststart')
  args.push(output)
  const { code } = await runFfmpeg(args)
  return code === 0 && fs.existsSync(output) && fs.statSync(output).size > 0
}

export async function makeThumbnail(input: string, output: string, atSec: number): Promise<boolean> {
  const { code } = await runFfmpeg([
    '-y',
    '-ss',
    String(Math.max(0, atSec)),
    '-i',
    input,
    '-frames:v',
    '1',
    '-vf',
    'scale=640:-2',
    '-q:v',
    '4',
    output
  ])
  return code === 0 && fs.existsSync(output)
}

/** Returns `count` normalised peak values (0..1) for the audio track, or zeros when there is no audio. */
export async function audioPeaks(file: string, count: number): Promise<number[]> {
  const { code, stdout } = await runFfmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '1000', '-f', 's16le', 'pipe:1'], {
    collectStdout: true
  })
  const out = new Array<number>(count).fill(0)
  if (code !== 0 || stdout.length < 4) return out
  const samples = Math.floor(stdout.length / 2)
  const per = samples / count
  let max = 0
  for (let i = 0; i < count; i++) {
    const from = Math.floor(i * per)
    const to = Math.max(from + 1, Math.floor((i + 1) * per))
    let peak = 0
    for (let j = from; j < to && j < samples; j++) {
      const v = Math.abs(stdout.readInt16LE(j * 2))
      if (v > peak) peak = v
    }
    out[i] = peak
    if (peak > max) max = peak
  }
  return max > 0 ? out.map((v) => v / max) : out
}

/** Below this, an audio cut can't be heard as being off; it's also how finely audio is cut. */
const AUDIO_STEP = 1 / 1000

/**
 * Builds ffmpeg arguments that cut the kept clips out of `input`, join them,
 * and encode them in the requested format. Exported for tests.
 *
 * Memory is what matters here. Cutting with one `trim` per clip looks simpler, but ffmpeg 6.1
 * (the version for Windows) then keeps every frame after the first cut in memory, and an
 * export of a few minutes runs out of it. So the video is read once and frames outside the
 * clips are dropped as they come by. When clips were moved around, the file is opened once for
 * each stretch that runs forwards.
 *
 * GIFs need their colors picked from the whole video first; `palette` is that picture, made
 * with the arguments from buildPaletteArgs.
 */
export function buildExportArgs(opts: ExportOptions, input: string, output: string, hasAudio: boolean, palette?: string): string[] {
  const withAudio = hasAudio && opts.format !== 'gif'
  const { inputs, parts } = cutAndJoin(opts, input, withAudio)
  const args = ['-y', ...inputs]
  if (opts.format === 'gif') {
    if (!palette) throw new Error('A GIF needs a palette')
    args.push('-i', palette)
    parts.push(`[vc][${inputs.filter((x) => x === '-i').length}:v]paletteuse=dither=bayer:bayer_scale=4[vout]`)
  } else {
    parts.push('[vc]format=yuv420p[vout]')
  }
  args.push('-filter_complex', parts.join(';'), '-map', '[vout]')
  if (withAudio) args.push('-map', '[ac]')

  switch (opts.format) {
    case 'mp4':
    case 'mov':
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20')
      if (withAudio) args.push('-c:a', 'aac', '-b:a', '192k')
      args.push('-movflags', '+faststart')
      break
    case 'webm':
      args.push('-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '33', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1')
      if (withAudio) args.push('-c:a', 'libopus', '-b:a', '160k')
      break
    case 'gif':
      args.push('-loop', '0')
      break
  }
  args.push('-progress', 'pipe:1', '-nostats', output)
  return args
}

/** First pass of a GIF: picks its 256 colors and saves them as a small picture. */
export function buildPaletteArgs(opts: ExportOptions, input: string, palette: string): string[] {
  const { inputs, parts } = cutAndJoin(opts, input, false)
  parts.push('[vc]palettegen=stats_mode=diff[vout]')
  return ['-y', ...inputs, '-filter_complex', parts.join(';'), '-map', '[vout]', '-frames:v', '1', '-update', '1', palette]
}

/** The filters that turn the clips into one picture stream [vc] and one sound stream [ac]. */
function cutAndJoin(opts: ExportOptions, input: string, withAudio: boolean): { inputs: string[]; parts: string[] } {
  const gif = opts.format === 'gif'
  const fps = gif ? Math.min(opts.fps ?? 15, 15) : (opts.fps ?? 30)
  const height = gif ? Math.min(opts.height ?? 480, 480) : opts.height
  const f = (n: number): string => (Math.round(n * 1e5) / 1e5).toString()

  // Stretches of clips that follow each other in the recording.
  const runs: Array<Array<{ start: number; end: number }>> = []
  let prev = Infinity
  for (const s of opts.segments) {
    if (s.end - s.start <= 0.05) continue
    if (s.start < prev - 0.001) runs.push([])
    runs[runs.length - 1].push(s)
    prev = s.end
  }
  if (!runs.length) throw new Error('Nothing to export — every part of the clip has been removed.')

  const inputs: string[] = []
  const parts: string[] = []
  runs.forEach((run, i) => {
    const origin = run[0].start
    // The file is open many times over: one decoding thread each keeps that light.
    if (runs.length > 6) inputs.push('-threads', '1')
    inputs.push('-ss', f(origin), '-t', f(run[run.length - 1].end - origin), '-i', input)
    // Whole frames, so picture and sound are cut at the same moment and can't drift apart.
    const cuts = run
      .map((s) => ({ from: Math.round((s.start - origin) * fps), to: Math.round((s.end - origin) * fps) }))
      .map((c) => ({ from: c.from, to: Math.max(c.to, c.from + 1) }))
    // Sums of ranges, compared half a step early so rounding can't move a frame across a border.
    const keep = (early: number): string => cuts.map((c) => `gte(t,${f(Math.max(0, c.from / fps - early))})*lt(t,${f(c.to / fps - early)})`).join('+')
    const out = runs.length > 1 ? `v${i}` : 'vc'
    const scale = height ? `,scale=-2:${height}:flags=lanczos` : ''
    // The last fps= changes nothing in the picture; it tells the encoder the rate, which select= loses.
    parts.push(`[${i}:v]fps=${fps}:start_time=0,select='${keep(0.5 / fps)}',setpts=N/${fps}/TB,fps=${fps}${scale}[${out}]`)
    if (withAudio) {
      const outA = runs.length > 1 ? `a${i}` : 'ac'
      // Cut in steps of a millisecond; gaps in the recorded sound are filled with silence to stay in sync.
      parts.push(
        `[${i}:a]aresample=48000:async=1:first_pts=0,asetnsamples=n=${48000 * AUDIO_STEP}:p=0,aselect='${keep(AUDIO_STEP / 2)}',asetpts=N/SR/TB,asetnsamples=n=1024:p=0[${outA}]`
      )
    }
  })
  if (runs.length > 1) {
    const labels = runs.map((_, i) => `[v${i}]${withAudio ? `[a${i}]` : ''}`).join('')
    parts.push(`${labels}concat=n=${runs.length}:v=1:a=${withAudio ? 1 : 0}[vc]${withAudio ? '[ac]' : ''}`)
  }
  return { inputs, parts }
}

/** Says in plain words why an export failed. Exported for tests. */
export function explainFailure(stderr: string): string {
  if (/no space left|disk full|ENOSPC/i.test(stderr)) return 'The drive is full. Free up some space, then export again.'
  if (/cannot allocate memory|out of memory|malloc|bad_alloc/i.test(stderr)) return 'Your PC ran out of memory. Close a few apps or games, then export again.'
  if (/permission denied|EACCES|EPERM/i.test(stderr)) return 'Windows did not allow writing to your save folder. Choose another folder in Settings, then export again.'
  if (/no such file|ENOENT/i.test(stderr)) return 'A file went missing during the export. Check that your save folder is still connected, then export again.'
  if (/invalid data found|moov atom not found/i.test(stderr)) return 'This recording is damaged and could not be read completely.'
  return 'The export did not finish. Your recording and edits are safe. Please try again.'
}

export function totalLength(opts: ExportOptions): number {
  return opts.segments.reduce((a, s) => a + Math.max(0, s.end - s.start), 0)
}
