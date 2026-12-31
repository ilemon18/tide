---
summary: Guards and documentation contracts
scope:
  - .ai/checks.md
  - docs/windows-responsiveness-check.md
  - docs/windows-compatibility-check.md
  - package.json
  - pnpm-lock.yaml
  - vite.config.ts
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
  - scripts/check-all*.mjs
  - scripts/check-workflows.mjs
  - scripts/overlay-guards.mjs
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
# Guard map

Keep tests beside owners. Follow their linked contracts.

- [Runtime](./runtime.md) owns file association defaults, Windows migration, Dock drops, Start lists and inline paths, per-window project grants, session handoff and lifetime isolation, shortcuts (including native macOS close routing), focus, window controls, macOS unwind and panic redaction.
- [Editor](./editor.md) owns syntax classification, draft naming, scoped scratch recovery, pane restoration, search, local history and opt-in project tools. Keep LSP targets project-local, structured previews bounded and log pages window-authorized. Preserve literal launch paths before parsing positions. [Tree](./file-tree.md) owns invalidation and replacement. Preserve [Markdown](./markdown.md) containment and [browser](./browser.md) origin, session and URL checks.
- [Agent](./agent.md) owns Codex thread naming, concurrent writer decisions, attribution, task review ranges, live native/endpoint capabilities and compatibility profiles. Preserve [storage](./agent-storage.md) history visibility, migration, paged review marks, paused queues and project isolation, [composer](./agent-composer.md) effort names across locales, drafts, thumbnail authorization and cleanup, and [voice](./voice.md) consent, credential consistency, retry cleanup and insertion recovery.
- [Git](./git.md) owns index safety, commits, blame and split diff alignment. Recheck task snapshots, rename chains, patches and exclusive access before recovery. Guard [staged actions](./git-ui.md), [diff previews](./git-tools.md) and [graph and worktrees](./git-extensions.md) against drift.
- [Settings](./settings.md) owns migrations, opt-in Windows file registration and module switches. Disabling features must respect [terminal](./terminal.md) session ownership, manual restart and [MCP](./mcp.md) authorization.
- [Overlays](./overlays.md) own modal layers and focus. Reject legacy helpers. Keep empty states accessible outside virtual rows. Share [UI icons](./icons.md) across site and app. Preserve [theme](./themes.md) sprite coverage. Regenerate file icons from `scripts/icon-themes/mappings.mjs` via `node scripts/build-file-icons.mjs`.
- Guard [release](./release.md) triggers, cache writes, compile targets, macOS symbols, Universal assembly and Finder layout. Preserve [updates](./updates.md) installer isolation and recovery. [Website](./website.md) owns release display.

[macOS acceptance](./skills/tide-macos-qa/SKILL.md) requires explicit invocation. Windows acceptance follows [Windows compatibility](../docs/windows-compatibility-check.md) and [WebView2 responsiveness](../docs/windows-responsiveness-check.md). Include account paths, command discovery/teardown, Taskbar/Dock attention, IME, narrow panes, focus return, cursors and scrolling.

## Checks

- `pnpm test:changed` permits no matches. `pnpm test:watch` watches frontend tests. `pnpm verify:fast` runs check and changed tests, omitting Rust and docs. It cannot replace verification or release gates.
- `pnpm verify` runs parallel frontend guards (`scripts/check-all.mjs`), then parallel docs and TypeScript. Both must pass before Rust. `vite.config.ts` bounds vmThreads with one jsdom per worker. Release runs full `pnpm test:frontend`. Tag/manual CI covers Ubuntu, Windows and macOS.

## Routing

- Use repository-relative POSIX scope globs including the doc itself, one-line summaries and short bilingual keywords. Paths decide ownership.
- `pnpm docs:sync` regenerates only the table. `pnpm check:docs` covers metadata, fixtures, index, paths, links, scripts and wrappers. Repetition warns. See `scripts/check-ai-docs.mjs` and `scripts/ai-docs-lib.mjs` for budgets. Cite limits at source and retain unique safety contracts.
- Wrappers match canonical directory and description verbatim with one canonical link and no procedure. See `.ai/skills/README.md`. `CLAUDE.md` imports `AGENTS.md`. [tide-release](./skills/tide-release/SKILL.md) stays main-only.
