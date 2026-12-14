import type { DeepPartial, Settings } from '@shared/types'
import type { Route } from '../state'
import { recorder } from './client'

/**
 * Starts recording with the remembered settings — the one-click path from
 * Home, the tray and the shortcut. Asks for a window or area first if needed.
 */
export async function quickStart(
  s: Settings,
  update: (p: DeepPartial<Settings>) => void,
  go: (r: Route) => void
): Promise<void> {
  if (s.capture.mode === 'window' && !s.capture.windowName) {
    go({ name: 'studio' })
    return
  }
  if (s.capture.mode === 'area' && !s.capture.area) {
    const displays = await window.nova.capture.displays()
    const displayId = s.capture.displayId || displays.find((d) => d.primary)?.id || displays[0]?.id || ''
    const area = await window.nova.capture.pickArea(displayId)
    if (!area) return
    update({ capture: { area, displayId: area.displayId } })
  }
  recorder.start()
}

export async function chooseArea(
  s: Settings,
  update: (p: DeepPartial<Settings>) => void
): Promise<boolean> {
  const displays = await window.nova.capture.displays()
  const displayId = s.capture.area?.displayId || s.capture.displayId || displays.find((d) => d.primary)?.id || displays[0]?.id || ''
  const area = await window.nova.capture.pickArea(displayId)
  if (!area) return false
  update({ capture: { area, displayId: area.displayId, mode: 'area' } })
  return true
}
