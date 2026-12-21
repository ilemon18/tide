---
summary: Guards and documentation contracts
scope:
  - .ai/checks.md
  - package.json
  - pnpm-lock.yaml
  - .ai/context.md
  - .ai/skills/**
  - .claude/skills/**
  - .codex/skills/**
  - AGENTS.md
  - CLAUDE.md
  - install.sh
  - assets/dmg-background.png
  - README.md
  - README.zh-CN.md
  - .github/workflows/ci.yml
  - scripts/ai-docs-lib.mjs
  - scripts/ai-docs.test.mjs
  - scripts/check-ai-docs.mjs
  - scripts/check-workflows.mjs
  - scripts/i18n-check.mjs
  - scripts/i18n-scan.mjs
  - scripts/run-tauri.mjs
  - scripts/run-tauri.test.mjs
  - scripts/dmg-contract.mjs
  - scripts/dmg-contract.test.mjs
  - scripts/make-dmg-background.mjs
  - scripts/build-file-icons.mjs
  - scripts/icon-themes/**
  - assets/icons/**
  - scripts/build-ui-icons.mjs
  - scripts/ui-icons.test.mjs
  - scripts/collect-app.mjs
  - scripts/make-icon.mjs
  - scripts/set-version.mjs
  - scripts/test-install.sh
  - scripts/archive-release-history.test.mjs
  - scripts/route-ai-docs.mjs
  - scripts/sync-ai-docs.mjs
keywords:
  - docs
  - documentation
  - routing
  - guard
  - ci
  - verify
  - skill
  - skills
  - 文档
  - 技能
  - 路由
  - 校验
  - 检查
---
# Checks and documentation

## Guard map

- `pnpm check` runs frontend guards; `pnpm verify` adds Rust and docs. `pnpm check:docs` validates metadata,
  fixtures, budgets, indexes, wrappers, paths/links/scripts. `pnpm docs:route` finds exact docs or ranked candidates;
  `pnpm docs:sync` writes only the marked table. Other gates live in `package.json` and beside their owners.
- CI runs Ubuntu/Windows/macOS on tags and manual dispatch. Native accounts, IME, layout, scrolling and cursors
  need manual checks; WebView2 uses [the Windows check](../docs/windows-responsiveness-check.md). Tests define
  coverage beside owners; this page tracks commands and cross-module contracts, not a test inventory.

## Documentation contract

- Top-level `.ai` docs need a summary, nonempty scopes and short bilingual keywords. Scopes are repository-relative
  POSIX globs matching real files and including the doc itself. Paths own routing; query keywords only advise.
- `docs:sync` regenerates the context table. `check:docs` rejects stale tables, bad metadata/globs and missing
  paths/links/scripts; repeated prose only warns.
- Limits: routing bundle ≤30KB (`AGENTS.md` + `.ai/context.md` + matched docs), context ≤2.5KB and
  `AGENTS.md` + context ≤4.5KB. Targets are 6KB per doc and 80KB for `.ai` Markdown; token counts are rough bytes/4.
- Keep ownership, safety, compatibility, concurrency, cleanup and recovery contracts. Link to code/config/owning docs
  instead of copying procedures, values or test names; numeric limits name their owner.
- Skill wrappers keep directory name, canonical description verbatim and one canonical link without procedure.
  `.ai/skills/README.md` indexes humans; `CLAUDE.md` imports `AGENTS.md`. Preserve triggers/gate behavior;
  [tide-release](./skills/tide-release/SKILL.md) stays main-only and history policy belongs to `AGENTS.md`.
