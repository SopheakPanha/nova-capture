// Journey 8: things that go wrong. A recording must never be lost, and the app must always open.
import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { launch, leftovers, mainWindow, mediaInfo, newProfile, quit, sleep, startRecording, videosIn, type Launched } from './app'

/** Makes the app believe its drive has this many bytes free. */
const setFreeSpace = (l: Launched, bytes: number): Promise<void> =>
  l.app.evaluate((_e, free) => {
    const fsp = process.getBuiltinModule('fs/promises')
    fsp.statfs = (async () => ({ bavail: free, bsize: 1, blocks: 1e12 })) as unknown as typeof fsp.statfs
  }, bytes)

test('a drive that gets full: warns, then stops and saves by itself', async () => {
  const l = await launch()
  const tb = await startRecording(l)
  await setFreeSpace(l, 1.5e9)
  await expect(tb.getByText('DRIVE ALMOST FULL')).toBeVisible()
  await sleep(2500)
  await setFreeSpace(l, 300e6)
  await expect(l.win.getByRole('heading', { name: 'Recording saved' })).toBeVisible({ timeout: 30_000 })
  await expect(l.win.getByText(/drive is almost full\. Everything up to that point is saved/)).toBeVisible()
  const [file] = videosIn(l.videos)
  expect(mediaInfo(path.join(l.videos, file)).durationSec).toBeGreaterThan(2)
  await l.win.getByRole('button', { name: 'Close' }).click()

  // Starting again without space explains why instead of recording something that can't be kept.
  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click()
  await l.win.getByRole('button', { name: 'Start recording' }).click()
  await expect(l.win.getByText(/There is not enough free space to record/)).toBeVisible({ timeout: 30_000 })
  await quit(l.app)
})

test('REGRESSION: when writing fails mid-recording, everything up to then is saved', async () => {
  const l = await launch()
  await startRecording(l)
  // MP4 video is written every couple of seconds; wait until a good part is on disk.
  const onDisk = (): number => Math.max(0, ...leftovers(l.videos).map((f) => fs.statSync(path.join(l.videos, '.nova', f)).size))
  const t0 = Date.now()
  await expect.poll(onDisk, { timeout: 20_000 }).toBeGreaterThan(5000)
  expect(Date.now() - t0).toBeLessThan(6000)
  await sleep(2500)
  // Every write to the recording fails from now on, as on a full or disconnected drive.
  await l.app.evaluate(async () => {
    const fsp = process.getBuiltinModule('fs/promises')
    const h = await fsp.open(process.execPath, 'r')
    Object.getPrototypeOf(h).appendFile = async () => {
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    }
    await h.close()
  })
  // It stops on its own, says why, and the recording is there.
  await expect(l.win.getByRole('heading', { name: 'Recording saved' })).toBeVisible({ timeout: 30_000 })
  await expect(l.win.getByText(/could no longer write to your save folder/)).toBeVisible()
  const files = videosIn(l.videos)
  expect(files).toHaveLength(1)
  expect(leftovers(l.videos)).toEqual([])
  expect(mediaInfo(path.join(l.videos, files[0])).durationSec).toBeGreaterThan(2)
  await quit(l.app)
})

test('REGRESSION: opens and records when the save folder is not available', async () => {
  const { profile } = newProfile()
  // Part of the path is a file, so the folder can't exist: like a drive that isn't plugged in.
  const blocker = path.join(profile, 'usb-drive')
  fs.writeFileSync(blocker, '')
  const wanted = path.join(blocker, 'Videos')
  const settings = path.join(profile, 'settings.json')
  fs.writeFileSync(settings, JSON.stringify({ ...JSON.parse(fs.readFileSync(settings, 'utf8')), output: { folder: wanted } }))
  // The fallback is the Videos folder: point it at the test profile, not the real one.
  const videos = path.join(profile, 'my-videos')
  const l = await launch({ profile, videosFolder: videos })
  await expect(l.win.getByText(/Your save folder isn’t available/)).toBeVisible()
  const tb = await startRecording(l)
  await sleep(3000)
  await tb.getByRole('button', { name: 'Stop' }).click()
  await expect(l.win.getByRole('heading', { name: 'Recording saved' })).toBeVisible({ timeout: 30_000 })
  expect(videosIn(path.join(videos, 'Nova Capture'))).toHaveLength(1)
  await l.win.getByRole('button', { name: 'Close' }).click()
  await l.win.getByRole('button', { name: 'Choose another folder' }).click()
  await expect(l.win.getByRole('heading', { name: 'Output and Storage' })).toBeVisible()
  await quit(l.app)
})

test('when recording cannot start after the countdown, it says why instead of getting stuck', async () => {
  const l = await launch({ settings: { capture: { countdown: 3 } } })
  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click()
  await setFreeSpace(l, 100e6)
  await l.win.getByRole('button', { name: 'Start recording' }).click()
  await expect(l.win.getByRole('heading', { name: "Couldn't start recording" })).toBeVisible({ timeout: 30_000 })
  await setFreeSpace(l, 100e9)
  await l.win.getByRole('button', { name: 'OK' }).click()
  // And it works again afterwards.
  await startRecording(l)
  await sleep(2500)
  await quit(l.app)
  expect(videosIn(l.videos)).toHaveLength(1)
})

test('the window always fits on the screen', async () => {
  const l = await launch()
  const { b, min, work } = await l.app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows()[0]
    return { b: w.getBounds(), min: w.getMinimumSize(), work: screen.getPrimaryDisplay().workArea }
  })
  expect(b.height).toBeLessThanOrEqual(work.height)
  expect(b.width).toBeLessThanOrEqual(work.width)
  expect(min[1]).toBeLessThanOrEqual(560)
  expect(await mainWindow(l.app)).toBeTruthy()
  await quit(l.app)
})
