// Journey 1: record → stop from the toolbar → saved → open in the Editor → cut like in CapCut → export MP4.
import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { launch, leftovers, mediaInfo, nav, quit, recordFromStudio, sleep, toolbarWindow, videosIn, type Launched } from './app'

let l: Launched
test.afterEach(async () => l && quit(l.app))

type Saved = { clips: Array<{ start: number; end: number }> }
const editFile = (file: string): string => path.join(l.videos, '.nova', `${file}.edit.json`)
const readSaved = (file: string): Saved | null => (fs.existsSync(editFile(file)) ? (JSON.parse(fs.readFileSync(editFile(file), 'utf8')) as Saved) : null)
const length = (s: Saved | null): number => (s?.clips ?? []).reduce((a, c) => a + c.end - c.start, 0)

test('record, edit and export an MP4', async () => {
  l = await launch()

  // Record with pause/resume from the floating toolbar.
  await nav(l, 'Record')
  await l.win.getByRole('button', { name: 'Start recording' }).click()
  const tb = await toolbarWindow(l.app)
  await expect(tb.getByText('RECORDING')).toBeVisible({ timeout: 30_000 })
  await sleep(3000)
  await tb.getByRole('button', { name: 'Pause recording' }).click()
  await expect(tb.getByText('PAUSED')).toBeVisible()
  await sleep(1500)
  await tb.getByRole('button', { name: 'Resume recording' }).click()
  await sleep(3000)
  await tb.getByRole('button', { name: 'Stop' }).click()
  await expect(l.win.getByRole('heading', { name: 'Recording saved' })).toBeVisible({ timeout: 60_000 })

  // The file is saved, playable, and the paused time is not included.
  const [file] = videosIn(l.videos)
  expect(file).toBeTruthy()
  expect(leftovers(l.videos)).toEqual([])
  const rec = mediaInfo(path.join(l.videos, file))
  expect(rec.durationSec).toBeGreaterThan(4.5)
  expect(rec.durationSec).toBeLessThan(7.5)

  await l.win.getByRole('button', { name: 'Open in Editor' }).click()
  const clips = l.win.getByRole('button', { name: /^Clip \d/ })
  await expect(clips).toHaveCount(1)
  const box = (await l.win.getByRole('group', { name: 'Timeline' }).boundingBox())!
  const y = box.y + 60
  const click = async (f: number): Promise<void> => l.win.mouse.click(box.x + box.width * f, y)

  // Cut out the middle: split, split, click the piece, Delete. The gap closes.
  await click(0.3)
  await l.win.getByRole('button', { name: 'Split' }).click()
  await expect(clips).toHaveCount(2)
  await click(0.6)
  await l.win.keyboard.press('Control+b')
  await expect(clips).toHaveCount(3)
  await click(0.45)
  await expect(clips.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await l.win.keyboard.press('Delete')
  await expect(clips).toHaveCount(2)
  await expect.poll(() => readSaved(file)?.clips.length).toBe(2)
  const cut = readSaved(file)!
  expect(cut.clips[1].start - cut.clips[0].end).toBeGreaterThan(1)

  // Drag the first clip's right edge inwards: it follows the mouse and trims the clip.
  await click(0.1)
  const edge = (await l.win.getByRole('slider', { name: 'End of clip 1' }).boundingBox())!
  const x = edge.x + edge.width / 2
  await l.win.mouse.move(x, y)
  await l.win.mouse.down()
  await l.win.mouse.move(x - box.width * 0.1, y, { steps: 40 })
  const during = (await l.win.getByRole('slider', { name: 'End of clip 1' }).boundingBox())!
  expect(Math.abs(during.x + during.width / 2 - (x - box.width * 0.1))).toBeLessThanOrEqual(3)
  await l.win.mouse.up()
  await expect.poll(() => readSaved(file)!.clips[0].end).toBeLessThan(cut.clips[0].end - 0.3)

  // Drag it back out again: the trimmed part returns.
  const e2 = (await l.win.getByRole('slider', { name: 'End of clip 1' }).boundingBox())!
  const trimmed = readSaved(file)!.clips[0].end
  await l.win.mouse.move(e2.x + 5, y)
  await l.win.mouse.down()
  await l.win.mouse.move(e2.x + 45, y, { steps: 10 })
  await l.win.mouse.up()
  await expect.poll(() => readSaved(file)!.clips[0].end).toBeGreaterThan(trimmed + 0.1)

  // Drag the first clip behind the second: the order changes.
  const c1 = (await clips.nth(0).boundingBox())!
  const c2 = (await clips.nth(1).boundingBox())!
  await l.win.mouse.move(c1.x + c1.width / 2, y)
  await l.win.mouse.down()
  await l.win.mouse.move(c2.x + c2.width * 0.9, y, { steps: 12 })
  await l.win.mouse.up()
  await expect.poll(() => readSaved(file)!.clips[0].start).toBeGreaterThan(1)
  await expect(l.win.getByText('Edits saved')).toBeVisible()
  const saved = readSaved(file)!
  expect(saved.clips[1].start).toBe(0)

  // Playback goes through both clips, back to the start of the recording, and stops at the end.
  await l.win.keyboard.press('Home')
  await l.win.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(l.win.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await expect(l.win.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 15_000 })
  const at = await l.win.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)
  expect(Math.abs(at - saved.clips[1].end)).toBeLessThan(0.15)

  // Export and check the result is as long as what was kept.
  await l.win.getByRole('complementary', { name: 'Export options' }).getByRole('button', { name: 'Export Video' }).click()
  await expect(l.win.getByText('Export finished.')).toBeVisible({ timeout: 90_000 })
  const exportsDir = path.join(l.videos, 'Exports')
  const [out] = fs.readdirSync(exportsDir)
  expect(out).toMatch(/\(edited\)\.mp4$/)
  const exp = mediaInfo(path.join(exportsDir, out))
  expect(exp.videoCodec).toBe('h264')
  expect(Math.abs(exp.durationSec - length(saved))).toBeLessThan(0.4)

  // Leave and come back: the Library shows it as edited and the Editor reopens with the clips.
  await nav(l, 'Library')
  await expect(l.win.getByRole('article').first().getByText('Edited', { exact: true })).toBeVisible()
  await nav(l, 'Editor')
  await expect(clips).toHaveCount(2)

  // Reset can be undone, and both are saved.
  await l.win.getByRole('button', { name: 'Reset' }).click()
  await expect(l.win.getByText('No edits', { exact: true })).toBeVisible()
  await expect.poll(() => fs.existsSync(editFile(file))).toBe(false)
  await l.win.keyboard.press('Control+z')
  await expect(clips).toHaveCount(2)
  await expect.poll(() => readSaved(file)).toEqual(saved)

  // Q and W: delete everything left or right of the playhead in this clip.
  await l.win.getByRole('button', { name: 'Reset' }).click()
  await click(0.25)
  await l.win.keyboard.press('q')
  await click(0.6)
  await l.win.keyboard.press('w')
  await expect(clips).toHaveCount(1)
  await expect.poll(() => readSaved(file)?.clips[0].start).toBeGreaterThan(0.8)
  await expect.poll(() => readSaved(file)?.clips[0].end).toBeLessThan(rec.durationSec - 0.8)
})

test('one click in the Library opens a recording; it can be renamed', async () => {
  l = await launch()
  await recordFromStudio(l, 3)
  await l.win.getByRole('button', { name: 'Close', exact: true }).click()
  await nav(l, 'Library')
  await expect(l.win.getByText('1 recording ·')).toBeVisible()

  const card = l.win.getByRole('article').first()
  await card.hover()
  await card.getByRole('button', { name: /^Rename / }).click()
  const name = l.win.getByRole('textbox', { name: 'Recording name' })
  await name.click() // clicking in the name box must not open the video
  await name.fill('Bug repro')
  await name.press('Enter')
  await expect(l.win.getByRole('heading', { name: 'Bug repro' })).toBeVisible()
  await expect.poll(() => videosIn(l.videos).join()).toMatch(/^Bug repro\.(mp4|webm)$/)

  await l.win.getByRole('heading', { name: 'Bug repro' }).click()
  await expect(l.win.getByRole('button', { name: /^Clip 1/ })).toBeVisible()

  await nav(l, 'Library')
  await l.win.getByRole('radio', { name: 'List' }).click()
  await l.win.getByRole('cell', { name: /^Bug repro/ }).click()
  await expect(l.win.getByRole('button', { name: /^Clip 1/ })).toBeVisible()
})
