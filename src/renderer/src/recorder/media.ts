import type { CaptureSource, Settings } from '@shared/types'
import { matchWindow } from '../lib/pure'

/** True when Windows (not a missing or busy device) is what stops us. */
export function isBlocked(err: unknown): boolean {
  return err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError')
}

/** Turns getUserMedia/getDisplayMedia errors into messages a person can act on. */
export function describeMediaError(err: unknown, device: 'microphone' | 'webcam' | 'screen'): string {
  const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : ''
  if (device === 'screen') {
    if (name === 'NotAllowedError') return 'Windows blocked screen capture. Check that no other app is blocking it and try again.'
    if (name === 'NotFoundError' || name === 'AbortError') return 'That window or screen is no longer available. Pick another source in the Studio.'
    return 'Screen capture could not start. Try another source or restart Orbicap.'
  }
  const label = device === 'webcam' ? 'Camera' : 'Microphone'
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return `${label} access is turned off. Allow it in Windows Settings › Privacy & security › ${label}.`
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return `No ${device} was found. Plug one in or pick another device.`
  if (name === 'NotReadableError' || name === 'AbortError') return `Your ${device} is being used by another app. Close that app and try again.`
  return `The ${device} could not start.`
}

export const privacyUrl = (device: 'microphone' | 'webcam'): string =>
  device === 'webcam' ? 'ms-settings:privacy-webcam' : 'ms-settings:privacy-microphone'

export function micConstraints(s: Settings): MediaStreamConstraints {
  const id = s.audio.micDeviceId
  return {
    audio: {
      deviceId: id && id !== 'default' ? { exact: id } : undefined,
      noiseSuppression: s.audio.noiseSuppression,
      echoCancellation: false,
      autoGainControl: false,
      channelCount: 1
    },
    video: false
  }
}

export function camConstraints(s: Settings): MediaStreamConstraints {
  const id = s.webcam.deviceId
  const hd = s.webcam.resolution === '1080p'
  return {
    audio: false,
    video: {
      deviceId: id ? { exact: id } : undefined,
      width: { ideal: hd ? 1920 : 1280 },
      height: { ideal: hd ? 1080 : 720 },
      frameRate: { ideal: 30 }
    }
  }
}

/** Picks the capture source for the current settings, or explains why it can't. */
export async function resolveSource(s: Settings): Promise<{ source: CaptureSource; label: string } | { error: string }> {
  const mode = s.capture.mode
  if (mode === 'window') {
    const windows = await window.nova.capture.sources('window', false)
    const w = matchWindow(windows, s.capture.windowName, s.capture.windowId)
    if (!w) {
      return {
        error: s.capture.windowName
          ? `The window “${s.capture.windowName}” isn't open. Pick another window in the Studio.`
          : 'Pick a window to record in the Studio first.'
      }
    }
    return { source: w, label: w.name }
  }
  const screens = await window.nova.capture.sources('screen', false)
  const displays = await window.nova.capture.displays()
  if (!screens.length) return { error: 'No screens are available to record.' }
  const wanted = mode === 'area' ? s.capture.area?.displayId : s.capture.displayId
  const primary = displays.find((d) => d.primary)?.id
  const src = screens.find((x) => x.displayId === wanted) ?? screens.find((x) => x.displayId === primary) ?? screens[0]
  if (mode === 'area') {
    if (!s.capture.area) return { error: 'Draw the area you want to record in the Studio first.' }
    return { source: src, label: 'Custom area' }
  }
  const d = displays.find((x) => x.id === src.displayId)
  return { source: src, label: d?.label.split(' — ')[0] ?? 'Screen' }
}

/** A small AnalyserNode helper returning the current RMS level (0..1). */
export function createLevelMeter(ctx: AudioContext, node: AudioNode): () => number {
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 512
  node.connect(analyser)
  const buf = new Float32Array(analyser.fftSize)
  return () => {
    analyser.getFloatTimeDomainData(buf)
    let sum = 0
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
    const rms = Math.sqrt(sum / buf.length)
    return Math.min(1, rms * 4)
  }
}

export function stopStream(s: MediaStream | null | undefined): void {
  s?.getTracks().forEach((t) => t.stop())
}
