---
summary: Git graph and environment tools
scope:
  - .ai/git-extensions.md
  - src/components/GitGraphView*.tsx
  - src/components/GitRepositoryDialog*.tsx
  - src/components/GitGraphFiles*.tsx
  - src/components/GitActionsDialog*.tsx
  - src/components/GitActionTrigger*.tsx
  - src/components/GitActionAdvancedSettings*.tsx
  - src/components/GitActionsMenuButton*.tsx
  - src/components/GitActionEnvironmentDialog*.tsx
  - src/components/GitActionResultDialog*.tsx
  - src/components/dialogBackdrop.ts
  - src/components/GitAvatar*.tsx
  - src/components/GitHistoryDialogs*.tsx
  - src/components/GitPatchPreview*.tsx
  - src/components/GitBlameView*.tsx
  - src/components/GitEnvironmentSettings*.tsx
  - src/components/GitSshSettings*.tsx
  - src/components/GitGlobalSettings*.tsx
  - src/components/GitRepairDialog*.tsx
  - src/components/GitErrorDialog*.tsx
  - src/components/GitMenuController*.tsx
  - src/components/GitMenuController*.test.tsx
  - src/components/Picker*.tsx
  - src/components/Checkbox*.tsx
  - src/lib/gitGraph*.ts
  - src/lib/gitgt*.ts
  - src/lib/gitLineSelection*.ts
  - src/lib/gitErrors*.ts
  - src/lib/gitUiLimits.json
  - src/lib/gitActions.ts
  - src/lib/gitActionLimits.json
  - src/lib/gitCredentialDiscovery.json
  - src-tauri/src/commands/git_graph*.rs
  - src-tauri/src/commands/git_actions.rs
  - src-tauri/src/commands/git_lines.rs
  - src-tauri/src/commands/git_environment.rs
  - src-tauri/src/commands/git_repair.rs
  - src-tauri/src/commands/git_test_repo.rs
  - src-tauri/src/git_menu.rs
keywords:
  - graph
  - rebase
  - authentication
  - checkbox
  - Git提交图
  - 行级暂存
  - 凭据
---
# Git extensions

Workflow: [git-ui.md](./git-ui.md); mutations: [git.md](./git.md). GitGT is a visual reference only; never import its
data or configuration.

- Source Control opens Graph for a Git repo; its shortcut opens only the panel. Graph is standalone, lazy and
  project-deduplicated with no editor state; leaving restores [editor.md](./editor.md) layout. Caps live in
  `gitUiLimits.json`.
- Search is literal and bounded over message/SHA/tag/author/email. Reference jumps use a separate locate query, never
  put SHAs in search and retain visible filters when possible; otherwise clear search and relax only required
  scope/visibility. Filters use none/local/all globally, branch selection stays project-local and hiding tags keeps
  tag search. Related remotes include local upstreams; remote tags use Tide's cache.
- History pages both ways without moving the visible row, Back to Top reloads offset zero and Jump to Bottom fetches
  only the final page. Filter/sort changes keep page/selection; explicit jumps outrank automatic locations and
  worktree edits never move history. Verify WebView2 with
  [the Windows check](../docs/windows-responsiveness-check.md).
- Commit selection reads metadata/body/files concurrently; reads cancel on hide/replacement and reloads keep scroll.
  Mutations validate full SHAs/fresh HEAD, serialize with index work and preserve buffers/undo. Tag/soft/mixed reset
  allow dirty trees; hard reset confirms tracked loss; reset/rebase retain recovery refs; multi-ref actions preflight
  and report partial completion.
- Interactive rebase preflights dirty trees and shows newest-first while replaying oldest-first. Squash groups stay
  contiguous and merges cannot be squashed/dropped; custom text uses `SQUASH_MSG`, while untouched automatic
  summaries regenerate. Byte limits cover plans/messages; finish/abort clears markers. Hooks: [git.md](./git.md);
  reset protects untracked files and follows saved recovery order.
- Rust rereads line patches and rejects stale, binary, truncated, conflict or symlink targets; staged discard keeps
  unrelated edits and rolls back the index on failure. Blame treats unborn/untracked as uncommitted and deleted files
  through their parent.
- Global config writes only changed keys, preserves unset values/includes and confirms unsafe downgrades. Helpers own
  secrets; never read other apps' credentials or private keys.
- Git Actions live under Tide config; Tide ships none. Exports include environment values/triggers that may contain a
  secret. Project keys use stable local identity, migrate legacy paths and retain portable aliases across renames.
  Triggers require unique complete combinations and obey `gitActionLimits.json`. Runs confirm, save edits and serialize
  with Git mutations. Timeout or window/app close kills the process tree; explicit Push/Pull/Fetch may fire triggers,
  quiet fetches never do. Manual prompts queue and close only by action, timeout or lifecycle.
