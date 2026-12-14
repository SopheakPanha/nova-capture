import type { AreaRect, DisplayInfo, NovaApi } from '../shared/types'

export interface AreaInit {
  mode: 'pick' | 'frame'
  display: DisplayInfo
  area: AreaRect | null
}

declare global {
  interface Window {
    nova: NovaApi
    novaArea?: {
      getInit(): Promise<AreaInit | null>
      result(rect: AreaRect | null): void
    }
  }
}
