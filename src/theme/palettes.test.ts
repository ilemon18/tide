import { describe, expect, it, vi } from 'vitest'
import {
  cssVars,
  DEFAULT_APPEARANCE,
  DEFAULT_DARK_THEME,
  DEFAULT_THEME,
  isNeutralLightTheme,
  normalizeThemeSlot,
  paletteFor,
  paletteForId,
  palettes,
  themeIdsFor,
  themeSide,
} from './palettes'

describe('theme palettes', () => {
  it('derives the activity rail from each theme’s navigation surfaces', () => {
    for (const palette of Object.values(palettes)) {
      const vars = cssVars(palette)
      const rail = vars['--c-activity-bar-surface']
      if (isNeutralLightTheme(palette.id)) {
        expect(rail).toBe(vars['--c-panel'])
        expect(rail).not.toBe(vars['--c-navigation'])
      } else if (palette.id.startsWith('one-ui-')) {
        expect(rail).toBe('var(--c-shell-canvas)')
        expect(vars['--c-shell-canvas']).not.toBe(vars['--c-navigation'])
      } else {
        expect(rail).toContain('color-mix(')
        expect(rail).toContain(vars['--c-navigation'])
      }
    }
  })

  it('keeps Liquid Glass highlights off vertical edges', async () => {
    // Vitest stubs stylesheet imports, including ?raw.
    const fs = await vi.importActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('node:fs')
    const glassCss = fs.readFileSync('src/styles/liquid-glass.css', 'utf8')
    expect(glassCss).toContain('.tide-nav-block')
    expect(glassCss).not.toMatch(
      /linear-gradient\(\s*(?:90deg|270deg|to right|to left)\s*,[^;]*?var\(--glass-highlight\)/i,
    )
    expect(glassCss).not.toMatch(/inset\s+[^;]*?var\(--glass-highlight\)/i)
  })

  it('keeps all theme ids and the default theme stable', () => {
    expect(DEFAULT_THEME).toBe('tide')
    expect(DEFAULT_DARK_THEME).toBe('dark-modern')
    expect(DEFAULT_APPEARANCE).toBe('system')
    expect(Object.keys(palettes)).toHaveLength(26)
  })

  it.each(['liquid-glass-light', 'liquid-glass-dark', 'one-ui-9-light', 'one-ui-9-dark'] as const)(
    'keeps %s reading surfaces opaque and aligned', id => {
      const p = palettes[id]
      expect(themeIdsFor(p.dark ? 'dark' : 'light')).toContain(p.id)
      expect(p.labelKey).toBeDefined()
      expect(p.terminal.background).toBe(p.ui.bg)
      expect(p.terminal.foreground).toBe(p.ui.fg)
      expect(p.terminal.selectionBackground).toBe(p.ui.selection)
    },
  )

  it.each([
    ['one-ui-9-light', '#f2f2f7', '#ffffff', '#e1efff'],
    ['one-ui-9-dark', '#000000', '#171717', '#192d49'],
  ] as const)('separates the %s canvas, cards and selected rows', (id, canvas, card, selected) => {
    expect(cssVars(palettes[id])).toMatchObject({
      '--c-shell-canvas': canvas, '--c-panel': card, '--c-row-selected': selected,
    })
  })

  it('offers every palette through the slot it belongs to', () => {
    const lightSlots = themeIdsFor('light')
    const darkSlots = themeIdsFor('dark')
    expect(lightSlots).toContain('tide')
    // Eye care is a light theme, so it must be selectable as the day palette
    expect(lightSlots).toContain('eyecare')
    expect(darkSlots).toContain('dark-modern')
    expect([...lightSlots, ...darkSlots].sort()).toEqual(Object.keys(palettes).sort())
    for (const id of lightSlots) expect(palettes[id].dark).toBe(false)
    for (const id of darkSlots) expect(palettes[id].dark).toBe(true)
  })

  it('resolves the painted palette from the mode and the matching slot', () => {
    const selection = { mode: 'system' as const, light: 'github-light', dark: 'nord' }
    expect(paletteFor(selection, false).id).toBe('github-light')
    expect(paletteFor(selection, true).id).toBe('nord')
    // A pinned mode ignores the system side
    expect(paletteFor({ ...selection, mode: 'light' }, true).id).toBe('github-light')
    expect(paletteFor({ ...selection, mode: 'dark' }, false).id).toBe('nord')
  })

  it('falls back to the side default for unknown and misfiled slot ids', () => {
    // Unknown id from a newer build: still paint something of the right brightness
    expect(paletteFor({ mode: 'light', light: 'future-theme', dark: 'nord' }, false).id).toBe('tide')
    expect(paletteFor({ mode: 'dark', light: 'tide', dark: 'future-theme' }, true).id).toBe('dark-modern')
    // A dark palette in the day slot would turn day mode dark, so it normalizes away
    expect(normalizeThemeSlot('dracula', 'light')).toBe('tide')
    expect(normalizeThemeSlot('dracula-soft', 'light')).toBe('tide')
    expect(normalizeThemeSlot('dracula-soft', 'dark')).toBe('dracula-soft')
    expect(normalizeThemeSlot('tide', 'dark')).toBe('dark-modern')
    expect(normalizeThemeSlot('', 'light')).toBe('tide')
    expect(normalizeThemeSlot(undefined, 'dark')).toBe('dark-modern')
  })

  it('knows which side a stored palette paints', () => {
    expect(themeSide('tide')).toBe('light')
    expect(themeSide('eyecare')).toBe('light')
    expect(themeSide('nord')).toBe('dark')
    expect(themeSide('dracula-soft')).toBe('dark')
    expect(themeSide('future-theme')).toBeUndefined()
  })

  it('looks a stored palette up without throwing on a newer build id', () => {
    expect(paletteForId('nord').id).toBe('nord')
    expect(paletteForId('eyecare', 'light').id).toBe('eyecare')
    // Unknown id falls back to the side default rather than throwing while rendering a label
    expect(paletteForId('future-theme', 'light').id).toBe('tide')
    expect(paletteForId('future-theme', 'dark').id).toBe('dark-modern')
  })

  it('gives every official terminal a complete ANSI palette', () => {
    const ansi = [
      'black',
      'red',
      'green',
      'yellow',
      'blue',
      'magenta',
      'cyan',
      'white',
      'brightBlack',
      'brightRed',
      'brightGreen',
      'brightYellow',
      'brightBlue',
      'brightMagenta',
      'brightCyan',
      'brightWhite',
    ] as const
    for (const p of Object.values(palettes)) {
      for (const key of [...ansi, 'background', 'foreground', 'cursor', 'selectionBackground'] as const) {
        expect(p.terminal[key], `${p.id}.${key}`).toMatch(/^#[0-9a-f]{6}$/i)
      }
    }
  })
})
