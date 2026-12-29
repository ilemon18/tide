---
summary: Changelog, versioning and publication
scope:
  - .ai/release.md
  - .ai/skills/tide-release/**
  - CHANGELOG.md
  - changes/**
  - .github/workflows/release.yml
  - .github/workflows/release-compile.yml
  - scripts/release-*.mjs
  - scripts/archive-release-history.cjs
  - scripts/make-latest-json.mjs
keywords:
  - release
  - changelog
  - version
  - publish
  - 发布
  - 版本
  - 变更
---
# Release history and delivery

`changes/unreleased.md` owns the current summary. `scripts/release-history.mjs` backfills from v0.0.10 by tag range/SHA,
preserves curated notes, fetches published descriptions with the workflow token, keeps records if tags disappear and
assigns the summary to the requested version. `changes/releases.json` and `CHANGELOG.md` are generated; never invent
tags.

On tags, CI and Release can restore Rust caches but skip cache writes and disable caching for pnpm. Branch runs retain both caches.

Only a `v*` tag push starts packaging through `release.yml`. Branch pushes never start compilation.
Manual runs of `release-compile.yml` warm caches only and skip dependency installation on cache hits.
Each platform compiles and packages
independently with the stamped version and shared notes. Publication requires both platforms to succeed.
Keep the Windows release on panic abort. Merge and verify both macOS slices before signing. Keep UUID-matched macOS dSYMs per architecture as separate CI artifacts. Only installers and notes reach publication.

One version artifact feeds builds and publication. `make-latest-json` carries notes; full history stays archived.
`scripts/archive-release-history.cjs` performs non-forced retrying updates and preserves concurrent entries.
[tide-release](./skills/tide-release/SKILL.md) owns the main-only flow: preflight, verification, one commit, next
patch tag and atomic push of `main` plus tag. The tag triggers `release.yml`; never force, move or delete tags.
