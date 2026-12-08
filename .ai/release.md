---
summary: Changelog, versioning and publication
scope:
  - .ai/release.md
  - .ai/skills/tide-release/**
  - CHANGELOG.md
  - changes/**
  - .github/workflows/release.yml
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

## Release history

`changes/unreleased.md` owns the current human-written summary. `scripts/release-history.mjs` backfills from
v0.0.10 using tag ranges and commit SHAs, retains curated notes, fetches published descriptions with the
workflow token, preserves records if tags disappear and assigns the summary to the requested version.
`changes/releases.json` and `CHANGELOG.md` are generated records; never invent missing tags.

The version job generates one artifact for both builds and publication. `make-latest-json` carries notes to
existing apps; full history remains an archive asset. Publication attaches history and changelog.
`scripts/archive-release-history.cjs` archives only those records to the default branch through a non-forced
retrying Git update and preserves concurrent entries. Installers and version stamps are separate.

## Automated release

[tide-release](./skills/tide-release/SKILL.md) owns the main-only flow: preflight, verification, one subject-only
commit, next patch tag and atomic push of `main` plus tag. The tag push triggers `release.yml`; the workflow owns
version stamping, installers and publication. Never force, move or delete tags.

## Change map

Keep generation, archival and publication aligned with the tag-driven workflow. Gate: [checks.md](./checks.md).
