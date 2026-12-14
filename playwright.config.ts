// End-to-end tests drive the real, built Nova Capture app: `npm run test:e2e`.
// On Linux they need a display; CI runs them under xvfb-run.
import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  // One app at a time: the tests share the screen, shortcuts and tray.
  workers: 1,
  fullyParallel: false,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  outputDir: 'test-results'
})
