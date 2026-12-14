// Journeys 5–6: custom area with webcam + microphone, the area picker, and the toolbar window size.
import { expect, test } from '@playwright/test'
import path from 'node:path'
import { launch, mediaInfo, quit, sleep, toolbarWindow, videosIn, type Launched } from './app'

let l: Launched | undefined
test.afterEach(async () => {
  if (l) await quit(l.app)
  l = undefined
})

test('custom area with the webcam and microphone records the area at its size, with audio', async () => {
  l = await launch({
    fakeDevices: true,
    settings: { audio: { micEnabled: true }, webcam: { enabled: true, x: 75, y: 60, size: 20, shape: 'circle' } }
  })
  const [display] = await l.win.evaluate(() => window.nova.capture.displays())
  // A 640×360 (logical pixels) area near the top-left of the primary display.
  await l.win.evaluate(
    (id) => window.nova.settings.set({ capture: { mode: 'area', displayId: id, area: { x: 40, y: 40, width: 640, height: 360, displayId: id } } }),
    display.id
  )

  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click()
  await expect(l.win.getByRole('button', { name: /Area .* Redraw/ })).toBeVisible()
  await l.win.getByRole('button', { name: 'Start recording' }).click()
  const tb = await toolbarWindow(l.app)
  await expect(tb.getByText('RECORDING')).toBeVisible({ timeout: 30_000 })
  await sleep(3000)
  await tb.getByRole('button', { name: 'Stop' }).click()
  await expect(l.win.getByRole('heading', { name: 'Recording saved' })).toBeVisible({ timeout: 60_000 })

  const info = mediaInfo(path.join(l.videos, videosIn(l.videos)[0]))
  expect(info.width).toBe(Math.round(640 * display.scaleFactor))
  expect(info.height).toBe(Math.round(360 * display.scaleFactor))
  expect(info.hasAudio).toBe(true)
})

test('the area picker returns the rectangle you drag', async () => {
  l = await launch()
  const [display] = await l.win.evaluate(() => window.nova.capture.displays())
  const result = l.win.evaluate((id) => window.nova.capture.pickArea(id), display.id)

  let picker = l.app.windows().find((w) => w.url().includes('#/area'))
  for (let i = 0; i < 40 && !picker; i++) {
    await sleep(250)
    picker = l.app.windows().find((w) => w.url().includes('#/area'))
  }
  expect(picker).toBeTruthy()
  await expect(picker!.getByText('Drag to select the area to record')).toBeVisible()
  await picker!.mouse.move(300, 200)
  await picker!.mouse.down()
  await picker!.mouse.move(800, 500, { steps: 8 })
  await picker!.mouse.up()
  await picker!.getByRole('button', { name: 'Use this area' }).click({ noWaitAfter: true }).catch(() => undefined)

  const area = await result
  expect(area).toMatchObject({ x: 300, y: 200, width: 500, height: 300, displayId: display.id })
})

test('the toolbar window is exactly the size of the visible toolbar', async () => {
  l = await launch()
  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click()
  await l.win.getByRole('button', { name: 'Start recording' }).click()
  const tb = await toolbarWindow(l.app)
  await expect(tb.getByText('RECORDING')).toBeVisible({ timeout: 30_000 })
  await sleep(500)

  const bounds = (): Promise<{ width: number; height: number }> =>
    l!.app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('toolbar'))!
      return w.getContentBounds()
    })
  const contentSize = (): Promise<{ width: number; height: number }> =>
    tb.locator('.tb-root').evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { width: Math.ceil(r.width), height: Math.ceil(r.height) }
    })

  // Collapsed and expanded, the window matches the toolbar, so no invisible area blocks clicks.
  // Display scaling (125%, 150%…) rounds to whole pixels, so allow a couple of pixels either way.
  const off = async (k: 'width' | 'height'): Promise<number> => Math.abs((await bounds())[k] - (await contentSize())[k])
  await expect.poll(() => off('width')).toBeLessThanOrEqual(2)
  expect(await off('height')).toBeLessThanOrEqual(2)
  expect((await tb.locator('.tb-pill').boundingBox())!.width).toBeGreaterThan((await bounds()).width - 40)

  await tb.getByRole('button', { name: 'More controls' }).click()
  await expect(tb.getByRole('button', { name: 'Restart' })).toBeVisible()
  await expect.poll(() => off('height')).toBeLessThanOrEqual(2)

  await tb.getByRole('button', { name: 'Stop' }).click()
  await expect(l.win.getByRole('heading', { name: 'Recording saved' })).toBeVisible({ timeout: 60_000 })
})
