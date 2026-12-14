// One page serves every window; the URL's #route says which. Each route loads only the
// code it needs, so small windows (the recorder, the toolbar) stay small.
async function boot(): Promise<void> {
  // Outside Electron (the UI preview), install an in-memory stand-in for the preload API.
  if (!('nova' in window)) await import('./mock').then((m) => m.installMock())

  const route = window.location.hash.replace(/^#\/?/, '')
  if (route.startsWith('recorder')) {
    // The hidden recording engine: no React, no styles.
    const { startRecorderHost } = await import('./recorder/host')
    await startRecorderHost()
    return
  }
  const { renderUi } = await import('./ui')
  await renderUi(route)
}

void boot()
