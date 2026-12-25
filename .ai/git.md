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
  - src/components/GitSyncButton.tsx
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

- Source Control and the status bar share `GitSyncButton` and the store's repository-scoped sync. During Fetch, the sync icon shows progress and the status text stays screen-reader only. Keep individual Pull, Push and Fetch actions in the repository menu.

The store owns status/actions; Rust owns mutations, paths and processes. UI: [git-ui.md](./git-ui.md); graph: [git-extensions.md](./git-extensions.md); previews: [git-tools.md](./git-tools.md). `DiffView`/`diffScroll` position views; `editor/conflicts` owns conflict edits.

- Offer Retry after an initial status read ends without a snapshot. Keep existing rows through background refresh.
- Stage/unstage/single discard update optimistically and queue per root so mutations never race `index.lock`; commit, pull, push, fetch, undo and operations stay exclusive. Coalesce refreshes and retry once if a read changes itself. Read NUL-delimited porcelain v2; filesystem/save/terminal/agent/focus refresh, `autoRefresh` gates idle polling and pure `.git` batches never reload tree/files. `.git`/HEAD/branch/ahead-behind changes advance revisions; worktree diffs use revision/diff epochs and background reloads keep scroll. Branch payloads carry full OIDs and separate checkout from Graph navigation.
- Normal commits keep hooks. Tide-managed amend/merge/cherry-pick/revert/rebase suppress all hooks through a private empty hooks path for every step including continue/skip/abort, without config changes. Explicit skip-checks keeps `--no-verify` for ordinary commits.
- Blame reads disk or dirty buffers via `blame --contents -`, rejects stale rows and preserves rename/previous paths; untracked new files are synthesized as uncommitted lines by the current user, and their working-tree hover diff compares against `/dev/null`; when inline blame is enabled, a file-level summary above line 1 shows the latest author and time with a hover list of distinct authors; hover reads are serialized and failure-silent.
- Discard All confirms/snapshots, suspends refresh/save and validates paths/conflicts/placeholders before mutation; drift rejects the snapshot. Restore tracked files from the index, check untracked paths first, stop at first failure and restore only unprocessed rows. Stash excludes untitled buffers and Pop never uses `--index`. Undo last commit is a confirmed soft reset; Reset All confirms tracked loss, keeps untracked files and reports `git.noCommitToReset` without HEAD.
- Turn snapshots use a disposable index and `turn_changes`/`git_turn_diff`. Undo pauses edits/saves, drains index writes, validates full tree IDs/literal paths and rename sides against blob/mode/index, restores only selected worktree/index deltas and never commits; missing trees fail with `git.turnSnapshotMissing`.
- The session-only Agent filter follows the latest loaded card by root/chat/message. Match both rename paths,
  exclude undone rows, keep conflicts visible and restrict group actions to listed files. File membership never
  implies line ownership. Keep normal diff tabs and line staging. On Git revisions, `git_turn_review_paths`
  compares HEAD and disk to the two trees for visible files within `MAX_TURN_FILES` in `commands/git.rs`.
  Ignore late results and flag unsaved or partially staged files separately from snapshot review marks.
- A filtered commit still includes the full index. Count hidden staged rows including outside the workspace,
  require explicit confirmation for mixed scope and hide staged Agent actions there. Recheck the HEAD and
  porcelain fingerprint immediately before commit. Never stage, commit or push on navigation.
- Previews compare HEAD to worktree; `/dev/null` applies only to unborn/untracked and caps live in `memoryBudget`/Rust. Only unstaged worktree after-panes are editable; staged, binary, truncated, over-limit, deleted and dirty-overlap cases stay read-only. Saving refreshes epochs and protects unsaved closes; editable diffs/conflicts keep top line and mirrored panes suppress echo. Mirrored panes refresh their viewport inside the same scroll event (virtual rows commit synchronously, CodeMirror requests a measure before paint) so fast scrolling never exposes a blank slice.
- Git processes use `git -C`, no prompts/editor/pager, `LC_ALL=C`, closed stdin, bounded timeouts and Windows verbatim/UNC path handling.
- GitPanel derives submit guidance from the existing commit gates. Empty change lists center the monochrome Tide mark below the controls, with distinct accessible labels for filtered and clean states. During status reads preserve cached rows and suppress the empty mark.
