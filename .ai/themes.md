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
  - src/lib/iconTheme.test.ts
  - src/components/IconThemePicker.tsx
  - src/components/IconThemePicker.test.tsx
  - src/lib/svgIds.ts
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

`src/theme` owns token generation and application; `ThemeMenu` selects palettes; `fonts.ts` owns mono stacks;
`iconTheme.ts` owns file-icon ids and resolution, and `IconThemePicker` selects them. Persistence:
[settings.md](./settings.md).

## Appearance mode and palette slots

- `appearance` is `system`, `light` or `dark`; `themeLight` and `themeDark` hold palette ids. System follows the
  OS through `matchMedia`; pinned modes ignore it. `paletteFor(selection, systemDark)` is the only resolver.
- Defaults are system, `tide` by day and `dark-modern` by night. Choosing a palette pins that side, so a click
  always takes effect. Toggle flips the side on screen; cycle walks system -> light -> dark.
- Slots stay side-typed: a known palette on the wrong side normalizes back to that side's default, unknown ids
  remain for forward compatibility, and `paletteFor` falls back to the side default. Eye care is light.
- `apply.ts` writes `data-theme`, `data-scheme` and `color-scheme`; Tailwind `dark:` keys off `data-scheme`.
  `theme-boot.js` restores the same fields before React for first paint. Menu, Settings and StatusBar share
  store actions.

## Tokens and themes

- `apply.ts` writes CSS variables consumed by `index.css`; CodeMirror, terminal and syntax themes project the
  same palette. PTY creation receives the palette side as `COLORFGBG`, and mode-2031 apps get palette-change
  reports ([terminal.md](./terminal.md)).
- Chrome bars dim labels when the window is unfocused; App writes `html[data-window-focus]` and `index.css`
  re-scopes foreground tokens. Surfaces and signal colors stay full strength.
- Elevation tokens combine contact and ambient shadows. Lifted surfaces use these tokens, not one-off shadows.
  Shell cards use the shared `--r-block`, inset/gap and elevation tokens; the status strip adds only its
  top hairline. Their canvas and hairline derive from the active palette (a darker well in dark schemes), so
  all palettes keep their own surface slots without per-theme cards. Diff fills derive from success/danger mixed into the palette background and are
  exposed as Tailwind tokens. The Agent user-message bubble uses `bg-agent-user`: a blue tint mixed over
  the palette background in light schemes (`#d7e5fa` on Tide) and over the panel in dark schemes. Keep the
  bubble and its hover copy control flat, with no elevation shadow, across every palette.
- Agent conversation cards and chips use `bg-agent-block`; fields, code blocks and table rows use
  `bg-agent-field`. Light schemes mix both toward `bg` so conversation blocks stay airy without changing
  upstream panel tokens; dark schemes keep the existing `panel-alt`/`panel` hierarchy.
- `navigation` defaults to `panel`. Neutral light themes (`tide`, `light-modern`, `light`, `github-light`,
  `one-light`, `xcode-light`) set `navigation` and `activityBar` to white so navigation cards, file sidebars and
  activity rails share a white canvas while raised panels stay `panel`. Tinted light themes (`solarized-light`,
  `catppuccin-latte`, `rose-pine-dawn`, `eyecare`) keep their palette surfaces.
- `popup` defaults to `panel`, so dark and tinted palettes keep their own surface for dropdowns, hover cards,
  notifications and dialogs. Neutral light themes set `popup` to white; context menus keep the canvas `bg` token.
- Built-ins follow VS Code theme JSON, third-party themes their official extension, and `tide`/`eyecare`
  remain custom. `dracula-soft` projects the official Soft file from Dracula 2.25.1 (same hues, lower
  contrast). Keep activity/title/tab/status surfaces explicit; palette tests pin projections and slot
  mapping. The shell derives the dark-mode activity rail as 25% palette activity slot mixed with 75% sidebar
  panel, so raised upstream rails (such as Dracula) recede without changing the pinned palette values. Git
  graph paths use ten ordered Catppuccin-derived tokens (Mocha for dark palettes, Latte for light
  palettes) adjusted against each palette background; filled branch badges choose a readable black or white
  foreground. Git ahead/behind chips use each palette's success/warning colors and the same contrast-adjusted
  foreground selection, including the low-blue-light eyecare palette.

## Fonts and icons

- `fonts.ts` is the mono-font registry shared by editor, terminal and UI. Adding a font touches this file and
  the Settings list; every stack keeps CJK/system fallbacks. `index.css` declares bundled families.
- Preserve font ids. Consolas is local with fallback; Fira Code and Smiley Sans are bundled with licenses.
  Assets retain source/checksum records. Styling changes never recreate PTYs or editor states.
- `iconTheme.ts` exposes six file-icon sets (`material`, `minimal`, `vscode`, `catppuccin`, `devicon`,
  `fluent`) plus `none`; `IconThemePicker` previews sample files and writes `iconTheme` immediately. The
  generated sprite keeps `mono` so monochrome sets follow theme text/accent colors; brand sets keep their own
  colors and scoped SVG ids. `scripts/build-file-icons.mjs` and `scripts/icon-themes/*` own generation; sources,
  licenses and the 650KB output budget are recorded there.

## Change map

Coordinate UI/CodeMirror/xterm tokens and fonts; keep palette projections pinned. Gate: [checks.md](./checks.md).
