// The privacy policy promises that nothing leaves this PC. This keeps that true.
import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { launch, newProfile, quit, recordFromStudio, sleep } from './app'

test('the app makes no internet requests while opening, recording and editing', async () => {
  const { profile } = newProfile()
  const log = path.join(profile, 'net.json')
  const l = await launch({ profile, args: [`--log-net-log=${log}`] })
  await recordFromStudio(l, 3)
  await l.win.getByRole('button', { name: 'Open in Editor' }).click()
  await expect(l.win.getByRole('heading', { name: 'Output' })).toBeVisible()
  await sleep(4000)
  await quit(l.app)
  // Chromium writes every request it makes, including its own background ones, to this log.
  const text = fs.readFileSync(log, 'utf8')
  expect(text.length).toBeGreaterThan(1000)
  expect([...new Set(text.match(/"url":"(?:https?|wss?):\/\/[^"]+/g) ?? [])]).toEqual([])
})

test('Settings shows the version, the privacy summary and the licenses', async () => {
  const l = await launch()
  await l.win.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click()
  await l.win.getByRole('tab', { name: 'About and Privacy' }).click()
  const version = await l.app.evaluate(({ app }) => app.getVersion())
  await expect(l.win.getByText(`Version ${version}`)).toBeVisible()
  await expect(l.win.getByText(/Your recordings stay on this PC/)).toBeVisible()
  await l.win.getByRole('button', { name: 'View licenses' }).click()
  await expect(l.win.getByRole('dialog')).toContainText('GNU GENERAL PUBLIC LICENSE')
  await quit(l.app)
})
