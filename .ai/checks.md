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
| `pnpm typecheck` | Types, missing runtime imports/hooks and complete locale records |
| `pnpm check:rust` | Rust types/borrows without linking |
| `pnpm docs:route` | Exact path matches, --explain reasons and --query candidates |
| `pnpm docs:sync` | Deterministic route table; only the marked region is written |
| `pnpm check:docs` | Doc tests, metadata, fixtures, budgets, index, wrappers and links |
| `pnpm site:typecheck` | Independent website types, without desktop/native imports |
| `pnpm site:test` | Public installer URLs, escaped notes, mobile/manual selection, stars and screenshot pause/disposal |
| `pnpm site:build` | Website assets, published-history snapshot and screenshot/runtime budgets |

`pnpm check` runs frontend guards; `pnpm verify` adds Rust and doc checks. CI runs the full matrix on `v*` tag
pushes (plus manual `workflow_dispatch`); main-branch pushes and PRs stay off, so day-to-day commits aren't
gated and the tag build re-checks everything. Its Rust job covers ubuntu, windows and macOS so platform-only
`cfg` errors are caught before a release. Native accounts/IME/layout/scrolling/caption cursors require manual
verification.

## Feature guards

- `references.test.ts`/`EditorContextMenu.test.tsx` guard identifier selection, bounded whole-word search,
  current-file-first ordering, reference/format menu behavior, and clipboard/path action callbacks and enablement.
  `EditorContextMenu.test.tsx` does not cover native clipboard I/O or CodeMirror document edits. `DiffView.test.tsx` guards direct worktree editing,
  staged/dirty lockouts, the unsaved marker and worktree save with diff-epoch refresh.
  `Dialogs.test.tsx` guards the three-way unsaved choice.
- `windowDrag.test.ts` guards the macOS title-bar drag: one native logical origin, no mid-drag position or
  scale reads, stable pointer deltas across mixed-DPI displays, capture/blur teardown and the set-position
  permission; `TitleBar.mac.test.tsx` keeps the native drag region disabled on macOS.
- Native `browser.rs` tests guard the URL allow-list, character-boundary truncation, frame labelling and
  the collector's token. `AgentComposer.test.tsx` guards the read-page button's placement, enablement and
  absence without a handler ([browser.md](./browser.md)).
- `agent/mod.rs` guards that a `file` attachment needs a real absolute path, and that `text` may carry the
  file's own content when Tide read it — a dropped file often sits outside the workspace, where the agent's
  sandbox cannot open it, so inline text still counts against the per-attachment budget and the prompt tells
  the model to read it. `actions.drop.test.ts` guards the read-before-attach path, the binary and over-limit
  fallbacks, and the batch stop. `AgentComposer.test.tsx` guards that a pasted image takes the attachment
  path while a non-image clipboard file stays native; `AgentAttachments.test.tsx` guards the path-only chip
  ([agent-composer.md](./agent-composer.md)).
- `Picker.test.tsx` guards outside-click dismissal inside event-blocking modals, trigger toggles and virtual
  lists. `gitPreview.test.ts` guards UTF-8/line limits and developer defaults. `gitActions.test.ts` and
  `GitActionsDialog.test.tsx` guard single-confirm quiet execution and an editor without run history. Native
  `git_actions` tests guard platform defaults, preserved edits and bounded quiet output; native `git_tags` tests guard
  stale tag deletion and local tag retention after push failure. `tasks.test.ts` guards native-exit
  acknowledgement before releasing task state.
- `gitLocale.test.ts`/`GitSettings.test.tsx` guard the independent English-default Git language selector and lazy Russian/French catalogs; settings migration tests preserve or repair stored preferences. `settings.test.ts` and native settings compatibility tests guard shared Git graph defaults and overrides. `ActivityBar.test.tsx`/`tabs.test.ts` guard graph opening and restoration of the latest ordinary project file while skipping comparison tabs.
- Update tests guard `retry` rechecking the latest release before download; settings tests guard
  `favoriteFilesVisible` defaults/migration and the StatusBar entry; `GitSettings.test.tsx` guards the header
  identity display and dialog; `Overlays.test.tsx` and `tabs.test.ts` guard Quick Open's single centred
  Explorer reveal, and the Toasts test guards long paths staying inside the notification card.

- `GitPanel.test.tsx`: range selection, staging checkboxes, skip-check feedback, whole-group operations, busy/conflict guards and
  disabled multi-file path copies. `GitDialogs`/`GitSettings` tests cover selected stash, window identity and
  changed-only project preferences; `GitBackground` tests cover project opt-outs, scheduling and teardown.
  `git.test.ts` guards coalesced status follow-ups, branch-cache invalidation and worktree/history revisions;
  `terminalGitSync.test.ts`/`repoReconcile.test.ts` guard idle refresh, `.git` promotion and teardown;
  `focusRecovery.test.ts` guards background recovery. `tabs.test.ts` guards dirty-buffer disk conflicts,
  paused auto-save, overwrite confirmation and reload; `TabBar`/`DiffView` tests guard their UI entry points.
- `GitCommitHistory.test.tsx`/`commitMessages.test.ts` cover stable popup selection, common-message sharing,
  full-message deduplication, ordering and limits. Native `git_history` tests guard compact atomic storage.
- `GitDialogs.test.tsx` guards the single Pop footer action in stash preview; `GitHistoryDialogs.test.tsx` covers
  multi-row selection, squashing a contiguous selection into its first commit and single-line headings.
- `actions.branch.test.ts` guards the status-bar checkout state until the new branch status refresh completes
  and ensures late worktree refreshes never clear a newer Git operation's busy state.
- `GitGraphView.test.tsx` and `GitSettings.test.tsx` guard the GitGT links in More/About; `gitgt.test.ts` pins the trusted destination.
- `Welcome.test.tsx` guards the eight-card Favorite files section and its add/list actions;
  `FavoriteFilesDialog.test.tsx` and `favoriteFiles.test.ts` cover search, absolute-path display, opening,
  path copying, reveal action routing and confirmed deletion; native session compatibility tests guard exact
  favorite-path authorization, an empty default and persisted paths.
- Native `git.rs`/`git_ui`/`git_config` tests guard branch protections, leases, inherited identity/config
  and unrelated-record preservation. Preference guards pin the shared default baseline, preserve saved
  overrides and ignore other apps' configuration. `stateCache.test.ts` protects undo and worktree edit locks.
- `contextMenu.test.ts` guards native editing menus on text inputs and app menus elsewhere. `settings.test.ts` and native settings compatibility tests guard the editor/interface/terminal font-size defaults, preserve saved values, and round fractional numeric settings at the IPC boundary. `gitLineSelection.test.ts`/`gitGraphLayout.test.ts` guard modifier selection, node endpoints and merge lanes; `GitGraphView.test.tsx` guards persisted graph defaults, history-only reloads, search clearing and focus; gitGraphFiles tests guard bounded folder derivation and local-day labels;
  `gitGraphState.test.ts` guards ref priority, width-aware tag/branch overflow, independent hidden groups, long-name shortening and aggregate cache bounds; Rust graph tests cover ahead/behind parsing; `GitGraphFiles.test.tsx` guards file double-click opening, context actions and missing-file disablement. `BranchMenu.reconcile.test.tsx` and `GitTagsDialog.test.tsx` guard single-click graph location, double-click checkout confirmation and popup retention; `GitGraphView.test.tsx` guards selective filter changes, position retention and toolbar reset return. Native `git_menu` tests keep repair/recovery out of the menu; graph-action tests cover detached-HEAD recent-branch fallback, stale saved-branch recovery and in-progress operation reset, while graph tests cover full-SHA navigation outside the current scope. `tabs.test.ts` guards standalone graph panes; `GitHistoryDialogs.test.tsx` guards direct cherry-pick/branch checkout, full-message editing, SHA targeting and dismissal;
  `GitEnvironmentSettings.test.tsx` guards saved/draft states and unsaved connection tests;
  `GitSshSettings.test.tsx` guards file selection and global-only SSH; `GitPatchPreview.test.tsx` guards batched diff/blame scrolling and sticky line prefixes.
  `GitRepositoryDialog.test.tsx` guards push mapping and current-branch deletion protection. Native selected-push/batch-delete tests guard source snapshots, leases and partial completion. Native recovery/branch/merge/submodule/store-inventory tests protect snapshots, untracked files and global credential independence. Native graph/line/rebase tests use isolated repositories to guard history scopes, streamed pages, excessive
  refs, process-group cancellation, partial index/worktree edits, CRLF/EOF and merge-preserving reword.
  `Picker.test.tsx` guards bounded long menus and modal focus/escape. `gitUiLimits.json` is the shared numeric owner; Git global config tests guard changed-only safe key writes.
- `ChatPaneHost.test.tsx` guards on-demand AgentChat mounting, unmounting inactive chats and suppressing the UI when Agent is disabled; transcript and turn state remains in the shared store.
- `AgentChat.test.tsx` guards completion settling across repeated layout shifts, disabled native scroll
  anchoring while following, tail-content rendering and the measured jump control.
- Native `agent_providers` tests guard stored-provider normalization, the Claude/Codex base-URL rule and the
  per-provider injection: a third-party Claude base receives `CLAUDE_CODE_ATTRIBUTION_HEADER=0` so its
  per-request billing header cannot break prefix caching, while `anthropic.com`/`claude.ai` bases keep it.
- `memoryDisplay.test.ts` guards foreground-only process-memory polling, its 30-second interval and immediate
  sampling after focus/visibility returns.
- `fileOpen.test.ts` guards in-project versus standalone file routing, deepest-root choice and single-file
  drag behavior, plus the chat-composer split for a native drop (files attach, a folder is refused with a
  notice rather than replacing the workspace, an unclaimed drop opens the first file); native
  `parse_start_args` and Finder URL tests guard file-only launches, explicit directory opens and
  first-file selection; AppState tests guard per-window queued OS file requests.
- `agentDrop.test.ts` guards the native drop hit test: composer resolution, the Windows-only device-pixel
  conversion, falling back to null off every composer and a no-op store write for an unchanged hover.
  `AgentComposer.test.tsx` guards the `data-agent-drop` marker and the per-chat hover highlight.
- `agentContextLimit.test.ts` guards overflow recognition against the Codex, relay, Claude Code and
  Anthropic wordings, and keeps rate limits, auth errors and transport failures from being mistaken for it
  (compacting a session over a 401 would throw it away for nothing). It also guards full-window detection:
  a measured 100% reads as full, room left does not, and a missing count or window is never assumed full.
  `agent.test.ts` guards that compacting passes the pending-question gate only while the context is full and
  is still refused with room left. `agentCompact.test.ts` guards the
  compact request: newest-first tail within budget, tool output dropped, attachment text kept but paths not,
  the oversized-newest-message head, and the instruction's keep/don't-touch contract. `agent_providers`
  tests guard the per-model limits: a generated catalog is pointed at with `model_catalog_json` and no dead
  `model_context_window` flag is left behind, the path is TOML-escaped, Claude gets no context env var (its
  window is a launch tag, guarded in `claude.rs`), the reply ceiling reaches `CLAUDE_CODE_MAX_OUTPUT_TOKENS`
  for Claude and nothing for Codex, a saved `chat` wire format is sent as `responses` (Codex 0.172 refuses to
  start otherwise), and out-of-range values are dropped rather than clamped. `agent/catalog.rs` tests guard
  the derivation: the model is added with its window, built-in entries are preserved (a catalog that drops
  them sends every built-in model back to the fallback window), max_context_window is raised so the template
  cannot clamp the request, an existing slug is replaced instead of duplicated, and an unusable catalog
  yields no file. `AgentProvidersSettings.test.tsx` guards the per-model dialog, that a partly typed number
  survives, and that Codex is not offered the reply ceiling.
- `StatusBar.test.tsx` guards Pull invocation and keeps branch controls available when Source Control is hidden.
- `AgentComposer.test.tsx`/`agentContext.test.ts`/`agent.test.ts` guard CodeMirror key precedence, `/p` Enter selection, key/button send and stop focus, Shift+Enter and caret behavior, inline paste placement, atomic removal, attachment pruning, the attachment-only send gate and prompt/copy expansion; legacy pasted attachments remain sendable. `agent.test.ts` also guards memoized eviction sizes, and `AgentMessage.test.tsx` guards per-item memoization, the one-pass tool/output index, click-time copy serialization, `groupActivity` folding (threshold, top-level text/questions/errors) and the stall line in `AgentTurnStatus.test.tsx`.
- `rainbowBrackets.test.ts` bounds syntax scans; `blame.test.ts` guards idle cancellation. Font/settings tests
  guard weights, oblique face integrity, migration, export and cross-window keys; limits retain code owners.
- `TerminalPanel.test.tsx` guards tab/shell menu separation, copy enablement from the live selection and inert
  dispatch before a view mounts; `terminalClipboard.test.ts` guards the native clipboard calls, the empty-write
  skip and the shared failure toast; `terminalInput.test.ts` guards WKWebView IME Enter ordering so candidate
  confirmation never submits and the next Enter does; `terminalThemeReport.test.ts` guards mode-2031 tracking
  and report bytes. Native `terminal` tests guard UTF-8 locale resolution, the `COLORFGBG` dark/light mapping
  and the removal of inherited `GIT_EDITOR`/`GIT_SEQUENCE_EDITOR` overrides that would silence `git rebase -i`.

## Documentation contract

- Top-level `.ai` docs need a one-line summary, nonempty scopes and short bilingual keywords. Scope is
  repository-relative POSIX, each glob matches real files, and each doc scopes itself.
- Scopes govern routing; queries advise from metadata, retaining path matches.
- `docs:sync` regenerates the context table; `check:docs` rejects stale tables, bad metadata, unmatched globs
  and missing paths/links/scripts. Repeated prose warns, never deletes.
- Hard limits: context ≤2.5KB, AGENTS+context ≤4.5KB, fixture bundle ≤24KB. Targets: bundle ≤16KB, doc ≤6KB,
  `.ai` ≤80KB. Token counts are rough bytes/4; metadata reads cap at 16KB.
- Skill wrappers need a directory-matching name, the canonical description verbatim and one canonical skill
  link. They contain no procedure. `.ai/skills/README.md` is the human index. CLAUDE.md imports AGENTS.md;
  preserve gate names, triggers and release behavior.
- The release flow ([tide-release](./skills/tide-release/SKILL.md)) stays main-only: preflight and verification,
  one subject-only commit, the next patch tag, then an atomic push of `main` and that tag. Never force,
  move or delete tags; the tag push, not the skill, owns installers and publication.
- Repository history integration policy is owned by `AGENTS.md`; keep the pull/rebase rule there instead of
  maintaining a second copy here.

Release history and delivery: [release.md](./release.md).
