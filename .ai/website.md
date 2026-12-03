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

The site is an independent Vite entry point with English/Chinese catalogs, system-aware appearance,
CSS screenshot scrolling, ten feature groups, platform downloads, six published-history entries
and FAQ. Do not import desktop runtime/store/native modules. `site-dist` and `site/.generated` are
ignored; only reviewed WebP captures belong in `site/public`. Setup and Vercel settings:
[website.md](../docs/website.md).

Mobile/unsupported detection only seeds an empty platform choice and disabled primary download
button. Manual macOS/Windows selection and both platform cards remain usable on all devices. No
Linux/mobile installer is fabricated. Public release metadata comes from the fixed repository's
`latest.json` through a bounded Vercel Function; browser GitHub API and generated published history
provide fallbacks. Requests have deadlines/byte caps, cancel on disconnect/pagehide, and never poll.
External installer URLs are restricted to HTTPS release assets under the configured repository.
Notes are escaped; HTML/images stay inactive. No user token, app configuration or credential enters
the website.

Screenshot originals/profiles remain temporary and outside source. Use only the actual isolated demo
app, fictional author/file/transcript data, matching light/dark scenarios and reviewed screenshots.
README reuses the workspace pair. Budgets are owned by `site/site.config.json` (48-KiB gzip runtime,
1-MiB screenshots). The lightbox holds one image, clears on close, preserves the source focus and
supports previous/next/Escape. Rows move in opposite directions via CSS; pause on hover, focus, zoom, hidden/offscreen states. Reduced motion uses native scrolling. Dispose observers/listeners on re-render or pagehide; no JS frame loop. Speed: `screenshotSpeed` in site config. Header stars read public GitHub data once per visit; failures stay unknown, never zero.

`vercel.json`: root repository, Other framework, Node 22, main-only Git deployment, frozen install,
`site:build`, `site-dist`. Domain setup stays manual; no placeholder public origin is generated.
Guards: `site:typecheck`, `site:test`, `site:build`; mapping: [checks.md](./checks.md).
