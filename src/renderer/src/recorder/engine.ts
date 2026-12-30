import { IDLE_STATE, RESOLUTION_HEIGHT, type AreaRect, type RecorderCommand, type RecorderState, type Settings } from '@shared/types'
import { Compositor, type CropRect } from './compositor'
import { extensionsFor, pickMimeType, videoBitrate } from './codecs'
import { cropFor } from '../lib/pure'
import { camConstraints, createLevelMeter, describeMediaError, micConstraints, resolveSource, stopStream } from './media'

export { pickMimeType, videoBitrate }

type Listener = (s: RecorderState) => void

/** The message of an error from the main process, without Electron's "Error invoking remote method" prefix. */
export function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
}

function stamp(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

/**
 * The recording engine. It runs in its own hidden window (see host.ts), owns every
 * capture stream while recording, and talks to the app, toolbar, tray and shortcuts
 * through the main process.
 */
class RecorderEngine {
  state: RecorderState = { ...IDLE_STATE }
  private listeners = new Set<Listener>()
  private settings: Settings | null = null

  private display: MediaStream | null = null
  private mic: MediaStream | null = null
  private cam: MediaStream | null = null
  private audioCtx: AudioContext | null = null
  private micGain: GainNode | null = null
  private sysGain: GainNode | null = null
  private micMeter: (() => number) | null = null
  private compositor: Compositor | null = null
  private output: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private mime = ''
  private token: string | null = null
  private writeQueue: Promise<unknown> = Promise.resolve()
  private writeError: unknown = null
  private acc = 0
  private segStart = 0
  private ticker: number | null = null
  private countdownTimer: number | null = null
  private area: AreaRect | null = null
  private camOn = false
  private busy = false

  setSettings(s: Settings): void {
    this.settings = s
    // Live volume changes from the Studio apply to an active recording too.
    if (this.micGain && !this.state.micMuted) this.micGain.gain.value = s.audio.micVolume / 80
    if (this.sysGain) this.sysGain.gain.value = s.audio.systemVolume / 80
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.state)
    return () => this.listeners.delete(fn)
  }

  get active(): boolean {
    return !['idle', 'error'].includes(this.state.phase)
  }

  private set(patch: Partial<RecorderState>): void {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l(this.state)
    window.nova.recorder.publish(this.state)
  }

  private elapsed(): number {
    return this.state.phase === 'recording' ? this.acc + (performance.now() - this.segStart) : this.acc
  }

  handleCommand(cmd: RecorderCommand): void {
    switch (cmd) {
      case 'start':
        if (!this.active) void this.start()
        break
      case 'dismiss':
        this.dismiss()
        break
      case 'toggleRecord':
        if (this.state.phase === 'countdown') this.cancelCountdown()
        else if (this.state.phase === 'recording' || this.state.phase === 'paused') void this.stop()
        else if (!this.active) void this.start()
        break
      case 'stop':
        if (this.state.phase === 'countdown') this.cancelCountdown()
        else void this.stop()
        break
      case 'togglePause':
        if (this.state.phase === 'recording') this.pause()
        else if (this.state.phase === 'paused') this.resume()
        break
      case 'pause':
        this.pause()
        break
      case 'resume':
        this.resume()
        break
      case 'toggleMic':
        this.toggleMic()
        break
      case 'toggleCam':
        this.toggleCam()
        break
      case 'screenshot':
        void this.screenshot()
        break
      case 'restart':
        void this.restart()
        break
      case 'discard':
        void this.discard()
        break
      case 'cancelCountdown':
        this.cancelCountdown()
        break
      default:
        break
    }
  }

  async screenshot(): Promise<string | null> {
    const file = await window.nova.capture.screenshot().catch(() => null)
    if (file) this.set({ screenshotAt: Date.now() })
    return file
  }

  async start(): Promise<void> {
    if (this.active || this.busy) return
    this.busy = true
    this.set({ ...IDLE_STATE, phase: 'preparing', lastSaved: null })
    try {
      // Always start from the latest saved settings (the Studio may have just changed them).
      const s = await window.nova.settings.get()
      this.settings = s
      this.set({ fps: s.capture.fps })
      if (!Compositor.supported()) throw new Error('This version of Orbicap cannot composite video. Please update Electron.')

      const resolved = await resolveSource(s)
      if ('error' in resolved) throw new Error(resolved.error)
      await window.nova.capture.select(resolved.source.id)

      // Ask for the display's native pixel size so capture never falls back to a scaled default.
      const allDisplays = await window.nova.capture.displays()
      const disp = resolved.source.kind === 'screen' ? allDisplays.find((d) => d.id === resolved.source.displayId) ?? allDisplays.find((d) => d.primary) : undefined
      const native = disp
        ? { width: { ideal: Math.round(disp.bounds.width * disp.scaleFactor) }, height: { ideal: Math.round(disp.bounds.height * disp.scaleFactor) } }
        : { width: { max: 7680 }, height: { max: 4320 } }
      const video = { ...native, frameRate: { ideal: s.capture.fps, max: s.capture.fps } }
      const warnings: string[] = []
      try {
        this.display = await navigator.mediaDevices.getDisplayMedia({ video, audio: s.audio.systemAudio })
      } catch (err) {
        // With no speakers or headphones, Windows can refuse the sound and the picture with it.
        // A recording without sound (and a warning) is better than none.
        if (!s.audio.systemAudio) throw new Error(describeMediaError(err, 'screen'))
        window.nova.log('warn', `capture with system audio failed: ${String(err)}`)
        await window.nova.capture.select(resolved.source.id)
        this.display = await navigator.mediaDevices.getDisplayMedia({ video, audio: false }).catch((e) => {
          throw new Error(describeMediaError(e, 'screen'))
        })
      }
      if (s.audio.systemAudio && !this.display.getAudioTracks().length && window.nova.platform === 'win32')
        warnings.push('The sound of your PC could not be recorded. Check that speakers or headphones are connected.')
      const screenTrack = this.display.getVideoTracks()[0]
      screenTrack.addEventListener('ended', () => {
        const what = s.capture.mode === 'window' ? 'the window was closed' : 'the screen was disconnected'
        if (this.state.phase === 'recording' || this.state.phase === 'paused') void this.stop(`Recording stopped because ${what}. Everything up to that point is saved.`)
        else if (this.state.phase === 'countdown') void this.failStart(new Error(`Recording did not start because ${what}.`))
      })

      if (s.audio.micEnabled) {
        try {
          this.mic = await navigator.mediaDevices.getUserMedia(micConstraints(s))
          this.mic.getAudioTracks()[0]?.addEventListener('ended', () => this.lost('microphone'))
        } catch (err) {
          warnings.push(`Your voice is not being recorded. ${describeMediaError(err, 'microphone')}`)
        }
      }
      if (s.webcam.enabled) {
        try {
          this.cam = await navigator.mediaDevices.getUserMedia(camConstraints(s))
          this.cam.getVideoTracks()[0]?.addEventListener('ended', () => this.lost('webcam'))
        } catch (err) {
          warnings.push(`Your webcam is not being recorded. ${describeMediaError(err, 'webcam')}`)
        }
      }

      // Audio: mix system sound and microphone into one track.
      const ctx = new AudioContext({ sampleRate: 48000 })
      this.audioCtx = ctx
      const dest = ctx.createMediaStreamDestination()
      const sysTrack = this.display.getAudioTracks()[0]
      let hasAudio = false
      if (sysTrack) {
        this.sysGain = ctx.createGain()
        this.sysGain.gain.value = s.audio.systemVolume / 80
        ctx.createMediaStreamSource(new MediaStream([sysTrack])).connect(this.sysGain).connect(dest)
        hasAudio = true
      }
      if (this.mic) {
        this.micGain = ctx.createGain()
        this.micGain.gain.value = s.audio.micVolume / 80
        const src = ctx.createMediaStreamSource(this.mic)
        this.micMeter = createLevelMeter(ctx, src)
        src.connect(this.micGain).connect(dest)
        hasAudio = true
      }

      // Video: crop to the area, scale to the chosen resolution, add the webcam overlay.
      let crop: CropRect | null = null
      this.area = null
      if (s.capture.mode === 'area' && s.capture.area) {
        const displays = await window.nova.capture.displays()
        const d = displays.find((x) => x.id === s.capture.area!.displayId) ?? displays.find((x) => x.primary) ?? displays[0]
        crop = cropFor(s.capture.area, d.bounds.width, d.bounds.height)
        this.area = s.capture.area
      }
      this.camOn = !!this.cam
      const camTrack = this.cam?.getVideoTracks()[0] ?? null
      this.compositor = new Compositor({
        screen: screenTrack,
        cam: camTrack,
        crop,
        maxHeight: RESOLUTION_HEIGHT[s.capture.resolution],
        fps: s.capture.fps,
        layout: () => {
          const w = this.settings?.webcam ?? s.webcam
          return { visible: this.camOn, x: w.x, y: w.y, size: w.size, shape: w.shape, mirror: w.mirror, frameColor: w.frameColor }
        }
      })
      const size = await Promise.race([
        this.compositor.ready,
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('The screen did not send any picture. Try another source.')), 8000))
      ])
      const tracks: MediaStreamTrack[] = [this.compositor.output]
      if (hasAudio) tracks.push(...dest.stream.getAudioTracks())
      this.output = new MediaStream(tracks)

      this.mime = pickMimeType(s.output.container)
      this.set({
        sourceLabel: resolved.label,
        outputSize: `${size.width} × ${size.height}`,
        micAvailable: !!this.mic,
        camAvailable: !!this.cam,
        camOn: this.camOn,
        warning: warnings.join(' ') || null
      })

      if (s.general.hideMainWhileRecording) window.nova.win.hideMain()
      if (s.general.toolbar === 'recording') window.nova.recorder.setToolbarVisible(true)
      if (this.area) void window.nova.capture.showAreaFrame(this.area)

      this.busy = false
      if (s.capture.countdown > 0) this.runCountdown(s.capture.countdown)
      else await this.beginRecorder()
    } catch (err) {
      this.busy = false
      await this.failStart(err)
    }
  }

  /** A device was unplugged (or taken away) in the middle of a recording. */
  private lost(device: 'microphone' | 'webcam'): void {
    if (!this.active || this.state.phase === 'saving') return
    const text = device === 'microphone' ? 'Your microphone was disconnected, so your voice is no longer being recorded.' : 'Your webcam was disconnected.'
    if (device === 'webcam') this.camOn = false
    this.set({
      warning: [this.state.warning, text].filter(Boolean).join(' '),
      ...(device === 'microphone' ? { micAvailable: false } : { camAvailable: false, camOn: false })
    })
  }

  /** Recording couldn't begin: let go of everything, bring the window back and say why. */
  private async failStart(err: unknown): Promise<void> {
    const msg = errorMessage(err)
    window.nova.log('error', `start failed: ${msg}`)
    // Nothing has been recorded into this file yet, so it's safe to remove.
    if (this.token) await window.nova.files.abort(this.token).catch(() => undefined)
    this.token = null
    this.recorder = null
    this.teardown()
    window.nova.win.showMain()
    window.nova.recorder.setToolbarVisible(false)
    this.set({ ...IDLE_STATE, phase: 'error', error: msg })
  }

  private runCountdown(n: number): void {
    this.set({ phase: 'countdown', countdown: n })
    this.countdownTimer = window.setInterval(() => {
      const next = this.state.countdown - 1
      if (next <= 0) {
        this.clearCountdown()
        this.beginRecorder().catch((err) => this.failStart(err))
      } else {
        this.set({ countdown: next })
      }
    }, 1000)
  }

  private clearCountdown(): void {
    if (this.countdownTimer !== null) window.clearInterval(this.countdownTimer)
    this.countdownTimer = null
  }

  cancelCountdown(): void {
    if (this.state.phase !== 'countdown') return
    this.clearCountdown()
    this.teardown()
    window.nova.recorder.setToolbarVisible(false)
    window.nova.win.showMain()
    this.set({ ...IDLE_STATE })
  }

  private async beginRecorder(): Promise<void> {
    const s = this.settings!
    if (!this.output || !this.compositor) return
    const { rawExtension: rawExt, extension: ext } = extensionsFor(this.mime)
    const label = this.state.sourceLabel || 'Screen'
    const title = s.output.naming === 'source-datetime' ? `${label} ${stamp()}` : `Orbicap ${stamp()}`
    const { token } = await window.nova.files.begin({
      title,
      rawExtension: rawExt,
      extension: ext,
      mode: s.capture.mode,
      hasWebcam: !!this.cam,
      fps: s.capture.fps
    })
    this.token = token
    this.writeQueue = Promise.resolve()
    this.writeError = null

    const rec = new MediaRecorder(this.output, {
      mimeType: this.mime || undefined,
      videoBitsPerSecond: videoBitrate(this.compositor.width, this.compositor.height, s.capture.fps, s.output.quality),
      audioBitsPerSecond: 192_000,
      // MP4 video only reaches the disk at key frames. A steady one every 2 seconds limits what a
      // crash or power cut can lose, and makes seeking in the Editor faster. (Newer than TypeScript's types.)
      videoKeyFrameIntervalDuration: 2000
    } as MediaRecorderOptions)
    rec.ondataavailable = (e) => {
      if (!e.data.size || !this.token) return
      const t = this.token
      this.writeQueue = this.writeQueue
        .then(async () => {
          if (this.writeError) return
          const { bytes, space } = await window.nova.files.append(t, await e.data.arrayBuffer())
          if (this.token !== t) return
          this.set({ bytesWritten: bytes, lowSpace: space !== 'ok' })
          if (space === 'full') void this.stop('Recording stopped because your drive is almost full. Everything up to that point is saved.')
        })
        .catch((err) => {
          if (this.writeError) return
          this.writeError = err
          window.nova.log('error', `write failed: ${String(err)}`)
          // Stop right away: carrying on would only record video that can't be kept.
          void this.stop('Recording stopped because Orbicap could no longer write to your save folder. Everything up to that point is saved.')
        })
    }
    rec.onerror = () => void this.stop('Recording stopped because the video encoder had a problem. Everything up to that point is saved.')
    this.recorder = rec
    rec.start(1000)
    this.acc = 0
    this.segStart = performance.now()
    this.set({ phase: 'recording', countdown: 0, elapsedMs: 0, bytesWritten: 0 })
    this.startTicker()
  }

  private startTicker(): void {
    this.stopTicker()
    this.ticker = window.setInterval(() => {
      const level = this.micMeter && !this.state.micMuted ? this.micMeter() : 0
      this.set({ elapsedMs: this.elapsed(), micLevel: level })
    }, 200)
  }

  private stopTicker(): void {
    if (this.ticker !== null) window.clearInterval(this.ticker)
    this.ticker = null
  }

  pause(): void {
    if (this.state.phase !== 'recording' || !this.recorder) return
    this.recorder.pause()
    this.acc = this.elapsed()
    this.set({ phase: 'paused', elapsedMs: this.acc, micLevel: 0 })
  }

  resume(): void {
    if (this.state.phase !== 'paused' || !this.recorder) return
    this.recorder.resume()
    this.segStart = performance.now()
    this.set({ phase: 'recording' })
  }

  toggleMic(): void {
    if (!this.micGain || !this.settings) {
      this.set({ micMuted: !this.state.micMuted })
      return
    }
    const muted = !this.state.micMuted
    this.micGain.gain.value = muted ? 0 : this.settings.audio.micVolume / 80
    this.set({ micMuted: muted })
  }

  toggleCam(): void {
    if (!this.cam) return
    this.camOn = !this.camOn
    this.set({ camOn: this.camOn })
  }

  private stopRecorder(): Promise<void> {
    const rec = this.recorder
    this.recorder = null
    if (!rec || rec.state === 'inactive') return Promise.resolve()
    return new Promise((resolve) => {
      rec.addEventListener('stop', () => resolve(), { once: true })
      rec.stop()
    })
  }

  /** Stops and saves. `notice` explains why, when it wasn't the person who stopped it. */
  async stop(notice: string | null = null): Promise<void> {
    if (this.state.phase !== 'recording' && this.state.phase !== 'paused') return
    const durationSec = this.elapsed() / 1000
    const warning = this.state.warning
    this.stopTicker()
    this.set({ phase: 'saving', elapsedMs: durationSec * 1000, micLevel: 0 })
    window.nova.recorder.setToolbarVisible(false)
    await this.stopRecorder()
    await this.writeQueue
    const token = this.token
    this.token = null
    this.teardown()
    try {
      if (!token) throw new Error('Nothing was recorded.')
      const saved = await window.nova.files.finish(token, durationSec)
      window.nova.win.showMain()
      this.set({ ...IDLE_STATE, lastSaved: saved, notice: [notice, warning].filter(Boolean).join(' ') || null })
    } catch (err) {
      // Never delete a recording because of an error. The unfinished file stays in the save
      // folder, and Orbicap tries to recover it the next time it starts.
      const msg = errorMessage(err)
      window.nova.log('error', `saving failed: ${msg}`)
      window.nova.win.showMain()
      this.set({
        ...IDLE_STATE,
        phase: 'error',
        errorTitle: 'Recording not saved yet',
        error:
          msg === 'Nothing was recorded.'
            ? msg
            : 'Orbicap could not finish saving. The recording was not deleted: check that your save folder is connected and has free space, then restart Orbicap to recover it.'
      })
    }
  }

  async restart(): Promise<void> {
    if (this.state.phase !== 'recording' && this.state.phase !== 'paused') return
    this.stopTicker()
    // Leaving "recording" right away means a second click, or Stop, can't run alongside this.
    this.set({ phase: 'preparing', micLevel: 0 })
    await this.stopRecorder()
    await this.writeQueue
    if (this.token) await window.nova.files.abort(this.token)
    this.token = null
    await this.beginRecorder().catch((err) => this.failStart(err))
  }

  async discard(): Promise<void> {
    if (this.state.phase === 'countdown') {
      this.cancelCountdown()
      return
    }
    if (this.state.phase !== 'recording' && this.state.phase !== 'paused') return
    this.stopTicker()
    window.nova.recorder.setToolbarVisible(false)
    this.set({ phase: 'preparing', micLevel: 0 })
    await this.stopRecorder()
    await this.writeQueue
    if (this.token) await window.nova.files.abort(this.token)
    this.token = null
    this.teardown()
    window.nova.win.showMain()
    this.set({ ...IDLE_STATE })
  }

  dismiss(): void {
    if (this.state.phase === 'error' || this.state.lastSaved) this.set({ ...IDLE_STATE })
  }

  private teardown(): void {
    this.stopTicker()
    this.clearCountdown()
    this.compositor?.stop()
    this.compositor = null
    stopStream(this.display)
    stopStream(this.mic)
    stopStream(this.cam)
    stopStream(this.output)
    this.display = this.mic = this.cam = this.output = null
    this.audioCtx?.close().catch(() => undefined)
    this.audioCtx = null
    this.micGain = this.sysGain = null
    this.micMeter = null
    if (this.area) void window.nova.capture.showAreaFrame(null)
    this.area = null
  }
}

export const engine = new RecorderEngine()
