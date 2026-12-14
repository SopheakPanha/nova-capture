// Measures how much CPU and memory Nova Capture uses: idle, and while recording.
//
//   npm run perf                (builds first, then measures)
//   node scripts/perf.mjs --seconds 20 --webcam --no-scene
//
// It runs the built app against a throwaway profile, so your settings and recordings
// are never touched. By default it also opens a moving test scene, so the recording
// has new frames to encode the way a game would. Use --no-scene when you have a game
// or video playing yourself.
import { _electron } from '@playwright/test'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const req = createRequire(import.meta.url)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ELECTRON = req('electron')
const FFMPEG = req('ffmpeg-static')

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(`--${name}`)
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def
}
const SECONDS = Number(opt('seconds', '15'))
const WEBCAM = flag('webcam')
const SCENE = !flag('no-scene')
const OUT = opt('json', '')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------------------
// A moving full-screen scene, in its own process so it isn't counted as Nova Capture.

function startScene() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-scene-'))
  fs.writeFileSync(
    path.join(dir, 'main.js'),
    `const { app, BrowserWindow, screen } = require('electron')
app.whenReady().then(() => {
  const b = screen.getPrimaryDisplay().bounds
  const w = new BrowserWindow({ ...b, frame: false, show: true, backgroundColor: '#123' })
  w.loadURL('data:text/html,' + encodeURIComponent(\`<body style="margin:0;background:#123;overflow:hidden">
  <canvas id=c></canvas><script>
  const c = document.getElementById('c'); c.width = innerWidth; c.height = innerHeight
  const g = c.getContext('2d'); let t = 0
  function f() { t++; g.fillStyle = 'hsl(' + (t % 360) + ',40%,18%)'; g.fillRect(0, 0, c.width, c.height)
    for (let i = 0; i < 24; i++) { g.fillStyle = 'hsl(' + ((i * 15 + t * 2) % 360) + ',80%,60%)'
      g.fillRect((Math.sin(t / 30 + i) * 0.45 + 0.5) * c.width, (Math.cos(t / 37 + i * 2) * 0.45 + 0.5) * c.height, 120, 120) }
    requestAnimationFrame(f) }
  f()</script></body>\`))
})`
  )
  const args = [dir]
  if (process.platform === 'linux') args.push('--no-sandbox')
  return spawn(ELECTRON, args, { stdio: 'ignore' })
}

// ---------------------------------------------------------------------------

function profile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-perf-'))
  const videos = path.join(dir, 'videos')
  const settings = {
    capture: { countdown: 0, resolution: '1080p', fps: 60, mode: 'screen' },
    audio: { micEnabled: true, systemAudio: false },
    webcam: { enabled: WEBCAM },
    general: { hideMainWhileRecording: true, minimizeToTray: true, toolbar: 'recording' },
    output: { folder: videos }
  }
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings, null, 2))
  return { dir, videos }
}

async function metrics(app) {
  return app.evaluate(({ app }) =>
    app.getAppMetrics().map((p) => ({
      type: p.type,
      name: p.name ?? p.serviceName ?? '',
      cpu: p.cpu.percentCPUUsage,
      mem: p.memory.workingSetSize,
      priv: p.memory.privateBytes ?? null
    }))
  )
}

/** Samples once a second; CPU is averaged, memory is averaged and peaked. */
async function sample(app, seconds) {
  await metrics(app) // starts the CPU counters
  const rows = []
  for (let i = 0; i < seconds; i++) {
    await sleep(1000)
    rows.push(await metrics(app))
  }
  const sum = (r, k) => r.reduce((a, p) => a + (p[k] ?? 0), 0)
  const cpu = rows.map((r) => sum(r, 'cpu'))
  const mem = rows.map((r) => sum(r, 'mem') / 1024)
  const priv = rows.map((r) => sum(r, 'priv') / 1024)
  const last = rows[rows.length - 1]
  const byType = {}
  const cpuByType = {}
  for (const p of last) byType[p.type] = Math.round((byType[p.type] ?? 0) + p.mem / 1024)
  for (const r of rows) for (const p of r) cpuByType[p.type] = (cpuByType[p.type] ?? 0) + p.cpu / rows.length
  for (const k of Object.keys(cpuByType)) cpuByType[k] = Math.round(cpuByType[k])
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length
  return {
    cpuPercent: Math.round(avg(cpu) * 10) / 10,
    memoryMB: Math.round(avg(mem)),
    peakMemoryMB: Math.round(Math.max(...mem)),
    privateMB: priv.some((v) => v > 0) ? Math.round(avg(priv)) : null,
    processes: last.length,
    byType,
    cpuByType
  }
}

const partFiles = (videos) => {
  const nova = path.join(videos, '.nova')
  return fs.existsSync(nova) ? fs.readdirSync(nova).filter((f) => /\.part\./.test(f)).map((f) => path.join(nova, f)) : []
}
const savedVideos = (videos) => (fs.existsSync(videos) ? fs.readdirSync(videos).filter((f) => /\.(webm|mp4)$/.test(f)) : [])

async function waitFor(fn, ms, what) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (fn()) return
    await sleep(200)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

/** Same path as the global shortcut and the tray menu. */
const command = (app, cmd) => app.evaluate(({ ipcMain }, c) => ipcMain.emit('recorder:command', {}, c), cmd)

function fileStats(file) {
  const run = (args) => String(spawnSync(FFMPEG, ['-hide_banner', '-i', file, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout ?? '')
  const info = String(spawnSync(FFMPEG, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr ?? '')
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(info)
  const codec = /Stream #.*Video: (\w+)/.exec(info)
  const duration = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0
  // One line per video packet (frame).
  const n = run(['-map', '0:v:0', '-c', 'copy', '-f', 'framecrc', '-']).split('\n').filter((l) => l && !l.startsWith('#')).length
  return { codec: codec?.[1] ?? '?', durationSec: Math.round(duration * 10) / 10, frames: n, fps: duration ? Math.round((n / duration) * 10) / 10 : 0, sizeMB: Math.round(fs.statSync(file).size / 1e5) / 10 }
}

async function recordOnce(app, videos, label) {
  const before = savedVideos(videos).length
  await command(app, 'toggleRecord')
  await waitFor(() => partFiles(videos).some((f) => fs.statSync(f).size > 0), 60_000, 'recording to start')
  await sleep(2000) // let the encoder settle
  const s = await sample(app, SECONDS)
  await command(app, 'toggleRecord')
  await waitFor(() => savedVideos(videos).length > before && partFiles(videos).length === 0, 120_000, 'the recording to save')
  const files = savedVideos(videos).map((f) => path.join(videos, f)).sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs)
  const file = fileStats(files[files.length - 1])
  console.log(`  ${label}: ${s.cpuPercent}% CPU, ${s.memoryMB} MB (peak ${s.peakMemoryMB} MB), ${s.processes} processes; file ${file.codec} ${file.fps} fps`)
  console.log(`    memory (MB) by process type: ${JSON.stringify(s.byType)}; CPU %: ${JSON.stringify(s.cpuByType)}`)
  return { ...s, file }
}

async function main() {
  if (!fs.existsSync(path.join(ROOT, 'out/main/index.js'))) throw new Error('Build the app first: npx electron-vite build')
  const scene = SCENE ? startScene() : null
  if (scene) await sleep(3000)
  const { dir, videos } = profile()
  const args = [ROOT]
  if (process.platform === 'linux') args.push('--no-sandbox')
  args.push('--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream')
  const app = await _electron.launch({ executablePath: ELECTRON, args, env: { ...process.env, NOVA_USER_DATA: dir }, timeout: 60_000 })
  const results = {}
  try {
    let win
    for (let i = 0; i < 120 && !win; i++) {
      win = app.windows().find((p) => p.url().includes('#/home'))
      if (!win) await sleep(250)
    }
    await win.getByRole('heading', { name: 'Ready to Record?' }).waitFor({ timeout: 60_000 })
    await sleep(5000)
    console.log(`Nova Capture — ${SECONDS}s samples${WEBCAM ? ', webcam on' : ''}${SCENE ? ', moving test scene' : ''}`)

    results.idleWindowOpen = await sample(app, 5)
    console.log(`  idle, window open: ${results.idleWindowOpen.cpuPercent}% CPU, ${results.idleWindowOpen.memoryMB} MB, ${results.idleWindowOpen.processes} processes`)
    console.log(`    memory (MB) by process type: ${JSON.stringify(results.idleWindowOpen.byType)}`)

    results.recordingFromWindow = await recordOnce(app, videos, 'recording (started from the window)')
    await sleep(2000)

    // Close the window: Nova keeps running in the tray.
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('#/home'))
      w?.close()
    })
    await sleep(6000)
    results.idleInTray = await sample(app, 5)
    console.log(`  idle, in the tray: ${results.idleInTray.cpuPercent}% CPU, ${results.idleInTray.memoryMB} MB, ${results.idleInTray.processes} processes`)
    console.log(`    memory (MB) by process type: ${JSON.stringify(results.idleInTray.byType)}`)

    results.recordingFromTray = await recordOnce(app, videos, 'recording (started from the tray)')
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => undefined)
    scene?.kill()
    if (OUT) fs.writeFileSync(OUT, JSON.stringify(results, null, 2))
    await sleep(1000)
    if (!flag('keep')) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
    else console.log(`  kept ${dir}`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
