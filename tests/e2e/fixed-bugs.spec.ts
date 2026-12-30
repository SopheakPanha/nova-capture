// Bugs found while testing version 1.0, each checked in the real app.
import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { launch, leftovers, mainWindow, mediaInfo, nav, quit, recordFromStudio, sleep, startRecording, videosIn, type Launched } from './app'

let l: Launched
test.afterEach(async () => l && quit(l.app))

const held = () => l.app.evaluate(({ globalShortcut }) => ['R', 'P', 'S', 'M', 'W', 'H'].filter((k) => globalShortcut.isRegistered('CommandOrControl+Shift+' + k)).join(''))
const closeWindow = () => l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !/#\/(toolbar|recorder)/.test(w.webContents.getURL()))!.close())
async function reopen(): Promise<void> {
  await l.app.evaluate(({ app }) => void app.emit('second-instance'))
  await sleep(1500)
  l.win = await mainWindow(l.app)
  await l.win.getByRole('heading', { name: 'Ready to Record?' }).waitFor()
}

test('other apps keep their shortcuts except while recording', async () => {
  l = await launch()
  expect(await held()).toBe('R')
  // Settings still knows whether they're free, without holding them.
  expect(Object.values(await l.win.evaluate(() => window.nova.shortcuts.status()))).toEqual(Array(6).fill(true))
  const tb = await startRecording(l)
  expect(await held()).toBe('RPSMWH')
  await tb.getByRole('button', { name: 'Stop' }).click()
  await l.win.getByRole('heading', { name: 'Recording saved' }).waitFor({ timeout: 60_000 })
  expect(await held()).toBe('R')
})

test('closing the window while choosing a shortcut doesn’t switch shortcuts off; hints follow the change', async () => {
  l = await launch({ settings: { general: { minimizeToTray: true } } })
  await nav(l, 'Settings')
  await l.win.getByRole('tab', { name: 'Keyboard Shortcuts' }).click()
  await l.win.getByRole('button', { name: 'Change shortcut for Start / stop recording' }).click()
  await expect.poll(held).toBe('')
  await closeWindow()
  await expect.poll(held).toBe('R')
  await reopen()
  await l.win.evaluate(() => window.nova.settings.set({ shortcuts: { toggleRecord: 'Alt+F9' } }))
  await expect(l.win.getByText('Alt+F9')).toHaveCount(2)
  await expect(l.win.getByText('Ctrl+Shift+R')).toHaveCount(0)
})

test('recordings never disappear from the Library: odd names, and resetting settings', async () => {
  l = await launch()
  await recordFromStudio(l, 2)
  await l.win.getByRole('button', { name: 'Close', exact: true }).click()
  await nav(l, 'Library')
  await l.win.getByRole('article').first().focus()
  await l.win.keyboard.press('F2')
  await l.win.getByRole('textbox', { name: 'Recording name' }).fill('.my clip')
  await l.win.keyboard.press('Enter')
  await expect(l.win.getByRole('heading', { name: '.my clip' })).toBeVisible()
  await expect(l.win.getByText('1 recording ·')).toBeVisible()
  await l.win.evaluate(() => window.nova.settings.reset())
  await sleep(800)
  await expect(l.win.getByText('1 recording ·')).toBeVisible()
})

test('closing the window right after Delete, or right after an edit, keeps what you did', async () => {
  l = await launch({ settings: { general: { minimizeToTray: true } } })
  await recordFromStudio(l, 3)
  const [file] = videosIn(l.videos)
  await l.win.getByRole('button', { name: 'Open in Editor' }).click()
  const box = (await l.win.getByRole('group', { name: 'Timeline' }).boundingBox())!
  await l.win.mouse.click(box.x + box.width * 0.4, box.y + 60)
  await l.win.keyboard.press('s')
  await closeWindow()
  await expect.poll(() => fs.existsSync(path.join(l.videos, '.nova', `${file}.edit.json`))).toBe(true)
  await reopen()
  // Deleting goes to the system's trash, which this test machine may not have; watch for the request instead.
  await l.app.evaluate(({ shell }) => {
    shell.trashItem = async (p: string) => void process.getBuiltinModule('fs').rmSync(p)
  })
  await nav(l, 'Library')
  await l.win.getByRole('article').first().focus()
  await l.win.keyboard.press('Delete')
  await closeWindow()
  await expect.poll(() => videosIn(l.videos).length).toBe(0)
})

test('restarting twice quickly leaves nothing behind', async () => {
  l = await launch()
  await startRecording(l)
  const send = (cmd: 'restart' | 'stop') => l.win.evaluate((c) => window.nova.recorder.command(c), cmd)
  await sleep(1200)
  await send('restart')
  await send('restart')
  await sleep(3000)
  await send('stop')
  await l.win.getByRole('heading', { name: 'Recording saved' }).waitFor({ timeout: 60_000 })
  expect(videosIn(l.videos)).toHaveLength(1)
  expect(leftovers(l.videos)).toEqual([])
})

test('exports: a missing recording is explained, quitting asks first, and nothing half-finished stays', async () => {
  l = await launch()
  const ffmpeg = createRequire(__filename)('ffmpeg-static') as string
  fs.mkdirSync(l.videos, { recursive: true })
  const make = (name: string, size: string, sec: number) => execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=30:d=${sec}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-y', path.join(l.videos, name)])
  make('short.mp4', '320x240', 2)
  make('long.mp4', '1920x1080', 60)
  await nav(l, 'Library')
  await l.win.getByRole('heading', { name: 'short' }).click()
  await l.win.getByRole('button', { name: /^Clip 1/ }).waitFor()
  fs.rmSync(path.join(l.videos, 'short.mp4'))
  const panel = l.win.getByRole('complementary', { name: 'Export options' })
  await panel.getByRole('button', { name: 'Export Video' }).click()
  await expect(panel.getByText('This recording is no longer in your folder.')).toBeVisible()

  await nav(l, 'Library')
  await l.win.getByRole('heading', { name: 'long' }).click()
  await panel.getByRole('button', { name: 'Export Video' }).click()
  await expect(panel.getByText(/Exporting… [1-9]/)).toBeVisible({ timeout: 30_000 })

  // "Keep exporting" keeps going…
  await l.app.evaluate(({ dialog, app }) => {
    const g = globalThis as unknown as { answers: number[]; asked: number }
    g.answers = [0, 1]
    g.asked = 0
    dialog.showMessageBox = (async () => ({ response: g.answers[g.asked++], checkboxChecked: false })) as unknown as typeof dialog.showMessageBox
    app.quit()
  })
  await sleep(1000)
  const proc = l.app.process()
  expect(proc.exitCode).toBeNull()
  // …"Quit anyway" stops ffmpeg and cleans up.
  await quit(l.app, 20_000)
  expect(proc.exitCode).toBe(0)
  await sleep(500)
  expect(fs.readdirSync(path.join(l.videos, 'Exports'))).toEqual([])
  expect(fs.readdirSync(path.join(l.videos, '.nova')).filter((f) => f.startsWith('export-'))).toEqual([])
})

test('hundreds of cuts still export', async () => {
  l = await launch()
  const ffmpeg = createRequire(__filename)('ffmpeg-static') as string
  fs.mkdirSync(l.videos, { recursive: true })
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=30:d=120', '-c:v', 'libx264', '-preset', 'ultrafast', path.join(l.videos, 'many.mp4')])
  const clips = Array.from({ length: 300 }, (_, i) => ({ start: i * 0.4, end: i * 0.4 + 0.2 }))
  await l.win.evaluate(() => window.nova.library.list())
  await l.win.evaluate((c) => window.nova.library.saveEdit('many.mp4', { clips: c }), clips)
  await nav(l, 'Library')
  await l.win.getByRole('heading', { name: 'many' }).click()
  await expect(l.win.getByText('300 clips · ')).toBeVisible()
  await l.win.getByRole('complementary', { name: 'Export options' }).getByRole('button', { name: 'Export Video' }).click()
  await expect(l.win.getByText('Export finished.')).toBeVisible({ timeout: 120_000 })
})

test('a long recording with cuts exports without filling up the memory', async () => {
  test.setTimeout(240_000)
  l = await launch()
  const ffmpeg = createRequire(__filename)('ffmpeg-static') as string
  fs.mkdirSync(l.videos, { recursive: true })
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=60:d=120', '-f', 'lavfi', '-i', 'sine=d=120', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path.join(l.videos, 'game.mp4')])
  await l.win.evaluate(() => window.nova.library.list())
  // One early cut: everything after it used to pile up in memory.
  await l.win.evaluate(() => window.nova.library.saveEdit('game.mp4', { clips: [{ start: 1, end: 5 }, { start: 8, end: 118 }] }))
  await nav(l, 'Library')
  await l.win.getByRole('heading', { name: 'game' }).click()
  await l.win.getByRole('complementary', { name: 'Export options' }).getByRole('button', { name: 'Export Video' }).click()
  let peak = 0
  const done = l.win.getByText('Export finished.')
  while (!(await done.isVisible())) {
    if (process.platform === 'linux')
      for (const pid of fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
        try {
          if (/Exports|export-[0-9a-f]{12}/.test(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'))) peak = Math.max(peak, Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0) / 1024)
        } catch {
          // It has just ended.
        }
      }
    expect(peak, 'memory used by the export, in MB').toBeLessThan(1000)
    await sleep(500)
  }
  console.log(`      export used at most ${Math.round(peak)} MB`)
  const [out] = fs.readdirSync(path.join(l.videos, 'Exports'))
  expect(Math.abs(mediaInfo(path.join(l.videos, 'Exports', out)).durationSec - 114)).toBeLessThan(0.3)
})
