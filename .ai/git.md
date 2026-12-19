---
summary: Git actions, diffs and conflicts
scope:
  - .ai/git.md
  - src/store/git.ts
  - src/store/git.test.ts
  - src/store/blame.ts
  - src/store/blame.test.ts
  - src/store/commitHover*.ts
  - src/components/CommitHoverCard*.tsx
  - src/components/AgentTurnChanges*.tsx
  - src/components/DiffView.tsx
  - src/components/DiffView.test.tsx
  - src/components/diffLines.ts
  - src/components/diffLines.test.ts
  - src/lib/diffDraftRegistry.ts
  - src/components/diffScroll.ts
  - src/components/diffScroll.test.ts
  - src/components/virtualRows*.ts
  - src/components/useRafViewport*.ts
  - src/components/GitPanel*.tsx
  - src/components/BranchMenu.tsx
  - src/components/BranchMenu*.test.*
  - src/components/DiffRuler.tsx
  - src/components/diffHighlight.ts
  - src/lib/conflictFiles.ts
  - src/lib/repoReconcile.ts
  - src/editor/conflicts.ts
  - src-tauri/src/commands/blame.rs
  - src-tauri/src/commands/git.rs
  - src-tauri/src/paths.rs
  - src-tauri/src/proc.rs
keywords:
  - git
  - diff
  - checkout
  - branch
  - conflict
  - discard
  - 分支
  - 差异
  - 冲突
  - 丢弃
---
# Git, diff and conflicts

## Ownership

The Git store owns status and actions; Rust owns mutations, paths and processes. Preview limits belong to
[git-tools.md](./git-tools.md), workflow dialogs to [git-ui.md](./git-ui.md) and graph behavior to
[git-extensions.md](./git-extensions.md). `DiffView`/`diffScroll` position views; `editor/conflicts` resolves
edits.

## Status and actions

- Stage, unstage and single-file discard move rows optimistically, queue per root so mutations never race
  `index.lock`, and coalesce status refresh. They skip the global busy lock; commit, pull, push, fetch, undo
  and operation controls stay exclusive and wait for queued index work. A refresh during a read becomes one
  coalesced follow-up.
- Read NUL-delimited porcelain v2 once, skip unchanged state and refresh diffs through root/tab `diffEpoch`
  without closing tabs. Fetch refreshes only branches/status. A changed branch invalidates the branch cache.
  Watcher, save, terminal, agent-turn and focus events always request status; `autoRefresh` gates only idle
  polling. Pure `.git` batches never rebuild the tree or reload files.
- Completed reads advance `revisions`; `historyRevisions` advances only for `.git`, HEAD, branch or
  ahead/behind changes. Graph reloads from history revisions; worktree diffs use `revisions` and `diffEpoch`.
  Background page reloads keep rows and scroll.
- StatusBar exposes branch switching, Pull, Fetch and Git Graph. Pull fetches then integrates the configured
  upstream using effective `pull.rebase` or the saved preference, and skips integration when not behind.
  [git-ui.md](./git-ui.md) owns pull summaries and staged Agent actions.
  The branch-list context menu has a separate Pull for tracked local branches: it fetches the upstream and
  fast-forwards the selected branch only, refuses dirty checked-out worktrees and divergent histories, and
  updates a non-current branch ref without switching. Branch payloads carry full object ids; display code
  abbreviates them, so graph navigation and history actions never submit a short SHA. Both branch sources
  include ahead/behind counts for their list and graph indicators.
- The branch popover keeps literal search (no spelling, autocorrect or capitalization), settles after 120ms and
  ignores IME composition until committed; clear/exact-name Enter settle at once. Memoized rows repaint only
  the highlight; stale lists load once. Click/Enter checks out and closes (remote confirms; current only
  closes). Right Arrow and the row-edge hover/focus action locate the branch in Git Graph and keep the picker
  open; row clicks never navigate there.
- Git rows single-click into a diff; double/context-click opens the file menu with lazy metadata. The
  source-control list hides the native gutter and paints an overlay thumb only while scrolling, then fades
  after idle; revealing or hiding it never changes row width.

## Commit and history hooks

Ordinary commits and commit-producing merge, cherry-pick and revert actions keep Git's configured hooks.
Amend and every Tide-managed rebase command use a private temporary empty `core.hooksPath`, suppressing
system, global and repository hooks throughout history rewrites, including interactive rebase, continue,
skip and abort. The override lasts only for that Git process and does not modify Git configuration. Explicit
skip-checks retains the existing `--no-verify` behavior for a normal commit.

## Blame and discard

- `git_blame(root, rel, contents, version)` reads disk for open/save/watcher and uses `blame --contents -` for
  a dirty buffer after editor-owned idle delay. Sequence numbers and result versions drop stale answers. Disk
  results cache by `root|rel|mtime`; buffer results stay with the tab. Porcelain maps rename targets and keeps
  previous paths; uncommitted rows are supported.
- `commitHover` owns hover intent and commit caches. Requests use blame's commit path, never a nearby hunk; an
  uncommitted row uses its worktree diff. Foreground reads immediately; background prefetch is serial and
  failure-silent. The header shows the author avatar for committed rows only; GitHub noreply ids resolve
  directly, other emails use Gravatar with an identicon and initial fallback. The card stays open while
  hovered, focused, or selecting text, and its text is selectable for copying. Outside click, Escape, or
  editor/list scroll dismisses it; internal card scroll does not. The card uses the shared popup surface: white
  for neutral light themes and the palette panel for tinted or dark themes.
- `discardAllChanges` confirms, snapshots, hides changes optimistically, suppresses refresh and suspends
  saves. Rust validates every path, conflict, placeholder and category before mutation; drift rejects the
  snapshot. Tracked files restore from the index; untracked files are checked before unlinking. Stop at first
  failure and restore only unprocessed rows.

## Stash, reset and undo

- `stashChanges` saves dirty project files, never untitled buffers, and stashes tracked changes. `popStash`
  applies a selected SHA without `--index` and drops it only on success; conflicts retain it. UI:
  [git-ui.md](./git-ui.md); preview: [git-tools.md](./git-tools.md).
- `applyPreviousStash` applies the newest immutable stash SHA without dropping it; the Commit tools menu and
  Git menu expose it, and the Git menu's single Stash item opens the stash browser. Undo last commit runs a
  confirmed soft reset and restores the message in the Source Control editor; the graph Reset menu and Git
  menu expose it. Reset All keeps its confirmed hard reset.
- `resetAll` confirms and runs `git reset --hard HEAD`: tracked changes are discarded, untracked files stay.
  Reset without HEAD reports `git.noCommitToReset`.
- `turn_snapshot` uses a disposable index. `turn_changes` and bounded `git_turn_diff` compare the two worktree
  trees within the root. Undo pauses edits and saves, drains queued index writes and rejects dirty targets.
  Validate full tree IDs and literal paths. Before any write, compare every selected path (both rename sides)
  to its final blob, mode and index entry. Reject conflicts as a group. Restore only selected files and index
  deltas, never commits. Pruned trees fail with `git.turnSnapshotMissing`. See [agent.md](./agent.md).

## Diff, conflict and process rules

- Graph working previews compare HEAD to worktree, including staged changes; unborn files compare with
  `/dev/null`. Other views use `/dev/null` only for untracked files. `memoryBudget.diffRows` and
  `git_diff_full` bound large diffs; cap stdout and stderr while draining. Conflict actions use `StateField`
  decorations.
- The "after" pane of an unstaged diff is an editable worktree buffer. Edits dirty the tab and use the normal
  unsaved-close guard; save writes the file, bumps `diffEpoch`, refreshes status and keeps the tab. Staged,
  binary, truncated, over-limit, deleted and dirty-overlapping diffs stay read-only.
- Editable-Diff external sync and conflict accept keep the top visible line: a whole replacement anchors the
  scroll target at the receiver's current line (not the deleted range), and conflict edits use a scroll snapshot.
- Side-by-side panes sync through their real scroll elements: `diffScroll.setPane` owns one passive native
  listener per pane (the CodeMirror worktree scroller registers on mount), mirrors input inside the event,
  and a programmatic write suppresses its own clamped echo. A pane mounting after the leader joins as a
  short-lived follower: its first layout scroll is corrected to the leader and cannot move an open anchor
  until a pointer/wheel/key gesture releases it. Detach clears only the element it registered. Programmatic
  writes skip the clamped read-back only while cached extents prove the request cannot clamp; extents refresh
  on mount, resize and windowed content changes.
- Changed rows use shared diff tokens and project into CodeMirror decorations for editable panes. Both plain
  panes render a windowed slice over one fixed-height row model (`virtualRows`), so DOM nodes and sticky line
  numbers do not grow with the file; the model also supplies scroll height and the first-change anchor.
  Inline diff panes pin line numbers on the inline axis and keep a measured content width so horizontal
  scrollbars never resize. Plain preview and blame rows span the full horizontal content width, so pinned
  line numbers never release partway through a pan. Open-file starts at the code at the split or unified
  viewport top, falling back to the first changed line without a settled view.
- An explicit open from Git lists, legacy Agent cards or reload bumps `diffReveal`: the view anchors to the third
  real code row above the first change (computed from the row model; fold and skipped-run rows do not count),
  including an already loaded tab and the unified preview; plain activation keeps position. Real input cancels
  an unfinished reveal; refreshes keep their ratio, and a pending reveal drops it.
- Use `git -C root`, disabled prompts/editors/pager, `LC_ALL=C` and closed stdin. Resolve `.git` roots without
  `rev-parse` when possible; the branch payload derives current/detached from the same `for-each-ref` scan.
  Probes use a short poll, network operations a longer timeout, and checkout never uses the short deadline.
  Preserve Windows verbatim/UNC paths.

## Change map

Workflow UI: [git-ui.md](./git-ui.md). Graph and environment: [git-extensions.md](./git-extensions.md).
Gate: [checks.md](./checks.md).
