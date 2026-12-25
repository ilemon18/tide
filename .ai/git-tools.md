---
summary: Git graph, tags and previews
scope:
  - .ai/git-tools.md
  - src/components/GitGraphView*.tsx
  - src/components/GitTagsDialog*.tsx
  - src/components/GitCommitPicker*.tsx
  - src/components/GitStashBrowser*.tsx
  - src/components/GitPreviewExpansion.tsx
  - src/components/GitPreviewSettings*.tsx
  - src/lib/gitPreview*.ts
  - src/lib/gitPreviewLimits.json
  - src-tauri/src/commands/git_tags.rs
keywords:
  - graph
  - tags
  - stash-preview
  - preview-limit
---
# Git tools

Graph/history: [git-extensions.md](./git-extensions.md). Mutations: [git.md](./git.md).

- Require the active project's working repository and never fall back to another project. Ordinary, bare and invalid
  repositories hide graph/toolbar features; Source Control may show an initialization hint. Worktrees/unborn repos
  work; the native menu targets only the focused repository.
- Sync Tags previews one remote against local/tag-cache refs, fetches both local sets and never pushes/deletes remote
  refs. Missing remote tags require a second confirmation; fingerprint checks reject stale previews and fetch is
  atomic. Tag Add/Remove validate names/full OIDs first; push failure stays separate from creation. Delete is one
  atomic update-ref transaction and push never forces.
- Stash browser previews files and one bounded diff including an optional untracked parent. Pop applies an immutable
  SHA and drops only after success; Clear confirms and Apply/Delete are row actions. Apply previous stash never drops.
  Checkout-as/cherry-pick validate fresh HEAD/OIDs; `-x` is omitted with `--no-commit` and merges require mainline.
- `gitPreviewLimits.json` owns byte/line defaults and lightweight scaling. Native caps and UTF-8/line scans precede
  hunk parsing. Only explicit expansion uses the larger budget for the selected file and revision. Over-limit previews return empty `truncated` content, never partial patches.
