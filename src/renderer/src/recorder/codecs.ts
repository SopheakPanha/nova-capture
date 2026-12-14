import type { Container, Quality } from '@shared/types'

// Which MediaRecorder format to ask for, best first. H.264 is the format graphics cards
// encode in hardware (NVIDIA, AMD and Intel), which keeps the CPU free for your game.
// VP9 is encoded on the CPU, so it's only a fallback.
const MIME_CANDIDATES: Record<Container, string[]> = {
  auto: [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs=avc1,opus',
    'video/webm;codecs=h264,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ],
  'webm-vp9': ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
  'webm-h264': ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus', 'video/webm'],
  mp4: ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=h264,opus', 'video/webm']
}

/** The first format this computer's MediaRecorder supports for `container` ('' = browser default). */
export function pickMimeType(container: Container, isSupported: (m: string) => boolean = (m) => MediaRecorder.isTypeSupported(m)): string {
  const list = MIME_CANDIDATES[container] ?? MIME_CANDIDATES.auto
  return list.find((m) => isSupported(m)) ?? ''
}

/** Bits per second for the output size, quality and frame rate. Exported for tests. */
export function videoBitrate(width: number, height: number, fps: number, quality: Quality): number {
  const bpp = quality === 'max' ? 0.2 : quality === 'high' ? 0.12 : 0.07
  return Math.round(Math.min(80e6, Math.max(2e6, width * height * fps * bpp)))
}

/** Container written by MediaRecorder, and the container the saved file ends up in. */
export function extensionsFor(mime: string): { rawExtension: 'webm' | 'mp4'; extension: 'webm' | 'mp4' } {
  const rawExtension = mime.startsWith('video/mp4') ? 'mp4' : 'webm'
  // WebM can't hold H.264, so H.264 recordings are saved as MP4.
  const extension = rawExtension === 'mp4' || /h264|avc1/i.test(mime) ? 'mp4' : 'webm'
  return { rawExtension, extension }
}
