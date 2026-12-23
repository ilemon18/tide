import { useSyncExternalStore } from 'react'
import { isLowDpi, onLowDpiChange } from './displayScale'

/** Re-render when the window moves between low- and high-DPI displays. */
export function useLowDpi(): boolean {
  return useSyncExternalStore(onLowDpiChange, isLowDpi, isLowDpi)
}
