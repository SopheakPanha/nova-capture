// Newer npm versions skip dependency install scripts unless they're approved.
// Electron and ffmpeg-static need theirs to download their binaries, so this
// project's own postinstall runs them (only if the binary is missing).
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const steps = [
  {
    name: 'Electron',
    script: 'node_modules/electron/install.js',
    ready: () => fs.existsSync(path.join(root, 'node_modules/electron/path.txt'))
  },
  {
    name: 'ffmpeg',
    script: 'node_modules/ffmpeg-static/install.js',
    ready: () => {
      try {
        const bin = require(path.join(root, 'node_modules/ffmpeg-static'))
        return !!bin && fs.existsSync(bin)
      } catch {
        return false
      }
    }
  }
]

for (const s of steps) {
  if (s.ready()) {
    console.log(`[setup] ${s.name} is ready`)
    continue
  }
  console.log(`[setup] downloading ${s.name}…`)
  try {
    execFileSync(process.execPath, [path.join(root, s.script)], { cwd: root, stdio: 'inherit' })
  } catch {
    console.error(`[setup] ${s.name} download failed. Check your connection and run "npm run setup" again.`)
    process.exitCode = 1
  }
}
