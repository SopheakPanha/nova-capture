// The first start: microphone and camera access, the quick tutorials, and the webcam's frame color.
import { expect, test } from '@playwright/test'
import path from 'node:path'
import { launch, mediaInfo, nav, quit, recordFromStudio, sleep, startRecording, videosIn, type Launched } from './app'

let l: Launched
test.afterEach(async () => l && quit(l.app))

/** Pretends to be Windows' privacy settings. */
async function setAccess(state: 'granted' | 'denied' | 'not-determined'): Promise<void> {
  await l.app.evaluate(({ ipcMain }, s) => {
    ipcMain.removeHandler('app:media-access')
    ipcMain.handle('app:media-access', () => ({ microphone: s, camera: s }))
  }, state)
  await l.win.evaluate((s) => {
    const md = navigator.mediaDevices as MediaDevices & { real?: MediaDevices['getUserMedia'] }
    md.real ??= md.getUserMedia.bind(md)
    md.getUserMedia = (c) => (s === 'denied' ? Promise.reject(new DOMException('Permission denied by system', 'NotAllowedError')) : md.real!(c))
  }, state)
}
const settings = () => l.win.evaluate(() => window.nova.settings.get())
const card = () => l.win.getByRole('dialog')

test('asks for the microphone and camera, then shows the basics once', async () => {
  l = await launch({ fakeDevices: true, settings: { tutorial: { start: false, editor: false } } })
  await expect(card().getByRole('heading', { name: 'Welcome to Orbicap' })).toBeVisible()

  await card().getByRole('button', { name: 'Allow: microphone' }).click()
  await card().getByRole('button', { name: 'Allow: camera' }).click()
  await expect(card().getByText('Allowed')).toHaveCount(2)
  // Allowed means used: both are on for the next recording.
  await expect.poll(async () => { const s = await settings(); return s.audio.micEnabled && s.webcam.enabled }).toBe(true)

  await card().getByRole('button', { name: 'Show me around' }).click()
  await expect(card().getByRole('heading', { name: 'Pick what to record' })).toBeVisible()
  await sleep(700)
  await card().getByRole('button', { name: 'Next' }).click()

  // The webcam's color can be changed right in the tutorial.
  await expect(card().getByRole('heading', { name: 'Make the webcam yours' })).toBeVisible()
  await l.win.getByRole('button', { name: 'Pink' }).click()
  await expect.poll(async () => (await settings()).webcam.frameColor).toBe('#FF5C9A')
  await sleep(700)
  await card().getByRole('button', { name: 'Next' }).click()
  await sleep(300)
  await card().getByRole('button', { name: 'Next' }).click()
  await sleep(300)
  await card().getByRole('button', { name: 'Got it' }).click()
  await expect(card()).toHaveCount(0)
  await expect.poll(async () => (await settings()).tutorial.start).toBe(true)

  // Recorded with the pink frame. The Editor's own tutorial shows on the first video.
  await recordFromStudio(l, 3)
  await l.win.getByRole('button', { name: 'Open in Editor' }).click()
  await expect(card().getByRole('heading', { name: 'This is your video' })).toBeVisible()
  for (let i = 1; i <= 4; i++) {
    await sleep(500)
    await card().locator('[data-next]').click()
  }
  await expect(card()).toHaveCount(0)
  await expect.poll(async () => (await settings()).tutorial.editor).toBe(true)
  expect(mediaInfo(path.join(l.videos, videosIn(l.videos)[0])).hasAudio).toBe(true)

  // It can be seen again.
  await l.win.getByRole('button', { name: 'How editing works' }).click()
  await expect(card()).toBeVisible()
  await l.win.keyboard.press('Escape')
  await nav(l, 'Settings')
  await l.win.getByRole('tab', { name: 'About and Privacy' }).click()
  await l.win.getByRole('button', { name: 'Show tutorial' }).click()
  await expect(card().getByRole('heading', { name: 'Welcome to Orbicap' })).toBeVisible()
})

test('when Windows blocks the devices, it says so and continues once they are allowed', async () => {
  l = await launch({ fakeDevices: true, settings: { audio: { micEnabled: true }, webcam: { enabled: true } } })
  await setAccess('denied')
  await l.win.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(l.win.getByText('Microphone blocked')).toBeVisible()

  // Starting a recording asks first instead of making a video with no voice.
  await l.win.getByRole('button', { name: /^New Recording/ }).click()
  await expect(card().getByText('Windows is blocking it.')).toHaveCount(2)
  await card().getByRole('button', { name: 'Cancel' }).click()

  await nav(l, 'Record')
  await expect(l.win.getByText('Windows is blocking your microphone, so it won’t be recorded.')).toBeVisible()
  await l.win.getByRole('button', { name: 'Allow access' }).first().click()

  // Switched on in Windows Settings: noticed without pressing anything, and the preview works.
  await setAccess('granted')
  await expect(card().getByText('Allowed')).toHaveCount(2, { timeout: 10_000 })
  await card().getByRole('button', { name: 'Done' }).click()
  await expect(l.win.getByText('In use')).toHaveCount(2)
})

test('a missing microphone is impossible to miss, during and after the recording', async () => {
  l = await launch({ fakeDevices: true, settings: { audio: { micEnabled: true, micDeviceId: 'unplugged' } } })
  await nav(l, 'Record')
  await l.win.getByRole('button', { name: 'Start recording' }).click()
  await expect.poll(() => l.app.windows().some((w) => w.url().includes('#/toolbar')), { timeout: 30_000 }).toBe(true)
  const tb = l.app.windows().find((w) => w.url().includes('#/toolbar'))!
  await expect(tb.getByText('NO MICROPHONE')).toBeVisible({ timeout: 30_000 })
  await sleep(1500)
  await tb.getByRole('button', { name: 'Stop' }).click()
  await expect(l.win.getByRole('dialog').getByText(/^Your voice is not being recorded/)).toBeVisible({ timeout: 60_000 })
})

test('the webcam frame is recorded in the chosen color, or not at all', async () => {
  for (const [frameColor, wanted] of [['#FF0000', true], ['', false]] as const) {
    l = await launch({ fakeDevices: true, settings: { webcam: { enabled: true, frameColor, shape: 'square', x: 10, y: 10, size: 30 } } })
    const tb = await startRecording(l)
    await sleep(2500)
    await tb.getByRole('button', { name: 'Stop' }).click()
    await l.win.getByRole('button', { name: 'Open in Editor' }).click({ timeout: 60_000 })
    await l.win.getByRole('button', { name: /^Clip 1/ }).waitFor()
    // Look at the middle of the webcam's left edge in the recorded picture.
    const [r, g, b] = await l.win.evaluate(async () => {
      const v = document.createElement('video')
      v.crossOrigin = 'anonymous'
      v.src = document.querySelector('video')!.src
      await new Promise((res) => (v.onloadeddata = res))
      v.currentTime = 1
      await new Promise((res) => (v.onseeked = res))
      const c = document.createElement('canvas')
      c.width = v.videoWidth
      c.height = v.videoHeight
      const x = c.getContext('2d')!
      x.drawImage(v, 0, 0)
      const w = c.width * 0.3
      return [...x.getImageData(Math.round(c.width * 0.1 + w * 0.01), Math.round(c.height * 0.1 + w / 2), 1, 1).data]
    })
    expect(r > 200 && g < 60 && b < 60, `edge is ${r},${g},${b}`).toBe(wanted)
    await quit(l.app)
  }
})
