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
# Checks and documentation

## Guard map

- [Windows matrix](../docs/windows-compatibility-check.md) tracks native checks. paths, fileOpen, favoriteFiles and terminalTools tests cover Windows path routing. tabs tests protect concurrent Save As edits. displayScale and shortcuts tests guard cross-screen updates and AltGr.

- ActivityBar, WorkspaceChrome and palette tests guard the borderless activity rail and its shared project badge surface.

- GitPanel and StatusBar tests cover repository sync, screen-reader-only Fetch progress, incoming/outgoing counts and individual remote actions in the repository menu.

- GitPanel, FileTree, SearchPanel and AgentTaskCenter tests cover monochrome empty states, accessible labels and isolation from virtual rows.

- `tabs.test.ts` and `TabBar.test.tsx` guard Agent chat exclusion from Back/Forward, command availability, split focus and editor history restoration.

- Keyboard and feedback regressions live in the adjacent Splitter, Toasts, TabBar, TerminalPanel, SearchPanel, SettingsView, GitPanel and AgentComposer component tests. Manually exercise narrow panes, focus return and IME on both desktop engines.

- `vite.config.ts` `test` block runs the frontend suite on `vmThreads` (jsdom created once per worker) with `maxWorkers` capped at 6; release still runs the full `pnpm test:frontend`.
- `pnpm check` (`scripts/check-all.mjs`) runs the read-only frontend guards concurrently, including `pnpm check:overlays`, then `tsc --noEmit`; each guard keeps its own script; `pnpm verify` adds Rust/docs; `pnpm check:docs` validates metadata, fixtures, budgets, indexes, wrappers and paths/links/scripts. `pnpm docs:route` ranks exact docs and `pnpm docs:sync` writes only the marked table; other gates live in `package.json` and owner docs.
- CI runs Ubuntu/Windows/macOS on tags/manual dispatch. Native accounts, IME, layout, scrolling and cursors need manual checks; WebView2 follows [the Windows check](../docs/windows-responsiveness-check.md). Tests live beside owners.
- Rust state/update and `workspace.startup.test.ts` guard update window order, one-shot restore and legacy fallback.
- [Themes](./themes.md) — `palettes.test.ts`, `graphPalette.test.ts`, `apply.test.ts` and `settings.test.ts` cover glass edges, theme slots, contrast, system paint cache and sync.
- [Runtime](./runtime.md) owns macOS caption alignment. `window_caption.rs` tests native group offsets and scheduling. `WorkspaceChrome*.test.tsx` guards caption ownership, matching native, project label and FileTree offsets (with `FileTree.test.tsx`), badge hit testing, activity bar placement and rail dragging. Manually compare centers within one physical pixel on the built-in display after launch, new windows, sidebar changes, focus, restore, resize, theme changes, fullscreen exit and display changes.
- [Overlays](./overlays.md): `Overlay.test.tsx` covers stack/focus/dismiss, `Overlays.test.tsx` project action keys. `pnpm check:overlays` rejects custom scrims, alert roles, modal z-indexes and legacy dialog helpers outside the shared layer.

- AgentTaskCenter, agentTasks, AgentChat and agent tests cover project/window scope, decision priority, filters,
  draft privacy, search, keyboard reorder, timing, jumps, interruptions and alerts. Command and shortcut tests cover
  live handlers, custom bindings, IME and repeat suppression. Turn, history and Rust store tests guard review,
  paging and v:1. Settings tests cover alert opt-out. Taskbar/Dock attention needs native acceptance.
- `agentTaskSummary.test.ts`, `AgentTaskSummaryDialog.test.tsx` and store tests cover page gaps, renames, undo,
  snapshot scope, per-turn checks, bounded copying and read-only consent.
- Task center/store tests guard one-click review scope and persistence.
- Turn-card, `agentTurnChanges` and `GitPatchPreview` tests guard review navigation, undo isolation and selected rows.
  `GitPanel.test.tsx`, `git.test.ts` and Rust `commands/git.rs` cover turn scope, stale reads, renames and mixed commits.
- Agent store, chat, composer and task tests cover queue pause, ordering, controls, draft limits and ownership, launch recovery and status labels.
- `agentRecovery.test.ts`, `agentRecoverySync.test.ts` and `agentSessionSelection.test.ts` cover snapshots, ownership, held queues, ranges, clearing, retry and slot priority. Agent, task center, settings and update tests guard interruptions, privacy, consent, migration, overflow and restart safety.
- `agentSession.test.ts`, `tabs.test.ts`, `actions.delete.test.ts`, Agent, TabBar and command tests guard unsent close consent, stale prompts, project scope and immediate discard.
- `agentContextPreview.test.ts`, `AgentContextDialog.test.tsx`, usage and store tests guard prompt counts, duplicate selection, window limits, stale drafts and compression without losing edits.
- `agentVerification.test.ts` (lib/store), `AgentVerificationDialog.test.tsx`, watcher, task and turn tests cover
  command consent, reruns, expiry, cancellation, status and draft ownership. Rust `git_actions` tests guard
  command syntax and tail limits. Native process teardown and Windows command discovery need manual acceptance.
- Editor/session tests cover opt-in recovery, pin/wrap, lazy restoration, outline reuse and Windows edit timing. Quick Open, watcher and chain tests cover capped indexing, cancellation and one invalidation per batch.
- AgentChat, GitPanel, SearchPanel, search and TerminalTools tests guard retry and draft isolation.
- Terminal tests cover idle/EOF, routing, exits, Unicode tails, trims and fit. Graph/picker tests cover Windows overscan and deferred menus. Welcome tests guard lazy tool detection and recent folder removal without switching.

## Documentation contract

- Top-level `.ai` docs need one-line summary, nonempty scopes and short bilingual keywords. Scopes are repository-relative POSIX globs matching real files and the doc itself; paths own routing and keywords only advise.
- `docs:sync` regenerates context; `check:docs` rejects stale/invalid tables, metadata/globs and missing paths/links/scripts; repeated prose only warns.
- Limits: routing bundle ≤30KB, context ≤2.5KB and resident ≤4.5KB; targets 6KB/doc and 80KB for `.ai`. Keep ownership, safety, compatibility, concurrency, cleanup and recovery contracts; cite code/config for limits.
- Skill wrappers keep directory name, canonical description verbatim and one canonical link without procedure. `.ai/skills/README.md` indexes humans; `CLAUDE.md` imports `AGENTS.md`; [tide-release](./skills/tide-release/SKILL.md) stays main-only and history policy belongs to `AGENTS.md`.
