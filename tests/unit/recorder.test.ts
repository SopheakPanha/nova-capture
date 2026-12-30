import { afterEach, describe, expect, test } from 'vitest'
import { outputSize } from '../../src/renderer/src/recorder/compositor'
import { extensionsFor, pickMimeType, videoBitrate } from '../../src/renderer/src/recorder/codecs'

describe('outputSize', () => {
  test('scales down to the chosen resolution', () => {
    expect(outputSize(2560, 1440, 1080)).toEqual({ width: 1920, height: 1080 })
    expect(outputSize(1366, 768, 720)).toEqual({ width: 1280, height: 720 })
  })
  test('vertical recordings keep their full width', () => {
    expect(outputSize(1080, 1920, 1080)).toEqual({ width: 1080, height: 1920 })
    expect(outputSize(1440, 2560, 1080)).toEqual({ width: 1080, height: 1920 })
  })
  test('never upscales beyond the source', () => {
    expect(outputSize(1280, 720, 2160)).toEqual({ width: 1280, height: 720 })
  })
  test('always produces even sizes (video encoders require them)', () => {
    expect(outputSize(1001, 563, 1080)).toEqual({ width: 1002, height: 564 })
  })
})

describe('videoBitrate', () => {
  test('grows with size, frame rate and quality', () => {
    expect(videoBitrate(1920, 1080, 60, 'high')).toBe(14_929_920)
    expect(videoBitrate(1920, 1080, 60, 'max')).toBeGreaterThan(videoBitrate(1920, 1080, 60, 'high'))
    expect(videoBitrate(1920, 1080, 30, 'high')).toBeLessThan(videoBitrate(1920, 1080, 60, 'high'))
  })
  test('stays between 2 and 80 Mbps', () => {
    expect(videoBitrate(320, 240, 30, 'standard')).toBe(2_000_000)
    expect(videoBitrate(3840, 2160, 60, 'max')).toBe(80_000_000)
  })
})

describe('pickMimeType', () => {
  const g = globalThis as unknown as { MediaRecorder?: unknown }
  const stub = (supported: string[]): void => {
    g.MediaRecorder = { isTypeSupported: (m: string) => supported.includes(m) }
  }
  afterEach(() => {
    delete g.MediaRecorder
  })

  test('prefers VP9 + Opus WebM', () => {
    stub(['video/webm;codecs=vp9,opus', 'video/webm'])
    expect(pickMimeType('webm-vp9')).toBe('video/webm;codecs=vp9,opus')
  })
  test('uses hardware H.264 when asked and supported', () => {
    stub(['video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus'])
    expect(pickMimeType('webm-h264')).toBe('video/webm;codecs=h264,opus')
  })
  test('falls back to what the system supports', () => {
    stub(['video/webm'])
    expect(pickMimeType('mp4')).toBe('video/webm')
  })
  test('returns an empty string (browser default) when nothing matches', () => {
    stub([])
    expect(pickMimeType('webm-vp9')).toBe('')
  })
  test('Automatic prefers H.264 in MP4 (encoded by the graphics card)', () => {
    stub(['video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus'])
    expect(pickMimeType('auto')).toBe('video/mp4;codecs=avc1,mp4a.40.2')
  })
  test('Automatic falls back to H.264 in WebM, then VP9', () => {
    stub(['video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus'])
    expect(pickMimeType('auto')).toBe('video/webm;codecs=h264,opus')
    stub(['video/webm;codecs=vp9,opus'])
    expect(pickMimeType('auto')).toBe('video/webm;codecs=vp9,opus')
  })
})

describe('extensionsFor', () => {
  test('H.264 is always saved as MP4, even when MediaRecorder writes WebM', () => {
    expect(extensionsFor('video/mp4;codecs=avc1,mp4a.40.2')).toEqual({ rawExtension: 'mp4', extension: 'mp4' })
    expect(extensionsFor('video/webm;codecs=h264,opus')).toEqual({ rawExtension: 'webm', extension: 'mp4' })
    expect(extensionsFor('video/webm;codecs=vp9,opus')).toEqual({ rawExtension: 'webm', extension: 'webm' })
    expect(extensionsFor('')).toEqual({ rawExtension: 'webm', extension: 'webm' })
  })
})
