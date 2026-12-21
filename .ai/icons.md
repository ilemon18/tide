---
summary: Functional UI icon masters, prompts and generated consumers
scope:
  - .ai/icons.md
  - assets/icons/**
  - scripts/build-ui-icons.mjs
  - scripts/ui-icons.test.mjs
  - src/components/Icon.tsx
  - src/components/Icon.test.tsx
  - src/assets/uiIcons.generated.ts
  - site/src/uiIcons.generated.ts
keywords:
  - icon
  - icons
  - glyph
  - svg
  - 图标
---
# Functional UI icons

`assets/icons/manifest.json` and `assets/icons/ui/*.svg` own app glyphs and the site's six-icon subset. Brand/app
icons, file-type themes, the site GitHub mark and provider logos stay outside. `scripts/build-ui-icons.mjs` is the
only generator for `src/assets/uiIcons.generated.ts` and `site/src/uiIcons.generated.ts`; generated files are checked
in. Desktop keeps the `Icon` API; the site uses a small string renderer.

Masters use one grid, rounded geometry, inherited stroke and `currentColor` only; reject fixed colors, backgrounds,
filters, gradients, text and embedded styles. Keep ids stable and glyphs readable at small size.

`assets/icons/prompts/ui.json` is the local `game-image-gen` prompt catalog. Generated PNGs are ignored references;
masters are cleaned SVG. `pnpm icons:build` validates and writes both modules; `pnpm icons:check` rejects stale output.
Workflow notes: `assets/icons/README.md`; guards: [checks.md](./checks.md).
