// The Microsoft Store package: publisher details, manifest, images and license notices.
// The manifest is written by electron-builder's own code, so this catches most mistakes that
// would otherwise only show up on Windows or in Partner Center.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
// @ts-expect-error plain JavaScript module without types
import { identityProblems } from '../../scripts/store-identity.mjs'

const root = path.resolve(__dirname, '../..')
const req = createRequire(__filename)
const read = (p: string): string => fs.readFileSync(path.join(root, p), 'utf8')
const pkg = JSON.parse(read('package.json')) as { version: string; description: string }
const config = req('js-yaml').load(read('electron-builder.yml')) as { appx: Record<string, unknown>; win: { executableName: string }; files: string[]; productName: string }
const good = { identityName: '12345Someone.NovaCapture', publisher: 'CN=1A2B3C4D-0000-1111-2222-333344445555', publisherDisplayName: 'Someone' }

describe('publisher details', () => {
  test('complete details pass', () => expect(identityProblems(good, '1.0.0')).toEqual([]))
  test('empty details are explained one by one', () => {
    expect(identityProblems({ identityName: '', publisher: ' ', publisherDisplayName: '' }, '1.0.0')).toHaveLength(3)
    expect(identityProblems(null, '1.0.0')).toHaveLength(3)
  })
  test('mistyped values are caught', () => {
    expect(identityProblems({ ...good, publisher: '1A2B3C4D' }, '1.0.0')[0]).toMatch(/CN=/)
    expect(identityProblems({ ...good, identityName: 'Nova Capture' }, '1.0.0')[0]).toMatch(/not valid/)
  })
  test('the Store refuses versions below 1.0.0', () => {
    expect(identityProblems(good, '0.9.0')[0]).toMatch(/1\.0\.0/)
    expect(identityProblems(good, pkg.version)).toEqual([])
  })
})

describe('package manifest', () => {
  const manifest = async (): Promise<string> => {
    const AppX = req('app-builder-lib/out/targets/AppxTarget.js').default
    const target = Object.create(AppX.prototype)
    target.options = { ...config.appx, ...good }
    target.packager = {
      appInfo: {
        productFilename: config.win.executableName,
        productName: config.productName,
        description: pkg.description,
        getVersionInWeirdWindowsForm: () => `${pkg.version}.0`
      },
      config: {},
      platformSpecificBuildOptions: {},
      info: { appDir: root, metadata: { dependencies: {} } },
      getResource: async () => null
    }
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-appx-')), 'AppxManifest.xml')
    await target.writeManifest(out, 1, good.publisher, fs.readdirSync(path.join(root, 'resources/appx')))
    return fs.readFileSync(out, 'utf8')
  }

  test('has the right identity, program and permissions', async () => {
    const xml = await manifest()
    expect(xml).toContain(`Name="${good.identityName}"`)
    expect(xml).toContain(`Publisher="${good.publisher}"`)
    expect(xml).toContain(`Version="${pkg.version}.0"`)
    expect(xml).toContain('Executable="app\\NovaCapture.exe"')
    for (const cap of ['runFullTrust', 'microphone', 'webcam']) expect(xml).toContain(`Name="${cap}"`)
    expect(xml.match(/Capability /g)).toHaveLength(3)
    expect(xml).not.toContain('${')
  })

  test('startup is off by default and starts the real program', async () => {
    const tasks = [...(await manifest()).matchAll(/<desktop:Extension Category="windows.startupTask" Executable="([^"]+)"[\s\S]*?Enabled="(\w+)"/g)]
    expect(tasks).toHaveLength(1)
    expect(tasks[0].slice(1)).toEqual(['app\\NovaCapture.exe', 'false'])
  })
})

describe('tile images', () => {
  /** Width and height from a PNG header. */
  const size = (name: string): number[] => {
    const b = fs.readFileSync(path.join(root, 'resources/appx', name))
    return [b.readUInt32BE(16), b.readUInt32BE(20)]
  }
  test.each([
    ['StoreLogo', 50, 50],
    ['Square44x44Logo', 44, 44],
    ['Square150x150Logo', 150, 150],
    ['Wide310x150Logo', 310, 150],
    ['SmallTile', 71, 71],
    ['LargeTile', 310, 310],
    ['SplashScreen', 620, 300]
  ])('%s exists at 100%% and 200%%', (name, w, h) => {
    expect(size(`${name}.png`)).toEqual([w, h])
    expect(size(`${name}.scale-200.png`)).toEqual([w * 2, h * 2])
  })
})

test('license notices cover ffmpeg, its source code and Electron', () => {
  const text = read('resources/THIRD-PARTY-NOTICES.txt')
  expect(text).toContain('https://github.com/FFmpeg/FFmpeg/commit/')
  expect(text).toContain('GNU GENERAL PUBLIC LICENSE')
  const electron = JSON.parse(read('node_modules/electron/package.json')) as { version: string }
  // If this fails after an update, run `npm run notices`.
  expect(text).toContain(`Electron ${electron.version}`)
  expect(text).toMatch(/^react \d/m)
})
