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

## Ownership and scope

`assets/icons/manifest.json` and `assets/icons/ui/*.svg` own Tide's functional UI glyphs. They cover the 80
app entries in `IconName` plus the website's six functional icons. Brand marks, the app icon/platform exports,
file-type icon themes (including `minimal`), the website GitHub mark, and provider logos stay outside this
directory and are not generated from it.

`scripts/build-ui-icons.mjs` is the only generator for `src/assets/uiIcons.generated.ts` and
`site/src/uiIcons.generated.ts`. Generated files are checked in and never edited by hand. The app renderer
keeps the existing `Icon` props and re-exports `IconName`; the website keeps its own lightweight string
renderer and imports only its six-glyph subset so desktop modules never enter the site bundle.

## Design contract

Masters use a `24×24` grid, rounded geometry, `1.6` inherited stroke, and `currentColor` only. Geometry must
read at `16px`; a glyph has one primary idea and avoids detail that collapses into a blob. Small semantic dots
or arrowheads may fill with `currentColor`, but fixed colors, backgrounds, filters, gradients, text, and
embedded styles are rejected. Existing ids remain stable because call sites depend on them.

`sync` is a two-arrow loop while `refresh` is a single circular arrow; `terminal` has no frame while
`terminal-panel` is framed; `git` is the three-node mark while `git-branch` is a two-node curve; `agent` pairs
a large and small sparkle while `sparkle` is single; `stop` is a filled rounded square and `close` is an X.

## Generation and checks

`assets/icons/prompts/ui.json` is the batch prompt catalog for the local `game-image-gen` skill. Prompted PNGs
land in the ignored `.generated/` child of `assets/icons/` only as visual references; production masters are
cleaned vector SVG. The skill's credentials never enter the repository.

`pnpm icons:build` validates the manifest and masters and writes both modules. `pnpm icons:check` rejects stale
output. `scripts/ui-icons.test.mjs` pins the app ids, website subset, prompt coverage, deterministic output,
and unsafe/fixed color SVG rejection; `src/components/Icon.test.tsx` covers renderer props, semantics and
geometry. Workflow changes belong in `assets/icons/README.md`; guards are recorded in
[checks.md](./checks.md).
