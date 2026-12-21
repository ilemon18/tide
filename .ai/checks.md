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

| Command | Protects |
|---|---|
| `node --test scripts/fonts.test.mjs` | Font integrity, source/derived checksums and licenses |
| `node --test scripts/run-tauri.test.mjs` | Dev version from reachable semantic tags, package fallback, branch isolation and separate dev app identity |
| `node --test scripts/release-git-state.test.mjs` | Release preflight tolerates local tracking-ref drift without fetch/push |
| `node --test scripts/release-history.test.mjs scripts/archive-release-history.test.mjs` | Tag ranges, summary assignment, non-forced archival and concurrent-summary preservation |
| `node --test scripts/dmg-contract.test.mjs` | DMG artwork/layout, dimensions and macOS Finder opt-in before packaging |
| `pnpm release:check` | Local Git/version, workflows, bundle and update-manifest contracts |
| `pnpm i18n` | Six-locale keys/placeholders/plurals and emitted error coverage |
| `pnpm i18n:scan` | CJK UI literals outside allowlists |
| `pnpm check:workflows` | Non-ASCII after shell variable expansion |
| `pnpm test:frontend` | Frontend behavior; area tests define coverage |
| `node scripts/build-file-icons.mjs` | Icon-set mappings, defaults and the 730KB sprite budget |
| `pnpm icons:check` | Functional UI icon manifest, SVG masters and generated app/site modules |
| `node --test scripts/ui-icons.test.mjs` | Functional UI icon id and prompt coverage, site subset, SVG safety and deterministic output |
| `pnpm typecheck` | Types, missing runtime imports/hooks and complete locale records |
| `pnpm check:rust` | Rust types/borrows without linking |
| `pnpm docs:route` | Exact path matches, --explain reasons and --query candidates |
| `pnpm docs:sync` | Deterministic route table; only the marked region is written |
| `pnpm check:docs` | Doc tests, metadata, fixtures, budgets, index, wrappers and links |
| `pnpm site:typecheck` | Independent website types, without desktop/native imports |
| `pnpm site:test` | Public installer URLs, escaped notes, mobile/manual selection, stars and screenshot pause/disposal |
| `pnpm site:build` | Website assets, published-history snapshot and screenshot/runtime budgets |

`pnpm check` runs frontend guards; `pnpm verify` adds Rust and doc checks. CI runs the full matrix on `v*` tag
pushes (plus manual `workflow_dispatch`); main-branch pushes and PRs stay off. The Rust job covers ubuntu,
windows and macOS so platform-only `cfg` errors fail before a release. Native accounts, IME, layout, scrolling
and cursor behavior need manual verification.

## Feature guards

Tests live beside their owners and define feature coverage; this page tracks commands and cross-cutting
contracts, not a test inventory.

- `scripts/ai-docs.test.mjs` and `check-ai-docs.mjs` protect metadata parsing, routing, fixtures, generated
  tables, links, wrapper shape and budgets.
- Shared context-menu tests guard the canvas surface token on menus and submenus, trailing shortcut alignment,
  and shortcut hints kept out of Explorer and Source Control labels. Theme and shell tests pin white navigation
  and rail surfaces for Tide and the neutral light themes, distinct raised panels, palette-backed surfaces
  for tinted light and dark themes, white popup surfaces in neutral light themes and the derived
  flat, shadow-free `bg-agent-user` surface on Agent user turns and its copy control. Agent message,
  composer and chat tests keep conversation cards, groups, fields and Markdown blocks on the semantic agent
  surfaces instead of raw panel tokens.
- Configuration settings tests guard the export/import order and keep automatic-sync folder, interval and
  mode controls disabled until automatic sync is enabled.
- Editor and tab context actions target the clicked file, including native clipboard paste and the
  save-without-formatting bypass; `terminalClipboard.test.ts` guards the native read path. Complete quit flushes
  windows before `RunEvent::Exit` stops child processes. Their owners keep the editor, tab-bar, project-menu and
  status-bar coverage. Frontend shell tests guard block card and pane chrome order, file-path-only breadcrumb
  visibility, the collapsible navigation card with a hidden rail and a toggle that moves into the primary
  caption row, the project badge centered over the rail with the header across its extended divider, shared
  40px caption rows on Welcome/editor/terminal/history, single-owner caption slots across
  split/history/maximized-terminal states, narrow-pane action overflow without folding window controls, the
  shared macOS caption-row centerline, the unhighlighted Welcome tab shortcut, blank-area window dragging, the
  vertically centered status-bar update entry, memory readout settings entry, one platform-specific caption
  source and block-tone splitter drag deltas.
- Shared dialog tests guard bounded, scrollable confirmation bodies with cancel/confirm controls remaining
  available for long scripts.
- Toast tests guard warning notifications using the theme warning tone while keeping the shared card surface neutral.
- Activity bar and Git panel tests guard separate Source Control and graph actions. Tab store, Quick Open,
  tab strip and Agent tests guard split restoration, focus, bounded location history, preview replacement,
  stale reads and slash-command triggers across IME composition orderings. Workspace and shortcut tests guard
  platform defaults, overrides, the single tree-delete binding with macOS Backspace/Delete equivalence,
  terminal input and IME.
- Agent Markdown link tests guard contained inline-code file paths opening files at the recorded line while
  routes, dotted identifiers, URLs, outside paths and code inside an existing link stay plain code.
- Release guards protect local Git/version state, tag ranges, history preservation, DMG layout and update
  manifests. A passing build does not replace `release-check`.
- Updater tests cover localized storage-full errors and removal of partial installer files after failed
  writes.
- Platform-only contracts include shell-card dragging and caption placement, WKWebView IME ordering,
  terminal locale/color reporting,
  provider injection/catalog generation and Git process safety. Their area docs name the owner and invariant.
- Agent discovery guards login-shell capture, semantic-version selection, model-specific Codex efforts and stale-value
  repair, forced refresh and configured skill roots. Agent command tests guard clean terminal diagnostics,
  lossy pipe decoding and avoiding a generic EOF failure after a specific transport error or CLI diagnostic.
- Local acceptance cleanup tests guard removal of `dist/`, collected app bundles and Tauri installers while
  preserving Cargo's reusable target cache. `pnpm acceptance:dev` is the required local GUI start/restart path.
- Git read cancellation is scoped by owner/root during release and global at app exit; the Graph command tests guard both scopes.
- Memory-profile tests guard live budget changes, profile-before-settings notification, visible/idle/hidden
  reclaim boundaries, persisted Agent eviction of idle chats, lightweight tree/chain/terminal caps and
  preservation of active, dirty, running and drafted work. File-tree motion tests guard bounded visible-row
  planning, scroll cancellation, animation-time folder clicks and rapid reversal, file double-click
  suppression, pointer-capture cleanup, drag suppression and disabling under lightweight or reduced motion.
- Terminal tests guard output bounds, exit status precedence, workspace file links, approved preview text,
  command validation, script selection, single launch and project isolation. Search tests cover session
  recall, saved filters, exact file exclusion and revised replacement targets after confirmation.
- Sidebar search and structure tests guard the fixed-row window for large result/outline sets; small lists stay fully rendered. Search tests also guard folder paths entering the files-to-include box, folder names with spaces, plain or `./` paths covering their contents, `;`-separated multi-folder include (including the explorer add-to-folder-search action that appends instead of replacing), and excludes still winning inside included folders.
- Git Graph tests cover ref order/badges, virtual viewports, cached metadata during file/diff reads, page direction/style, selected SHA/viewport across filters and sorts, selected-over-working anchor priority, branch-tip/HEAD relocation after deep scope changes in both orders, detached HEAD scope preservation, bounded search input, search clear/result jumps, explicit jumps through rapid scope changes, filter preservation or minimal relaxation, excluded oldest-first anchor fallback, fresh oldest-first HEAD, refreshed HEAD, bidirectional scroll and direct last-page navigation across the complete filtered result set. The all-branches dialog tests cover single-click/Enter checkout without remote confirmation, focused search, Up/Down selection and Right-to-locate from search or row checkbox while keeping the dialog open; status-bar picker tests cover click-to-checkout, its graph button, Right-to-locate including pending search and keeping the picker open. Diff tests guard the bounded render window, stable model height, first-change anchor and viewport-relative open-file target. Windows acceptance uses [the check](../docs/windows-responsiveness-check.md); macOS alone cannot represent WebView2 scheduling.
- Git graph layout/color tests cover ten theme-adjusted lanes with separate Catppuccin Mocha/Latte seeds, contrast-safe success/warning tracking chips across every bundled palette including eyecare, deep page-seed replay in both date orders, compact overflow lane-state streaming, unmatched seed-lane pruning at the complete oldest-first boundary, dormant baseline reservations without leading segments when newer refs converge on HEAD, muted working-tree underlay continuity through resident HEAD and through a partial first page when HEAD is beyond it, no leading stub on a checked-out tip without a working-tree row in either date order, missing-HEAD partial pages without phantom lanes, visible first-row working markers in either date order, merge-parent lane reuse, smooth row-boundary paths and lane compaction; branch pull tests cover clean fast-forward, non-current refs, dirty worktrees, divergence and worktree ownership. Branch list/graph tests guard ahead/behind counts and detached HEAD labels.
- Interactive rebase tests guard newest-first display over oldest-first replay, group-aware squash/drop/move boundaries, row and group message editing, automatic squash summaries, custom summary persistence to Git's `SQUASH_MSG`, and plan/message byte limits.
- Branch integration tests cover rebase completion with a rejecting hook and hook suppression during fast-forward merge. The policy is owned by [git.md](./git.md).
- Git source-control tests guard recent-only commit history with retired template settings, branch click/keyboard checkout with a row graph action that opens Git Graph, tag-to-graph navigation, Git-menu About localization, confirmed clear-all stash behavior, and commit identity, remote repository and Git settings entries in the Source Control more-actions menu while Source Control keeps no separate title row.
- Git assistance tests guard staged-only context, explicit draft adoption, read-only requests, immutable pull
  ranges, stale responses, graph navigation and branch-specific Pull triggers even when a summary fails.
- Git turn tests cover bounded tree diffs, literal subdirectory paths, selected undo, renames, pruned trees,
  unsafe paths, same-size edits and staged-only conflicts. Git store tests guard unsaved buffers and stale
  ownership. Agent store and card tests guard snapshot persistence, partial undo, read-only review continuity,
  patch privacy in chat history, legacy fallback and late preview responses.
- Git Actions tests guard an empty initial store, validation and Tide-specific storage, script-menu ordering,
  editor Run task confirmation and saving pending edits, trigger branch parsing/limits/matching/conflicts,
  disabled-trigger target editing, searchable project choices, explicit project selection and the disabled auto-run state,
  window-wide loading for visible-output and silent manual/trigger runs, 300-second process-tree timeout and
  bounded output-reader cleanup without a manual Stop control, project-key migration across directory renames,
  portable config key aliases, trigger prompt timeout and Run/Cancel dismissal, arrow alignment to its Actions
  anchor, staying open after outside clicks/Escape,
  and config export/import behavior. `src/lib/gitActionLimits.json` is the shared frontend/Rust source for trigger bounds;
  manual prompt duration is 1–99 seconds. Trigger branch input keeps raw separators while focused, then commits
  parsed branch names on blur. Manual UI acceptance also checks enabled-trigger auto-expansion, the collapsed
  default when disabled, acceptance of stable and legacy path project keys, and rule/conflict guidance on the
  trigger help icon.
- Git turn-undo tests cover captured worktree changes, pruned snapshots and unsafe paths; fixture writes differ in size to avoid coarse-timestamp stat-cache collisions.
- Agent project tests guard local field allowlisting, global choice isolation and automatic sends when the
  project endpoint disappears. Storage and drawer tests cover task transitions, partial undo counts, literal
  visible-message matching before paging, and opening a hit outside the current transcript window.
- Agent history tests guard stale in-flight list invalidation, silent refresh after chat deletion,
  cached-transcript fallback when an earlier page is unavailable during fork/hand-off, and confirmed
  bulk deletion that preserves open or active chats and refreshes the current project and filters.
Graph history uses a separate SHA locate query, loads bounded pages in both directions while preserving the
visible row, and returns to query offset zero from Back to Top without applying oldest-first first-view HEAD
auto-location. Remote/Tags default to all; ref jumps reveal the
requested refs without placing SHA in search. Tri-state and related-upstream scope are carried through frontend
and native ref reads. Filtered locates stay inside the selected revision set; in oldest-first order an excluded
anchor falls back to the current HEAD or selected branch tip. Only explicit All-scope reference jumps can add a
temporary target root. Tag sync fingerprints the remote URL and ref sets before an atomic local-only fetch;
deleting local-only tags requires explicit confirmation. Commit-context actions use green for Cherry-pick,
blue for Merge/Rebase, and warning yellow for Edit message.

## Documentation contract

- Top-level `.ai` docs need a one-line summary, nonempty scopes and short bilingual keywords. Scope is
  repository-relative POSIX, each glob matches real files, and each doc scopes itself.
- Scopes govern routing; queries advise from metadata, retaining path matches. Do not change metadata to tune
  prose alone.
- `docs:sync` regenerates the context table; `check:docs` rejects stale tables, bad metadata, unmatched globs
  and missing paths/links/scripts. Repeated prose warns, never deletes.
- Hard limits: context ≤2.5KB, AGENTS+context ≤4.5KB, fixture bundle ≤24KB. Targets: bundle ≤16KB, doc ≤6KB,
  `.ai` ≤80KB. Token counts are rough bytes/4; metadata reads cap at 16KB.
- Record non-obvious ownership, safety, compatibility and recovery contracts. Link to code, configuration or
  the owning doc instead of restating implementation steps, values or test names.
- Skill wrappers need a directory-matching name, the canonical description verbatim and one canonical skill
  link. They contain no procedure. `.ai/skills/README.md` is the human index. CLAUDE.md imports AGENTS.md;
  preserve gate names, triggers and release behavior.
- The release flow ([tide-release](./skills/tide-release/SKILL.md)) stays main-only. Repository history
  integration policy is owned by `AGENTS.md`; do not duplicate it here.

Release history and delivery: [release.md](./release.md).
