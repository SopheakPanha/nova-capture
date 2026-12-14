// Journey 1: record → stop from the toolbar → saved → open in the Editor → trim + cut a part → export MP4.
import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { launch, leftovers, mediaInfo, quit, recordFromStudio, sleep, toolbarWindow, videosIn, type Launched } from './app'

let l: Launched
test.afterEach(async () => l && quit(l.app))

test('record, edit and export an MP4', async () => {
  l = await launch()

  // Record with pause/resume from the floating toolbar.
  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click()
  await l.win.getByRole('button', { name: 'Start recording' }).click()
  const tb = await toolbarWindow(l.app)
  await expect(tb.getByText('RECORDING')).toBeVisible({ timeout: 30_000 })
  await sleep(2500)
  await tb.getByRole('button', { name: 'Pause recording' }).click()
  await expect(tb.getByText('PAUSED')).toBeVisible()
  await sleep(1500)
  await tb.getByRole('button', { name: 'Resume recording' }).click()
  await sleep(2500)
  await tb.getByRole('button', { name: 'Stop' }).click()
  await expect(l.win.getByRole('heading', { name: 'Recording saved' })).toBeVisible({ timeout: 60_000 })

  // The file is saved, playable, and the paused time is not included.
  const [file] = videosIn(l.videos)
  expect(file).toBeTruthy()
  expect(leftovers(l.videos)).toEqual([])
  const rec = mediaInfo(path.join(l.videos, file))
  expect(rec.durationSec).toBeGreaterThan(3.5)
  expect(rec.durationSec).toBeLessThan(6.5)
  expect(rec.width).toBeGreaterThan(0)

  // Open it in the Editor: trim 1 s off the start, then drag across the middle and cut it.
  await l.win.getByRole('button', { name: 'Open in Editor' }).click()
  await expect(l.win.getByRole('heading', { name: 'Output' })).toBeVisible()
  const trimStart = l.win.getByRole('button', { name: /^Trim start,/ })
  await trimStart.focus()
  await l.win.keyboard.press('Shift+ArrowRight')
  await expect(trimStart).toHaveAccessibleName(/^Trim start, 0:01/)

  const timeline = l.win.getByRole('group', { name: /^Timeline/ })
  const box = (await timeline.boundingBox())!
  const y = box.y + 22 + 30 // on the filmstrip, under the time ruler
  await l.win.mouse.move(box.x + box.width * 0.45, y)
  await l.win.mouse.down()
  await l.win.mouse.move(box.x + box.width * 0.55, y, { steps: 8 })
  await l.win.mouse.move(box.x + box.width * 0.7, y, { steps: 8 })
  await l.win.mouse.up()
  await expect(l.win.getByText(/ selected$/)).toBeVisible()
  await l.win.keyboard.press('Delete')
  await expect(l.win.getByText(/^1 cut · /)).toBeVisible()

  // Drag the end handle left slowly (it must follow the mouse, not stick in place).
  const trimEnd = l.win.getByRole('button', { name: /^Trim end,/ })
  const endBefore = await trimEnd.getAttribute('aria-label')
  const hb = (await trimEnd.boundingBox())!
  const grabX = hb.x + 2 // the handle's edge is the end point
  const dropX = grabX - box.width * 0.08
  await l.win.mouse.move(grabX, hb.y + hb.height / 2)
  await l.win.mouse.down()
  await l.win.mouse.move(dropX, hb.y + hb.height / 2, { steps: 60 })
  await l.win.mouse.up()
  await expect(trimEnd).not.toHaveAccessibleName(endBefore!)
  expect(Math.abs((await trimEnd.boundingBox())!.x + 2 - dropX)).toBeLessThanOrEqual(2)

  // Edits are saved automatically (next to the recording, which itself is untouched).
  const editFile = path.join(l.videos, '.nova', `${file}.edit.json`)
  type Saved = { inT: number; outT: number; cuts: Array<{ start: number; end: number }> }
  const readSaved = (): Saved | null => (fs.existsSync(editFile) ? (JSON.parse(fs.readFileSync(editFile, 'utf8')) as Saved) : null)
  await expect.poll(() => readSaved()?.cuts.length).toBe(1)
  await expect.poll(() => readSaved()!.outT).toBeLessThan(rec.durationSec - 0.2)
  await expect(l.win.getByText('Edits saved')).toBeVisible()
  const saved = readSaved()!
  expect(saved.inT).toBeCloseTo(1, 1)
  const cutLen = saved.cuts[0].end - saved.cuts[0].start
  expect(cutLen).toBeGreaterThan(0.5)

  // Export and check the result is as long as what was kept.
  await l.win.getByRole('complementary', { name: 'Export options' }).getByRole('button', { name: 'Export Video' }).click()
  await expect(l.win.getByText('Export finished.')).toBeVisible({ timeout: 90_000 })
  const exportsDir = path.join(l.videos, 'Exports')
  const [out] = fs.readdirSync(exportsDir)
  expect(out).toMatch(/\(edited\)\.mp4$/)
  const exp = mediaInfo(path.join(exportsDir, out))
  expect(exp.videoCodec).toBe('h264')
  const expected = saved.outT - saved.inT - cutLen
  expect(exp.durationSec).toBeGreaterThan(expected - 0.4)
  expect(exp.durationSec).toBeLessThan(expected + 0.4)

  // Leave and come back: the Library shows it as edited and the Editor reopens with the cut.
  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Library' }).click()
  await expect(l.win.getByRole('article').first().getByText('Edited', { exact: true })).toBeVisible()
  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Editor' }).click()
  await expect(l.win.getByText(/^1 cut · /)).toBeVisible()

  // Undo goes back step by step and is saved too.
  await l.win.getByRole('button', { name: 'Reset' }).click()
  await expect(l.win.getByText('No edits', { exact: true })).toBeVisible()
  await expect.poll(() => fs.existsSync(editFile)).toBe(false)
  await l.win.keyboard.press('Control+z')
  await expect(l.win.getByText(/^1 cut · /)).toBeVisible()
  await expect.poll(() => fs.existsSync(editFile)).toBe(true)
})

test('the recording appears in the Library and can be renamed', async () => {
  l = await launch()
  await recordFromStudio(l, 3)
  await l.win.getByRole('button', { name: 'Close', exact: true }).click()
  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Library' }).click()
  await expect(l.win.getByText('1 recording ·')).toBeVisible()

  const card = l.win.getByRole('article').first()
  await card.hover()
  await card.getByRole('button', { name: /^Rename / }).click()
  const name = l.win.getByRole('textbox', { name: 'Recording name' })
  await name.fill('Bug repro')
  await name.press('Enter')
  await expect(l.win.getByRole('heading', { name: 'Bug repro' })).toBeVisible()
  await expect.poll(() => videosIn(l.videos).join()).toMatch(/^Bug repro\.(mp4|webm)$/)
})
