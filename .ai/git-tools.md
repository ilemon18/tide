---
summary: Git actions, tags and previews
scope:
  - .ai/git-tools.md
  - src/components/GitGraphView*.tsx
  - src/components/GitActionsDialog*.tsx
  - src/components/GitTagsDialog*.tsx
  - src/components/GitCommitPicker*.tsx
  - src/components/GitStashBrowser*.tsx
  - src/components/GitPreviewSettings*.tsx
  - src/lib/gitActions*.ts
  - src/lib/gitActionDefaults.json
  - src/lib/gitPreview*.ts
  - src/lib/gitPreviewLimits.json
  - src-tauri/src/commands/git_actions.rs
  - src-tauri/src/commands/git_tags.rs
keywords:
  - actions
  - tags
  - stash-preview
  - preview-limit
---
# Git tools

Graph/history and shared controls: [git-extensions.md](./git-extensions.md). Git mutations and serialization:
[git.md](./git.md); process lifecycle: [tasks.md](./tasks.md).

## Repository boundary and toolbar

Git extensions require the active project's valid working repository; never fall back to another project.
Ordinary directories, bare repositories and invalid `.git` placeholders hide entries. Linked worktrees and
unborn repositories remain supported. Native graph reads/history/tag/stash/action execution validate the working repository.
An invalidated graph closes and releases reads. Native Git menu appears before Help
only for the focused repository window.

Toolbar groups: Commit; Pull/Push/Fetch; Branch/Stash/Reset/Refresh/Tag, with extra spacing between groups.
Toolbar labels stay English: Commit, Pull, Push, Fetch, Branch, Stash, Reset, Refresh, Tag. Commit toggles the
source-control sidebar; right controls are Actions, Tags and More. More owns remote browsing/settings/gitdir/
native terminal/recovery. Search stays fixed-width left and shows a clear button while nonempty; other filters align right. Graph entrances use accent.
Commit Id is the eight-character displayed identifier; Copy SHA copies the full hash, Copy Commit Id the
displayed prefix. Branch lists and the history branch filter offer name copying.

## Actions

Actions are global app configuration in `git-actions.json`, with bounded revision-checked atomic writes.
First-use presets select Windows/macOS/Linux scripts; Async Tags is listed last. Existing edits, deleted entries
and empty lists remain user-owned; moving Async Tags never changes its name or command. The menu loads config
only when opened; the editor only changes names and multiline commands.
Selecting an action shows one confirmation with its command. After confirmation, the existing task process
manager runs it without task history, success output or status UI. Only failures open the copyable, redacted
Git error dialog; captured failure output is capped at 64 KiB. The task lifecycle reaps child processes on
workspace/window cleanup and the Git mutation lock remains held until exit.

## Tags and stash

Tag Add/Remove share fixed geometry. Add takes name and selected/typed SHA, bounded commit picker, optional
push and remote. No advanced controls. Resolve the commit and validate HEAD/ref/remote before creation;
push failures report separately and retain the created tag. Local tag browsing streams paged refs, retains
at most three pages, and resolves annotated commit targets. Context actions: copy name, checkout, push,
delete. Delete validates OIDs and uses one atomic update-ref transaction. Push pins OID without force.

Stash selection previews files and one bounded diff, including an optional untracked third parent. File and
stash lists retain at most three pages. Cancel reads on selection/close. The footer offers Pop once; the row
context menu offers Apply (keeps the stash) and confirmed Delete. Actions resolve the current selector from
its immutable SHA. Pop drops only after successful application.

Checkout as creates and switches a user-named branch from the selected branch/ref/commit; remote defaults
strip the remote prefix. Fresh HEAD and source OID protect stale dialogs. Cherry-pick offers immediate commit
and source ID (`-x`); `--no-commit` disables source-ID inclusion. Checkout and cherry-pick execute directly
from their operation dialog without a redundant second confirmation. Merge commits retain mainline selection.

## Preview memory

`gitPreviewLimits.json` owns developer-requested defaults: 200KB (204800 bytes), 2000 lines. Global settings
schema 21 shares byte/line limits across windows; lightweight mode halves them. Git settings owns a separate
preview tab. Native output caps and frontend UTF-8/line scans precede hunk parsing. Over-limit previews return
empty content with `truncated`; never render partial giant patches. Full editor diffs retain existing bounds.
Tests and verification inventory: [checks.md](./checks.md).
