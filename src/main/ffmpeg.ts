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

/**
 * Builds ffmpeg arguments that cut the kept segments out of `input`, join them,
 * and encode them in the requested format. Exported for tests.
 */
export function buildExportArgs(opts: ExportOptions, input: string, output: string, hasAudio: boolean): string[] {
  const segs = opts.segments.filter((s) => s.end - s.start > 0.05)
  if (!segs.length) throw new Error('Nothing to export — every part of the clip has been removed.')
  const origin = segs[0].start
  const withAudio = hasAudio && opts.format !== 'gif'
  const f = (n: number): string => (Math.round(n * 1000) / 1000).toString()
  const parts: string[] = []
  const labels: string[] = []
  segs.forEach((s, i) => {
    parts.push(`[0:v]trim=start=${f(s.start - origin)}:end=${f(s.end - origin)},setpts=PTS-STARTPTS[v${i}]`)
    labels.push(`[v${i}]`)
    if (withAudio) {
      parts.push(`[0:a]atrim=start=${f(s.start - origin)}:end=${f(s.end - origin)},asetpts=PTS-STARTPTS[a${i}]`)
      labels.push(`[a${i}]`)
    }
  })
  parts.push(`${labels.join('')}concat=n=${segs.length}:v=1:a=${withAudio ? 1 : 0}[vc]${withAudio ? '[ac]' : ''}`)

  const post: string[] = []
  let fps = opts.fps
  let height = opts.height
  if (opts.format === 'gif') {
    fps = Math.min(fps ?? 15, 15)
    height = Math.min(height ?? 480, 480)
  }
  if (fps) post.push(`fps=${fps}`)
  if (height) post.push(`scale=-2:${height}:flags=lanczos`)
  if (opts.format === 'gif') {
    parts.push(`[vc]${post.join(',')},split[g1][g2];[g1]palettegen=stats_mode=diff[pal];[g2][pal]paletteuse=dither=bayer:bayer_scale=4[vout]`)
  } else {
    parts.push(`[vc]${post.length ? post.join(',') + ',' : ''}format=yuv420p[vout]`)
  }

  const args = ['-y', '-ss', f(origin), '-i', input, '-filter_complex', parts.join(';'), '-map', '[vout]']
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

export function totalLength(opts: ExportOptions): number {
  return opts.segments.reduce((a, s) => a + Math.max(0, s.end - s.start), 0)
}
