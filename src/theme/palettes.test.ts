import { describe, expect, it } from 'vitest'
import {
  DEFAULT_APPEARANCE,
  DEFAULT_DARK_THEME,
  DEFAULT_THEME,
  NEUTRAL_LIGHT_SURFACES,
  NEUTRAL_LIGHT_THEME_IDS,
  cssVars,
  isNeutralLightTheme,
  normalizeThemeSlot,
  paletteFor,
  paletteForId,
  palettes,
  themeIdsFor,
  themeSide,
  type Palette,
  type ThemeId,
} from './palettes'

/**
 * These are the values Tide consumes from each upstream theme. Keep the source/version list in
 * palettes.ts in sync when refreshing a palette.
 */
const expected: Partial<
  Record<
    ThemeId,
    {
      ui?: Partial<Palette['ui']>
      syntax?: Partial<Palette['syntax']>
      terminal?: Partial<Palette['terminal']>
    }
  >
> = {
  'dark-modern': {
    ui: {
      panelAlt: '#313131',
      activityBar: '#181818',
      titleBar: '#181818',
      tabBar: '#181818',
      statusBar: '#181818',
    },
    syntax: { keyword: '#569cd6', keywordControl: '#c586c0', constant: '#569cd6' },
  },
  'light-modern': {
    ui: {
      muted: '#616161',
      selection: '#add6ff',
    },
    syntax: {
      keyword: '#0000ff',
      keywordControl: '#af00db',
      constant: '#0000ff',
      property: '#001080',
      invalid: '#cd3131',
    },
  },
  light: {
    ui: { fg: '#000000', accent: '#007acc', selection: '#add6ff' },
    syntax: { keywordControl: '#af00db', constant: '#0000ff', property: '#001080' },
    terminal: { green: '#00bc00', brightGreen: '#14ce14', brightWhite: '#a5a5a5' },
  },
  monokai: {
    ui: { panelAlt: '#414339', hover: '#3e3d32', active: '#75715e', statusBar: '#414339' },
    syntax: { comment: '#88846f', invalid: '#f44747' },
    terminal: {
      black: '#333333',
      red: '#c4265e',
      green: '#86b42b',
      brightYellow: '#e2e22e',
      brightBlue: '#819aff',
      brightCyan: '#66d9ef',
    },
  },
  'solarized-dark': {
    ui: {
      panel: '#00212b',
      panelAlt: '#003847',
      fg: '#839496',
      activityBar: '#003847',
      tabBar: '#004052',
      statusBar: '#00212b',
    },
    syntax: {
      type: '#cb4b16',
      variable: '#268bd2',
      operator: '#839496',
      attribute: '#93a1a1',
    },
    terminal: {
      foreground: '#839496',
      brightBlack: '#002b36',
      brightGreen: '#586e75',
      brightYellow: '#657b83',
      brightBlue: '#839496',
      brightCyan: '#93a1a1',
    },
  },
  'solarized-light': {
    ui: {
      panelAlt: '#ddd6c1',
      fg: '#657b83',
      activityBar: '#ddd6c1',
      tabBar: '#d9d2c2',
      statusBar: '#eee8d5',
    },
    syntax: { type: '#cb4b16', operator: '#839496', attribute: '#93a1a1' },
    terminal: { foreground: '#657b83', black: '#073642', brightBlack: '#002b36' },
  },
  dracula: {
    ui: {
      muted: '#6272a4',
      warning: '#ffb86c',
      activityBar: '#343746',
      titleBar: '#21222c',
      tabBar: '#191a21',
      statusBar: '#191a21',
    },
    syntax: { operator: '#f8f8f2', property: '#f8f8f2' },
  },
  'dracula-soft': {
    ui: {
      bg: '#282a36',
      panel: '#262626',
      muted: '#7b7f8b',
      accent: '#bf9eee',
      titleBar: '#262626',
      statusBar: '#191a21',
    },
    syntax: { keyword: '#f286c4', string: '#e7ee98', type: '#97e1f1' },
    terminal: { green: '#62e884', brightBlack: '#7b7f8b' },
  },
  'one-dark': {
    ui: {
      panelAlt: '#1d1f23',
      muted: '#495162',
      active: '#2c313a',
      tabBar: '#21252b',
      statusBar: '#21252b',
    },
    syntax: { comment: '#7f848e', property: '#e06c75', invalid: '#f44747' },
    terminal: { black: '#3f4451', red: '#e05561', green: '#8cc265', brightWhite: '#e6e6e6' },
  },
  'github-dark': {
    ui: {
      panel: '#010409',
      fg: '#e6edf3',
      accent: '#1f6feb',
      activityBar: '#0d1117',
      tabBar: '#010409',
      statusBar: '#0d1117',
    },
    syntax: { type: '#7ee787', variable: '#e6edf3', property: '#e6edf3', invalid: '#ffa198' },
    terminal: { foreground: '#e6edf3', cursor: '#2f81f7', brightWhite: '#ffffff' },
  },
  'github-light': {
    ui: {
      selection: '#add6ff',
    },
    syntax: { type: '#116329', variable: '#1f2328', property: '#1f2328', invalid: '#82071e' },
    terminal: { foreground: '#1f2328', selectionBackground: '#add6ff' },
  },
  nord: {
    ui: {
      panel: '#2e3440',
      panelAlt: '#3b4252',
      border: '#3b4252',
      muted: '#4c566a',
      activityBar: '#2e3440',
      statusBar: '#3b4252',
    },
    syntax: { property: '#d8dee9' },
  },
  'tokyo-night': {
    ui: {
      panelAlt: '#14141b',
      border: '#101014',
      fg: '#a9b1d6',
      muted: '#515670',
      activityBar: '#16161e',
      tabBar: '#16161e',
      statusBar: '#16161e',
    },
    syntax: {
      comment: '#51597d',
      type: '#0db9d7',
      punctuation: '#a9b1d6',
      attribute: '#bb9af7',
      invalid: '#ff5370',
    },
    terminal: {
      background: '#16161e',
      foreground: '#787c99',
      green: '#73daca',
      white: '#787c99',
      brightWhite: '#acb0d0',
    },
  },
  'catppuccin-mocha': {
    ui: {
      border: '#585b70',
      hover: '#252535',
      activityBar: '#11111b',
      tabBar: '#11111b',
      statusBar: '#11111b',
    },
    syntax: {
      comment: '#9399b2',
      operator: '#94e2d5',
      tag: '#89b4fa',
      attribute: '#f9e2af',
      property: '#cdd6f4',
      heading: '#f38ba8',
    },
    terminal: { brightRed: '#f37799', brightGreen: '#89d88b', brightWhite: '#bac2de' },
  },
  'catppuccin-latte': {
    ui: {
      border: '#acb0be',
      hover: '#d9dce4',
      activityBar: '#dce0e8',
      tabBar: '#dce0e8',
      statusBar: '#dce0e8',
    },
    syntax: {
      comment: '#7c7f93',
      operator: '#179299',
      tag: '#1e66f5',
      attribute: '#df8e1d',
      property: '#4c4f69',
      heading: '#d20f39',
    },
    terminal: { brightRed: '#de293e', brightGreen: '#49af3d', brightWhite: '#bcc0cc' },
  },
  'gruvbox-dark': {
    ui: { panel: '#282828', active: '#32302f', statusBar: '#282828' },
    syntax: {
      function: '#fabd2f',
      variable: '#83a598',
      tag: '#8ec07c',
      property: '#689d6a',
      heading: '#fe8019',
      invalid: '#cc241d',
    },
    terminal: { black: '#3c3836' },
  },
  'rose-pine': {
    ui: { panel: '#191724', panelAlt: '#232034', activityBar: '#191724', statusBar: '#191724' },
    syntax: {
      keyword: '#31748f',
      function: '#eb6f92',
      tag: '#9ccfd8',
      attribute: '#c4a7e7',
      property: '#e0def4',
    },
    terminal: { cursor: '#6e6a86', green: '#31748f', blue: '#9ccfd8' },
  },
  'rose-pine-dawn': {
    ui: { panel: '#faf4ed', panelAlt: '#f9f2ea', activityBar: '#faf4ed', statusBar: '#faf4ed' },
    syntax: {
      keyword: '#286983',
      function: '#b4637a',
      type: '#56949f',
      tag: '#56949f',
      attribute: '#907aa9',
    },
    terminal: { cursor: '#9893a5', black: '#f2e9e1' },
  },
  'one-light': {
    ui: {
      muted: '#9d9d9f',
      accent: '#526fff',
    },
    syntax: { property: '#e45649', heading: '#e45649' },
    terminal: { green: '#00bc00', brightGreen: '#14ce14', brightWhite: '#a5a5a5' },
  },
  'xcode-light': {
    ui: { selection: '#a4cdff' },
    syntax: {
      keyword: '#9b2393',
      comment: '#5d6c79',
      variable: '#326d74',
      attribute: '#815f03',
      heading: '#000000',
    },
    terminal: { cursor: '#000000' },
  },
}

describe('theme palettes', () => {
  it('keeps all theme ids and the default theme stable', () => {
    expect(DEFAULT_THEME).toBe('tide')
    expect(DEFAULT_DARK_THEME).toBe('dark-modern')
    expect(DEFAULT_APPEARANCE).toBe('system')
    expect(Object.keys(palettes)).toHaveLength(22)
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

  it('gives every neutral light theme the shared warm surface ramp', () => {
    expect([...NEUTRAL_LIGHT_THEME_IDS]).toEqual([
      'tide',
      'light-modern',
      'light',
      'github-light',
      'one-light',
      'xcode-light',
    ])

    for (const id of NEUTRAL_LIGHT_THEME_IDS) {
      const palette = palettes[id]
      const vars = cssVars(palette)
      expect(palette.group, id).toBe('light')
      expect(palette.ui.panel, id).toBe(NEUTRAL_LIGHT_SURFACES.panel)
      expect(palette.ui.panelAlt, id).toBe(NEUTRAL_LIGHT_SURFACES.neutral)
      expect(palette.ui.navigation, id).toBe('#ffffff')
      expect(palette.ui.popup, id).toBe('#ffffff')
      expect(palette.ui.activityBar, id).toBe('#ffffff')
      expect(palette.ui.titleBar, id).toBe(NEUTRAL_LIGHT_SURFACES.panel)
      expect(palette.ui.tabBar, id).toBe(NEUTRAL_LIGHT_SURFACES.panel)
      expect(palette.ui.statusBar, id).toBe(NEUTRAL_LIGHT_SURFACES.panel)
      expect(palette.ui.hover, id).toBe(NEUTRAL_LIGHT_SURFACES.neutral)
      expect(palette.ui.active, id).toBe(NEUTRAL_LIGHT_SURFACES.active)
      expect(cssVars(palette)['--c-navigation'], id).toBe('#ffffff')
      expect(cssVars(palette)['--c-popup'], id).toBe('#ffffff')
      expect(vars['--c-hover-soft'], id).toBe('color-mix(in srgb, #2c2c2a 4%, transparent)')
      expect(vars['--c-hover-strong'], id).toBe('color-mix(in srgb, #2c2c2a 7%, transparent)')
      expect(vars['--c-row-hover-solid'], id).toBe(NEUTRAL_LIGHT_SURFACES.neutral)
      expect(vars['--c-row-hover-on-bg'], id).toBe(NEUTRAL_LIGHT_SURFACES.neutral)
      expect(vars['--c-row-selected'], id).toBe(NEUTRAL_LIGHT_SURFACES.selected)
      expect(vars['--c-row-selected-inactive'], id).toBe(NEUTRAL_LIGHT_SURFACES.selected)
      expect(vars['--c-shell-canvas'], id).toBe(NEUTRAL_LIGHT_SURFACES.neutral)
      expect(vars['--c-checker'], id).toBe(NEUTRAL_LIGHT_SURFACES.neutral)
      expect(isNeutralLightTheme(id), id).toBe(true)
    }

    expect(palettes.tide.ui.selection).toBe(NEUTRAL_LIGHT_SURFACES.selected)
    expect(palettes['one-light'].ui.selection).toBe(NEUTRAL_LIGHT_SURFACES.selected)
    expect(palettes['light-modern'].ui.selection).toBe('#add6ff')
    expect(palettes.light.ui.selection).toBe('#add6ff')
    expect(palettes['github-light'].ui.selection).toBe('#add6ff')
    expect(palettes['xcode-light'].ui.selection).toBe('#a4cdff')

    const tintedLight = ['solarized-light', 'catppuccin-latte', 'rose-pine-dawn', 'eyecare'] as const
    for (const id of tintedLight) {
      const palette = palettes[id]
      expect(isNeutralLightTheme(id), id).toBe(false)
      expect(palette.ui.navigation, id).toBe(palette.ui.panel)
      expect(palette.ui.popup, id).toBe(palette.ui.panel)
      expect(palette.ui.activityBar, id).not.toBe('#ffffff')
    }

    for (const [id, palette] of Object.entries(palettes)) {
      if (palette.dark) {
        expect(palette.ui.navigation, id).toBe(palette.ui.panel)
        expect(palette.ui.popup, id).toBe(palette.ui.panel)
      }
    }
  })

  it('keeps palette-derived surface states outside neutral light themes unchanged', () => {
    for (const palette of Object.values(palettes)) {
      if (isNeutralLightTheme(palette.id)) continue
      const vars = cssVars(palette)
      expect(vars['--c-hover-soft'], palette.id)
        .toBe(`color-mix(in srgb, ${palette.ui.fg} 6%, transparent)`)
      expect(vars['--c-hover-strong'], palette.id)
        .toBe(`color-mix(in srgb, ${palette.ui.fg} 10%, transparent)`)
      expect(vars['--c-row-hover-solid'], palette.id)
        .toBe(`color-mix(in srgb, ${palette.ui.fg} 6%, ${palette.ui.panel})`)
      expect(vars['--c-row-hover-on-bg'], palette.id)
        .toBe(`color-mix(in srgb, ${palette.ui.fg} 6%, ${palette.ui.bg})`)
      expect(vars['--c-row-selected'], palette.id)
        .toBe(`color-mix(in srgb, ${palette.ui.accent} 18%, ${palette.ui.panel})`)
      expect(vars['--c-row-selected-inactive'], palette.id)
        .toBe(`color-mix(in srgb, ${palette.ui.fg} 7%, ${palette.ui.panel})`)
      expect(vars['--c-shell-canvas'], palette.id).toBe(
        palette.dark
          ? `color-mix(in srgb, black 18%, ${palette.ui.bg})`
          : `color-mix(in srgb, ${palette.ui.fg} 4%, ${palette.ui.bg})`,
      )
      expect(vars['--c-checker'], palette.id)
        .toBe(`color-mix(in srgb, ${palette.ui.fg} 7%, transparent)`)
    }
  })

  it('keeps agent conversation blocks airy in light themes and preserves dark panel hierarchy', () => {
    for (const palette of Object.values(palettes)) {
      const vars = cssVars(palette)
      if (palette.dark) {
        expect(vars['--c-agent-block'], palette.id).toBe(palette.ui.panelAlt)
        expect(vars['--c-agent-field'], palette.id).toBe(palette.ui.panel)
      } else {
        expect(vars['--c-agent-block'], palette.id)
          .toBe(`color-mix(in srgb, ${palette.ui.panelAlt} 35%, ${palette.ui.bg})`)
        expect(vars['--c-agent-field'], palette.id)
          .toBe(`color-mix(in srgb, ${palette.ui.panel} 40%, ${palette.ui.bg})`)
      }
    }
  })

  it('keeps custom themes visually self-contained', () => {
    for (const id of ['tide', 'eyecare'] as const) {
      const p = palettes[id]
      expect(p.ui.navigation).toBe(id === 'tide' ? p.ui.bg : p.ui.panel)
      expect(p.ui.popup).toBe(id === 'tide' ? '#ffffff' : p.ui.panel)
      expect(p.ui.activityBar).toBe(id === 'tide' ? p.ui.bg : p.ui.panel)
      expect(p.ui.titleBar).toBe(p.ui.panel)
      expect(p.ui.tabBar).toBe(p.ui.panel)
      expect(p.ui.statusBar).toBe(p.ui.panel)
      expect(p.syntax.keywordControl).toBeTruthy()
      expect(p.syntax.constant).toBeTruthy()
    }
  })

  it.each(Object.entries(expected))('%s matches its upstream projection', (id, want) => {
    const p = palettes[id as ThemeId]
    expect(p.ui).toMatchObject(want.ui ?? {})
    expect(p.syntax).toMatchObject(want.syntax ?? {})
    expect(p.terminal).toMatchObject(want.terminal ?? {})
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
