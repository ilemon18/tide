import type { MessageKey } from '../i18n'
import { graphLanePaletteCssVars } from './graphPalette'

export type ThemeId =
  | 'dark-modern'
  | 'light-modern'
  | 'dracula'
  | 'dracula-soft'
  | 'one-dark'
  | 'monokai'
  | 'github-dark'
  | 'nord'
  | 'solarized-dark'
  | 'tokyo-night'
  | 'catppuccin-mocha'
  | 'gruvbox-dark'
  | 'rose-pine'
  | 'light'
  | 'github-light'
  | 'solarized-light'
  | 'one-light'
  | 'catppuccin-latte'
  | 'rose-pine-dawn'
  | 'xcode-light'
  | 'eyecare'
  | 'tide'
  | 'liquid-glass-light'
  | 'one-ui-9-light'
  | 'liquid-glass-dark'
  | 'one-ui-9-dark'

/** Appearance mode: follow the OS day/night switch, or pin one side */
export type AppearanceMode = 'system' | 'light' | 'dark'

export const APPEARANCE_MODES = ['system', 'light', 'dark'] as const satisfies readonly AppearanceMode[]

export function isAppearanceMode(value: unknown): value is AppearanceMode {
  return typeof value === 'string' && (APPEARANCE_MODES as readonly string[]).includes(value)
}

export type SyntaxColors = {
  keyword: string
  keywordControl: string
  string: string
  number: string
  constant: string
  comment: string
  function: string
  type: string
  variable: string
  operator: string
  punctuation: string
  tag: string
  attribute: string
  property: string
  heading: string
  invalid: string
}

export type TerminalColors = {
  background: string
  foreground: string
  cursor: string
  selectionBackground: string
  black: string
  red: string
  green: string
  yellow: string
  blue: string
  magenta: string
  cyan: string
  white: string
  brightBlack: string
  brightRed: string
  brightGreen: string
  brightYellow: string
  brightBlue: string
  brightMagenta: string
  brightCyan: string
  brightWhite: string
}

export type Palette = {
  id: ThemeId
  label: string
  /** Catalog key: takes precedence over label when translated */
  labelKey?: MessageKey
  hint: string
  group: 'dark' | 'light' | 'eyecare'
  dark: boolean
  ui: {
    bg: string
    panel: string
    panelAlt: string
    navigation: string
    popup: string
    border: string
    fg: string
    muted: string
    accent: string
    accentFg: string
    hover: string
    active: string
    selection: string
    success: string
    warning: string
    danger: string
    activityBar: string
    titleBar: string
    tabBar: string
    statusBar: string
    tab: string
    shadow: string
  }
  syntax: SyntaxColors
  terminal: TerminalColors
}

type UiSpec = {
  bg: string
  panel: string
  panelAlt: string
  navigation?: string
  popup?: string
  border: string
  fg: string
  muted: string
  accent: string
  accentFg: string
  success: string
  warning: string
  danger: string
  selection?: string
  hover?: string
  active?: string
  activityBar?: string
  titleBar?: string
  tabBar?: string
  statusBar?: string
}

/** Neutral light themes share app-owned UI surfaces while keeping their upstream accents and content colors. */
export const NEUTRAL_LIGHT_THEME_IDS = [
  'tide',
  'light-modern',
  'light',
  'github-light',
  'one-light',
  'xcode-light',
] as const satisfies readonly ThemeId[]

/** Shared neutral surface ramp: white chrome, warm off-white panels, then restrained state fills. */
export const NEUTRAL_LIGHT_SURFACES = {
  chrome: '#ffffff',
  panel: '#fafaf8',
  neutral: '#f2f2f0',
  selected: '#eeeeec',
  active: '#ebebe8',
} as const

const NEUTRAL_LIGHT_THEME_SET: ReadonlySet<string> = new Set<string>(NEUTRAL_LIGHT_THEME_IDS)

export function isNeutralLightTheme(id: string): boolean {
  return NEUTRAL_LIGHT_THEME_SET.has(id)
}

const neutralLightUi = {
  panel: NEUTRAL_LIGHT_SURFACES.panel,
  panelAlt: NEUTRAL_LIGHT_SURFACES.neutral,
  navigation: NEUTRAL_LIGHT_SURFACES.chrome,
  popup: NEUTRAL_LIGHT_SURFACES.chrome,
  activityBar: NEUTRAL_LIGHT_SURFACES.chrome,
  titleBar: NEUTRAL_LIGHT_SURFACES.panel,
  tabBar: NEUTRAL_LIGHT_SURFACES.panel,
  statusBar: NEUTRAL_LIGHT_SURFACES.panel,
  hover: NEUTRAL_LIGHT_SURFACES.neutral,
  active: NEUTRAL_LIGHT_SURFACES.active,
} satisfies Partial<UiSpec>

function makeTheme(
  id: ThemeId,
  label: string,
  hint: string,
  group: Palette['group'],
  ui: UiSpec,
  syntax: SyntaxColors,
  terminal: TerminalColors,
  labelKey?: MessageKey,
): Palette {
  const dark = group === 'dark'
  return {
    id,
    label,
    labelKey,
    hint,
    group,
    dark,
    ui: {
      ...ui,
      navigation: ui.navigation ?? ui.panel,
      popup: ui.popup ?? ui.panel,
      hover: ui.hover ?? ui.panelAlt,
      active: ui.active ?? ui.border,
      selection: ui.selection ?? (dark ? '#3b3b6b' : '#cfe0ff'),
      activityBar: ui.activityBar ?? ui.panel,
      titleBar: ui.titleBar ?? ui.panel,
      tabBar: ui.tabBar ?? ui.panel,
      statusBar: ui.statusBar ?? ui.panel,
      tab: ui.bg,
      shadow: dark ? 'rgba(0,0,0,0.5)' : 'rgba(15,15,30,0.12)',
    },
    syntax,
    terminal,
  }
}

const dracula = makeTheme(
  'dracula',
  'Dracula',
  '官方紫调配色',
  'dark',
  {
    bg: '#282a36',
    panel: '#21222c',
    panelAlt: '#343746',
    border: '#44475a',
    fg: '#f8f8f2',
    muted: '#6272a4',
    accent: '#bd93f9',
    accentFg: '#21222c',
    success: '#50fa7b',
    warning: '#ffb86c',
    danger: '#ff5555',
    hover: '#343746',
    active: '#44475a',
    selection: '#44475a',
    activityBar: '#343746',
    titleBar: '#21222c',
    tabBar: '#191a21',
    statusBar: '#191a21',
  },
  {
    keyword: '#ff79c6',
    keywordControl: '#ff79c6',
    string: '#f1fa8c',
    number: '#bd93f9',
    constant: '#bd93f9',
    comment: '#6272a4',
    function: '#50fa7b',
    type: '#8be9fd',
    variable: '#f8f8f2',
    operator: '#f8f8f2',
    punctuation: '#f8f8f2',
    tag: '#ff79c6',
    attribute: '#50fa7b',
    property: '#f8f8f2',
    heading: '#bd93f9',
    invalid: '#ff5555',
  },
  {
    background: '#282a36',
    foreground: '#f8f8f2',
    cursor: '#f8f8f2',
    selectionBackground: '#44475a',
    black: '#21222c',
    red: '#ff5555',
    green: '#50fa7b',
    yellow: '#f1fa8c',
    blue: '#bd93f9',
    magenta: '#ff79c6',
    cyan: '#8be9fd',
    white: '#f8f8f2',
    brightBlack: '#6272a4',
    brightRed: '#ff6e6e',
    brightGreen: '#69ff94',
    brightYellow: '#ffffa5',
    brightBlue: '#d6acff',
    brightMagenta: '#ff92df',
    brightCyan: '#a4ffff',
    brightWhite: '#ffffff',
  },
)

/**
 * The official Soft variant shipped alongside the classic theme in the Dracula VS Code
 * extension (theme/dracula-soft.json, 2.25.1): same hues, lower contrast floor.
 */
const draculaSoft = makeTheme(
  'dracula-soft',
  'Dracula Soft',
  '官方柔和配色',
  'dark',
  {
    bg: '#282a36',
    panel: '#262626',
    panelAlt: '#343746',
    border: '#44475a',
    fg: '#f6f6f4',
    muted: '#7b7f8b',
    accent: '#bf9eee',
    accentFg: '#262626',
    success: '#62e884',
    warning: '#ffb86c',
    danger: '#ee6666',
    hover: '#343746',
    active: '#44475a',
    selection: '#44475a',
    activityBar: '#343746',
    titleBar: '#262626',
    tabBar: '#191a21',
    statusBar: '#191a21',
  },
  {
    keyword: '#f286c4',
    keywordControl: '#f286c4',
    string: '#e7ee98',
    number: '#bf9eee',
    constant: '#bf9eee',
    comment: '#7b7f8b',
    function: '#62e884',
    type: '#97e1f1',
    variable: '#f6f6f4',
    operator: '#f6f6f4',
    punctuation: '#f6f6f4',
    tag: '#f286c4',
    attribute: '#62e884',
    property: '#f6f6f4',
    heading: '#bf9eee',
    invalid: '#ee6666',
  },
  {
    background: '#282a36',
    foreground: '#f6f6f4',
    cursor: '#f6f6f4',
    selectionBackground: '#44475a',
    black: '#262626',
    red: '#ee6666',
    green: '#62e884',
    yellow: '#e7ee98',
    blue: '#bf9eee',
    magenta: '#f286c4',
    cyan: '#97e1f1',
    white: '#f6f6f4',
    brightBlack: '#7b7f8b',
    brightRed: '#f07c7c',
    brightGreen: '#78f09a',
    brightYellow: '#f6f6ae',
    brightBlue: '#d6b4f7',
    brightMagenta: '#f49dda',
    brightCyan: '#adf6f6',
    brightWhite: '#ffffff',
  },
)

const oneDark = makeTheme(
  'one-dark',
  'One Dark Pro',
  'Atom 经典深色',
  'dark',
  {
    bg: '#282c34',
    panel: '#21252b',
    panelAlt: '#1d1f23',
    border: '#3e4452',
    fg: '#abb2bf',
    muted: '#495162',
    accent: '#61afef',
    accentFg: '#ffffff',
    success: '#8cc265',
    warning: '#d19a66',
    danger: '#e05561',
    hover: '#2c313a',
    active: '#2c313a',
    selection: '#67769660',
    activityBar: '#282c34',
    titleBar: '#282c34',
    tabBar: '#21252b',
    statusBar: '#21252b',
  },
  {
    keyword: '#c678dd',
    keywordControl: '#c678dd',
    string: '#98c379',
    number: '#d19a66',
    constant: '#d19a66',
    comment: '#7f848e',
    function: '#61afef',
    type: '#e5c07b',
    variable: '#e06c75',
    operator: '#56b6c2',
    punctuation: '#abb2bf',
    tag: '#e06c75',
    attribute: '#d19a66',
    property: '#e06c75',
    heading: '#61afef',
    invalid: '#f44747',
  },
  {
    background: '#282c34',
    foreground: '#abb2bf',
    cursor: '#528bff',
    selectionBackground: '#41454e',
    black: '#3f4451',
    red: '#e05561',
    green: '#8cc265',
    yellow: '#d18f52',
    blue: '#4aa5f0',
    magenta: '#c162de',
    cyan: '#42b3c2',
    white: '#d7dae0',
    brightBlack: '#4f5666',
    brightRed: '#ff616e',
    brightGreen: '#a5e075',
    brightYellow: '#f0a45d',
    brightBlue: '#4dc4ff',
    brightMagenta: '#de73ff',
    brightCyan: '#4cd1e0',
    brightWhite: '#e6e6e6',
  },
)

const monokai = makeTheme(
  'monokai',
  'Monokai',
  'Sublime 经典',
  'dark',
  {
    bg: '#272822',
    panel: '#1e1f1c',
    panelAlt: '#414339',
    border: '#414339',
    fg: '#f8f8f2',
    muted: '#90908a',
    accent: '#a6e22e',
    accentFg: '#272822',
    success: '#a6e22e',
    warning: '#e6db74',
    danger: '#f92672',
    hover: '#3e3d32',
    active: '#75715e',
    selection: '#878b9180',
    activityBar: '#272822',
    titleBar: '#1e1f1c',
    tabBar: '#1e1f1c',
    statusBar: '#414339',
  },
  {
    keyword: '#f92672',
    keywordControl: '#f92672',
    string: '#e6db74',
    number: '#ae81ff',
    constant: '#ae81ff',
    comment: '#88846f',
    function: '#a6e22e',
    type: '#66d9ef',
    variable: '#f8f8f2',
    operator: '#f92672',
    punctuation: '#f8f8f2',
    tag: '#f92672',
    attribute: '#a6e22e',
    property: '#66d9ef',
    heading: '#a6e22e',
    invalid: '#f44747',
  },
  {
    background: '#272822',
    foreground: '#f8f8f2',
    cursor: '#f8f8f0',
    selectionBackground: '#575a5a',
    black: '#333333',
    red: '#c4265e',
    green: '#86b42b',
    yellow: '#b3b42b',
    blue: '#6a7ec8',
    magenta: '#8c6bc8',
    cyan: '#56adbc',
    white: '#e3e3dd',
    brightBlack: '#666666',
    brightRed: '#f92672',
    brightGreen: '#a6e22e',
    brightYellow: '#e2e22e',
    brightBlue: '#819aff',
    brightMagenta: '#ae81ff',
    brightCyan: '#66d9ef',
    brightWhite: '#f8f8f2',
  },
)

const githubDark = makeTheme(
  'github-dark',
  'GitHub Dark',
  'GitHub 深色',
  'dark',
  {
    bg: '#0d1117',
    panel: '#010409',
    panelAlt: '#0d1117',
    border: '#30363d',
    fg: '#e6edf3',
    muted: '#7d8590',
    accent: '#1f6feb',
    accentFg: '#ffffff',
    success: '#3fb950',
    warning: '#d29922',
    danger: '#f85149',
    hover: '#0c1015',
    active: '#2d3239',
    selection: '#264f78',
    activityBar: '#0d1117',
    titleBar: '#0d1117',
    tabBar: '#010409',
    statusBar: '#0d1117',
  },
  {
    keyword: '#ff7b72',
    keywordControl: '#ff7b72',
    string: '#a5d6ff',
    number: '#79c0ff',
    constant: '#79c0ff',
    comment: '#8b949e',
    function: '#d2a8ff',
    type: '#7ee787',
    variable: '#e6edf3',
    operator: '#ff7b72',
    punctuation: '#e6edf3',
    tag: '#7ee787',
    attribute: '#79c0ff',
    property: '#e6edf3',
    heading: '#1f6feb',
    invalid: '#ffa198',
  },
  {
    background: '#0d1117',
    foreground: '#e6edf3',
    cursor: '#2f81f7',
    selectionBackground: '#264f78',
    black: '#484f58',
    red: '#ff7b72',
    green: '#3fb950',
    yellow: '#d29922',
    blue: '#58a6ff',
    magenta: '#bc8cff',
    cyan: '#39c5cf',
    white: '#b1bac4',
    brightBlack: '#6e7681',
    brightRed: '#ffa198',
    brightGreen: '#56d364',
    brightYellow: '#e3b341',
    brightBlue: '#79c0ff',
    brightMagenta: '#d2a8ff',
    brightCyan: '#56d4dd',
    brightWhite: '#ffffff',
  },
)

const nord = makeTheme(
  'nord',
  'Nord',
  '北欧冷调',
  'dark',
  {
    bg: '#2e3440',
    panel: '#2e3440',
    panelAlt: '#3b4252',
    border: '#3b4252',
    fg: '#d8dee9',
    muted: '#4c566a',
    accent: '#88c0d0',
    accentFg: '#2e3440',
    success: '#a3be8c',
    warning: '#ebcb8b',
    danger: '#bf616a',
    hover: '#3b4252',
    active: '#434c5e',
    selection: '#434c5ecc',
    activityBar: '#2e3440',
    titleBar: '#2e3440',
    tabBar: '#2e3440',
    statusBar: '#3b4252',
  },
  {
    keyword: '#81a1c1',
    keywordControl: '#81a1c1',
    string: '#a3be8c',
    number: '#b48ead',
    constant: '#81a1c1',
    comment: '#616e88',
    function: '#88c0d0',
    type: '#8fbcbb',
    variable: '#d8dee9',
    operator: '#81a1c1',
    punctuation: '#eceff4',
    tag: '#81a1c1',
    attribute: '#8fbcbb',
    property: '#d8dee9',
    heading: '#88c0d0',
    invalid: '#bf616a',
  },
  {
    background: '#2e3440',
    foreground: '#d8dee9',
    cursor: '#d8dee9',
    selectionBackground: '#3f4758',
    black: '#3b4252',
    red: '#bf616a',
    green: '#a3be8c',
    yellow: '#ebcb8b',
    blue: '#81a1c1',
    magenta: '#b48ead',
    cyan: '#88c0d0',
    white: '#e5e9f0',
    brightBlack: '#4c566a',
    brightRed: '#bf616a',
    brightGreen: '#a3be8c',
    brightYellow: '#ebcb8b',
    brightBlue: '#81a1c1',
    brightMagenta: '#b48ead',
    brightCyan: '#8fbcbb',
    brightWhite: '#eceff4',
  },
)

const solarizedDark = makeTheme(
  'solarized-dark',
  'Solarized Dark',
  '低对比深色',
  'dark',
  {
    bg: '#002b36',
    panel: '#00212b',
    panelAlt: '#003847',
    border: '#2b2b4a',
    fg: '#839496',
    muted: '#586e75',
    accent: '#268bd2',
    accentFg: '#fdf6e3',
    success: '#859900',
    warning: '#b58900',
    danger: '#dc322f',
    hover: '#003846',
    active: '#005a6f',
    selection: '#274642',
    activityBar: '#003847',
    titleBar: '#002c39',
    tabBar: '#004052',
    statusBar: '#00212b',
  },
  {
    keyword: '#859900',
    keywordControl: '#859900',
    string: '#2aa198',
    number: '#d33682',
    constant: '#b58900',
    comment: '#586e75',
    function: '#268bd2',
    type: '#cb4b16',
    variable: '#268bd2',
    operator: '#839496',
    punctuation: '#839496',
    tag: '#268bd2',
    attribute: '#93a1a1',
    property: '#268bd2',
    heading: '#268bd2',
    invalid: '#dc322f',
  },
  {
    background: '#002b36',
    foreground: '#839496',
    cursor: '#d30102',
    selectionBackground: '#274642',
    black: '#073642',
    red: '#dc322f',
    green: '#859900',
    yellow: '#b58900',
    blue: '#268bd2',
    magenta: '#d33682',
    cyan: '#2aa198',
    white: '#eee8d5',
    brightBlack: '#002b36',
    brightRed: '#cb4b16',
    brightGreen: '#586e75',
    brightYellow: '#657b83',
    brightBlue: '#839496',
    brightMagenta: '#6c71c4',
    brightCyan: '#93a1a1',
    brightWhite: '#fdf6e3',
  },
)

/** VSCode default dark (Dark Modern): the factory palette of recent VSCode */
const darkModern = makeTheme(
  'dark-modern',
  'Dark Modern',
  'VSCode 默认深色',
  'dark',
  {
    bg: '#1f1f1f',
    panel: '#181818',
    panelAlt: '#313131',
    border: '#2b2b2b',
    fg: '#cccccc',
    muted: '#9d9d9d',
    accent: '#0078d4',
    accentFg: '#ffffff',
    success: '#89d185',
    warning: '#cca700',
    danger: '#f14c4c',
    hover: '#2a2d2e',
    active: '#37373d',
    selection: '#264f78',
    activityBar: '#181818',
    titleBar: '#181818',
    tabBar: '#181818',
    statusBar: '#181818',
  },
  {
    keyword: '#569cd6',
    keywordControl: '#c586c0',
    string: '#ce9178',
    number: '#b5cea8',
    constant: '#569cd6',
    comment: '#6a9955',
    function: '#dcdcaa',
    type: '#4ec9b0',
    variable: '#9cdcfe',
    operator: '#d4d4d4',
    punctuation: '#cccccc',
    tag: '#569cd6',
    attribute: '#9cdcfe',
    property: '#9cdcfe',
    heading: '#569cd6',
    invalid: '#f44747',
  },
  {
    background: '#1f1f1f',
    foreground: '#cccccc',
    cursor: '#aeafad',
    selectionBackground: '#264f78',
    black: '#000000',
    red: '#cd3131',
    green: '#0dbc79',
    yellow: '#e5e510',
    blue: '#2472c8',
    magenta: '#bc3fbc',
    cyan: '#11a8cd',
    white: '#e5e5e5',
    brightBlack: '#666666',
    brightRed: '#f14c4c',
    brightGreen: '#23d18b',
    brightYellow: '#f5f543',
    brightBlue: '#3b8eea',
    brightMagenta: '#d670d6',
    brightCyan: '#29b8db',
    brightWhite: '#e5e5e5',
  },
)

/** VSCode default light (Light Modern) */
const lightModern = makeTheme(
  'light-modern',
  'Light Modern',
  'VSCode 默认浅色',
  'light',
  {
    ...neutralLightUi,
    bg: '#ffffff',
    border: '#e5e5e5',
    fg: '#3b3b3b',
    muted: '#616161',
    accent: '#005fb8',
    accentFg: '#ffffff',
    success: '#388a34',
    warning: '#bf8803',
    danger: '#e51400',
    selection: '#add6ff',
  },
  {
    keyword: '#0000ff',
    keywordControl: '#af00db',
    string: '#a31515',
    number: '#098658',
    constant: '#0000ff',
    comment: '#008000',
    function: '#795e26',
    type: '#267f99',
    variable: '#001080',
    operator: '#000000',
    punctuation: '#3b3b3b',
    tag: '#800000',
    attribute: '#e50000',
    property: '#001080',
    heading: '#800000',
    invalid: '#cd3131',
  },
  {
    background: '#ffffff',
    foreground: '#3b3b3b',
    cursor: '#005fb8',
    selectionBackground: '#add6ff',
    black: '#000000',
    red: '#cd3131',
    green: '#00bc00',
    yellow: '#949800',
    blue: '#0451a5',
    magenta: '#bc05bc',
    cyan: '#0598bc',
    white: '#555555',
    brightBlack: '#666666',
    brightRed: '#cd3131',
    brightGreen: '#14ce14',
    brightYellow: '#b5ba00',
    brightBlue: '#0451a5',
    brightMagenta: '#bc05bc',
    brightCyan: '#0598bc',
    brightWhite: '#a5a5a5',
  },
)

const light = makeTheme(
  'light',
  'Light',
  '经典浅色',
  'light',
  {
    ...neutralLightUi,
    bg: '#ffffff',
    border: '#e5e5e5',
    fg: '#000000',
    muted: '#616161',
    accent: '#007acc',
    accentFg: '#ffffff',
    success: '#1a7f37',
    warning: '#9a6700',
    danger: '#cf222e',
    selection: '#add6ff',
  },
  {
    keyword: '#0000ff',
    keywordControl: '#af00db',
    string: '#a31515',
    number: '#098658',
    constant: '#0000ff',
    comment: '#008000',
    function: '#795e26',
    type: '#267f99',
    variable: '#001080',
    operator: '#000000',
    punctuation: '#000000',
    tag: '#800000',
    attribute: '#e50000',
    property: '#001080',
    heading: '#800000',
    invalid: '#cd3131',
  },
  {
    background: '#ffffff',
    foreground: '#3b3b3b',
    cursor: '#005fb8',
    selectionBackground: '#add6ff',
    black: '#000000',
    red: '#cd3131',
    green: '#00bc00',
    yellow: '#949800',
    blue: '#0451a5',
    magenta: '#bc05bc',
    cyan: '#0598bc',
    white: '#555555',
    brightBlack: '#666666',
    brightRed: '#cd3131',
    brightGreen: '#14ce14',
    brightYellow: '#b5ba00',
    brightBlue: '#0451a5',
    brightMagenta: '#bc05bc',
    brightCyan: '#0598bc',
    brightWhite: '#a5a5a5',
  },
)

/**
 * Tide default theme: plain white, like VS Code's Light. It anchors the shared neutral light surface ramp
 * (#f2f2f0 fills, #fafaf8 panels) with no decorative tint, no washes and no gradients. The accent #0a726e is
 * functional only (buttons, focus rings, badges, links), and selection is a neutral light grey. Syntax keeps
 * its blue → cyan → green scale (numbers #0a5a92, strings #0d6d7d, tags #1a7d4a).
 */
const tide = makeTheme(
  'tide',
  'Tide',
  'Tide 原生浅色（纯白 · 极简）',
  'light',
  {
    ...neutralLightUi,
    bg: '#ffffff',
    border: '#e5e5e5',
    fg: '#242424',
    muted: '#666666',
    accent: '#0a726e',
    accentFg: '#ffffff',
    success: '#1a7d4a',
    warning: '#8a6403',
    danger: '#c4374b',
    selection: NEUTRAL_LIGHT_SURFACES.selected,
  },
  {
    keyword: '#bb2f47',
    keywordControl: '#bb2f47',
    string: '#0d6d7d',
    number: '#0a5a92',
    constant: '#0a5a92',
    comment: '#737373',
    function: '#6f4ab8',
    type: '#9c5518',
    variable: '#242424',
    operator: '#4a5966',
    punctuation: '#45535f',
    tag: '#1a7d4a',
    attribute: '#0a5a92',
    property: '#0a5a92',
    heading: '#0a5a92',
    invalid: '#bb2f47',
  },
  {
    background: '#ffffff',
    foreground: '#242424',
    cursor: '#0a726e',
    selectionBackground: '#e4e8ea',
    black: '#242424',
    red: '#bb2f47',
    green: '#1a7d4a',
    yellow: '#8a6403',
    blue: '#0b6b8c',
    magenta: '#6f4ab8',
    cyan: '#0f7f8f',
    white: '#64727d',
    brightBlack: '#7d8b95',
    brightRed: '#d1475c',
    brightGreen: '#21965c',
    brightYellow: '#a2760f',
    brightBlue: '#2f8cb0',
    brightMagenta: '#8963d8',
    brightCyan: '#17909f',
    brightWhite: '#95a3ad',
  },
)

const githubLight = makeTheme(
  'github-light',
  'GitHub Light',
  'GitHub 浅色',
  'light',
  {
    ...neutralLightUi,
    bg: '#ffffff',
    border: '#d0d7de',
    fg: '#1f2328',
    muted: '#656d76',
    accent: '#0969da',
    accentFg: '#ffffff',
    success: '#1a7f37',
    warning: '#9a6700',
    danger: '#cf222e',
    selection: '#add6ff',
  },
  {
    keyword: '#cf222e',
    keywordControl: '#cf222e',
    string: '#0a3069',
    number: '#0550ae',
    constant: '#0550ae',
    comment: '#6e7781',
    function: '#8250df',
    type: '#116329',
    variable: '#1f2328',
    operator: '#cf222e',
    punctuation: '#1f2328',
    tag: '#116329',
    attribute: '#0550ae',
    property: '#1f2328',
    heading: '#0550ae',
    invalid: '#82071e',
  },
  {
    background: '#ffffff',
    foreground: '#1f2328',
    cursor: '#0969da',
    selectionBackground: '#add6ff',
    black: '#24292f',
    red: '#cf222e',
    green: '#116329',
    yellow: '#4d2d00',
    blue: '#0969da',
    magenta: '#8250df',
    cyan: '#1b7c83',
    white: '#6e7781',
    brightBlack: '#57606a',
    brightRed: '#a40e26',
    brightGreen: '#1a7f37',
    brightYellow: '#633c01',
    brightBlue: '#218bff',
    brightMagenta: '#a475f9',
    brightCyan: '#3192aa',
    brightWhite: '#8c959f',
  },
)

const solarizedLight = makeTheme(
  'solarized-light',
  'Solarized Light',
  '低对比浅色',
  'light',
  {
    bg: '#fdf6e3',
    panel: '#eee8d5',
    panelAlt: '#ddd6c1',
    border: '#ddd6c1',
    fg: '#657b83',
    muted: '#93a1a1',
    accent: '#268bd2',
    accentFg: '#fdf6e3',
    success: '#859900',
    warning: '#b58900',
    danger: '#dc322f',
    hover: '#eae0c0',
    active: '#dfca88',
    selection: '#eee8d5',
    activityBar: '#ddd6c1',
    titleBar: '#eee8d5',
    tabBar: '#d9d2c2',
    statusBar: '#eee8d5',
  },
  {
    keyword: '#859900',
    keywordControl: '#859900',
    string: '#2aa198',
    number: '#d33682',
    constant: '#b58900',
    comment: '#93a1a1',
    function: '#268bd2',
    type: '#cb4b16',
    variable: '#268bd2',
    operator: '#839496',
    punctuation: '#657b83',
    tag: '#268bd2',
    attribute: '#93a1a1',
    property: '#268bd2',
    heading: '#268bd2',
    invalid: '#dc322f',
  },
  {
    background: '#fdf6e3',
    foreground: '#657b83',
    cursor: '#657b83',
    selectionBackground: '#eee8d5',
    black: '#073642',
    red: '#dc322f',
    green: '#859900',
    yellow: '#b58900',
    blue: '#268bd2',
    magenta: '#d33682',
    cyan: '#2aa198',
    white: '#eee8d5',
    brightBlack: '#002b36',
    brightRed: '#cb4b16',
    brightGreen: '#586e75',
    brightYellow: '#657b83',
    brightBlue: '#839496',
    brightMagenta: '#6c71c4',
    brightCyan: '#93a1a1',
    brightWhite: '#fdf6e3',
  },
)

const eyecare = makeTheme(
  'eyecare',
  '护眼',
  '暖米色 · 低蓝光',
  'eyecare',
  {
    bg: '#f4f0e4',
    panel: '#ebe6d6',
    panelAlt: '#e1dbc8',
    border: '#d6cfb9',
    fg: '#2f3a33',
    muted: '#6f7a6b',
    accent: '#3f7d5e',
    accentFg: '#ffffff',
    success: '#2f7d55',
    warning: '#9a6b1f',
    danger: '#a8433f',
    hover: '#e8e2d1',
    active: '#e3dcc9',
    selection: '#cfe0ca',
  },
  {
    keyword: '#7a5a2e',
    keywordControl: '#7a5a2e',
    string: '#4a7a4a',
    number: '#9a5f2a',
    constant: '#9a5f2a',
    comment: '#98917c',
    function: '#3d6b8a',
    type: '#8a6a2a',
    variable: '#2f3a33',
    operator: '#5a7a6a',
    punctuation: '#6f7a6b',
    tag: '#a4563f',
    attribute: '#8a6a2a',
    property: '#44584a',
    heading: '#3d6b8a',
    invalid: '#a8433f',
  },
  {
    background: '#f4f0e4',
    foreground: '#2f3a33',
    cursor: '#3f7d5e',
    selectionBackground: '#cfe0ca',
    black: '#2f3a33',
    red: '#a8433f',
    green: '#3f7d5e',
    yellow: '#8a6a2a',
    blue: '#3d6b8a',
    magenta: '#7a5a7a',
    cyan: '#4a7a7a',
    white: '#6f7a6b',
    brightBlack: '#8d9384',
    brightRed: '#bf5450',
    brightGreen: '#4d9473',
    brightYellow: '#a37f36',
    brightBlue: '#4f81a3',
    brightMagenta: '#8f6f90',
    brightCyan: '#5c9090',
    brightWhite: '#2f3a33',
  },
  'theme.name.eyecare',
)

const tokyoNight = makeTheme(
  'tokyo-night',
  'Tokyo Night',
  '霓虹夜城',
  'dark',
  {
    bg: '#1a1b26',
    panel: '#16161e',
    panelAlt: '#14141b',
    border: '#101014',
    fg: '#a9b1d6',
    muted: '#515670',
    accent: '#7aa2f7',
    accentFg: '#1a1b26',
    success: '#9ece6a',
    warning: '#e0af68',
    danger: '#f7768e',
    hover: '#13131a',
    active: '#202330',
    selection: '#515c7e4d',
    activityBar: '#16161e',
    titleBar: '#16161e',
    tabBar: '#16161e',
    statusBar: '#16161e',
  },
  {
    keyword: '#bb9af7',
    keywordControl: '#bb9af7',
    string: '#9ece6a',
    number: '#ff9e64',
    constant: '#ff9e64',
    comment: '#51597d',
    function: '#7aa2f7',
    type: '#0db9d7',
    variable: '#c0caf5',
    operator: '#89ddff',
    punctuation: '#a9b1d6',
    tag: '#f7768e',
    attribute: '#bb9af7',
    property: '#73daca',
    heading: '#7aa2f7',
    invalid: '#ff5370',
  },
  {
    background: '#16161e',
    foreground: '#787c99',
    cursor: '#c0caf5',
    selectionBackground: '#282b3b',
    black: '#363b54',
    red: '#f7768e',
    green: '#73daca',
    yellow: '#e0af68',
    blue: '#7aa2f7',
    magenta: '#bb9af7',
    cyan: '#7dcfff',
    white: '#787c99',
    brightBlack: '#363b54',
    brightRed: '#f7768e',
    brightGreen: '#73daca',
    brightYellow: '#e0af68',
    brightBlue: '#7aa2f7',
    brightMagenta: '#bb9af7',
    brightCyan: '#7dcfff',
    brightWhite: '#acb0d0',
  },
)

const catppuccinMocha = makeTheme(
  'catppuccin-mocha',
  'Catppuccin Mocha',
  '柔和奶油深色',
  'dark',
  {
    bg: '#1e1e2e',
    panel: '#181825',
    panelAlt: '#313244',
    border: '#585b70',
    fg: '#cdd6f4',
    muted: '#7f849c',
    accent: '#cba6f7',
    accentFg: '#11111b',
    success: '#a6e3a1',
    warning: '#f9e2af',
    danger: '#f38ba8',
    hover: '#252535',
    active: '#313244',
    selection: '#9399b240',
    activityBar: '#11111b',
    titleBar: '#11111b',
    tabBar: '#11111b',
    statusBar: '#11111b',
  },
  {
    keyword: '#cba6f7',
    keywordControl: '#cba6f7',
    string: '#a6e3a1',
    number: '#fab387',
    constant: '#fab387',
    comment: '#9399b2',
    function: '#89b4fa',
    type: '#f9e2af',
    variable: '#cdd6f4',
    operator: '#94e2d5',
    punctuation: '#cdd6f4',
    tag: '#89b4fa',
    attribute: '#f9e2af',
    property: '#cdd6f4',
    heading: '#f38ba8',
    invalid: '#f38ba8',
  },
  {
    background: '#1e1e2e',
    foreground: '#cdd6f4',
    cursor: '#f5e0dc',
    selectionBackground: '#585b70',
    black: '#45475a',
    red: '#f38ba8',
    green: '#a6e3a1',
    yellow: '#f9e2af',
    blue: '#89b4fa',
    magenta: '#f5c2e7',
    cyan: '#94e2d5',
    white: '#a6adc8',
    brightBlack: '#585b70',
    brightRed: '#f37799',
    brightGreen: '#89d88b',
    brightYellow: '#ebd391',
    brightBlue: '#74a8fc',
    brightMagenta: '#f2aede',
    brightCyan: '#6bd7ca',
    brightWhite: '#bac2de',
  },
)

const gruvboxDark = makeTheme(
  'gruvbox-dark',
  'Gruvbox Dark',
  '复古暖调深色',
  'dark',
  {
    bg: '#282828',
    panel: '#282828',
    panelAlt: '#32302f',
    border: '#3c3836',
    fg: '#ebdbb2',
    muted: '#a89984',
    accent: '#fabd2f',
    accentFg: '#282828',
    success: '#98971a',
    warning: '#d79921',
    danger: '#fb4934',
    hover: '#32302f',
    active: '#32302f',
    selection: '#689d6a40',
    activityBar: '#282828',
    titleBar: '#282828',
    tabBar: '#282828',
    statusBar: '#282828',
  },
  {
    keyword: '#fb4934',
    keywordControl: '#fb4934',
    string: '#b8bb26',
    number: '#d3869b',
    constant: '#d3869b',
    comment: '#928374',
    function: '#fabd2f',
    type: '#fabd2f',
    variable: '#83a598',
    operator: '#8ec07c',
    punctuation: '#ebdbb2',
    tag: '#8ec07c',
    attribute: '#fabd2f',
    property: '#689d6a',
    heading: '#fe8019',
    invalid: '#cc241d',
  },
  {
    background: '#282828',
    foreground: '#ebdbb2',
    cursor: '#ebdbb2',
    selectionBackground: '#384539',
    black: '#3c3836',
    red: '#cc241d',
    green: '#98971a',
    yellow: '#d79921',
    blue: '#458588',
    magenta: '#b16286',
    cyan: '#689d6a',
    white: '#a89984',
    brightBlack: '#928374',
    brightRed: '#fb4934',
    brightGreen: '#b8bb26',
    brightYellow: '#fabd2f',
    brightBlue: '#83a598',
    brightMagenta: '#d3869b',
    brightCyan: '#8ec07c',
    brightWhite: '#ebdbb2',
  },
)

const rosePine = makeTheme(
  'rose-pine',
  'Rosé Pine',
  '低饱和玫瑰夜色',
  'dark',
  {
    bg: '#191724',
    panel: '#191724',
    panelAlt: '#232034',
    border: '#403d52',
    fg: '#e0def4',
    muted: '#908caa',
    accent: '#c4a7e7',
    accentFg: '#191724',
    success: '#9ccfd8',
    warning: '#f6c177',
    danger: '#eb6f92',
    hover: '#221f2e',
    active: '#2a2838',
    selection: '#6e6a8633',
    activityBar: '#191724',
    titleBar: '#191724',
    tabBar: '#191724',
    statusBar: '#191724',
  },
  {
    keyword: '#31748f',
    keywordControl: '#31748f',
    string: '#f6c177',
    number: '#ebbcba',
    constant: '#ebbcba',
    comment: '#6e6a86',
    function: '#eb6f92',
    type: '#9ccfd8',
    variable: '#e0def4',
    operator: '#31748f',
    punctuation: '#e0def4',
    tag: '#9ccfd8',
    attribute: '#c4a7e7',
    property: '#e0def4',
    heading: '#e0def4',
    invalid: '#eb6f92',
  },
  {
    background: '#191724',
    foreground: '#e0def4',
    cursor: '#6e6a86',
    selectionBackground: '#2a2838',
    black: '#26233a',
    red: '#eb6f92',
    green: '#31748f',
    yellow: '#f6c177',
    blue: '#9ccfd8',
    magenta: '#c4a7e7',
    cyan: '#ebbcba',
    white: '#e0def4',
    brightBlack: '#908caa',
    brightRed: '#eb6f92',
    brightGreen: '#31748f',
    brightYellow: '#f6c177',
    brightBlue: '#9ccfd8',
    brightMagenta: '#c4a7e7',
    brightCyan: '#ebbcba',
    brightWhite: '#e0def4',
  },
)

const oneLight = makeTheme(
  'one-light',
  'One Light',
  'Atom 经典浅色',
  'light',
  {
    ...neutralLightUi,
    bg: '#fafafa',
    border: '#dbdbdc',
    fg: '#383a42',
    muted: '#9d9d9f',
    accent: '#526fff',
    accentFg: '#ffffff',
    success: '#50a14f',
    warning: '#c18401',
    danger: '#e45649',
    selection: NEUTRAL_LIGHT_SURFACES.selected,
  },
  {
    keyword: '#a626a4',
    keywordControl: '#a626a4',
    string: '#50a14f',
    number: '#986801',
    constant: '#986801',
    comment: '#a0a1a7',
    function: '#4078f2',
    type: '#c18401',
    variable: '#e45649',
    operator: '#0184bc',
    punctuation: '#383a42',
    tag: '#e45649',
    attribute: '#986801',
    property: '#e45649',
    heading: '#e45649',
    invalid: '#e45649',
  },
  {
    background: '#fafafa',
    foreground: '#383a42',
    cursor: '#526fff',
    selectionBackground: '#e5e5e6',
    black: '#000000',
    red: '#cd3131',
    green: '#00bc00',
    yellow: '#949800',
    blue: '#0451a5',
    magenta: '#bc05bc',
    cyan: '#0598bc',
    white: '#555555',
    brightBlack: '#666666',
    brightRed: '#cd3131',
    brightGreen: '#14ce14',
    brightYellow: '#b5ba00',
    brightBlue: '#0451a5',
    brightMagenta: '#bc05bc',
    brightCyan: '#0598bc',
    brightWhite: '#a5a5a5',
  },
)

const catppuccinLatte = makeTheme(
  'catppuccin-latte',
  'Catppuccin Latte',
  '柔和奶油浅色',
  'light',
  {
    bg: '#eff1f5',
    panel: '#e6e9ef',
    panelAlt: '#dce0e8',
    border: '#acb0be',
    fg: '#4c4f69',
    muted: '#8c8fa1',
    accent: '#8839ef',
    accentFg: '#dce0e8',
    success: '#40a02b',
    warning: '#df8e1d',
    danger: '#d20f39',
    hover: '#d9dce4',
    active: '#ccd0da',
    selection: '#7c7f934d',
    activityBar: '#dce0e8',
    titleBar: '#dce0e8',
    tabBar: '#dce0e8',
    statusBar: '#dce0e8',
  },
  {
    keyword: '#8839ef',
    keywordControl: '#8839ef',
    string: '#40a02b',
    number: '#fe640b',
    constant: '#fe640b',
    comment: '#7c7f93',
    function: '#1e66f5',
    type: '#df8e1d',
    variable: '#4c4f69',
    operator: '#179299',
    punctuation: '#4c4f69',
    tag: '#1e66f5',
    attribute: '#df8e1d',
    property: '#4c4f69',
    heading: '#d20f39',
    invalid: '#d20f39',
  },
  {
    background: '#eff1f5',
    foreground: '#4c4f69',
    cursor: '#dc8a78',
    selectionBackground: '#acb0be',
    black: '#5c5f77',
    red: '#d20f39',
    green: '#40a02b',
    yellow: '#df8e1d',
    blue: '#1e66f5',
    magenta: '#ea76cb',
    cyan: '#179299',
    white: '#acb0be',
    brightBlack: '#6c6f85',
    brightRed: '#de293e',
    brightGreen: '#49af3d',
    brightYellow: '#eea02d',
    brightBlue: '#456eff',
    brightMagenta: '#fe85d8',
    brightCyan: '#2d9fa8',
    brightWhite: '#bcc0cc',
  },
)

const rosePineDawn = makeTheme(
  'rose-pine-dawn',
  'Rosé Pine Dawn',
  '低饱和玫瑰晨光',
  'light',
  {
    bg: '#faf4ed',
    panel: '#faf4ed',
    panelAlt: '#f9f2ea',
    border: '#e0d8d1',
    fg: '#575279',
    muted: '#797593',
    accent: '#907aa9',
    accentFg: '#faf4ed',
    success: '#56949f',
    warning: '#ea9d34',
    danger: '#b4637a',
    hover: '#f3ede8',
    active: '#efe9e5',
    selection: '#6e6a8614',
    activityBar: '#faf4ed',
    titleBar: '#faf4ed',
    tabBar: '#faf4ed',
    statusBar: '#faf4ed',
  },
  {
    keyword: '#286983',
    keywordControl: '#286983',
    string: '#ea9d34',
    number: '#d7827e',
    constant: '#d7827e',
    comment: '#9893a5',
    function: '#b4637a',
    type: '#56949f',
    variable: '#575279',
    operator: '#286983',
    punctuation: '#575279',
    tag: '#56949f',
    attribute: '#907aa9',
    property: '#575279',
    heading: '#575279',
    invalid: '#b4637a',
  },
  {
    background: '#faf4ed',
    foreground: '#575279',
    cursor: '#9893a5',
    selectionBackground: '#efe9e5',
    black: '#f2e9e1',
    red: '#b4637a',
    green: '#286983',
    yellow: '#ea9d34',
    blue: '#56949f',
    magenta: '#907aa9',
    cyan: '#d7827e',
    white: '#575279',
    brightBlack: '#797593',
    brightRed: '#b4637a',
    brightGreen: '#286983',
    brightYellow: '#ea9d34',
    brightBlue: '#56949f',
    brightMagenta: '#907aa9',
    brightCyan: '#d7827e',
    brightWhite: '#575279',
  },
)

const xcodeLight = makeTheme(
  'xcode-light',
  'Xcode Light',
  '苹果 Xcode 经典浅色',
  'light',
  {
    ...neutralLightUi,
    bg: '#ffffff',
    border: '#d8d8dc',
    fg: '#1d1d1f',
    muted: '#6e6e73',
    accent: '#007aff',
    accentFg: '#ffffff',
    success: '#2e9f43',
    warning: '#b25000',
    danger: '#d70015',
    selection: '#a4cdff',
  },
  {
    keyword: '#9b2393',
    keywordControl: '#9b2393',
    string: '#c41a16',
    number: '#1c00cf',
    constant: '#1c00cf',
    comment: '#5d6c79',
    function: '#326d74',
    type: '#3900a0',
    variable: '#326d74',
    operator: '#3c3c43',
    punctuation: '#3c3c43',
    tag: '#9b2393',
    attribute: '#815f03',
    property: '#0f68a0',
    heading: '#000000',
    invalid: '#d70015',
  },
  {
    background: '#ffffff',
    foreground: '#1d1d1f',
    cursor: '#000000',
    selectionBackground: '#a4cdff',
    black: '#1d1d1f',
    red: '#c41a16',
    green: '#2e9f43',
    yellow: '#b25000',
    blue: '#007aff',
    magenta: '#ad3da4',
    cyan: '#0089a7',
    white: '#8e8e93',
    brightBlack: '#6e6e73',
    brightRed: '#e0301e',
    brightGreen: '#34c759',
    brightYellow: '#d9822b',
    brightBlue: '#0a84ff',
    brightMagenta: '#c74fc0',
    brightCyan: '#2ab7d4',
    brightWhite: '#1d1d1f',
  },
)

// Reading surfaces stay opaque. Only the shell and lifted controls composite glass.
const glassLight = makeTheme(
  'liquid-glass-light', 'Liquid Glass Light', 'Ice blue', 'light',
  {
    bg: '#f9fbfe', panel: '#edf3fb', panelAlt: '#e1eaf7', popup: '#f6faff',
    navigation: '#e8f0fa', border: '#bccde3', fg: '#172033', muted: '#536179',
    accent: '#0066d6', accentFg: '#ffffff', success: '#09684e', warning: '#855000',
    danger: '#b32444', hover: '#deebfc', active: '#c5dbf9', selection: '#bedaff',
  },
  {
    keyword: '#7131b5', keywordControl: '#ac265d', string: '#006559', number: '#985009',
    constant: '#884313', comment: '#576981', function: '#124fc1', type: '#00617d',
    variable: '#172033', operator: '#445375', punctuation: '#475870', tag: '#a52c59',
    attribute: '#6e3b94', property: '#115891', heading: '#114fa8', invalid: '#b32444',
  },
  {
    background: '#f9fbfe', foreground: '#172033', cursor: '#0066d6', selectionBackground: '#bedaff',
    black: '#172033', red: '#ae203d', green: '#09684e', yellow: '#835000',
    blue: '#134ebb', magenta: '#7a349c', cyan: '#006174', white: '#52627b',
    brightBlack: '#5a6980', brightRed: '#c42b50', brightGreen: '#007650', brightYellow: '#965600',
    brightBlue: '#0066d6', brightMagenta: '#9736b4', brightCyan: '#007080', brightWhite: '#657087',
  },
  'theme.name.glassLight',
)

const glassDark = makeTheme(
  'liquid-glass-dark', 'Liquid Glass Dark', 'Smoked blue', 'dark',
  {
    bg: '#171d29', panel: '#202938', panelAlt: '#2a364b', popup: '#242f41',
    navigation: '#1b2435', border: '#414f67', fg: '#f1f5fc', muted: '#a4b1c7',
    accent: '#58abff', accentFg: '#08172a', success: '#61deb2', warning: '#ffca75',
    danger: '#ff829b', hover: '#2c3b54', active: '#35547e', selection: '#304e75',
  },
  {
    keyword: '#c2a1ff', keywordControl: '#ff95bf', string: '#7de6c6', number: '#ffbe80',
    constant: '#ffd08c', comment: '#96a7c2', function: '#83baff', type: '#76d9ed',
    variable: '#f1f5fc', operator: '#b9c6df', punctuation: '#afc2dd', tag: '#ff96b7',
    attribute: '#d6afff', property: '#95ceff', heading: '#98caff', invalid: '#ff829b',
  },
  {
    background: '#171d29', foreground: '#f1f5fc', cursor: '#58abff', selectionBackground: '#304e75',
    black: '#101622', red: '#ff829b', green: '#61deb2', yellow: '#ffca75',
    blue: '#70b4ff', magenta: '#cea3ff', cyan: '#67d5ed', white: '#deebff',
    brightBlack: '#96a7c2', brightRed: '#ffa6b8', brightGreen: '#91f6cf', brightYellow: '#ffe09f',
    brightBlue: '#9aceff', brightMagenta: '#e5c4ff', brightCyan: '#95efff', brightWhite: '#ffffff',
  },
  'theme.name.glassDark',
)

const oneUiLightDanger = '#c43d40'
const oneUiLight = makeTheme(
  'one-ui-9-light', 'One UI 9 Light', 'Blue on white', 'light',
  {
    bg: '#ffffff', panel: '#ffffff', panelAlt: '#f2f2f7', popup: '#ffffff',
    navigation: '#ffffff', border: '#dcdce2', fg: '#171717', muted: '#606068',
    accent: '#0072de', accentFg: '#ffffff', success: '#08734a', warning: '#925300',
    danger: oneUiLightDanger, hover: '#efeff4', active: '#e1efff', selection: '#badbff',
    tabBar: '#f2f2f7', statusBar: '#f2f2f7',
  },
  {
    ...glassLight.syntax, variable: '#171717', comment: '#68686f', function: '#005bbc',
    keyword: '#7334af', string: '#08734a', invalid: oneUiLightDanger,
  },
  {
    ...glassLight.terminal, background: '#ffffff', foreground: '#171717', cursor: '#0072de',
    selectionBackground: '#badbff', black: '#171717', blue: '#005bbc', brightBlue: '#0072de',
  },
  'theme.name.oneUiLight',
)

const oneUiDark = makeTheme(
  'one-ui-9-dark', 'One UI 9 Dark', 'Blue on charcoal', 'dark',
  {
    bg: '#171717', panel: '#171717', panelAlt: '#29292c', popup: '#232325',
    navigation: '#171717', border: '#39393d', fg: '#f5f5f5', muted: '#acacb4',
    accent: '#6ea8ff', accentFg: '#07192e', success: '#65dda2', warning: '#ffbd66',
    danger: '#ff8090', hover: '#27272b', active: '#192d49', selection: '#294d78',
    tabBar: '#101010', statusBar: '#101010',
  },
  {
    ...glassDark.syntax, variable: '#f5f5f5', comment: '#a2a2ac', function: '#88baff',
    keyword: '#cea6ff', string: '#65dda2', invalid: '#ff8090',
  },
  {
    ...glassDark.terminal, background: '#171717', foreground: '#f5f5f5', cursor: '#6ea8ff',
    selectionBackground: '#294d78', black: '#000000', blue: '#6ea8ff', brightWhite: '#ffffff',
  },
  'theme.name.oneUiDark',
)

/**
 * Upstream sources (pinned 2026-11-27). Built-ins come from the VS Code app bundle; third-party
 * values come from the official VS Code extension package for the named variant.
 *
 * dark-modern/light-modern/light/monokai/solarized-*: VS Code bundled themes
 * dracula/dracula-soft: Dracula Theme 2.25.1 | one-dark: One Dark Pro 3.20.7
 * github-*: GitHub VS Code Theme 6.3.5 Default | nord: Nord 0.19.0
 * tokyo-night: Tokyo Night 1.1.2 | catppuccin-*: Catppuccin 3.19.0
 * gruvbox-dark: Gruvbox 1.29.2 Dark Medium | rose-pine*: Rosé Pine 2.15.2
 * one-light: Atom One Light 2.3.0 | xcode-light: Xcode Default (Light).xccolortheme
 * tide/eyecare/liquid-glass-*, one-ui-9-*: Tide-owned custom palettes, no upstream theme.
 */
export const palettes: Record<ThemeId, Palette> = {
  'dark-modern': darkModern,
  'light-modern': lightModern,
  dracula,
  'dracula-soft': draculaSoft,
  'one-dark': oneDark,
  monokai,
  'github-dark': githubDark,
  nord,
  'solarized-dark': solarizedDark,
  'tokyo-night': tokyoNight,
  'catppuccin-mocha': catppuccinMocha,
  'gruvbox-dark': gruvboxDark,
  'rose-pine': rosePine,
  light,
  'github-light': githubLight,
  'solarized-light': solarizedLight,
  'one-light': oneLight,
  'catppuccin-latte': catppuccinLatte,
  'rose-pine-dawn': rosePineDawn,
  'xcode-light': xcodeLight,
  eyecare,
  tide,
  'liquid-glass-light': glassLight,
  'one-ui-9-light': oneUiLight,
  'liquid-glass-dark': glassDark,
  'one-ui-9-dark': oneUiDark,
}

/** Theme display name: use the catalog when there is a key, otherwise the label for brand names and themes without an entry */
export function themeLabel(p: Palette, t: (key: MessageKey) => string): string {
  return p.labelKey ? t(p.labelKey) : p.label
}

/** Default day palette: the first light theme */
export const DEFAULT_THEME: ThemeId = 'tide'
/** Default night palette: the first dark theme */
export const DEFAULT_DARK_THEME: ThemeId = 'dark-modern'
/** Follow the OS day/night switch out of the box */
export const DEFAULT_APPEARANCE: AppearanceMode = 'system'

export type ThemeSide = 'light' | 'dark'

export type ThemeSelection = { mode: AppearanceMode; light: string; dark: string }

/** Which slot a palette group feeds: the eye-care palette is a light theme */
export function themeGroupSide(group: Palette['group']): ThemeSide {
  return group === 'dark' ? 'dark' : 'light'
}

export function defaultThemeFor(side: ThemeSide): ThemeId {
  return side === 'dark' ? DEFAULT_DARK_THEME : DEFAULT_THEME
}

/** Slot ids offered for one side (day includes the eye-care palette) */
export function themeIdsFor(side: ThemeSide): ThemeId[] {
  return THEME_GROUPS.filter((group) => themeGroupSide(group.group) === side).flatMap(
    (group) => group.ids,
  )
}

/**
 * Normalize one slot: a missing/empty value uses that side's default. An unknown id is kept (a newer
 * build may add it), but a known palette on the wrong side would paint the opposite brightness, so it
 * falls back instead of turning the day slot dark.
 */
export function normalizeThemeSlot(value: unknown, side: ThemeSide): string {
  if (typeof value !== 'string' || !value) return defaultThemeFor(side)
  const known = palettes[value as ThemeId] as Palette | undefined
  if (known && themeGroupSide(known.group) !== side) return defaultThemeFor(side)
  return value
}

/** Which side a stored theme id paints (system has none of its own) */
export function themeSide(id: string): ThemeSide | undefined {
  const known = palettes[id as ThemeId] as Palette | undefined
  return known ? themeGroupSide(known.group) : undefined
}

/**
 * Resolve the painted palette: `system` follows the OS, otherwise the matching slot wins.
 * An unknown slot value (a palette added by a newer build) falls back to that side's default.
 */
export function paletteFor(selection: ThemeSelection, systemDark: boolean): Palette {
  const side: ThemeSide = selection.mode === 'system' ? (systemDark ? 'dark' : 'light') : selection.mode
  const id = side === 'dark' ? selection.dark : selection.light
  return palettes[id as ThemeId] ?? palettes[defaultThemeFor(side)]
}

/**
 * Look up one palette by the string stored in settings. Slots are plain strings so a newer build's id
 * survives a round trip; an unknown id falls back to the side default instead of throwing.
 */
export function paletteForId(id: string, side: ThemeSide = 'light'): Palette {
  return palettes[id as ThemeId] ?? palettes[defaultThemeFor(side)]
}

/** Theme menu order and grouping (titles live in the catalog) */
export const THEME_GROUPS: { group: Palette['group']; titleKey: MessageKey; ids: ThemeId[] }[] = [
  {
    group: 'light',
    titleKey: 'theme.group.light',
    ids: [
      'tide',
      'liquid-glass-light',
      'one-ui-9-light',
      'light-modern',
      'light',
      'github-light',
      'solarized-light',
      'one-light',
      'catppuccin-latte',
      'rose-pine-dawn',
      'xcode-light',
    ],
  },
  {
    group: 'dark',
    titleKey: 'theme.group.dark',
    ids: [
      'dark-modern',
      'liquid-glass-dark',
      'one-ui-9-dark',
      'dracula',
      'dracula-soft',
      'one-dark',
      'monokai',
      'github-dark',
      'nord',
      'solarized-dark',
      'tokyo-night',
      'catppuccin-mocha',
      'gruvbox-dark',
      'rose-pine',
    ],
  },
  { group: 'eyecare', titleKey: 'theme.group.eyecare', ids: ['eyecare'] },
]

function derivedSurfaceVars(p: Palette): Record<string, string> {
  if (isNeutralLightTheme(p.id)) {
    return {
      // A warm translucent ink lands near #f2f2f0 over the shared panel without hiding tinted selections.
      '--c-hover-soft': 'color-mix(in srgb, #2c2c2a 4%, transparent)',
      '--c-hover-strong': 'color-mix(in srgb, #2c2c2a 7%, transparent)',
      '--c-row-hover-solid': NEUTRAL_LIGHT_SURFACES.neutral,
      '--c-row-hover-on-bg': NEUTRAL_LIGHT_SURFACES.neutral,
      '--c-row-selected': NEUTRAL_LIGHT_SURFACES.selected,
      '--c-row-selected-inactive': NEUTRAL_LIGHT_SURFACES.selected,
      '--c-shell-canvas': NEUTRAL_LIGHT_SURFACES.neutral,
      '--c-activity-bar-surface': NEUTRAL_LIGHT_SURFACES.panel,
      '--c-checker': NEUTRAL_LIGHT_SURFACES.neutral,
      '--overlay-scrim': 'color-mix(in srgb, black 36%, transparent)',
      '--overlay-scrim-media': 'color-mix(in srgb, black 74%, transparent)',
    }
  }

  const oneUi = p.id === 'one-ui-9-light' || p.id === 'one-ui-9-dark'
  return {
    '--c-activity-bar-surface': oneUi ? 'var(--c-shell-canvas)' : p.dark
      ? `color-mix(in srgb, black 20%, ${p.ui.navigation})`
      : `color-mix(in srgb, ${p.ui.fg} 4%, ${p.ui.navigation})`,
    '--c-hover-soft': `color-mix(in srgb, ${p.ui.fg} 6%, transparent)`,
    '--c-hover-strong': `color-mix(in srgb, ${p.ui.fg} 10%, transparent)`,
    '--c-row-hover-solid': `color-mix(in srgb, ${p.ui.fg} 6%, ${p.ui.panel})`,
    '--c-row-hover-on-bg': `color-mix(in srgb, ${p.ui.fg} 6%, ${p.ui.bg})`,
    '--c-row-selected': oneUi ? p.ui.active : `color-mix(in srgb, ${p.ui.accent} 18%, ${p.ui.panel})`,
    '--c-row-selected-inactive': `color-mix(in srgb, ${p.ui.fg} 7%, ${p.ui.panel})`,
    '--c-shell-canvas': oneUi ? (p.dark ? '#000000' : '#f2f2f7') : p.dark
      ? `color-mix(in srgb, black 18%, ${p.ui.bg})`
      : `color-mix(in srgb, ${p.ui.fg} 4%, ${p.ui.bg})`,
    '--c-checker': `color-mix(in srgb, ${p.ui.fg} 7%, transparent)`,
    '--overlay-scrim': `color-mix(in srgb, black ${p.dark ? 52 : 36}%, transparent)`,
    '--overlay-scrim-media': 'color-mix(in srgb, black 74%, transparent)',
  }
}

/** Git status decorations follow VS Code: a scheme-aware tone of each palette's semantic color,
    deepened with the foreground on light schemes and softened toward it on dark schemes so the
    status letters stay legible without shouting over file names. */
function gitDecorationVars(p: Palette): Record<string, string> {
  const mix = (color: string, weight: number) =>
    `color-mix(in srgb, ${color} ${weight}%, ${p.ui.fg})`
  return {
    '--c-git-modified': mix(p.ui.warning, 75),
    '--c-git-added': mix(p.ui.success, 80),
    '--c-git-deleted': mix(p.ui.danger, 78),
    '--c-git-renamed': mix(p.ui.accent, 78),
    '--c-git-conflicted': mix(p.ui.danger, 85),
  }
}

/** Flatten a palette into CSS variables for Tailwind semantic class names */
export function cssVars(p: Palette): Record<string, string> {
  return {
    '--c-bg': p.ui.bg,
    '--c-panel': p.ui.panel,
    '--c-panel-alt': p.ui.panelAlt,
    '--c-navigation': p.ui.navigation,
    '--c-popup': p.ui.popup,
    '--c-border': p.ui.border,
    '--c-fg': p.ui.fg,
    '--c-muted': p.ui.muted,
    '--c-accent': p.ui.accent,
    '--c-accent-fg': p.ui.accentFg,
    '--c-hover': p.ui.hover,
    '--c-active': p.ui.active,
    '--c-selection': p.ui.selection,
    '--c-success': p.ui.success,
    '--c-warning': p.ui.warning,
    '--c-danger': p.ui.danger,
    '--c-activity-bar': p.ui.activityBar,
    '--c-title-bar': p.ui.titleBar,
    '--c-tab-bar': p.ui.tabBar,
    '--c-status-bar': p.ui.statusBar,
    '--c-tab': p.ui.tab,
    '--c-shadow': p.ui.shadow,
    // Agent conversation blocks stay airy in day schemes; dark schemes keep the established panel hierarchy.
    '--c-agent-block': p.dark
      ? p.ui.panelAlt
      : `color-mix(in srgb, ${p.ui.panelAlt} 35%, ${p.ui.bg})`,
    '--c-agent-field': p.dark
      ? p.ui.panel
      : `color-mix(in srgb, ${p.ui.panel} 40%, ${p.ui.bg})`,
    ...derivedSurfaceVars(p),
    ...gitDecorationVars(p),
    ...graphLanePaletteCssVars(p.ui.bg, p.dark),
  }
}
