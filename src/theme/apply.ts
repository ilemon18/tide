import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  cssVars,
  DEFAULT_APPEARANCE,
  DEFAULT_DARK_THEME,
  DEFAULT_THEME,
  paletteFor,
  type Palette,
  type ThemeSelection,
} from './palettes'

export function systemPrefersDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true
}

let systemDark = systemPrefersDark()

/** Out-of-the-box appearance: follow the OS, Tide by day and Dark Modern by night */
export const DEFAULT_SELECTION: ThemeSelection = {
  mode: DEFAULT_APPEARANCE,
  light: DEFAULT_THEME,
  dark: DEFAULT_DARK_THEME,
}

let currentPalette: Palette = paletteFor(DEFAULT_SELECTION, systemDark)

export function activePalette(): Palette {
  return currentPalette
}

/** First-paint fallback: public/theme-boot.js reads this cache synchronously before the bundle */
const APPEARANCE_KEY = 'tide:appearance'

function paintColors(p: Palette) {
  return { theme: p.id, bg: p.ui.bg, fg: p.ui.fg, dark: p.dark }
}

function rememberAppearance(p: Palette, selection: ThemeSelection) {
  try {
    localStorage.setItem(
      APPEARANCE_KEY,
      JSON.stringify({
        ...paintColors(p),
        mode: selection.mode,
        alternate: selection.mode === 'system' ? paintColors(paletteFor(selection, !p.dark)) : undefined,
      }),
    )
  } catch {
    /* Cannot write in private mode; only the first-paint fallback is affected */
  }
}

function paint(p: Palette, selection: ThemeSelection) {
  const root = document.documentElement
  const vars = cssVars(p)
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v)
  root.dataset.theme = p.id
  // Tailwind's `dark:` variant keys off this: the palette id alone never says light/dark
  root.dataset.scheme = p.dark ? 'dark' : 'light'
  root.style.colorScheme = p.dark ? 'dark' : 'light'
  currentPalette = p
  rememberAppearance(p, selection)
}

/** Apply a theme: CSS variables + native window appearance + editor/terminal colors (handled by subscribers) */
export function applyTheme(selection: ThemeSelection): Palette {
  systemDark = systemPrefersDark()
  const p = paletteFor(selection, systemDark)
  paint(p, selection)
  // Make the macOS native title bar, scrollbars and traffic lights follow the theme.
  // In system mode the OS owns that appearance, so hand it back instead of pinning one side.
  getCurrentWindow()
    .setTheme(selection.mode === 'system' ? null : p.dark ? 'dark' : 'light')
    .catch(() => {})
  return p
}

/** UI font size: every --text-* token derives from --ui-fs */
export function applyUiFontSize(size: number) {
  document.documentElement.style.setProperty('--ui-fs', `${size}px`)
}

/** Base UI weight/style; emphasis tokens preserve their relative hierarchy. */
export function applyUiFontStyle(weight: number, italic: boolean) {
  const root = document.documentElement
  root.style.setProperty('--ui-font-weight', String(weight))
  root.style.setProperty('--ui-font-style', italic ? 'italic' : 'normal')
}

export function applyCodeFontStyle(weight: number, italic: boolean) {
  const root = document.documentElement
  root.style.setProperty('--code-font-weight', String(weight))
  root.style.setProperty('--code-font-style', italic ? 'italic' : 'normal')
}

/** Mono font: the CSS font-mono and the editor/terminal share one stack */
export function applyMonoFont(stack: string) {
  document.documentElement.style.setProperty('--font-mono', stack)
}

/** Code ligatures (== / => drawn as one glyph): off unless the setting turns them on */
export function applyLigatures(enabled: boolean) {
  const root = document.documentElement
  if (enabled) root.dataset.ligatures = 'on'
  else delete root.dataset.ligatures
}

/** Watch system appearance changes (only re-paints while the selection follows the OS) */
export function watchSystemTheme(
  getSelection: () => ThemeSelection,
  onChange: (p: Palette) => void,
) {
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
  if (!mq) return () => {}
  const handler = (e: MediaQueryListEvent) => {
    systemDark = e.matches
    if (getSelection().mode === 'system') {
      const p = applyTheme(getSelection())
      onChange(p)
    }
  }
  mq.addEventListener('change', handler)
  return () => mq.removeEventListener('change', handler)
}