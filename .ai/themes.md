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

`src/theme` owns tokens/application, `ThemeMenu` selects palettes, `fonts.ts` owns mono stacks and `iconTheme.ts`
owns file-icon ids. Persistence: [settings.md](./settings.md).

- `appearance` is system/light/dark; side-typed slots hold palette ids and `paletteFor(selection, systemDark)` is the
  only resolver. Defaults: system, Tide by day, Dark Modern by night. Choosing pins that side; toggle flips the visible
  side; cycle is system → light → dark. Wrong-side known palettes normalize, unknown ids stay for compatibility.
- `apply.ts` writes `data-theme`, `data-scheme`, `color-scheme`; Tailwind `dark:` follows scheme. `theme-boot.js`
  restores first paint. CodeMirror/terminal/syntax themes project the same palette; PTY reporting:
  [terminal.md](./terminal.md).
- Lifted surfaces, shell cards, navigation and popups use shared palette-derived tokens, not per-theme component
  styles. Preserve semantic Agent surfaces, readable diff/graph colors and pinned palette projections. Built-ins
  follow VS Code JSON; third-party themes follow official extensions; Tide/Eye Care are custom. Window focus never
  dims signal colors.
- `fonts.ts` is the mono registry with CJK/system fallbacks; adding a font updates it and Settings with licenses.
  Preserve ids and licensed bundles; restyling never recreates PTYs.
- `iconTheme.ts` exposes bundled file-icon sets plus none; the picker writes immediately. Sprites keep monochrome and
  brand behavior with scoped ids. Generation and budgets live in `scripts/build-file-icons.mjs` and
  `scripts/icon-themes/*`.
