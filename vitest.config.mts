// Unit + integration tests: `npm test`. End-to-end tests use Playwright: `npm run test:e2e`.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)) } },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
    // Integration tests run the real bundled ffmpeg, which takes a few seconds per file.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Code that needs a real browser or Electron (the compositor, windows, IPC) is covered by the
    // end-to-end tests instead, so it is left out of the unit coverage numbers.
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: [
        'src/shared/**/*.ts',
        'src/main/ffmpeg.ts',
        'src/main/library.ts',
        'src/main/settings.ts',
        'src/main/protocol.ts',
        'src/renderer/src/lib/**/*.ts'
      ]
    }
  }
})
