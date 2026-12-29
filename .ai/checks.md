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
# Checks and documentation

## Guard map

- [Project tools](./editor.md) guard opt-in dependencies, contained language edits, report filters, bounded frames and teardown during launch.

Keep tests beside owners. Follow the linked contracts.

- [Runtime](./runtime.md) covers Start page list limits and targeted removal, welcome eligibility, delayed reveal, CLI and queued multi-project opens, Git migration, recent-list races, deferred writes, multi-window layout deduplication and isolation, platform keymaps, shortcut overwrite confirmation and reset, focus, notifications and drag cancellation. Guard macOS unwind support and panic metadata redaction. Guard Windows project-row dragging and single toggle ownership through sidebar, split and terminal changes. Check macOS captions and zoom stability across displays, resizing, navigation and fullscreen.
- [Editor](./editor.md) covers parallel tree and tab restore, deferred mounts, snapshot ownership, ordered external restore, unsupported file reveal, Search Everywhere selection seeds, prefixes, path disambiguation, scope changes, stale reads, Shift chords and keyboard selection, Quick Open retry, ranking and selection, running tab protection, tab accessibility, pane-local creation, splits, neighbour selection, history, preview cancellation and stale reloads, save and recovery snapshots, split cache eviction, indent mapping, breadcrumb scheduling, immediate cursor blame and stale row suppression, stale disk refreshes, bounded metadata batches, path matching, diff probes, disk conflicts and auto-save. [Tree](./file-tree.md) covers directory page reuse, content-only saves and invalidation, drag focus, selection across scroll, path labels and UTF-16 previews, binary skipping, manual searches, cancellation, line endings and replacement isolation. [Markdown](./markdown.md) covers hidden updates, image lifetimes, formatting, containment and blocked navigation.
- [Browser](./browser.md) covers link routing by preference and rejection of non-web URLs.
- [Agent](./agent.md) covers new chat tab isolation, concurrent turn file ownership, task state, search, hidden timers, sound cooldown, nonmutating review navigation, verification, audio, history reuse, scroll follow scheduling, bounded tool previews and stream continuity. [Storage](./agent-storage.md) covers bounded ordered restore, incremental save fallback, segmented transcript migration and cleanup, paging direction, prefetch isolation, focus preservation and recovery. Preserve [composer](./agent-composer.md) compaction limits, draft reuse, mention cancellation, lazy indexing, send hints and [voice](./voice.md) opt-in, migration, ownership, consent, limits, setup retention, preview isolation, retry eligibility and draft edits.
- [Git](./git.md) covers repository settings tabs, draft isolation, label-only search, status refresh ordering, identity inheritance, activation deduplication, background timer suspension, sync, draft identity, selection across theme changes, commit height limits and persistence, path filtering, hidden staged files on commit and Continue, operation drift, rename pairs and unborn unstaging, IME and full multiline submission, commit menu availability and draft clearing without submission, marks, incremental blame hover and stale responses, file status on hover and focus. Guard [staged actions](./git-ui.md) against incomplete previews and index drift, [diff previews](./git-tools.md) against stale reads and partial review, and [graph](./git-extensions.md) query isolation, scroll and path continuity, retries, page bounds, tree reuse and merge parent selection.
- [Terminal](./terminal.md) covers preload isolation, per-PTY flow control, Git idle deadlines, focus, tab retention, exit state and grid validity. [Settings](./settings.md) covers migration, activity bar defaults, sharing, retired keys, sound opt-in and previews, resets, resize, search and macOS-only Menu Bar navigation. [Updates](./updates.md) covers offline notes, copyable failure reports, installer event isolation, macOS relaunch failures, restart placement, failed opens and legacy markers. [Website](./website.md) owns release display.
- [Overlays](./overlays.md) own sizing, project search, focus return, compact exceptions and busy controls. Reject custom scrims, alert roles, modal z-indexes and legacy helpers outside the shared layer. Keep empty states accessible outside virtual rows.
- [UI icons](./icons.md) share the app/site manifest. Guard [theme](./themes.md) alignment, picker samples and sprite coverage. Regenerate file icons from `scripts/icon-themes/mappings.mjs` via `node scripts/build-file-icons.mjs`.

- Guard [timeline](./editor.md) exclusions, shared versions and copy-only restore, [review](./agent.md) note ownership, [services](./terminal.md) single launch and retarget, [inspection](./browser.md) origin and session boundaries, and [worktree](./git-extensions.md) isolation, drift and non-forced cleanup.

Native acceptance follows [Windows compatibility](../docs/windows-compatibility-check.md) and [WebView2 responsiveness](../docs/windows-responsiveness-check.md). Include account paths, command discovery/teardown, Taskbar/Dock attention, IME, narrow panes, focus return, cursors and scrolling.

For local frontend work, `pnpm test:changed` selects tests affected by uncommitted edits and permits no matches.
`pnpm test:watch` watches the app suite. `pnpm verify:fast` runs `pnpm check` then changed tests. It omits Rust
and docs and cannot replace verification or release gates.

`scripts/check-all.mjs` runs frontend guards concurrently. In `pnpm verify`, docs and TypeScript overlap after the guards pass. Rust waits for both to pass. `vite.config.ts` bounds vmThreads with one jsdom per worker. Release runs full `pnpm test:frontend`. Tag/manual CI covers Ubuntu, Windows and macOS. Guard [release](./release.md) triggers, cache writes, compile targets, macOS symbol matching, Universal assembly and Finder layout before publication.

## Routing

- Paths decide ownership. Include the doc itself in real repository-relative POSIX scope globs. Use one-line summaries and short bilingual query keywords.
- `pnpm docs:sync` updates only the generated table. `pnpm check:docs` covers metadata, fixtures, index, paths, links, scripts and wrappers. Repetition warns.
- `scripts/check-ai-docs.mjs` and `scripts/ai-docs-lib.mjs` own size limits and targets. Preserve unique safety, recovery, concurrency, cleanup and compatibility rules. Cite code/config for limits.
- Wrappers match skill directory and canonical description verbatim with one canonical link and no procedure. See `.ai/skills/README.md`. `CLAUDE.md` imports `AGENTS.md` for history policy. [tide-release](./skills/tide-release/SKILL.md) stays main-only.

- [MCP](./mcp.md) guards loopback authentication, token-free connection URLs, native clipboard writes for secrets, session revocation, workspace isolation and stale edits.

[Module switches](./settings.md) guard independent navigation and activation, command availability, disabled [Git](./git.md) refresh, [terminal](./terminal.md) session retention and [MCP](./mcp.md) dispatch.
