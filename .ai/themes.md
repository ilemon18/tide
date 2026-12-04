---
summary: Theme palettes, fonts and first paint
scope:
  - .ai/themes.md
  - src/components/ThemeMenu.tsx
  - src/components/ThemeMenu.test.tsx
  - src/theme/**
  - src/lib/fonts.ts
  - src/lib/fonts.test.ts
  - src/assets/fonts/**
  - public/licenses/**
  - scripts/fonts.test.mjs
  - scripts/generate-terminal-oblique.py
  - src/lib/iconTheme.ts
  - public/theme-boot.js
  - src/styles/index.css
keywords:
  - theme
  - palette
  - color
  - appearance
  - font
  - icon
  - 主题
  - 调色板
  - 颜色
  - 外观
  - 日间
  - 夜间
  - 字体
---
# Themes, palettes and fonts

## Ownership

`src/theme` owns token generation and application; `ThemeMenu` selects themes; `fonts.ts` owns mono stacks;
`iconTheme.ts` maps file icons. Settings persistence: [settings.md](./settings.md).

## Appearance mode and palette slots

- Three settings own the look: `appearance` (`system` | `light` | `dark`), `themeLight` and `themeDark`
  (palette ids). `system` follows the OS day/night switch through `matchMedia`; pinned modes ignore it.
  `paletteFor(selection, systemDark)` is the only resolver — never read a palette id directly from state.
- Defaults: `system` + `tide` by day + `dark-modern` by night. Picking a palette also pins that side
  (`setThemeFor`), so a click always takes effect; `toggleAppearance` flips the side actually on screen and
  `cycleAppearance` walks system → light → dark.
- Slots stay side-typed: `normalizeThemeSlot` sends a known palette on the wrong side back to that side's
  default (a dark palette in the day slot would darken day mode), keeps unknown ids for forward
  compatibility, and `paletteFor` falls back to the side default when the id is not in `palettes`. Eye care
  is a light theme.
- `apply.ts` writes `data-theme` (palette id), `data-scheme` (light/dark) and `color-scheme`; Tailwind's
  `dark:` variant keys off `data-scheme`, never the palette id. `theme-boot.js` restores the same fields for
  the first paint. Theme menu, settings page and status bar share these store actions.

## Tokens and themes

- `apply.ts` writes CSS variables consumed by `index.css`; `cmTheme.ts`, `xtermTheme.ts` and `syntax.ts`
  project the same palette into CodeMirror, the terminal and syntax highlighting. PTY creation also passes
  the palette side as `COLORFGBG`, and palette switches notify mode-2031 apps ([terminal.md](./terminal.md)).
- Chrome bars (`.tide-chrome`: TitleBar, ActivityBar, TabBar, StatusBar) dim their labels when the window
  is unfocused: App writes `html[data-window-focus]` on focus change and `index.css` re-scopes `--c-fg`
  toward `--c-fg-base`/`--c-muted-base` (root-frozen aliases; self-referencing a custom property on the
  same element is a cycle). Surfaces and signal colors stay at full strength.
- Elevation tokens (`--elev-tab/-popup/-dialog`) layer a tight contact shadow with wider ambient ones
  over `--c-shadow`; keep new lifted surfaces on these tokens instead of single-layer shadows.
- Diff fills derive from the palette: `--c-diff-add/-strong` and `--c-diff-del/-strong` mix `--c-success` /
  `--c-danger` into `--c-bg`, exposed to Tailwind as `bg-diff-*`. Prefer these over alphas of the signal color,
  which read unevenly across the 21 palettes.
- Built-ins follow VS Code's bundled theme JSON, third-party themes their official VS Code extension, and
  `tide`/`eyecare` remain custom. Keep activity/title/tab/status surface tokens explicit;
  `src/theme/palettes.test.ts` pins upstream projections plus the slot/side mapping.
- `public/theme-boot.js` reads the last appearance from localStorage and paints before React to avoid a
  first-frame flash; `data-theme` and the CSS variables are the shared contract.

## Fonts and icons

- `fonts.ts` is the mono-font registry shared by editor, terminal and UI. Adding a font touches this file and
  the SettingsView list, and every stack keeps CJK/system fallbacks. `index.css` declares the bundled
  `@font-face` families. The UI stack puts `system-ui` (Segoe UI on Windows) before `SF Pro Text`/`Helvetica
  Neue` and adds `Microsoft YaHei UI` after PingFang; mono stacks get the same CJK fallback. Windows no longer
  falls through to Arial or SimSun, and the Apple entries still win first on macOS.
- Preserve font ids: Consolas is local with fallback; Fira Code and Smiley Sans are bundled with licenses.
  Font assets retain source/checksum records. Terminal oblique generation and xterm face rules:
  [terminal.md](./terminal.md). Styling changes never recreate PTYs or editor states.
- `iconTheme.ts` maps file types to bundled icons; generated assets keep their generators.

## Change map

Theme changes coordinate UI/CodeMirror/xterm tokens and fonts; keep palette projections pinned.
`src/theme/themeApply.test.ts` covers painting, the colour-scheme marker and native window appearance.
Gate: [checks.md](./checks.md).
