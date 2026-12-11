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
[git.md](./git.md).

## Repository boundary and toolbar

Git extensions require the active project's valid working repository; never fall back to another project.
Ordinary directories, bare repositories and invalid `.git` placeholders hide graph and toolbar entries; the
Source Control activity entry stays available for an ordinary directory to show its initialization hint.
Linked worktrees and unborn repositories remain supported. Native graph, history, tag, stash and action work
validate the working repository; an invalidated graph closes and releases reads. The native Git menu appears
only for the focused repository window.

Toolbar groups are Commit; Pull/Push/Fetch; Branch/Stash/Reset/Refresh/Tag. Commit toggles Source Control;
compact Stash browser, Tags and More icons sit on the right. Tag sync is available in the Tags dialog and Git
menus. More owns remote browsing, settings, gitdir, native terminal and return-to-branch recovery. The custom
Actions toolbar and editor are removed. Search is narrower and fixed-width on the left; branch scope and
tri-state Remote/Tags filters align right. Date sorting lives in the Date column heading. Commit Id is the
displayed prefix; Copy SHA copies the full hash. Branch lists can copy names.

## Tag synchronization

Sync Tags previews a selected remote against local tags and the local remote-tag cache. It reads remote refs,
then fetches into local `refs/tags/*` and `refs/tide/remote-tags/<remote>/*`; it never pushes or deletes a
remote ref. Missing remote tags are removed locally and require a second confirmation. A fingerprint check
rejects stale previews, and the fetch updates both local ref sets atomically. The Tags dialog and Git menus use
the same preview; completion reloads graph refs.

## Tags and stash

Tag Add/Remove share fixed geometry. Add takes name and selected/typed SHA, uses a bounded commit picker and
optionally pushes to a remote. Resolve and validate before creation; push failure reports separately and
retains the created tag. Local browsing streams paged refs and resolves annotated targets. Single-click locates
the tag target in graph history; double-click confirms checkout. Context actions copy, checkout, push and
delete; delete validates OIDs and uses one atomic update-ref transaction. Push pins OIDs without force.

The Stash icon and Git menu open the stash browser. Stash selection previews files and one bounded diff,
including an optional untracked third parent. Lists keep bounded pages and cancel reads on selection/close.
The footer offers Pop once; Apply and Delete stay in the row context menu. Clear all stashes is red and requires
confirmation. Apply previous stash applies the newest immutable SHA without dropping it. Pop drops only after
successful application; the Commit tools menu keeps only Apply previous stash.

Checkout-as creates and switches a user-named branch from the selected ref; remote defaults strip the remote
prefix. Fresh HEAD and source OID protect stale dialogs. Cherry-pick offers immediate commit and source ID
(`-x`); `--no-commit` disables source-ID inclusion. Merge commits retain mainline selection.

## Preview memory

`gitPreviewLimits.json` owns byte and line defaults; schema 21 shares them globally and lightweight mode halves
them. Native output caps and frontend UTF-8/line scans precede hunk parsing. Over-limit previews return empty
content with `truncated`; never render partial giant patches. Full editor diffs keep their own bounds.

Tests and verification: [checks.md](./checks.md).
