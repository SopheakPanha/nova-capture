// Launches the built app against a throwaway profile, so tests never touch your real settings
// or recordings. Run `npm run test:e2e` (it builds first).
import { _electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const req = createRequire(__filename)
export const ROOT = path.resolve(__dirname, '../..')
// In Node, the electron package exports the path to the Electron executable.
export const ELECTRON = req('electron') as unknown as string
const FFMPEG = req('ffmpeg-static') as string

export interface Launched {
  app: ElectronApplication
  win: Page
  profile: string
  videos: string
}

export interface LaunchOptions {
  /** Settings to start with (merged over the app's defaults). */
  settings?: Record<string, unknown>
  /** Use Chromium's fake camera and microphone. */
  fakeDevices?: boolean
  /** Use this instead of your real Videos folder. */
  videosFolder?: string
  /** Extra command-line switches. */
  args?: string[]
  /** Reuse an existing profile folder (to test what happens on the next start). */
  profile?: string
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export function electronArgs(fakeDevices = false): string[] {
  const args = [ROOT]
  if (process.platform === 'linux') args.push('--no-sandbox')
  if (fakeDevices) args.push('--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream')
  return args
}

export function newProfile(settings: Record<string, unknown> = {}): { profile: string; videos: string } {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-e2e-'))
  const videos = path.join(profile, 'videos')
  const base = {
    capture: { countdown: 0, fps: 30 },
    audio: { micEnabled: false, systemAudio: false },
    webcam: { enabled: false },
    general: { hideMainWhileRecording: false, minimizeToTray: false },
    output: { folder: videos },
    tutorial: { start: true, editor: true }
  }
  const merged = deepMerge(base, settings)
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify(merged, null, 2))
  return { profile, videos }
}

function deepMerge(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out = { ...a }
  for (const [k, v] of Object.entries(b)) {
    const cur = out[k]
    out[k] = cur && typeof cur === 'object' && v && typeof v === 'object' && !Array.isArray(v) ? deepMerge(cur as Record<string, unknown>, v as Record<string, unknown>) : v
  }
  return out
}

export async function launch(opts: LaunchOptions = {}): Promise<Launched> {
  const { profile, videos } = opts.profile
    ? { profile: opts.profile, videos: path.join(opts.profile, 'videos') }
    : newProfile(opts.settings)
  const app = await _electron.launch({
    executablePath: ELECTRON,
    args: [...electronArgs(opts.fakeDevices), ...(opts.args ?? [])],
    env: { ...process.env, NOVA_USER_DATA: profile, ...(opts.videosFolder ? { NOVA_VIDEOS: opts.videosFolder } : {}) } as Record<string, string>,
    timeout: 60_000
  })
  const win = await mainWindow(app)
  await win.getByRole('heading', { name: 'Ready to Record?' }).waitFor()
  return { app, win, profile, videos }
}

/** Opens a screen from the sidebar. */
export async function nav(l: Launched, screen: 'Home' | 'Record' | 'Library' | 'Editor' | 'Settings'): Promise<void> {
  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: screen }).click()
}

/** The app opens a hidden toolbar window too; find the main one by its route. */
export async function mainWindow(app: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 120; i++) {
    const w = app.windows().find((p) => p.url().includes('#/home'))
    if (w) return w
    await sleep(250)
  }
  throw new Error('Main window did not open')
}

export async function toolbarWindow(app: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 80; i++) {
    const w = app.windows().find((p) => p.url().includes('#/toolbar'))
    if (w) return w
    await sleep(250)
  }
  throw new Error('Toolbar window did not open')
}

/** Quits the app and waits for the process to actually exit. */
export async function quit(app: ElectronApplication, timeoutMs = 60_000): Promise<void> {
  let proc: ReturnType<ElectronApplication['process']>
  try {
    proc = app.process()
  } catch {
    return // It has already quit.
  }
  if (proc.exitCode !== null) return
  const exited = new Promise<void>((r) => proc.once('exit', () => r()))
  await app.evaluate(({ app }) => app.quit()).catch(() => undefined)
  await Promise.race([exited, sleep(timeoutMs)])
}

export function videosIn(dir: string): string[] {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(webm|mp4)$/.test(f)) : []
}

export function leftovers(dir: string): string[] {
  const nova = path.join(dir, '.nova')
  return fs.existsSync(nova) ? fs.readdirSync(nova).filter((f) => /\.(part|final)\./.test(f)) : []
}

export interface MediaInfo {
  durationSec: number
  width: number
  height: number
  hasAudio: boolean
  videoCodec: string
}

export function mediaInfo(file: string): MediaInfo {
  let text = ''
  try {
    execFileSync(FFMPEG, ['-hide_banner', '-i', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (err) {
    text = String((err as { stderr?: string }).stderr ?? '')
  }
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text)
  const v = /Stream #.*Video: (\w+).*?\s(\d{2,5})x(\d{2,5})[\s,[]/.exec(text)
  return {
    durationSec: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    width: v ? Number(v[2]) : 0,
    height: v ? Number(v[3]) : 0,
    hasAudio: /Stream #.*Audio:/.test(text),
    videoCodec: v ? v[1] : ''
  }
}

/** Starts a second copy of the app on the same profile and resolves with how long it ran. */
export function launchSecondCopy(profile: string): Promise<number> {
  const t0 = Date.now()
  const child = spawn(ELECTRON, electronArgs(), { env: { ...process.env, NOVA_USER_DATA: profile }, stdio: 'ignore' })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('The second copy did not exit'))
    }, 30_000)
    child.on('exit', () => {
      clearTimeout(timer)
      resolve(Date.now() - t0)
    })
  })
}

/**
 * Opens the Studio, presses record, and waits until recording has really started
 * (starting a screen capture can take a few seconds). Returns the toolbar window.
 */
export async function startRecording(l: Launched): Promise<Page> {
  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click()
  await l.win.getByRole('button', { name: 'Start recording' }).click()
  const tb = await toolbarWindow(l.app)
  await tb.getByText('RECORDING').waitFor({ timeout: 30_000 })
  return tb
}

/** Simple recording from the Studio: start, record for a few seconds, stop from the toolbar. */
export async function recordFromStudio(l: Launched, seconds = 4): Promise<void> {
  const tb = await startRecording(l)
  await sleep(seconds * 1000)
  await tb.getByRole('button', { name: 'Stop' }).click()
  await l.win.getByRole('heading', { name: 'Recording saved' }).waitFor({ timeout: 60_000 })
}

export { sleep }
