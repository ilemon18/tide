---
summary: Git workflow dialogs and configuration
scope:
  - .ai/git-ui.md
  - src/components/GitDialogs*.tsx
  - src/components/GitSettings*.tsx
  - src/components/GitBackground*.tsx
  - src/components/GitCommitHistory*.tsx
  - src/components/GitStagedActions*.tsx
  - src/components/GitPullSummary*.tsx
  - src/lib/gitAssist*.ts
  - src-tauri/src/commands/git_assist.rs
  - src/components/ProjectMenu*.tsx
  - src/lib/commitMessages*.ts
  - src/lib/commitMessageLimits.json
  - src/lib/gitPreferenceDefaults.json
  - src-tauri/src/commands/git_ui.rs
  - src-tauri/src/commands/git_config.rs
  - src-tauri/src/commands/git_history.rs
  - src-tauri/src/commands/project_tools.rs
keywords:
  - git-settings
  - identity
  - remote
  - stash
  - merge
  - rebase
  - Git设置
  - 提交身份
  - 远程
  - 贮藏
---
# Git workflow UI

Status/actions: [git.md](./git.md); controls/graph: [git-extensions.md](./git-extensions.md). Labels distinguish
global, repository and window-only scope; new copy needs all six locales.

- Open Git settings from the panel, graph and menus in one settings tab per repository. Keep the root fixed and retain identity and remote drafts across tab switches. Share [Settings](./settings.md) navigation. Search translated labels only. Modified compares project preferences, Git language and preview limits with their defaults.
- Suspend Git timers in hidden windows. Visible unfocused windows keep local polling. Remote fetch resumes at its existing deadline on focus. Serialize each sweep across roots.
- Amend and skip-checks default off and reset after success. Normal commits keep hooks; managed amendments/history
  integrations follow [git.md](./git.md).
- Temporary identity is window-only for the active project and never enters export or broadcasts. Batch name/email by scope, respect includes and last values, and share concurrent project reads. Forced reloads supersede stale replies. Effective identity reads inherited Git config; saved project identity writes that repo, global writes global config and `git_ui.rs`
  validates overrides without rewriting config.
- Recent messages load only while open, snapshot atomically and survive input clearing. Limits live in
  `commitMessageLimits.json`; retired templates leave state/export. Show matching body lines. Preserve the query on retry. Ignore composition keys and discard history on repository change.
- Agent drafting/review require no pending operation/conflicts, drain index work, disable external diff conversion
  and bound recent subjects. When the patch exceeds preview or prompt limits, ask the read-only Agent to inspect
  workspace-scoped cached diffs in batches. Exclude marked incomplete replies from proposals. Apply only after
  a matching HEAD/full diff fingerprint and confirmed replacement; never commit. Pull summaries pin pre-pull/fetched/result SHAs and discard stale results; upstream-less branches are not up
  to date.
- Targets are validated full refs; branch names keep literal text. Checkout stays busy until status updates. Local
  rename keeps the worktree; remote rename uses lease/absence checks and updates tracking. Delete rejects the current
  branch; force push pins HEAD/upstream OIDs and updates only that branch. Non-current Pull fast-forwards only its
  clean ref and refuses divergence or another worktree.
- Merge/rebase preserve dirty buffers, serialize with index work and refresh conflicts after failure. Pull fetches
  without blocking input, then locks only integration through EditorHost Compartments without losing undo.
  `gitPreferenceDefaults.json` is the default source; never overwrite saved choices or import other clients.
  `git_config.rs` writes only changed whitelisted project keys. Stash follows [git-tools.md](./git-tools.md).
