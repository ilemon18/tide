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

The site is an independent Vite entry with bilingual catalogs, system appearance, downloads, history fallbacks and
FAQ. Never import desktop modules; `site-dist` and `site/.generated` are ignored and only reviewed WebP captures
belong in `site/public`. Setup: [website.md](../docs/website.md).

- Functional icons use generated `site/src/uiIcons.generated.ts`; the GitHub mark stays local. Never fabricate
  Linux/mobile installers; manual platform selection stays usable.
- Release metadata uses a bounded Vercel Function around the fixed repo's `latest.json`, with GitHub and [latest release fallbacks](../docs/website.md#downloads-and-release-notes);
  requests have caps, cancel on disconnect/pagehide and never poll. Installer URLs allow only HTTPS assets under that
  repo; notes are escaped, HTML/images inactive and no credential enters the site.
- Temporary screenshots use only the isolated demo app and fictional data. Budgets live in
  `site/site.config.json`; the lightbox restores focus, cleans listeners and respects reduced motion. `vercel.json`
  keeps Node 22, frozen install, `site:build` and `site-dist`; domains stay manual.

