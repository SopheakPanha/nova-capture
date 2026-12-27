// The app was renamed from Nova Capture to Orbicap: settings and recordings must come along.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('electron', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-settings-'))
  const paths: Record<string, string> = { appData: root, userData: path.join(root, 'Orbicap'), videos: path.join(root, 'Videos') }
  return { app: { getPath: (name: string) => paths[name] } }
})

const { app } = await import('electron')
const { carryOverSettings, FORMER_NAME } = await import('../../src/main/formerName')
const { loadSettings } = await import('../../src/main/settings')

const appData = app.getPath('appData')
const userData = app.getPath('userData')
const oldFile = path.join(appData, FORMER_NAME, 'settings.json')
const newFile = path.join(userData, 'settings.json')
const oldFolder = path.join(os.homedir(), 'Videos', 'Nova Capture')

beforeEach(() => {
  for (const f of [oldFile, newFile]) fs.rmSync(path.dirname(f), { recursive: true, force: true })
})
const saveOld = (): string => {
  const text = JSON.stringify({ version: 2, output: { folder: oldFolder, quality: 'max' }, appearance: { accent: '#7C5CFF' } })
  fs.mkdirSync(path.dirname(oldFile), { recursive: true })
  fs.writeFileSync(oldFile, text)
  return text
}

describe('first start as Orbicap', () => {
  test('keeps the old settings and the old save folder, and leaves the old file alone', () => {
    const text = saveOld()
    expect(carryOverSettings(appData, userData)).toBe(true)
    const s = loadSettings()
    expect(s.output.folder).toBe(oldFolder)
    expect(s.output.quality).toBe('max')
    expect(s.appearance.accent).toBe('#7C5CFF')
    expect(fs.readFileSync(oldFile, 'utf8')).toBe(text)
  })

  test('happens once: later changes in Orbicap are never overwritten', () => {
    saveOld()
    fs.mkdirSync(userData, { recursive: true })
    fs.writeFileSync(newFile, '{"mine":true}')
    expect(carryOverSettings(appData, userData)).toBe(false)
    expect(fs.readFileSync(newFile, 'utf8')).toBe('{"mine":true}')
  })

  test('new users start in Videos\\Orbicap', () => {
    expect(carryOverSettings(appData, userData)).toBe(false)
    expect(loadSettings().output.folder).toBe(path.join(app.getPath('videos'), 'Orbicap'))
  })
})
