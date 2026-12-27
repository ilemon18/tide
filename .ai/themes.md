---
summary: Theme palettes, fonts and first paint
scope:
  - .ai/themes.md
  - src/components/ThemeMenu.tsx
  - src/components/ImageView.tsx
  - src/theme/**
  - src/lib/fonts.ts
  - src/assets/fonts/**
  - public/licenses/**
  - scripts/fonts.test.mjs
  - scripts/generate-terminal-oblique.py
  - src/lib/iconTheme*.ts
  - src/components/FileIcon*.tsx
  - src/assets/fileIcons.generated.ts
  - src/assets/fileIcons/**
  - src/components/IconThemePicker.tsx
  - src/lib/svgIds.ts
  - public/theme-boot.js
  - src/styles/index.css
  - src/styles/controls.css
  - src/styles/liquid-glass.css
  - src/styles/one-ui.css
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

- `src/theme` owns tokens/application, `ThemeMenu` selects palettes and [settings](./settings.md) persist them. Resolve side-typed slots only via `paletteFor(selection, systemDark)`. Default to system with Tide light and Dark Modern dark. Selection pins a side, toggle flips it, cycle follows system → light → dark. Normalize known wrong-side ids and retain unknowns.
- `apply.ts` sets `data-theme`, `data-scheme` and `color-scheme`. Tailwind `dark:` follows scheme. Cache both system sides for offline changes in `theme-boot.js` first paint. CodeMirror, syntax and [terminal](./terminal.md) share the palette.
- Scope Liquid Glass to its two independent ids in `liquid-glass.css`. Keep reading surfaces opaque, navigation gradient continuous and highlights diagonal. Blur floating surfaces only on supported normal profiles without reduced transparency.
- One UI 9 uses opaque cards, distinct shell and blue selections. Tide shares radii and separate Git commit/options controls via `one-ui.css`, with cool panels and blue selections. Tint the borderless badge/activity rail via `derivedSurfaceVars` in `palettes.ts`.
- Use shared tokens and `controls.css` for fields, menus, badges, icon buttons, `.ui-filled` and `.welcome-card`. Show state with fills, checks and focus outlines. Avoid decorative stripes. Follow theme/UI font for radii and metadata. Preserve measured row heights.
- `NEUTRAL_LIGHT_THEME_IDS` use the `cssVars` neutral ramp without component exceptions. Preserve foregrounds, muted colors, borders, accents, colored text selections, semantic Agent surfaces and readable diff/graph colors. Never dim signals on blur. Follow VS Code JSON or official extensions except neutral overrides and custom Tide/Eye Care.
- Antialias only at ≥2dppx. Keep UI/editor/diff/terminal weights settings-derived across DPR changes. Use `--hairline` and `--splitter-line-offset` for device-pixel lines without transforms. `fonts.ts` owns mono stacks with CJK/system fallbacks. Update Settings and licenses with fonts. Preserve ids, bundles and live PTYs.
- `iconTheme.ts` owns file-icon ids. Save immediately. Names-only `none` reserves no space. Share mappings and picker samples, load only selected sprite and reject stale loads. Preserve scoped ids, monochrome and brand colors. See `scripts/build-file-icons.mjs` and `scripts/icon-themes/*` for generation and budgets.
- `palettes.ts` derives `--overlay-scrim` and `--overlay-scrim-media` by scheme. [Overlays](./overlays.md) own geometry and surfaces.
