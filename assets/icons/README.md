# Tide functional UI icons

This directory is the single source of truth for Tide's functional UI icons: the desktop app's 81
`IconName` entries and the six functional icons reused by the product website. Brand assets, the app icon,
file-type icon themes (including `minimal`), and provider logos are intentionally owned elsewhere.

## Layout

- `manifest.json`: icon ids, descriptions, and which consumers may import them (`app`, `site`).
- `ui/*.svg`: production masters. Each uses a `24×24` viewBox, `1.6` stroke, rounded joins/caps, and
  `currentColor` only.
- `prompts/ui.json`: batch prompts for `game-image-gen`. Generated reference PNGs go to the ignored
  `assets/icons/.generated/` staging directory and are never shipped.
- `../../scripts/build-ui-icons.mjs`: validates masters and emits `src/assets/uiIcons.generated.ts` and
  `site/src/uiIcons.generated.ts`.

## Change workflow

1. Add or edit the SVG master under `ui/`, then update its entry in `manifest.json`.
2. Update its prompt in `prompts/ui.json` so future reference generation describes the same glyph.
3. Run `pnpm icons:build` to regenerate both consumer modules.
4. Keep brand and third-party marks out of this directory. The website's GitHub mark remains local to
   `site/src/main.ts`; provider logos remain under `src/assets/agentIcons/`.

To request new visual references with the local game-image generation skill:

```sh
node <game-image-gen-skill>/scripts/generate.mjs \
  --batch assets/icons/prompts/ui.json
```

The skill reads credentials only from its own local environment; never copy secrets into this repository.
Generated PNGs are visual references, not runtime assets. Production output stays vector so small sizes,
`currentColor`, and custom stroke widths keep working across every theme.

## Rules

- One visual idea per icon; keep clear empty space and consistent optical weight at `16px`.
- Use only geometry that renders from a single inherited color. Small solid dots and arrowheads may use
  `fill="currentColor" stroke="none"`.
- No text, background, gradient, shadow, filter, image, embedded style, or fixed color values.
- Preserve existing ids so call sites do not change when a glyph is refined.
- `scripts/ui-icons.test.mjs` pins the 81 app ids, website subset, prompt coverage, generator determinism, and
  rejected SVG content.
