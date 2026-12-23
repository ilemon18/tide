import { getCurrentWindow } from '@tauri-apps/api/window'

/**
 * Below this factor the window sits on a 1x display (an external 1080p monitor, Windows at 125%).
 * A 12–13px mono glyph then has only 12–13 device pixels: stems collapse to one faint pixel and text
 * looks much thinner than on a Retina screen.
 */
const LOW_DPI = 1.5
/** Must match `.splitter-v` / `.splitter-h` (both 4px) in styles/index.css. */
const SPLITTER_TRACK_PX = 4
/** Additive glyph weight on 1x displays; saved UI/code weights stay untouched. */
export const LOW_DPI_UI_WEIGHT_BOOST = 50
export const LOW_DPI_CODE_WEIGHT_BOOST = 40

export type DisplayMetrics = {
  dpr: number
  low: boolean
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
  return { dpr, low: dpr < LOW_DPI, hairline: round(hairline), splitterLineOffset: round(splitterLineOffset) }
}

const initialFactor = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
let current = displayMetrics(initialFactor)
let low = current.low
let started = false
const listeners = new Set<(low: boolean) => void>()

/** True when the window is on a display whose pixel density needs heavier glyphs */
export function isLowDpi(): boolean {
  return low
}

/** Subscribe to low/high DPI changes (window dragged between a Retina and a 1x screen) */
export function onLowDpiChange(listener: (low: boolean) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function paint(next: DisplayMetrics) {
  const root = document.documentElement
  root.dataset.lowDpi = next.low ? 'true' : 'false'
  root.style.setProperty('--dpr', String(next.dpr))
  root.style.setProperty('--hairline', `${next.hairline}px`)
  root.style.setProperty('--splitter-line-offset', `${next.splitterLineOffset}px`)
  root.style.setProperty('--ui-low-dpi-weight-boost', next.low ? String(LOW_DPI_UI_WEIGHT_BOOST) : '0')
  root.style.setProperty('--code-low-dpi-weight-boost', next.low ? String(LOW_DPI_CODE_WEIGHT_BOOST) : '0')
}

function publish(factor: number) {
  const next = displayMetrics(factor)
  current = next
  paint(next)
  if (next.low === low) return
  low = next.low
  for (const listener of listeners) listener(next.low)
}

/** Track the display the window is currently on; call once at boot */
export function watchDisplayScale(): void {
  if (started) return
  started = true

  const readDpr = () => window.devicePixelRatio || current.dpr
  // Same breakpoint as the stylesheet; its change event fires when the window crosses displays
  const retina = window.matchMedia(`(min-resolution: ${LOW_DPI}dppx)`)
  retina.addEventListener('change', () => publish(readDpr()))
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
