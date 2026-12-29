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

- Share repository-scoped GitSyncButton across GitPanel/status bar. Pull, push and fetch show progress on the sync icon with screen-reader text only. Keep individual Pull/Push/Fetch in repository menu. All themes share GitCommitComposer with More and Submit to the right of the draft. Default to one visible line, remember one to three rows locally across repositories and scroll longer drafts internally. Group generation, clearing, amend and skip-checks in More. Ignore submit shortcuts during IME composition. Hide only the modified (M) badge on pointer hover. Retain discard in the menu on narrow panels. Derive hints from commit gates. Distinguish clean/filtered empty labels on the centered Tide mark. Keep cached rows, branch controls, stash availability and the empty mark stable during manual and background reads. Show loading for initial or forced reads and offer Retry after initial failure without a snapshot.
- Serialize optimistic stage/unstage/single discard per root against index.lock. Keep commit/pull/push/fetch/undo/operations exclusive. Coalesce NUL porcelain v2 reads, retry once on drift. Status reads cover earlier scheduled edits only. Preserve later events and error recovery. Refresh on filesystem/save/terminal/Agent/focus. Gate idle polling on autoRefresh. Pure .git batches skip tree/file reloads. Advance revisions on .git/HEAD/branch/ahead-behind changes. Preserve scroll across revision/diff epochs. Separate Graph navigation from checkout with full OIDs.
- Ordinary commits retain hooks. Explicit skip-checks uses --no-verify. Managed amend/merge/cherry-pick/revert/rebase use a private empty hooks path throughout, including continue/skip/abort. Never change config.
- Discard All confirms, snapshots, suspends refresh/save and rejects drift, unsafe paths, conflicts or placeholders before mutation. Check untracked paths first. Restore tracked from index. Stop on failure and restore only unprocessed rows. Stash excludes untitled, Pop omits --index. Confirm soft reset for Undo Last Commit. Reset All confirms tracked loss, preserves untracked and reports git.noCommitToReset without HEAD.

- Keep ordinary commit drafts per root in window memory. Clear on project release or successful submission of the unchanged draft. Undo fills only an empty draft. Keep automatic amend and operation messages separate. Reset transient options when HEAD, branch or operation changes.
- Intersect path filters with session scope, matching both rename paths. Keep conflicts visible. Batch actions use listed files. Hide bulk discard and block reset under a filter. Unstage both workspace sides of a rename. Count outside deletions and allow the cached removal fallback only on a confirmed unborn branch.

## Agent changes

- Disposable index snapshots use turn_changes/git_turn_diff. Undo pauses edits/saves, drains index writes, checks full tree IDs, literal paths and rename sides against blob/mode/index. Restore selected worktree/index deltas only. Missing trees fail with git.turnSnapshotMissing. Never commit on undo.
- Session filter follows latest loaded root/chat/message card. Match both rename paths, omit undone rows, retain conflicts and limit group actions to listed files. File scope grants no line ownership. Preserve diff tabs and line staging.
- On revisions, git_turn_review_paths compares visible HEAD/disk files with both trees within MAX_TURN_FILES in commands/git.rs. Reject stale results. Separate unsaved/partial staging flags from review.
- Commits include the full index. Confirm hidden staged files, including outside the root on Continue. Hide mixed-scope staged Agent actions. Pin confirmed fingerprints when available, always for filters and Continue. Rust rechecks branch, HEAD, index, operation and pending message before writing. Navigation never stages, commits or pushes.

## Diff

- Retheme the mounted worktree editor in place so palette and font changes preserve drafts and undo history.

- Blame uses disk or dirty buffers via `blame --contents -`. Reject stale rows, preserve rename/previous paths. Untracked lines belong to current user, uncommitted. Inline summary shows latest author/time and distinct authors on hover. Serialize background prefetch with file diff first and suppress speculative failures. Show blame on hover immediately, merge diff and details independently for the active target. Keep explicit line reads out of the file cache.
- Use /dev/null for non-ignored untracked files and indexed files without HEAD. Ignore rules never hide tracked edits. Caps belong to memoryBudget/Rust. Edit only unstaged worktree after-panes. Lock binary, truncated, oversized, deleted and dirty-overlap cases. Refresh epochs on save and guard unsaved closes.
- DiffView/diffScroll and editor/conflicts preserve top line through edits. Suppress mirror echo. Update both viewports on the same scroll event, committing virtual rows synchronously and requesting CodeMirror measurement before paint.
- Only the mounted editable diff owns its [disk comparison](./editor.md) draft. Replacing the pane invalidates pending comparisons. Manual saves preserve disk EOL.

When [Git integration](./settings.md) is off, suppress navigation, status polling, background fetch, automatic blame and decorations. Keep open tabs, explicit operation reconciliation and Agent snapshot safety independent.
