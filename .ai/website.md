---
summary: Website, downloads and screenshots
scope:
  - .ai/website.md
  - site/**
  - api/github-release.mjs
  - vercel.json
  - scripts/site-*.mjs
  - docs/website.md
  - docs/development.md
keywords:
  - website
  - vercel
  - screenshot
  - 官网
  - 截图
---
# Product website

The site is an independent Vite entry point with English/Chinese catalogs, system-aware appearance, CSS
screenshot scrolling, feature groups, platform downloads, published-history fallbacks and FAQ. Do not import
desktop runtime/store/native modules. `site-dist` and `site/.generated` are ignored; only reviewed WebP captures
belong in `site/public`. Setup and Vercel settings: [website.md](../docs/website.md).

Functional website icons come from `assets/icons` through the generated `site/src/uiIcons.generated.ts`
subset; never import the desktop `Icon` component. The GitHub mark remains a local official brand path in
`site/src/main.ts` and is not part of the Tide icon set.

Mobile/unsupported detection seeds an empty platform choice and disabled primary button; manual platform
selection and platform cards remain usable. No Linux or mobile installer is fabricated. Public release
metadata comes from the fixed repository's `latest.json` through a bounded Vercel Function; browser GitHub API
and generated history are fallbacks. Requests have deadlines/byte caps, cancel on disconnect/pagehide and
never poll. Installer URLs are restricted to HTTPS release assets under the configured repository. Notes are
escaped; HTML/images stay inactive. No user token, app configuration or credential enters the website.

Screenshots stay temporary and outside source. Use only the isolated demo app, fictional data, matching
light/dark scenarios and reviewed captures. Budgets live in `site/site.config.json`. The lightbox holds one
image, restores source focus, supports previous/next/Escape and disposes observers/listeners. Reduced motion
uses native scrolling; no JS frame loop. Header stars read public GitHub data once per visit; failures stay
unknown, never zero.

`vercel.json`: root repository, Other framework, Node 22, main-only Git deployment, frozen install,
`site:build`, `site-dist`. Domain setup stays manual; no placeholder public origin is generated.

Guards: [checks.md](./checks.md).
