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

Graph/history and shared controls: [git-extensions.md](./git-extensions.md). Mutations and serialization:
[git.md](./git.md); process lifecycle: [tasks.md](./tasks.md).

## Repository boundary and toolbar

Git extensions require the active project's valid working repository; never fall back to another project.
Ordinary directories, bare repositories and invalid `.git` placeholders hide graph and toolbar entries; the
Source Control activity entry stays available for an ordinary directory to show its initialization hint.
Linked worktrees and unborn repositories remain supported. Native graph, history, tag, stash and action work
validate the working repository; an invalidated graph closes and releases reads. The native Git menu appears
only for the focused repository window.

Toolbar groups are Commit; Pull/Push/Fetch; Branch/Stash/Reset/Refresh/Tag. Commit toggles Source Control;
Actions, Tags and More sit on the right. More owns remote browsing, settings, gitdir, native terminal and
recovery. Search is fixed-width on the left; filters align right. Commit Id is the displayed prefix; Copy SHA
copies the full hash. Branch lists and the history filter can copy names.

## Actions

Actions are global configuration in `git-actions.json` with bounded revision-checked atomic writes. First-use
presets select platform scripts; Async Tags stays last. Existing edits, deleted entries and empty lists remain
user-owned. The menu loads config only when opened; the editor changes names and multiline commands only.

Selecting an action shows one confirmation with its command. The task process manager then runs it without task
history, success output or status UI. Only failures open the copyable, redacted Git error dialog; failure
output is capped by `gitUiLimits.json`/task limits. Cleanup reaps child processes and holds the Git mutation
lock until exit.

## Tags and stash

Tag Add/Remove share fixed geometry. Add takes name and selected/typed SHA, uses a bounded commit picker and
optionally pushes to a remote. Resolve and validate before creation; push failure reports separately and
retains the created tag. Local browsing streams paged refs and resolves annotated targets. Context actions copy,
checkout, push and delete; delete validates OIDs and uses one atomic update-ref transaction. Push pins OIDs
without force.

Stash selection previews files and one bounded diff, including an optional untracked third parent. Lists keep
bounded pages and cancel reads on selection/close. The footer offers Pop once; Apply and Delete stay in the
row context menu. Actions resolve the immutable SHA; Pop drops only after successful application.

Checkout-as creates and switches a user-named branch from the selected ref; remote defaults strip the remote
prefix. Fresh HEAD and source OID protect stale dialogs. Cherry-pick offers immediate commit and source ID
(`-x`); `--no-commit` disables source-ID inclusion. Merge commits retain mainline selection.

## Preview memory

`gitPreviewLimits.json` owns byte and line defaults; schema 21 shares them globally and lightweight mode halves
them. Native output caps and frontend UTF-8/line scans precede hunk parsing. Over-limit previews return empty
content with `truncated`; never render partial giant patches. Full editor diffs keep their own bounds.

Tests and verification: [checks.md](./checks.md).
