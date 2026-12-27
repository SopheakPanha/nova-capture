// Writes resources/THIRD-PARTY-NOTICES.txt, shown in Settings › About and Privacy.
// Run `npm run notices` after adding or updating anything in "dependencies", or React.
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const nm = path.join(ROOT, 'node_modules')
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n').trim()
const pkg = (dir) => JSON.parse(read(path.join(dir, 'package.json')))
const rule = '='.repeat(78)

// Everything installed for "dependencies" ends up in the package; React is bundled into the UI.
const shipped = execSync('npm ls --omit=dev --all --parseable', { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l.includes('node_modules'))
const dirs = [...new Set([...shipped, ...['react', 'react-dom', 'scheduler'].map((n) => path.join(nm, n))])]
  .filter((d) => !d.replace(/\\/g, '/').endsWith('node_modules/ffmpeg-static'))
  .sort((a, b) => pkg(a).name.localeCompare(pkg(b).name))

const parts = [
  `Nova Capture: third-party software

Nova Capture itself is released under the MIT License. It includes the open-source
software below, each under its own license.`,

  `${rule}
FFmpeg 6.1.1 (GNU General Public License, version 3)
${rule}

Nova Capture includes ffmpeg.exe, a separate program it runs to save, trim and export
videos. It is not modified. It includes libx264, libx265 and other GPL libraries.

  Build:        6.1.1-essentials_build by Gyan Doshi, https://www.gyan.dev/ffmpeg/builds/
  Packaged by:  ffmpeg-static ${pkg(path.join(nm, 'ffmpeg-static')).version}, https://github.com/eugeneware/ffmpeg-static (release b6.1.1)
  Source code:  https://github.com/FFmpeg/FFmpeg/commit/e38092ef93
                https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz

The full license text is at the end of this file. FFmpeg is a trademark of Fabrice
Bellard.`,

  `${rule}
Electron ${pkg(path.join(nm, 'electron')).version} (MIT) and Chromium
${rule}

${read(path.join(nm, 'electron/LICENSE'))}

Electron includes Chromium and Node.js. Their licenses are in the file
LICENSES.chromium.html, installed next to the Nova Capture program.`
]

for (const dir of dirs) {
  const p = pkg(dir)
  const file = fs.readdirSync(dir).find((f) => /^licen[sc]e(\.|$)/i.test(f))
  const license = typeof p.license === 'string' ? p.license : (p.license?.type ?? 'see text')
  const author = typeof p.author === 'string' ? p.author : (p.author?.name ?? '')
  parts.push(`${rule}\n${p.name} ${p.version} (${license})\n${rule}\n\n${file ? read(path.join(dir, file)) : `Released under the ${license} license.${author ? ` Author: ${author}.` : ''}`}`)
}
parts.push(`${rule}\nGNU General Public License, version 3 (FFmpeg)\n${rule}\n\n${read(path.join(nm, 'ffmpeg-static/LICENSE'))}`)

const out = path.join(ROOT, 'resources/THIRD-PARTY-NOTICES.txt')
fs.writeFileSync(out, parts.join('\n\n') + '\n')
console.log(`Wrote ${path.relative(ROOT, out)}: ${dirs.length + 2} components`)
