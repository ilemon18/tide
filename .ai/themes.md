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
  - src/lib/iconTheme.ts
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

`src/theme` owns tokens/application, `ThemeMenu` selects palettes, `fonts.ts` owns mono stacks and `iconTheme.ts`
owns file-icon ids. Persistence: [settings.md](./settings.md).

- `appearance` is system/light/dark; side-typed slots hold palette ids and `paletteFor(selection, systemDark)` is the
  only resolver. Defaults: system, Tide by day, Dark Modern by night. Choosing pins that side; toggle flips the visible
  side; cycle is system → light → dark. Wrong-side known palettes normalize, unknown ids stay for compatibility.
- `apply.ts` writes `data-theme`, `data-scheme`, `color-scheme`; Tailwind `dark:` follows scheme. `theme-boot.js`
  restores first paint. CodeMirror/terminal/syntax themes project the same palette; PTY reporting:
  [terminal.md](./terminal.md).
- System first paint caches both resolved sides for offline OS changes. Liquid Glass uses independent light/dark
  slots. Keep reading surfaces opaque and scope materials to the two theme ids in `liquid-glass.css`.
  Keep highlights diagonal to avoid vertical seams. Only supported normal profiles blur floating surfaces.
  Reduced transparency and lightweight use solid fills.
- The project badge and activity bar share a borderless rail. `derivedSurfaceVars` in `palettes.ts` supplies its tint. Liquid Glass paints a continuous gradient on the navigation parent.
- One UI 9 uses opaque cards, a separate shell canvas and blue row selections in both slots. Tide shares its corner radii and separate Git commit and options buttons in `one-ui.css`.
- Use fills, checkmarks and focus outlines for state. Omit decorative left stripes on cards, quotes, choices and selected rows.
- `controls.css` shares field, menu, badge and icon button states. Theme filled actions via `.ui-filled` and welcome surfaces via `.welcome-card`. Keep inline radii and metadata sizes tied to the theme and UI font. Preserve measured row heights.
- Lifted surfaces, shell cards, navigation and popups use shared tokens, not per-theme component styles. Tide uses cool panels and blue selections. The five
  neutral light themes in `NEUTRAL_LIGHT_THEME_IDS` use the app-owned ramp (`#ffffff` chrome, `#fafaf8` panels and
  bars, `#f2f2f0` fills/shell/hover, `#eeeeec` selection, `#ebebe8` active) while keeping their fg/muted, borders,
  accents and colored text selections. Neutral state vars come from `cssVars`; do not add component color exceptions.
- Preserve semantic Agent surfaces, readable diff/graph colors and each theme's non-neutral projection. Neutral
  light themes intentionally replace the upstream neutral UI surfaces; other built-ins follow VS Code JSON,
  third-party themes follow official extensions, and Tide/Eye Care remain custom. Window focus never dims signal
  colors.
- `-webkit-font-smoothing: antialiased` applies only at ≥2dppx. DPR never rewrites UI, editor, diff or terminal weights: semantic weights stay derived from user settings so discrete font faces (e.g. Windows Microsoft YaHei) do not jump to bold on another scale. Fractional-scale hairlines use one device pixel via `--hairline`/`--splitter-line-offset`, not transforms.
- `fonts.ts` is the mono registry with CJK/system fallbacks; adding a font updates it and Settings with licenses.
  Preserve ids and licensed bundles; restyling never recreates PTYs.
- `iconTheme.ts` exposes bundled file-icon sets and a names-only `none` card. Selection saves immediately and `none` reserves no icon space. Sprites keep monochrome and
  brand behavior with scoped ids. Generation and budgets live in `scripts/build-file-icons.mjs` and
  `scripts/icon-themes/*`.
- Overlay scrims (`--overlay-scrim`, `--overlay-scrim-media`) derive in `palettes.ts` from scheme darkness; geometry and surface behavior live in [overlays.md](./overlays.md).
