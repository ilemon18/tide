---
summary: Git graph and environment tools
scope:
  - src-tauri/src/commands/variants.rs
  - src/lib/variantReport*.ts
  - src/components/AgentWorkspaceDialog*.tsx
  - .ai/git-extensions.md
  - src/components/GitGraph*.tsx
  - src/components/GitRepositoryDialog*.tsx
  - src/components/GitAction*.tsx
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

Workflow: [git-ui.md](./git-ui.md); mutations: [git.md](./git.md). GitGT is visual reference only; never import its data/config.

- Source Control opens Graph for Git repos; its shortcut opens only Source Control. Graph is lazy, project-deduplicated and editor-stateless. Open in the normal [editor](./editor.md) target pane and reactivate in the owning pane without merging splits. Graph caps live in `gitUiLimits.json`.
- Search is literal/bounded over metadata; reference jumps use separate locate queries. Keep visible filters when possible, else clear search and relax only required scope. Filters are global none/local/all, branch selection is project-local, hiding tags keeps tag search, related remotes include local upstreams and remote tags use Tide's cache.
- Enter flushes queued searches outside IME. Escape clears the search. Block stale paging while filters change. Retry the failed page or refresh an expired snapshot. Tracking counts alone preserve the search and selection. History pages both ways without moving the row; filters preserve page/selection, explicit jumps outrank automatic locations and worktree edits never move history. WebView2 follows [the Windows check](../docs/windows-responsiveness-check.md).
- Keep viewport updates local to the commit rows and graph. File tree toggles reuse sorted rows for the loaded files and locale. File pagination may read ahead after the first page within `git_graph.rs` limits. Reauthorize each read, match window/root/commit/parent and release on teardown. Incomplete cached pages must fall back to Git.
- Commit selection reads metadata/body/files concurrently. Late details retain the selected merge parent. Retry files and previews independently. Keep folder state and scroll on file append. Hidden or replaced reads cancel and reloads keep scroll. Keep empty graphs visible during reloads and visible graphs on idle and retain the preview during refresh only for the same root, revision, parent and file. Mutations validate full SHAs/fresh HEAD, serialize with index work and preserve buffers/undo. Tag/soft/mixed reset allow dirty trees; hard reset confirms tracked loss; reset/rebase retain recovery refs and multi-ref actions report partial completion.
- Rebase preflights dirty trees, displays newest-first and replays oldest-first. Squash groups stay contiguous, merges cannot squash/drop, `SQUASH_MSG` keeps custom summaries while untouched ones regenerate, and limits cover plans/messages. Finish/abort clears markers; hooks follow [git.md](./git.md); reset protects untracked files and uses saved recovery order.
- `GitPatchPreview` keeps Git actions on line-number pairs. Agent review may request selected changed rows
  with both texts from the same bounded model. Clear selection on patch replacement and limit changes.
- Rust rereads line patches and rejects stale, binary, truncated, conflict or symlink targets; staged discard keeps unrelated edits and rolls back the index on failure. Blame treats unborn/untracked as uncommitted and deleted files through their parent.
- Global config changes only written keys, preserves unset values/includes and confirms unsafe downgrades; helpers own secrets and never read other apps' credentials/private keys.
- Git Actions stay under Tide config (none shipped). Exports include environment/triggers that may hold secrets; project keys use stable local identity, migrate legacy paths, keep portable aliases across renames, require unique complete triggers and obey `gitActionLimits.json`. Runs confirm/save and serialize with mutations; timeout or window/app close kills process trees. Explicit Push/Pull/Fetch may trigger, quiet fetches never do; manual prompts close only by action, timeout or lifecycle.
- `agent_verify_run` shares the per-window process guard and timeout, without Git Actions variables or triggers.
  Allow portable package-run commands and fixed Cargo/Go commands only. Use window-authorized roots, match
  cancellation by owner and execution id, and return the bounded output tail (`gitActionLimits.json`) to the
  caller only. Never run manifest bodies or terminal output as shell input.
- Windows rounds virtual row and SVG bounds outwards together. Page by exact offsets. Reuse branch options, defer picker actions until open and deduplicate working files in conflict/staged/modified/untracked order.
- Parallel worktrees use registered sibling directories and unique local branches from a pinned base. Recheck ownership, common Git directory, branch and tips before mutation. Transfer only draft text to new windows and never auto-send. Show live command outcomes without logs. Merge through the existing branch workflow. Refuse cleanup of open, changed or ignored content. Keep the branch and never force removal.
