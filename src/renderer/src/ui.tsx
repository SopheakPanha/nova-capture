import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

/** Renders the app, the floating toolbar or the area picker, depending on the route. */
export async function renderUi(route: string): Promise<void> {
  const root = createRoot(document.getElementById('root')!)

  if (route.startsWith('toolbar')) {
    document.documentElement.classList.add('transparent')
    const { ToolbarApp } = await import('./toolbar/ToolbarApp')
    root.render(
      <StrictMode>
        <ToolbarApp />
      </StrictMode>
    )
    return
  }
  if (route.startsWith('area')) {
    document.documentElement.classList.add('transparent')
    const { AreaApp } = await import('./area/AreaApp')
    root.render(
      <StrictMode>
        <AreaApp />
      </StrictMode>
    )
    return
  }

  const [{ App }, { SettingsProvider, NavProvider }] = await Promise.all([import('./App'), import('./state')])
  const settings = await window.nova.settings.get()
  root.render(
    <StrictMode>
      <SettingsProvider initial={settings}>
        <NavProvider>
          <App />
        </NavProvider>
      </SettingsProvider>
    </StrictMode>
  )
}
