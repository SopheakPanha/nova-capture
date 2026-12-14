// Journeys 2–4: recordings survive quitting and crashes, and a second launch is harmless.
import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { launch, launchSecondCopy, leftovers, mediaInfo, newProfile, quit, sleep, startRecording, videosIn, type Launched } from './app'

let l: Launched | undefined
test.afterEach(async () => {
  if (l) await quit(l.app)
  l = undefined
})

test('quitting while recording saves the recording first', async () => {
  l = await launch()
  await startRecording(l)
  await sleep(3000)

  // Same as choosing Quit from the tray.
  await quit(l.app)

  const files = videosIn(l.videos)
  expect(files).toHaveLength(1)
  expect(leftovers(l.videos)).toEqual([])
  expect(mediaInfo(path.join(l.videos, files[0])).durationSec).toBeGreaterThan(2.5)
  l = undefined
})

test('a second launch exits straight away without touching anything', async () => {
  l = await launch()
  const settingsFile = path.join(l.profile, 'settings.json')
  const before = fs.statSync(settingsFile).mtimeMs
  await sleep(500)

  const ranFor = await launchSecondCopy(l.profile)

  expect(ranFor).toBeLessThan(10_000)
  expect(fs.statSync(settingsFile).mtimeMs).toBe(before)
  // The first copy is still running fine.
  await expect(l.win.getByRole('heading', { name: 'Ready to Record?' })).toBeVisible()
})

test('a recording cut off by a crash is recovered on the next start', async () => {
  // Make a real recording to use as the "crashed" file.
  l = await launch()
  await startRecording(l)
  await sleep(3000)
  await quit(l.app)
  const source = path.join(l.videos, videosIn(l.videos)[0])
  l = undefined

  // Simulate a crash: an unfinished, cut-off file in the hidden folder of a fresh profile.
  const { profile, videos } = newProfile()
  fs.mkdirSync(path.join(videos, '.nova'), { recursive: true })
  const bytes = fs.readFileSync(source)
  fs.writeFileSync(path.join(videos, '.nova', '0123456789abcdef.part.webm'), bytes.subarray(0, Math.floor(bytes.length * 0.7)))

  l = await launch({ profile })
  await expect.poll(() => videosIn(videos), { timeout: 30_000 }).toEqual([expect.stringMatching(/^Recovered recording .*\.webm$/)])
  expect(leftovers(videos)).toEqual([])

  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Library' }).click()
  await expect(l.win.getByRole('heading', { name: /^Recovered recording/ })).toBeVisible()
})
