import { getCurrentWindow } from '@tauri-apps/api/window'

/** Trigger a DPR refresh when the window crosses common display-scale boundaries. */
const SCALE_PROBE = '(min-resolution: 1.5dppx)'
/** Must match `.splitter-v` / `.splitter-h` (both 4px) in styles/index.css. */
const SPLITTER_TRACK_PX = 4

export type DisplayMetrics = {
  dpr: number
  /** 1 CSS px on integer scales; exactly one device pixel on fractional scales (e.g. 1.25, 1.5) */
  hairline: number
  /** Device-pixel-aligned start of a hairline inside the 4px splitter track */
  splitterLineOffset: number
}

const round = (value: number) => Math.round(value * 10000) / 10000

export function displayMetrics(factor: number): DisplayMetrics {
  const dpr = Number.isFinite(factor) && factor > 0 ? factor : 1
  // Fractional scale factors map a 1 CSS px border onto 1.25/1.5 device pixels, which the compositor
  // spreads over two pixels and reads as a soft grey line. Use one device pixel there instead.
  const hairline = Number.isInteger(dpr) ? 1 : 1 / dpr
  // Center the line in the track, but only on whole device pixels: an even-width track has no exact
  // center pixel, so a centered hairline would straddle two pixels. Half a device pixel off-center is invisible.
  const lineDevices = hairline * dpr
  const splitterLineOffset = Math.floor((SPLITTER_TRACK_PX * dpr - lineDevices) / 2) / dpr
  return { dpr, hairline: round(hairline), splitterLineOffset: round(splitterLineOffset) }
}

const initialFactor = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
let current = displayMetrics(initialFactor)
let started = false

function paint(next: DisplayMetrics) {
  const root = document.documentElement
  root.style.setProperty('--dpr', String(next.dpr))
  root.style.setProperty('--hairline', `${next.hairline}px`)
  root.style.setProperty('--splitter-line-offset', `${next.splitterLineOffset}px`)
}

function publish(factor: number) {
  const next = displayMetrics(factor)
  current = next
  paint(next)
}

/** Track the display the window is currently on; call once at boot */
export function watchDisplayScale(): void {
  if (started) return
  started = true

  const readDpr = () => window.devicePixelRatio || current.dpr
  const probe = window.matchMedia(SCALE_PROBE)
  probe.addEventListener('change', () => publish(readDpr()))
  publish(readDpr())

  try {
    const win = getCurrentWindow()
    void win
      .scaleFactor()
      .then((factor) => publish(factor))
      .catch(() => {})
    void win
      .onScaleChanged(({ payload }) => publish(payload.scaleFactor))
      .catch(() => {})
  } catch {
    /* Plain browser dev server: matchMedia already follows the display */
  }
}
