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

- Guard [window focus modality](./runtime.md) across pointer-opened [dialogs](./overlays.md) and keyboard navigation.

- Guard [Agent audio](./agent.md) against automatic reads, stale playback, oversized files and path escapes.
- Guard [chat header](./agent.md) menu dismissal, action availability and project choice state.
- Guard [editor navigation](./editor.md) across member selection, alias resolution, shadowing, UTF-16 offsets, snapshot limits and stale requests.
- Guard [tab activation](./editor.md) through assistive input without closing the tab.
- Guard [file tree](./file-tree.md) focus and horizontal scroll during file drags.
- Guard [editable diffs](./git.md) against stale themes and draft loss on appearance changes.

- Guard [staged Agent actions](./git-ui.md) against partial input, incomplete proposals and index drift beyond the preview.
- Guard [diff previews](./git-tools.md) against automatic expansion, stale reads and partial review.

- Guard [Markdown preview](./markdown.md) HTML formatting, image containment and blocked navigation.

- Guard [terminal](./terminal.md) preload isolation, single-open focus, view retention across dock visibility changes and grid invalidation.

- [Website](./website.md) guards the latest release display across live and archived data.

- Guard [notification center settings](./settings.md) across migration, shared updates, status actions, command availability and history clearing. Drop retired preferences on save and keep obsolete shortcuts inert.
- Guard [task sounds](./agent.md) across opt-in, per-event muting, Plan decision routing, background transitions, priority and cooldown.
- Guard [notification](./runtime.md) deduplication, stale retry rejection, palette ranking, transient pane restoration, [setting resets](./settings.md) and [chat search](./agent.md) across pages and live runs.
- Guard [terminal](./terminal.md) exit labels, [Git](./git.md) row status, [unsaved markers](./editor.md), [path labels](./file-tree.md), [send hints](./agent-composer.md), [notification copying](./runtime.md) and [settings search](./settings.md) restoration.
- Guard [shared controls](./overlays.md) during loading, [shortcut hints](./runtime.md) alongside literal paths and [search](./file-tree.md) focus after clearing empty results.
- Guard [startup](./runtime.md) reveal, deferred session writes and queued workspace/file order.
- Guard local caret updates, virtual menu row boundaries, [settings](./settings.md) resize isolation and [composer](./agent.md) reuse during streaming. Guard per-run silence, batched commits, reading anchors, IME search and Markdown boundaries.
- Guard [drag](./runtime.md) cancellation, native drop targeting, terminal pin boundaries and diff ruler synchronization. Guard project layout isolation and [direct status bar theme selection](./runtime.md), [tab search](./editor.md) scope, [search](./file-tree.md) selection and [busy button](./overlays.md) accessibility.

- [Updates](./updates.md) covers offline installed notes and separate incoming release notes in About. Guard restart placement across display changes, blank windows, failed opens and legacy markers.

- [Git](./git.md) covers ignored-file diff marks and focus recovery for status, branch and stash controls. Preserve Git panel and graph empty states, same-buffer [editor](./editor.md) marks, [graph](./git-extensions.md) previews and unchanged [Quick Open](./file-tree.md) results during background reads.

- [UI icons](./icons.md) guard app and website selections in the shared manifest.
- [File icon themes](./themes.md) share category mappings in `scripts/icon-themes/mappings.mjs`. Regenerate with `node scripts/build-file-icons.mjs` and respect its sprite budget.

Keep tests beside owners. Use [Windows compatibility](../docs/windows-compatibility-check.md) and [WebView2 responsiveness](../docs/windows-responsiveness-check.md) for native acceptance. Exercise accounts, command discovery/teardown, Taskbar/Dock attention, IME, narrow panes, focus return, cursors and scrolling on supported platforms.

- [Runtime](./runtime.md) and [themes](./themes.md) cover consistent corners and separate Git commit controls in Tide and One UI, Tide palette alignment across the shell and terminal, the continuous badge rail and Explorer-only header. Check macOS caption alignment throughout dragging across displays with navigation open/closed, including zoom-button stability throughout edge and corner resizing. Watch for flicker and offset changes after launch, focus, resize, restore, theme or fullscreen changes.
- [Editor](./editor.md) owns chat-disabled history, split focus, cross-pane tab drops, folder moves and disk conflicts. Preserve both panes through Git Graph activation, navigation and close. Guard [Quick Open](./editor.md) against stale results during debounce and scanning. Guard block selection, stale drafts, EOL and auto-save resumption. [Git](./git.md) owns trailing alignment and accessible sync progress. [Agent](./agent.md) owns scoped review, accessible controls and verification. Keep empty states accessible and outside virtual rows.
- `scripts/check-all.mjs` runs frontend guards concurrently before TypeScript. [Overlays](./overlays.md) guard task sizing and compact exceptions. They reject custom scrims, alert roles, modal z-indexes and legacy dialog helpers outside the shared layer. `vite.config.ts` bounds vmThreads workers with one jsdom per worker. Release runs full `pnpm test:frontend`. CI targets Ubuntu, Windows and macOS on tags/manual dispatch.

## Routing

- Each area needs a one-line summary, short bilingual keywords and repository-relative POSIX scope globs matching real files including itself. Paths decide ownership. Keywords suggest candidates.
- `pnpm docs:sync` updates only the generated table. `pnpm check:docs` enforces metadata, fixtures, index freshness, paths, links, scripts and wrappers. Repetition warns.
- `scripts/check-ai-docs.mjs` and `scripts/ai-docs-lib.mjs` own context, resident and bundle limits and per-doc/total targets. Preserve safety, compatibility, concurrency, cleanup and recovery over size targets. Cite code/config for limits.
- Wrappers match the skill directory and canonical description verbatim, with one canonical link and no procedure. `.ai/skills/README.md` indexes skills. `CLAUDE.md` imports `AGENTS.md`, which owns history policy. [tide-release](./skills/tide-release/SKILL.md) stays main-only.

- Guard [voice input](./voice.md) across owner changes, consent, bounded capture, protocol failures and draft edits.
