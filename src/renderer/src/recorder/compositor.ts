import type { CamShape } from '@shared/types'
import { fitRect } from '../lib/pure'

export interface CamLayout {
  visible: boolean
  /** Percent of the output frame (top-left corner). */
  x: number
  y: number
  /** Width as a percent of the output width. */
  size: number
  shape: CamShape
  mirror: boolean
  /** Frame color, or empty for no frame. */
  frameColor: string
}

export interface CropRect {
  /** Fractions (0..1) of the source frame. */
  x: number
  y: number
  w: number
  h: number
}

export interface CompositorOptions {
  screen: MediaStreamTrack
  cam: MediaStreamTrack | null
  crop: CropRect | null
  maxHeight: number
  fps: number
  layout: () => CamLayout
}

/** Thickness of the webcam's frame, relative to the webcam's width. The Studio preview uses it too. */
export const CAM_FRAME = 0.022

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)

/**
 * Output size for a source of `w`×`h`, never upscaled. "1080p" limits the shorter side, so a
 * vertical video is recorded at up to 1080 × 1920 instead of being shrunk. Exported for tests.
 */
export function outputSize(w: number, h: number, maxShortSide: number): { width: number; height: number } {
  const k = Math.min(1, maxShortSide / Math.min(w, h))
  return { width: even(w * k), height: even(h * k) }
}

/**
 * Draws the captured screen (optionally cropped to an area) plus the webcam
 * overlay into one video track. Frames are pulled with MediaStreamTrackProcessor,
 * which keeps working while the window is hidden, unlike requestAnimationFrame.
 *
 * Two things keep it light and correct:
 * - When nothing needs drawing (no crop, no webcam, no scaling), each captured frame is
 *   passed straight through without copying its pixels.
 * - Windows only sends a new screen frame when something on screen changes. A still
 *   screen would leave gaps (and cut the start and end of the recording short), so the
 *   last frame is repeated to keep a steady frame rate.
 */
export class Compositor {
  readonly output: MediaStreamTrack
  width = 0
  height = 0
  private readonly opts: CompositorOptions
  private readonly canvas: OffscreenCanvas
  private readonly ctx: OffscreenCanvasRenderingContext2D
  private readonly writer: WritableStreamDefaultWriter<VideoFrame>
  private screenFrame: VideoFrame | null = null
  private camFrame: VideoFrame | null = null
  private lastDraw = -Infinity
  private lastWasRepeat = false
  private repeatTimer: ReturnType<typeof setTimeout> | null = null
  private running = true
  private readers: Array<ReadableStreamDefaultReader<VideoFrame>> = []
  /** Frames sent without drawing, and frames repeated on a still screen (for tests and logs). */
  stats = { drawn: 0, passedThrough: 0, repeated: 0 }
  private firstFrame!: (size: { width: number; height: number }) => void
  readonly ready: Promise<{ width: number; height: number }>

  static supported(): boolean {
    return typeof MediaStreamTrackProcessor !== 'undefined' && typeof MediaStreamTrackGenerator !== 'undefined'
  }

  constructor(opts: CompositorOptions) {
    this.opts = opts
    this.canvas = new OffscreenCanvas(2, 2)
    const ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true })
    if (!ctx) throw new Error('Canvas is not available')
    this.ctx = ctx
    const gen = new MediaStreamTrackGenerator({ kind: 'video' })
    this.output = gen
    this.writer = gen.writable.getWriter()
    this.ready = new Promise((resolve) => (this.firstFrame = resolve))
    // Screen content: keep full resolution under load (drop frames instead of pixels).
    opts.screen.contentHint = 'detail'
    // Size the output from the track's native size; the first frames can arrive downscaled.
    const ts = opts.screen.getSettings()
    if (ts.width && ts.height) this.setSize(ts.width, ts.height)
    this.pump(opts.screen, (f) => {
      this.screenFrame?.close()
      this.screenFrame = f
      if (!this.width) this.setSize(f.displayWidth, f.displayHeight)
      this.resolveReady()
      this.draw('screen')
    })
    if (opts.cam) {
      this.pump(opts.cam, (f) => {
        this.camFrame?.close()
        this.camFrame = f
        // A static screen produces no new frames; keep the webcam moving anyway.
        this.draw('cam')
      })
    }
  }

  /**
   * Arms the still-screen timer: if no new frame is drawn within `ms`, the last one is sent
   * again. The first repeat waits a little longer than one frame (a real frame may just be
   * late); after that, repeats come exactly once per frame.
   */
  private armRepeat(ms: number): void {
    if (this.repeatTimer) clearTimeout(this.repeatTimer)
    this.repeatTimer = setTimeout(() => {
      this.repeatTimer = null
      this.draw('repeat')
    }, ms)
  }

  private setSize(srcW: number, srcH: number): void {
    const c = this.opts.crop
    const size = outputSize(srcW * (c ? c.w : 1), srcH * (c ? c.h : 1), this.opts.maxHeight)
    this.width = size.width
    this.height = size.height
    this.canvas.width = size.width
    this.canvas.height = size.height
  }

  private readyResolved = false
  private resolveReady(): void {
    if (this.readyResolved) return
    this.readyResolved = true
    this.firstFrame({ width: this.width, height: this.height })
  }

  private async pump(track: MediaStreamTrack, onFrame: (f: VideoFrame) => void): Promise<void> {
    const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 2 }).readable.getReader()
    this.readers.push(reader)
    try {
      while (this.running) {
        const { value, done } = await reader.read()
        if (done || !value) break
        if (!this.running) {
          value.close()
          break
        }
        onFrame(value)
      }
    } catch {
      // Track ended.
    }
  }

  private draw(kind: 'screen' | 'cam' | 'repeat'): void {
    if (!this.running || !this.width || !this.screenFrame) return
    const now = performance.now()
    const interval = 1000 / this.opts.fps
    // Never more frames than the chosen frame rate. A real screen frame right after a
    // repeated one always gets through, so motion resumes without a dropped frame.
    const minGap = kind === 'screen' ? (this.lastWasRepeat ? 0.25 : 0.6) : kind === 'cam' ? 0.95 : 0
    if (now - this.lastDraw < interval * minGap) return
    if ((this.writer.desiredSize ?? 1) <= 0) {
      // The encoder is behind: skip this frame, but make sure something follows.
      this.armRepeat(interval)
      return
    }
    this.lastDraw = now
    this.lastWasRepeat = kind === 'repeat'
    if (kind === 'repeat') this.stats.repeated++
    this.armRepeat(kind === 'repeat' ? interval : interval * 1.25)

    const { ctx, width: W, height: H } = this
    const f = this.screenFrame
    const layout = this.opts.layout()
    const camVisible = !!this.camFrame && layout.visible

    if (!this.opts.crop && !camVisible && f.displayWidth === W && f.displayHeight === H) {
      // Nothing to draw: send the captured frame on as it is (no pixel copy).
      this.stats.passedThrough++
      const frame = new VideoFrame(f, { timestamp: Math.round(now * 1000) })
      this.writer.write(frame).catch(() => frame.close())
      return
    }

    this.stats.drawn++
    const c = this.opts.crop ?? { x: 0, y: 0, w: 1, h: 1 }
    const sw = c.w * f.displayWidth
    const sh = c.h * f.displayHeight
    // Fit without stretching. If the source changes shape mid-recording (a resized or
    // maximized window), it's letterboxed instead of distorted.
    const { x: dx, y: dy, w: dw, h: dh } = fitRect(sw, sh, W, H)
    if (dw < W - 0.5 || dh < H - 0.5) {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, W, H)
    }
    ctx.drawImage(f, c.x * f.displayWidth, c.y * f.displayHeight, sw, sh, dx, dy, dw, dh)

    if (camVisible) this.drawCam(this.camFrame!, layout)

    const frame = new VideoFrame(this.canvas, { timestamp: Math.round(now * 1000) })
    this.writer.write(frame).catch(() => frame.close())
  }

  private drawCam(cam: VideoFrame, l: CamLayout): void {
    const { ctx, width: W, height: H } = this
    const w = (l.size / 100) * W
    const aspect = l.shape === 'rounded' ? 4 / 3 : 1
    const h = w / aspect
    const x = Math.min(Math.max(0, (l.x / 100) * W), W - w)
    const y = Math.min(Math.max(0, (l.y / 100) * H), H - h)

    // Centre-crop the camera image to the overlay's aspect ratio.
    const cw = cam.displayWidth
    const ch = cam.displayHeight
    let sw = cw
    let sh = cw / aspect
    if (sh > ch) {
      sh = ch
      sw = ch * aspect
    }
    const sx = (cw - sw) / 2
    const sy = (ch - sh) / 2

    const path = new Path2D()
    if (l.shape === 'circle') path.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    else path.roundRect(x, y, w, h, l.shape === 'rounded' ? w * 0.08 : w * 0.03)

    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.45)'
    ctx.shadowBlur = w * 0.08
    ctx.shadowOffsetY = w * 0.03
    ctx.fillStyle = '#0B1426'
    ctx.fill(path)
    ctx.restore()

    ctx.save()
    ctx.clip(path)
    if (l.mirror) {
      ctx.translate(x + w, y)
      ctx.scale(-1, 1)
      ctx.drawImage(cam, sx, sy, sw, sh, 0, 0, w, h)
    } else {
      ctx.drawImage(cam, sx, sy, sw, sh, x, y, w, h)
    }
    ctx.restore()

    if (!l.frameColor) return
    // Drawn inside the edge (the outer half of a double-width line is clipped away).
    ctx.save()
    ctx.clip(path)
    ctx.lineWidth = Math.max(2, w * CAM_FRAME) * 2
    ctx.strokeStyle = l.frameColor
    ctx.stroke(path)
    ctx.restore()
  }

  stop(): void {
    this.running = false
    if (this.repeatTimer) clearTimeout(this.repeatTimer)
    this.repeatTimer = null
    for (const r of this.readers) r.cancel().catch(() => undefined)
    this.screenFrame?.close()
    this.camFrame?.close()
    this.screenFrame = null
    this.camFrame = null
    this.writer.close().catch(() => undefined)
    this.output.stop()
  }
}
