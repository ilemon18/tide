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
  - src/components/GitPanel*.tsx
  - src/components/BranchMenu.tsx
  - src/components/BranchMenu.test.ts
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

Git store owns status/actions; Rust owns mutations, paths and processes. Small previews enforce configured limits before parsing ([Git tools](./git-tools.md)). DiffView/diffScroll position views;
`editor/conflicts` resolves edits.

## Status and actions

- Stage/unstage/single-file discard move rows optimistically, queue per root so index mutations never race
  `index.lock`, and coalesce status into one refresh. They skip the global busy lock; commit/pull/push/fetch/
  undo/operation controls stay exclusive and wait for queued index work.
- Read NUL-delimited porcelain v2 once; coalesce status, skip unchanged `setState`, respect branch-cache TTL
  and refresh diffs through root/tab `diffEpoch` without closing tabs. Fetch refreshes only branches/status.
  Pure Git watcher batches must not rebuild the tree or reload files. Mixed batches:
  [file-tree.md](./file-tree.md).
- A refresh requested while the same root is already reading status marks one coalesced follow-up rather than
  disappearing. A changed branch invalidates the cached branch list; terminal completion can request the same
  reconciliation through [terminal.md](./terminal.md). Local watcher, save, terminal-completion, agent-turn
  completion and focus events always coalesce a status read; `autoRefresh` gates only idle/fallback polling.
  Completed reads advance a per-root `revisions` counter; watcher worktree batches touch it explicitly.
  A separate `historyRevisions` counter advances only on `.git`, HEAD, branch or ahead/behind changes.
  GitGraph reloads pages from `historyRevisions` or an explicit action, while `revisions`/`diffEpoch` refresh
  the worktree diff; background page reloads keep the rendered rows and scroll. An open BranchMenu
  force-reloads when `branchesAt` is invalidated.
- StatusBar exposes branch switching, a borderless Pull glyph (the `download` icon, not the circled
  `git-pull`), Fetch and Git Graph. Pull also stays available in the Git panel, Graph and command palette; it
  fetches then integrates the current branch's configured upstream using Git's effective `pull.rebase` (or the
  saved Git preference when unset), and skips integration when the fetched branch is not behind. Pull and Fetch
  share the busy spinner and are disabled while another Git operation is active; errors use the shared Git
  failure dialog.
- Git rows single-click into their diff; double/context-click opens the file menu with lazy metadata.
  Respect Agent/symlink rules; placeholders get no mutations.
- Hover actions share centered 18px slots, with a 2px inset from the right edge. `Icon` owns optical glyph
  alignment; disabled controls retain hints and use not-allowed rather than suppressing pointer events.

## Blame and discard

- `git_blame(root, rel, contents, version)` is content-aware: open / save / watcher read the file on disk,
  while a dirty buffer uses `blame --contents -` after the editor-owned idle delay. Request sequence
  numbers and the result `version` drop stale answers, so a shifted line never keeps the old commit. Disk
  results cache by `root|rel|mtime` under `memoryBudget.blameEntries`; buffer results stay on their tab.
  Porcelain maps `filename` to `origPath` (the rename-aware diff target) and keeps `previous`; 40/64-digit
  SHAs and all-zero uncommitted rows are parsed. `stateCache` applies results; editor scheduling:
  [editor.md](./editor.md).
- `store/commitHover` owns hover intent and completed content: details cache by `root|sha`, file diffs by
  `root|sha|path` (all hunks; the card renders only the added target line) under `memoryBudget.commitDetails`.
  Diff requests use blame's commit path and never fall back to a nearby hunk; an uncommitted row uses its own
  working-tree diff. Foreground reads immediately; background prefetch is serial with only the latest target;
  failures stay silent. Clicking a change bar selects the line and opens the commit card, including uncommitted rows.
- `discardAllChanges` confirms, snapshots, hides changes optimistically, suppresses refresh and suspends
  saves. `git_discard_changes` validates every path, conflict, placeholder and Git category before mutation;
  drift rejects the snapshot. Tracked files restore from the index; untracked files are probed with
  `git ls-files` before unlinking. Stop at first failure and return processed paths plus a coded error.
  IPC failure restores the snapshot; partial failure restores only unprocessed rows.

## Stash, reset and undo

- `stashChanges` saves dirty project files (never untitled), suspends saves, then runs `git stash push`
  (tracked only). `popStash` applies a selected SHA without `--index`, drops it only on success; conflicts retain it. `resetAll` confirms and runs `git reset --hard HEAD`: tracked changes are discarded, untracked files
  stay. Reset without HEAD reports `git.noCommitToReset`.
- `turn_snapshot` copies `<gitdir>/index`, reads its tree, then builds a worktree baseline with
  `GIT_INDEX_FILE=<tmp> git add -A -- .` plus `git write-tree`, leaving the real index/worktree untouched.
  `turn_changes` diffs the two worktree trees; committed agent work still appears and HEAD/index are never
  compared. `git_turn_revert` preflights targets, deletes created files first, writes baseline blobs
  atomically with the exec bit, prunes emptied dirs and restores index entries from the baseline tree.
  Pruned baselines fail with `git.turnSnapshotMissing`; undo restores only listed rows and never rewrites
  commits. Card contract: [agent.md](./agent.md).

## Diff, conflict and process rules

- Graph working previews compare HEAD to worktree, including staged changes; unborn files compare against `/dev/null`. Other views compare against `/dev/null` only for untracked files; empty worktree=index or index=HEAD becomes a normal
  tab with scroll preserved. `memoryBudget.diffRows` and `git_diff_full` bound large diffs; cap full-context stdout and stderr while draining, before allocation. Synchronize input per axis/frame and detect echoes from actual
  offsets. Conflicts skip IPC without markers, then use loaded status unless stale. Block conflict actions
  use `StateField` decorations, never a `ViewPlugin` decoration set.
- The "after" pane of an unstaged diff is a directly editable full worktree buffer: no edit-mode toggle.
  Edits mark the diff tab dirty, so the existing unsaved-close guard applies; an explicit save writes with
  `writeFile`, bumps root `diffEpoch`, refreshes status and keeps the tab open. Staged/binary/truncated/
  over-limit diffs, deleted worktree files and an open dirty tab for the same path stay read-only.
- Changed rows are tinted from derived tokens (`--c-diff-add` / `--c-diff-del` and their `-strong` slices), so
  every palette keeps the same weight: added lines are one step deeper than the surface, a replaced line adds a
  deeper intraline slice, and a deletion stays on the "before" side. The editable pane is a plain buffer, so
  `diffLines.ts` projects the same rows into CodeMirror line/mark decorations (recomputed on doc change and
  re-dispatched on refetch) instead of leaving the right side unmarked.
- Inline diff panes pin their line-number column on the inline axis: horizontal panning moves only the code,
  while vertical scrolling keeps every number attached to its row. The pinned surface must stay opaque (theme
  background or diff tint) so scrolling code cannot show through the digits.
- The header's "Open file" continues in the normal file tab at the first changed line: `firstChangeLine` maps
  the first change row to its "after" line (a pure deletion lands on the next surviving line), and
  `openAt(..., { caret: true, temporary: false })` places the caret without selecting text.
- Use `git -C root`, `GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0`, disabled editors/pager, `LC_ALL=C` and
  closed stdin. Resolve `.git` roots without `rev-parse` when possible; probes use a short poll, network uses
  the longer timeout, and checkout never uses the short deadline. Paths preserve Windows verbatim/UNC semantics; IPC: [context.md](./context.md).

## Workflow UI

[git-ui.md](./git-ui.md) owns branch dialogs/config/identity/stash selection. File groups support Shift range
and Ctrl/Cmd additive selection; highlighting never changes staging. File-row checkboxes sit 4px inside the group checkbox. Row checkboxes stage/unstage only that
file; group checkboxes are the sole bulk stage/unstage control and operate on all real files in that group,
excluding directory placeholders. Group headings share semibold type, a subtle neutral background and count
badges; staged uses the checkbox's theme accent, changes uses foreground, and conflicts keeps danger.
When staged and changes both exist, a thin divider has 2px spacing above and below. Row hover exposes the
group's staging action plus the shared file menu, and tracked changes add a danger-colored Discard before it
(untracked rows omit Discard: they have no index entry to restore, so deleting them stays in the file menu);
the rest of the file actions stay in that menu. Bulk conflict resolution
stays disabled. Context actions snapshot only their group; multi-selection disables path/name copying. Discard restores from index;
Remove deletes worktree files preserving index; Ignore adds escaped untracked paths atomically. Preflight
all targets; partial deletion closes only completed tabs, resumes saves only for unprocessed paths.

Graph, line operations, native menu and environment settings: [git-extensions.md](./git-extensions.md).

## Change map

Gate: [checks.md](./checks.md).
