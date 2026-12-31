---
summary: Git actions, diffs and conflicts
scope:
  - .ai/git.md
  - src/store/git.ts
  - src/store/gitCommitDraft.ts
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
  - src-tauri/src/commands/git/task.rs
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

Store owns status/actions. Rust owns mutations, paths and processes. See [UI](./git-ui.md), [graph](./git-extensions.md), [previews](./git-tools.md). Use `git -C`, LC_ALL=C, closed stdin, bounded timeouts, no prompts/editor/pager and Windows verbatim/UNC handling.

- Share repository GitSyncButton across panel/status. Show accessible icon progress, individual actions in repository menu. Shared GitCommitComposer remembers local height across repositories and scrolls internally. More groups generation, clearing, amend and skip-checks beside Submit. Ignore IME submits. Hover hides M only. Retain narrow discard, gate hints and distinct clean/filtered empties. Preserve cached rows, branch/stash controls and empty mark through refresh. Show initial/forced loading and retry initial failure.
- Serialize optimistic stage/unstage/single discard per root against index.lock. Keep commit/pull/push/fetch/undo/operations exclusive. Coalesce NUL porcelain v2 reads, retry once on drift. Status reads cover earlier scheduled edits only. Preserve later events and error recovery. Refresh on filesystem/save/terminal/Agent/focus. Gate idle polling on autoRefresh. Pure .git batches skip tree/file reloads. Advance revisions on .git/HEAD/branch/ahead-behind changes. Preserve scroll across revision/diff epochs. Separate Graph navigation from checkout with full OIDs.
- Ordinary commits retain hooks. Explicit skip-checks uses --no-verify. Managed amend/merge/cherry-pick/revert/rebase use a private empty hooks path throughout, including continue/skip/abort. Never change config.
- Discard All confirms, snapshots, suspends refresh/save and rejects drift, unsafe paths, conflicts or placeholders before mutation. Check untracked paths first. Restore tracked from index. Stop on failure and restore only unprocessed rows. Stash excludes untitled, Pop omits --index. Confirm soft reset for Undo Last Commit. Reset All confirms tracked loss, preserves untracked and reports git.noCommitToReset without HEAD.

- Keep ordinary commit drafts per root in window memory. Clear on project release or successful submission of the unchanged draft. Undo fills only an empty draft. Keep automatic amend and operation messages separate. Reset transient options when HEAD, branch or operation changes.
- Intersect path filters with session scope, matching both rename paths. Keep conflicts visible. Batch actions use listed files. Hide bulk discard and block reset under a filter. Unstage both workspace sides of a rename. Count outside deletions and allow the cached removal fallback only on a confirmed unborn branch.

## Agent changes

- Disposable index snapshots use turn_changes/git_turn_diff. Undo pauses edits/saves, drains index writes, checks full tree IDs, literal paths and rename sides against blob/mode/index. Restore selected worktree/index deltas only. Missing trees fail with git.turnSnapshotMissing. Never commit on undo.
- Task review scopes a selected turn or checkpoint through disk to recorded paths. Keep preexisting edits in the baseline. Only restore a file or selected text hunks with exclusive writer access and complete, continuous evidence. Block intervening edits across rename chains, staged changes, HEAD changes and disk drift. Rebuild patches from the trees, match the preview and leave the index intact. Limits live in `commands/git/task.rs` and `commands/git.rs`.
- Scope Agent files to latest loaded root/chat/message card. Omit undone rows. File scope grants no line ownership. Preserve diff tabs and line staging. Explicit full Git from incomplete turn evidence clears turn and path filters without staging.
- On revisions, git_turn_review_paths compares visible HEAD/disk files with both trees within MAX_TURN_FILES in commands/git.rs. Reject stale results. Separate unsaved/partial staging flags from review.
- Commits include the full index. Confirm hidden staged files, including outside the root on Continue. Hide mixed-scope staged Agent actions. Pin confirmed fingerprints when available, always for filters and Continue. Rust rechecks branch, HEAD, index, operation and pending message before writing. Navigation never stages, commits or pushes.

## Diff

- Retheme in place, preserving drafts and undo.

- Blame disk or dirty buffers (`blame --contents -`). Reject stale rows, retain rename/previous paths. Attribute untracked lines to current user, uncommitted. Serialize silent prefetch, diff first. Show hover blame immediately, independently merge active diff/details. Keep explicit line reads outside file cache.
- Use /dev/null for non-ignored untracked files and indexed files without HEAD. Ignore rules never hide tracked edits. Caps belong to memoryBudget/Rust. Edit only unstaged worktree after-panes. Lock binary, truncated, oversized, deleted and dirty-overlap cases. Refresh epochs on save and guard unsaved closes.
- Editable split diffs share one line height and follow worktree folds. Reserve deleted rows visually without changing draft text. Only paired patch panes insert fold bars.
- DiffView/diffScroll and editor/conflicts retain top line through edits. Suppress echo. Sync both viewports and virtual rows on scroll, request CodeMirror measurement before paint.
- Only the mounted editable diff owns its [disk comparison](./editor.md) draft. Replacing the pane invalidates pending comparisons. Manual saves preserve disk EOL.

Disabled [Git](./settings.md) suppresses navigation, polling, background fetch, automatic blame and decorations. Preserve tabs, explicit reconciliation and Agent snapshot safety.
