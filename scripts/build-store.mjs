// Builds the Microsoft Store package: dist/Nova Capture <version>.appx
//
//   npm run build:store
//
// Needs Windows. The package is deliberately unsigned: the Store signs it for you.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { identityProblems, readIdentity } from './store-identity.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))

function stop(title, lines) {
  console.error(`\n${title}\n${lines.map((l) => `  - ${l}`).join('\n')}\n`)
  process.exit(1)
}

const identity = readIdentity(ROOT)
const problems = identityProblems(identity, version)
if (problems.length) stop('The Store package is not ready to build. In store/identity.json:', problems)
if (process.platform !== 'win32') stop('Store packages can only be built on Windows.', ['Use a Windows PC, or run the "Store package" workflow on GitHub.'])

const build = spawnSync('npm run build', { cwd: ROOT, stdio: 'inherit', shell: true })
if (build.status !== 0) process.exit(build.status ?? 1)

const { build: electronBuilder, Platform, Arch } = await import('electron-builder')
const files = await electronBuilder({
  projectDir: ROOT,
  publish: 'never',
  targets: Platform.WINDOWS.createTarget('appx', Arch.x64),
  config: {
    extends: 'electron-builder.yml',
    appx: {
      identityName: identity.identityName.trim(),
      publisher: identity.publisher.trim(),
      publisherDisplayName: identity.publisherDisplayName.trim()
    }
  }
})
const pkg = files.find((f) => f.endsWith('.appx'))
if (!pkg) stop('No package was created.', ['Read the messages above for the reason.'])
console.log(`\nStore package ready: ${path.relative(ROOT, pkg)} (${Math.round(fs.statSync(pkg).size / 1e6)} MB)`)
console.log('Upload it in Partner Center, on the Packages page of your submission.\n')
